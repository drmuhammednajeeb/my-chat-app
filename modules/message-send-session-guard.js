/* Session fence for asynchronous message sends and attachment uploads. */
(function (root) {
  "use strict";

  function create(dependencies) {
    const state = dependencies?.state;
    if (!state) throw new Error("MessageSendSessionGuard requires state");

    let generation = 0;
    let sequence = 0;
    let activeToken = null;

    function begin({ userId } = {}) {
      if (!userId || activeToken || state.uploading) return null;
      const token = Object.freeze({ generation, sequence: ++sequence, userId });
      activeToken = token;
      state.uploading = true;
      return token;
    }

    function isCurrent(token) {
      return !!token
        && activeToken === token
        && token.generation === generation
        && state.user?.id === token.userId;
    }

    function finish(token) {
      if (!isCurrent(token)) return false;
      activeToken = null;
      state.uploading = false;
      return true;
    }

    function invalidate() {
      generation += 1;
      activeToken = null;
      state.uploading = false;
      return generation;
    }

    return Object.freeze({ begin, isCurrent, finish, invalidate });
  }

  root.BizmindMessageSendSessionGuard = Object.freeze({ create });
})(typeof window !== "undefined" ? window : globalThis);
