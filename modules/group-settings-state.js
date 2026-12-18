(function (root) {
  'use strict';
  function cloneSnapshot(value) {
    if (Array.isArray(value)) return Object.freeze(value.map(cloneSnapshot));
    if (!value || typeof value !== 'object') return value;
    const snapshot = Object.create(Object.getPrototypeOf(value));
    for (const [key, entry] of Object.entries(value)) snapshot[key] = cloneSnapshot(entry);
    return Object.freeze(snapshot);
  }
  function create() {
    let settings = null, revision = 0, loadRequestId = 0, lifecycleGeneration = 0;
    const saveQueues = new Map();
    const queueKey = conversationId => lifecycleGeneration + ':' + conversationId;
    function get(conversationId) {
      if (conversationId && settings?.conversation_id !== conversationId) return null;
      return settings;
    }
    function set(value) {
      settings = value && typeof value === 'object' ? cloneSnapshot(value) : null;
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
      const key = queueKey(conversationId);
      while (saveQueues.has(key)) {
        const pending = saveQueues.get(key);
        await pending.catch(() => false);
        if (saveQueues.get(key) === pending) break;
      }
    }
    function enqueueSave(conversationId, operation) {
      if (!conversationId || typeof operation !== 'function') {
        return Promise.reject(new TypeError('GroupSettingsState.enqueueSave requires a conversation and operation'));
      }
      const key = queueKey(conversationId);
      const previous = saveQueues.get(key) || Promise.resolve();
      let tracked;
      tracked = previous.catch(() => false).then(operation).finally(() => {
        if (saveQueues.get(key) === tracked) saveQueues.delete(key);
      });
      saveQueues.set(key, tracked);
      return tracked;
    }
    function reset() {
      settings = null; revision += 1; loadRequestId += 1; lifecycleGeneration += 1; saveQueues.clear(); return true;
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
