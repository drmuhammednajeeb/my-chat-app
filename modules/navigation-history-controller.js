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
    let lastSnapshot = null;
    let lastIndex = 0;
    let popVersion = 0;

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

    async function handlePopState(event) {
      if (!started) return;
      const target = event?.state?.[STATE_KEY];
      if (!target || target.version !== 1 || !target.snapshot) return;
      const version = ++popVersion;
      const previousSnapshot = lastSnapshot ? { ...lastSnapshot } : { ...getSnapshot() };
      const previousIndex = lastIndex;
      restoring = true;
      let restored = false;
      try {
        restored = await restoreSnapshot({ ...target.snapshot });
      } catch (error) {
        deps?.onRestoreError?.(error);
      } finally {
        restoring = false;
      }
      if (version !== popVersion) return;
      if (restored === false) {
        // popstate cannot be cancelled; restore the prior app state as a fresh entry.
        write(previousSnapshot, false, Math.max(previousIndex, Number(target.index) || 0) + 1);
        return;
      }
      lastSnapshot = { ...target.snapshot };
      lastIndex = Math.max(0, Number(target.index) || 0);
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
      popVersion++;
    }

    return Object.freeze({ start, record, back, isRestoring, destroy });
  }

  root.BizmindNavigationHistory = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
