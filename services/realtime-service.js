/* Centralized Supabase Realtime channel ownership and lifecycle. */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.BizmindRealtimeService = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  function create(dependencies) {
    const client = dependencies?.supabaseClient;
    const logger = dependencies?.logger || (typeof console !== "undefined" ? console : { warn() {} });
    if (!client || typeof client.channel !== "function" || typeof client.removeChannel !== "function") {
      throw new TypeError("RealtimeService requires an injected Supabase Realtime client");
    }

    const subscriptions = new Map();
    const releasing = new Map();
    const retiringTopics = new Map();
    let disposed = false;

    function channelConfigFor(topic, supplied) {
      const protectedTopic = /^(?:chat:|typing:|profile-updates:|personal-chat-data:|user-notifications:|conversation-images:|status-workspace:|online-users$)/.test(topic);
      if (!protectedTopic) return supplied;
      const current = supplied && typeof supplied === "object" ? supplied : {};
      const config = current.config && typeof current.config === "object" ? current.config : {};
      return { ...current, config: { ...config, private: true } };
    }

    async function ensurePrivateChannelAuth(topic, identity) {
      if (!/^(?:chat:|typing:|profile-updates:|personal-chat-data:|user-notifications:|conversation-images:|status-workspace:|online-users$)/.test(topic)) return;
      if (!client.auth) {
        throw new Error("Private Realtime channels require an authenticated Supabase Auth client");
      }
      if (typeof client.auth.getSession !== "function"
        || typeof client.realtime?.setAuth !== "function") {
        throw new Error("Private Realtime channels require Supabase Auth session and Realtime setAuth support");
      }
      const result = await client.auth.getSession();
      if (result?.error) throw result.error;
      const session = result?.data?.session;
      if (!session?.access_token || !session?.user?.id) {
        throw new Error("Private Realtime channel requires an authenticated access token");
      }
      if (String(session.user.id) !== identity.userId) {
        throw new Error("Private Realtime session user does not match the subscription owner");
      }
      await client.realtime.setAuth(session.access_token);
    }

    function identityOf(options) {
      return {
        userId: String(options.userId),
        conversationId: options.conversationId == null ? null : String(options.conversationId),
        generation: options.generation == null ? null : String(options.generation)
      };
    }

    function sameIdentity(left, right) {
      return !!left && !!right
        && left.userId === right.userId
        && left.conversationId === right.conversationId
        && left.generation === right.generation;
    }

    function warn(message, error) {
      try { logger.warn(message, error?.message || error || ""); } catch (_) {}
      try { root.BizmindDiagnostics?.capture?.(error || new Error(String(message)), {
        category: "realtime", operation: "realtime-service", sourceFile: "services/realtime-service.js"
      }); } catch (_) {}
    }

    function removeChannel(channel, key) {
      if (!channel) return Promise.resolve(false);
      return Promise.resolve()
        .then(() => client.removeChannel(channel))
        .then(() => true)
        .catch(error => {
          warn("Realtime channel cleanup failed for " + key + ":", error);
          return false;
        });
    }

    function removeTrackedChannel(channel, key, topic) {
      const removal = removeChannel(channel, key);
      if (topic) {
        const topicRecord = { promise: removal };
        retiringTopics.set(topic, topicRecord);
        removal.finally(() => {
          if (retiringTopics.get(topic) === topicRecord) retiringTopics.delete(topic);
        });
      }
      return removal;
    }

    function retire(entry) {
      if (!entry) return Promise.resolve(false);
      if (entry.pending) {
        entry.cancelled = true;
        if (subscriptions.get(entry.key) === entry) subscriptions.delete(entry.key);
        return Promise.resolve(entry.promise).then(() => true, () => true);
      }
      if (entry.releasePromise) return entry.releasePromise;
      entry.released = true;
      if (subscriptions.get(entry.key) === entry) subscriptions.delete(entry.key);
      entry.releasePromise = removeTrackedChannel(entry.channel, entry.key, entry.topic);
      const record = { key: entry.key, userId: entry.identity.userId, promise: entry.releasePromise };
      releasing.set(entry.key, record);
      entry.releasePromise.finally(() => {
        if (releasing.get(entry.key) === record) releasing.delete(entry.key);
      });
      return entry.releasePromise;
    }

    async function subscribe(options) {
      if (disposed) throw new Error("RealtimeService has been disposed");
      if (!options || typeof options !== "object") throw new TypeError("subscribe requires options");
      const key = typeof options.key === "string" ? options.key.trim() : "";
      const topic = typeof options.topic === "string" ? options.topic.trim() : "";
      if (!key || !topic) throw new TypeError("Realtime subscription requires a key and topic");
      if (typeof options.userId !== "string" || !options.userId.trim()) {
        throw new TypeError("Realtime subscription requires a non-empty userId scope");
      }
      if (typeof options.configure !== "function") throw new TypeError("Realtime subscription requires a configure callback");
      if (options.onStatus != null && typeof options.onStatus !== "function") {
        throw new TypeError("onStatus must be a function");
      }

      const identity = identityOf(options);
      const existing = subscriptions.get(key);
      if (existing && sameIdentity(existing.identity, identity) && existing.topic === topic) {
        return existing.pending ? existing.promise : existing.handle;
      }

      const request = {
        key, topic, identity, pending: true, cancelled: false,
        promise: null, channel: null, released: false
      };
      subscriptions.set(key, request);
      request.promise = (async () => {
        if (existing) await retire(existing);
        const previousRelease = releasing.get(key);
        if (previousRelease) await previousRelease.promise;
        const topicRelease = retiringTopics.get(topic);
        if (topicRelease) await topicRelease.promise;
        if (disposed || request.cancelled || subscriptions.get(key) !== request) return null;

        const duplicateTopic = [...subscriptions.values()].find(entry =>
          entry !== request && !entry.released && entry.topic === topic
        );
        if (duplicateTopic) {
          if (subscriptions.get(key) === request) subscriptions.delete(key);
          throw new Error("Realtime topic is already owned by subscription " + duplicateTopic.key);
        }

        let channel;
        try {
          await ensurePrivateChannelAuth(topic, identity);
          channel = client.channel(topic, channelConfigFor(topic, options.channelConfig));
          request.channel = channel;
          const entry = {
            key, topic, identity, channel, pending: false,
            released: false, releasePromise: null, handle: null
          };
          const isCurrent = () => !disposed
            && !entry.released
            && subscriptions.get(key) === entry;
          const configuredChannel = options.configure(channel, Object.freeze({
            key, topic, userId: identity.userId,
            conversationId: identity.conversationId,
            generation: identity.generation,
            isCurrent
          })) || channel;
          entry.channel = configuredChannel;
          const handle = Object.freeze({
            key, topic,
            userId: identity.userId,
            conversationId: identity.conversationId,
            generation: identity.generation,
            channel: configuredChannel,
            isCurrent,
            release: () => release(handle)
          });
          entry.handle = handle;

          if (disposed || request.cancelled || subscriptions.get(key) !== request) {
            entry.released = true;
            await removeTrackedChannel(configuredChannel, key, topic);
            return null;
          }

          subscriptions.set(key, entry);
          configuredChannel.subscribe((status, error) => {
            if (!isCurrent()) return;
            if (error) {
              try { root.BizmindDiagnostics?.capture?.(error, { category: "realtime", operation: "subscription-error", topic, status }); } catch (_) {}
              try { root.console?.error?.("[Realtime] channel subscription error", topic, error?.message || error); } catch (_) {}
            }
            if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
              try { root.BizmindDiagnostics?.capture?.(new Error("Realtime channel status: " + status), {
                category: "realtime", operation: "subscription-status", status
              }); } catch (_) {}
            }
            if (typeof options.onStatus === "function") {
              try {
                const result = options.onStatus(status, handle, error || null);
                if (result && typeof result.then === "function") {
                  result.catch(error => warn("Realtime status handler failed for " + key + ":", error));
                }
                return result;
              } catch (error) {
                warn("Realtime status handler failed for " + key + ":", error);
                return undefined;
              }
            }
          });
          return handle;
        } catch (error) {
          try { root.BizmindDiagnostics?.capture?.(error, { category: "realtime", operation: "subscribe", topic }); } catch (_) {}
          try { root.console?.error?.("[Realtime] channel setup failed", topic, error?.message || error); } catch (_) {}
          if (subscriptions.get(key) === request) subscriptions.delete(key);
          if (channel) await removeTrackedChannel(channel, key, topic);
          throw error;
        }
      })();
      return request.promise;
    }

    function release(keyOrHandle) {
      const handle = keyOrHandle && typeof keyOrHandle === "object" ? keyOrHandle : null;
      const key = typeof keyOrHandle === "string" ? keyOrHandle : handle?.key;
      if (typeof key !== "string" || !key) return Promise.resolve(false);
      const entry = subscriptions.get(key);
      if (handle && entry?.handle !== handle) return Promise.resolve(false);
      if (!entry) return releasing.get(key)?.promise || Promise.resolve(false);
      return retire(entry);
    }

    async function releaseUser(userId) {
      if (typeof userId !== "string" || !userId) return 0;
      const entries = [...subscriptions.values()].filter(entry => entry.identity.userId === userId);
      const pendingReleases = [...releasing.values()].filter(record => record.userId === userId);
      const keys = new Set([...entries.map(entry => entry.key), ...pendingReleases.map(record => record.key)]);
      await Promise.all([...entries.map(retire), ...pendingReleases.map(record => record.promise)]);
      return keys.size;
    }

    async function releaseAll() {
      const entries = [...subscriptions.values()];
      const pendingReleases = [...releasing.values()];
      const keys = new Set([...entries.map(entry => entry.key), ...pendingReleases.map(record => record.key)]);
      await Promise.all([...entries.map(retire), ...pendingReleases.map(record => record.promise)]);
      return keys.size;
    }

    async function destroy() {
      if (disposed) return 0;
      disposed = true;
      return releaseAll();
    }

    function getActiveSubscriptions() {
      return [...subscriptions.values()]
        .filter(entry => !entry.pending && !entry.released)
        .map(entry => Object.freeze({
          key: entry.key,
          topic: entry.topic,
          userId: entry.identity.userId,
          conversationId: entry.identity.conversationId,
          generation: entry.identity.generation
        }));
    }

    return Object.freeze({
      subscribe,
      release,
      releaseUser,
      releaseAll,
      destroy,
      getActiveSubscriptions,
      get size() { return getActiveSubscriptions().length; }
    });
  }

  return Object.freeze({ create });
});
