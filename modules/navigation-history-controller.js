/* Unified in-app and browser-history navigation. Stores only the current view and conversation ID. */
(function (root) {
  'use strict';

  const STATE_KEY = '__bizmindNavigation';

  function create(deps) {
    const window = deps?.window || root;
    const getSnapshot = deps?.getSnapshot || (() => ({ view: 'chats', conversationId: null }));
    const restoreSnapshot = deps?.restoreSnapshot || (() => true);
    const fallbackBack = deps?.fallbackBack || (() => false);
    let started = false;
    let restoring = false;
    let processingPopState = false;
    let pendingPopState = null;
    let lastSnapshot = null;
    let lastIndex = 0;
    let lifecycleVersion = 0;

    function readEntry(state = window.history?.state) {
      const entry = state && typeof state === 'object' ? state[STATE_KEY] : null;
      return entry && entry.version === 1 ? entry : null;
    }

    function write(snapshot, replace = false, index = lastIndex) {
      if (!window.history?.pushState || !window.location) return false;
      const prior = window.history.state && typeof window.history.state === 'object'
        ? { ...window.history.state }
        : {};
      prior[STATE_KEY] = { version: 1, index, snapshot: { ...snapshot } };
      window.history[replace ? 'replaceState' : 'pushState'](prior, '', window.location.href);
      lastSnapshot = { ...snapshot };
      lastIndex = index;
      return true;
    }

    function start(initialSnapshot = getSnapshot()) {
      if (started) return false;
      started = true;
      lastSnapshot = { ...initialSnapshot };
      const existing = window.history?.state && typeof window.history.state === 'object'
        ? { ...window.history.state }
        : {};
      existing[STATE_KEY] = { version: 1, index: 0, snapshot: { ...initialSnapshot } };
      window.history.replaceState(existing, '', window.location.href);
      lastIndex = 0;
      window.addEventListener('popstate', handlePopState);
      return true;
    }

    function record(snapshot = getSnapshot()) {
      if (!started || restoring) return false;
      if (lastSnapshot && lastSnapshot.view === snapshot.view
          && (lastSnapshot.conversationId || null) === (snapshot.conversationId || null)
          && (lastSnapshot.sidebarOpen !== false) === (snapshot.sidebarOpen !== false)) return false;
      return write(snapshot, false, lastIndex + 1);
    }

    function handlePopState(event) {
      if (!started) return;
      const target = event?.state?.[STATE_KEY];
      if (!target || target.version !== 1 || !target.snapshot) return;

      // Browser history can emit several popstate events while a screen restore is
      // awaiting data. Keep only the newest destination and restore destinations
      // serially so an older completion cannot clear the restoring lock or win last.
      pendingPopState = {
        snapshot: { ...target.snapshot },
        index: Number(target.index) || 0
      };
      if (!processingPopState) void processPopStateQueue();
    }

    async function processPopStateQueue() {
      if (processingPopState) return;
      processingPopState = true;
      restoring = true;
      const version = lifecycleVersion;
      try {
        while (started && version === lifecycleVersion && pendingPopState) {
          const target = pendingPopState;
          pendingPopState = null;
          const previousSnapshot = lastSnapshot ? { ...lastSnapshot } : { ...getSnapshot() };
          const previousIndex = lastIndex;
          const currentUserId = getSnapshot()?.userId || null;
          const targetUserId = target.snapshot.userId || null;
          if (targetUserId !== currentUserId) {
            if (pendingPopState) continue;
            write(previousSnapshot, true, target.index);
            continue;
          }
          let restored = false;
          try {
            restored = await restoreSnapshot({ ...target.snapshot });
          } catch (error) {
            root.BizmindDiagnostics?.capture?.(error, { category: "navigation", operation: "restore-history", sourceFile: "modules/navigation-history-controller.js", sourceFunction: "restoreSnapshot" });
            deps?.onRestoreError?.(error);
          }

          if (!started || version !== lifecycleVersion) break;

          if (restored === false) {
            // If another browser destination arrived during this restore, process
            // that newer destination first; only reinstate history when this is
            // still the latest requested destination.
            if (pendingPopState) continue;
            write(previousSnapshot, false, Math.max(previousIndex, target.index));
            continue;
          }

          lastSnapshot = { ...target.snapshot };
          lastIndex = Math.max(0, target.index);
        }
      } finally {
        if (version === lifecycleVersion) {
          restoring = false;
          processingPopState = false;
        }
      }
    }

    function back() {
      if (!started) return fallbackBack() === true;
      const entry = readEntry();
      const index = Number(entry?.index ?? lastIndex);
      if (index > 0) {
        window.history.back();
        return true;
      }
      return fallbackBack() === true;
    }

    function isRestoring() {
      return restoring;
    }

    function destroy() {
      if (started) window.removeEventListener('popstate', handlePopState);
      started = false;
      lifecycleVersion++;
      pendingPopState = null;
      restoring = false;
      processingPopState = false;
    }

    return Object.freeze({ start, record, back, isRestoring, destroy });
  }

  root.BizmindNavigationHistory = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
