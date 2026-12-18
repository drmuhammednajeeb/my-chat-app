/* Owns per-conversation read-receipt timestamps for the signed-in member. */
(function (root) {
  'use strict';

  function latestReceiptTimestamp(current, incoming) {
    const currentTime = Date.parse(current || '');
    const incomingTime = Date.parse(incoming || '');
    if (!Number.isFinite(incomingTime)) return Number.isFinite(currentTime) ? current : null;
    return !Number.isFinite(currentTime) || incomingTime >= currentTime ? incoming : current;
  }

  function mergeConversationMemberReceipts(current, incoming) {
    return {
      ...(current || {}),
      ...(incoming || {}),
      last_delivered_at: latestReceiptTimestamp(current?.last_delivered_at, incoming?.last_delivered_at),
      last_read_at: latestReceiptTimestamp(current?.last_read_at, incoming?.last_read_at)
    };
  }

  function create() {
    let reads = new Map();

    function setAll(rows) {
      const next = new Map();
      if (rows instanceof Map) {
        for (const [conversationId, timestamp] of rows) {
          if (conversationId) next.set(conversationId, timestamp || null);
        }
      } else if (Array.isArray(rows)) {
        for (const row of rows) {
          if (row?.conversation_id) next.set(row.conversation_id, row.last_read_at || null);
        }
      } else if (rows && typeof rows === 'object') {
        for (const [conversationId, timestamp] of Object.entries(rows)) {
          if (conversationId) next.set(conversationId, timestamp || null);
        }
      }
      reads = next;
      return snapshot();
    }

    function set(conversationId, timestamp) {
      if (!conversationId) return false;
      reads.set(conversationId, timestamp || null);
      return true;
    }

    function get(conversationId) {
      return conversationId ? reads.get(conversationId) || null : null;
    }

    function snapshot() {
      return new Map(reads);
    }

    function clear() {
      reads.clear();
      return true;
    }

    return Object.freeze({ setAll, set, get, snapshot, clear });
  }

  root.BizmindConversationReadState = Object.freeze({ create, latestReceiptTimestamp, mergeConversationMemberReceipts });
})(typeof window !== 'undefined' ? window : globalThis);
