(function (root) {
  'use strict';

  function create({ realtimeService } = {}) {
    if (!realtimeService?.subscribe || !realtimeService?.release) {
      throw new Error('ConversationRealtimeController requires RealtimeService');
    }

    let lifecycle = 0;
    const handles = new Map();
    const journeyStages = new Map();
    const diagnostics = root.BizmindDiagnostics;

    function subscribe(kind, options) {
      const epoch = lifecycle;
      const key = options?.key;
      if (!key || !options?.userId || !options?.conversationId || typeof options.configure !== 'function') {
        return Promise.reject(new Error('Conversation Realtime subscription requires a complete authenticated scope'));
      }

      const configure = options.configure;
      const onStatus = options.onStatus;
      const existingHandle = handles.get(key);
      const stage = kind === 'conversation' && (!existingHandle || existingHandle.conversationId !== options.conversationId || existingHandle.userId !== options.userId)
        ? diagnostics?.beginStage?.('realtime_connect', { category: 'realtime', operation: 'conversation-subscribe', component: 'conversation-realtime' })
        : null;
      if (stage) journeyStages.set(key, stage);
      const finishJourneyStage = (error) => {
        if (!stage || journeyStages.get(key) !== stage) return;
        journeyStages.delete(key);
        if (error) diagnostics?.failStage?.(stage, error);
        else diagnostics?.completeStage?.(stage);
      };
      const wrapped = {
        ...options,
        configure(nextChannel) {
          return configure(nextChannel);
        },
        onStatus(status, ...args) {
          if (epoch !== lifecycle) return;
          if (status === 'SUBSCRIBED') finishJourneyStage();
          else if (['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED'].includes(status)) finishJourneyStage(new Error('Conversation Realtime status: ' + status));
          onStatus?.(status, ...args);
        }
      };

      const pending = realtimeService.subscribe(wrapped).then(async handle => {
        if (!handle) { finishJourneyStage(new Error('Conversation Realtime subscription was not established')); return null; }
        if (epoch !== lifecycle || !handle.isCurrent()) {
          await realtimeService.release(handle);
          finishJourneyStage();
          return null;
        }
        handles.set(key, { kind, userId: options.userId, conversationId: options.conversationId, channel: handle.channel, handle });
        return handle;
      }).catch(error => { finishJourneyStage(error); throw error; });
      return pending;
    }

    async function releaseConversation(userId) {
      if (!userId) return 0;
      lifecycle += 1;
      const conversationKey = 'conversation:' + userId;
      const pendingStage = journeyStages.get(conversationKey);
      if (pendingStage) { journeyStages.delete(conversationKey); diagnostics?.completeStage?.(pendingStage); }
      const keys = [conversationKey, 'typing:' + userId];
      for (const [key, entry] of handles) {
        if (entry.userId === userId && (entry.kind === 'conversation' || entry.kind === 'typing')) handles.delete(key);
      }
      const results = await Promise.all(keys.map(key => realtimeService.release(key)));
      return results.filter(Boolean).length;
    }

    async function releaseAll() {
      lifecycle += 1;
      for (const stage of journeyStages.values()) diagnostics?.completeStage?.(stage);
      journeyStages.clear();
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
