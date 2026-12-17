(function (root) {
  'use strict';

  function create({ realtimeService } = {}) {
    if (!realtimeService?.subscribe || !realtimeService?.release) {
      throw new Error('ConversationRealtimeController requires RealtimeService');
    }

    let lifecycle = 0;
    const handles = new Map();

    function subscribe(kind, options) {
      const epoch = lifecycle;
      const key = options?.key;
      if (!key || !options?.userId || !options?.conversationId || typeof options.configure !== 'function') {
        return Promise.reject(new Error('Conversation Realtime subscription requires a complete authenticated scope'));
      }

      const configure = options.configure;
      const onStatus = options.onStatus;
      let channel = null;
      const wrapped = {
        ...options,
        configure(nextChannel) {
          channel = nextChannel;
          return configure(nextChannel);
        },
        onStatus(status, ...args) {
          const handle = handles.get(key);
          if (epoch !== lifecycle || (handle && handle.channel !== channel)) return;
          onStatus?.(status, ...args);
        }
      };

      const pending = realtimeService.subscribe(wrapped).then(async handle => {
        if (!handle) return null;
        if (epoch !== lifecycle || !handle.isCurrent()) {
          await realtimeService.release(handle);
          return null;
        }
        handles.set(key, { kind, userId: options.userId, conversationId: options.conversationId, channel: handle.channel, handle });
        return handle;
      }).catch(error => {
        if (epoch === lifecycle) handles.delete(key);
        throw error;
      });
      return pending;
    }

    async function releaseConversation(userId) {
      if (!userId) return 0;
      lifecycle += 1;
      const keys = [];
      for (const [key, entry] of handles) {
        if (entry.userId === userId && (entry.kind === 'conversation' || entry.kind === 'typing')) {
          keys.push(key);
          handles.delete(key);
        }
      }
      const results = await Promise.all(keys.map(key => realtimeService.release(key)));
      return results.filter(Boolean).length;
    }

    async function releaseAll() {
      lifecycle += 1;
      const count = handles.size;
      handles.clear();
      await realtimeService.releaseAll?.();
      return count;
    }

    function getActiveSubscriptions() {
      return [...handles.entries()].map(([key, entry]) => ({
        key, kind: entry.kind, userId: entry.userId, conversationId: entry.conversationId
      }));
    }

    return Object.freeze({ subscribe, releaseConversation, releaseAll, getActiveSubscriptions });
  }

  root.BizmindConversationRealtimeController = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
