/* Safe text and sticker content rendering for chat messages. */
(function (root) {
  'use strict';

  const STICKERS = Object.freeze([
    '❤️','😍','😂','🤣','🥰','😘','🔥','👏','👍','🙏','🎉','💯',
    '🌹','✨','🤝','💪','🥳','😎','🤩','😭','😮','🙌','💐','⭐'
  ]);
  const PREFIX = '[[bizmind-sticker:';
  const SUFFIX = ']]';

  function create(deps) {
    const documentRef = deps?.document;
    if (!documentRef || typeof documentRef.createElement !== 'function') {
      throw new TypeError('MessageTextStickerRenderer requires document');
    }

    function encodeSticker(emoji) {
      return STICKERS.includes(emoji) ? PREFIX + emoji + SUFFIX : null;
    }

    function decodeSticker(content) {
      const value = String(content || '');
      if (!value.startsWith(PREFIX) || !value.endsWith(SUFFIX)) return null;
      const emoji = value.slice(PREFIX.length, -SUFFIX.length);
      return STICKERS.includes(emoji) ? emoji : null;
    }

    function renderContent(content) {
      if (!content) return null;
      const sticker = decodeSticker(content);
      const node = documentRef.createElement('div');
      if (sticker) {
        node.className = 'message-sticker';
        node.textContent = sticker;
        node.setAttribute('role', 'img');
        node.setAttribute('aria-label', 'ملصق');
      } else {
        node.className = 'message-content';
        node.textContent = String(content);
      }
      return node;
    }

    function preview(content) {
      const sticker = decodeSticker(content);
      return sticker ? 'ملصق ' + sticker : null;
    }

    return Object.freeze({
      stickers: STICKERS,
      encodeSticker,
      decodeSticker,
      renderContent,
      preview
    });
  }

  root.BizmindMessageTextStickerRenderer = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
