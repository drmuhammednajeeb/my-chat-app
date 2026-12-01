/* Minimal DOM structure factory for chat message rows and bubbles. */
(function (root) {
  'use strict';

  function create(deps) {
    const documentRef = deps?.document;
    if (!documentRef || typeof documentRef.createElement !== 'function') {
      throw new TypeError('MessageBubbleStructure requires document');
    }

    function build(options) {
      const message = options?.message;
      if (!message?.id) throw new TypeError('MessageBubbleStructure requires message.id');
      const row = documentRef.createElement('article');
      row.className = 'message' + (message.sender_id === options.currentUserId ? ' mine' : '');
      row.dataset.day = options.day || '';
      row.dataset.messageId = message.id;
      row.dataset.createdAt = message.created_at || '';

      const bubble = documentRef.createElement('div');
      bubble.className = 'bubble' + (message.deleted_at ? ' deleted' : '');

      const conversationType = options.conversationType;
      if (message.sender_id !== options.currentUserId
        && (conversationType === 'group' || conversationType === 'channel')) {
        const label = documentRef.createElement('div');
        label.className = 'sender';
        label.textContent = options.senderName || 'عضو';
        row.append(label);
      }
      return Object.freeze({ row, bubble });
    }

    return Object.freeze({ build });
  }

  root.BizmindMessageBubbleStructure = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
