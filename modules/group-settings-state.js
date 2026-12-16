(function (root) {
  'use strict';
  function create() {
    let settings = null, revision = 0, loadRequestId = 0, lifecycleGeneration = 0;
    const saveQueues = new Map();
    function get(conversationId) {
      if (conversationId && settings?.conversation_id !== conversationId) return null;
      return settings;
    }
    function set(value) {
      settings = value && typeof value === 'object' ? value : null;
      revision += 1; loadRequestId += 1; return settings;
    }
    function clear() { return set(null); }
    function beginLoad() { return Object.freeze({ requestId: ++loadRequestId, revision, lifecycleGeneration }); }
    function isCurrentLoad(token) {
      return !!token && token.requestId === loadRequestId && token.revision === revision
        && token.lifecycleGeneration === lifecycleGeneration;
    }
    function beginWrite() {
      revision += 1; loadRequestId += 1;
      return Object.freeze({ revision, lifecycleGeneration });
    }
    function isCurrentWrite(token) {
      return !!token && token.revision === revision && token.lifecycleGeneration === lifecycleGeneration;
    }
    function invalidate() { revision += 1; loadRequestId += 1; return revision; }
    async function waitForSave(conversationId) {
      while (saveQueues.has(conversationId)) {
        const pending = saveQueues.get(conversationId);
        await pending.catch(() => false);
        if (saveQueues.get(conversationId) === pending) break;
      }
    }
    function enqueueSave(conversationId, operation) {
      if (!conversationId || typeof operation !== 'function') {
        return Promise.reject(new TypeError('GroupSettingsState.enqueueSave requires a conversation and operation'));
      }
      const previous = saveQueues.get(conversationId) || Promise.resolve();
      let tracked;
      tracked = previous.catch(() => false).then(operation).finally(() => {
        if (saveQueues.get(conversationId) === tracked) saveQueues.delete(conversationId);
      });
      saveQueues.set(conversationId, tracked);
      return tracked;
    }
    function reset() {
      settings = null; revision += 1; loadRequestId += 1; lifecycleGeneration += 1; return true;
    }
    return Object.freeze({
      get, set, clear, beginLoad, isCurrentLoad, beginWrite, isCurrentWrite,
      invalidate, waitForSave, enqueueSave, reset,
      getRevision: () => revision,
      getLifecycleGeneration: () => lifecycleGeneration,
      getPendingSaveCount: () => saveQueues.size
    });
  }
  root.BizmindGroupSettingsState = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
