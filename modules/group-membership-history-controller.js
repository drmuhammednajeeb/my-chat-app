/* Conversation-scoped membership history ownership and latest-request fencing. */
(function (root) {
  'use strict';

  function create() {
    let events = [];
    let generation = 0;
    let activeToken = null;

    function beginLoad(userId, conversationId, conversationOpenVersion) {
      const token = Object.freeze({
        generation: ++generation,
        userId: userId || null,
        conversationId: conversationId || null,
        conversationOpenVersion
      });
      activeToken = token;
      events = [];
      return token;
    }

    function isCurrentLoad(token, userId, conversationId, conversationOpenVersion) {
      return !!token && token === activeToken && token.generation === generation
        && token.userId === (userId || null)
        && token.conversationId === (conversationId || null)
        && token.conversationOpenVersion === conversationOpenVersion;
    }

    function setEvents(token, userId, conversationId, conversationOpenVersion, rows) {
      if (!isCurrentLoad(token, userId, conversationId, conversationOpenVersion)) return false;
      events = Array.isArray(rows) ? rows : [];
      return true;
    }

    function getEvents() { return events; }

    function clear() {
      generation += 1;
      activeToken = null;
      events = [];
      return true;
    }

    function reset() { return clear(); }

    return Object.freeze({ beginLoad, isCurrentLoad, setEvents, getEvents, clear, reset });
  }

  root.BizmindGroupMembershipHistoryController = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
