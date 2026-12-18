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
      const value = String(content || '').trim();
      if (value.startsWith(PREFIX) && value.endsWith(SUFFIX)) {
        const emoji = value.slice(PREFIX.length, -SUFFIX.length);
        return STICKERS.includes(emoji) ? emoji : null;
      }
      // Backward compatibility for the legacy token emitted by earlier app builds:
      // [[😎:bizmind-sticker]]
      const legacyMatch = value.match(/^\[\[([\s\S]+):bizmind-sticker\]\]$/);
      if (legacyMatch && STICKERS.includes(legacyMatch[1])) return legacyMatch[1];
      return null;
    }

    function isStickerToken(content) {
      const value = String(content || '').trim();
      return value.startsWith(PREFIX) && value.endsWith(SUFFIX)
        || /^\[\[[\s\S]+:bizmind-sticker\]\]$/.test(value);
    }

    function sanitizeComposerValue(content) {
      const value = String(content ?? '');
      const sticker = decodeSticker(value);
      if (sticker) return Object.freeze({ value: sticker, stickerEmoji: sticker });
      const cleaned = value
        .replace(/\[\s*:bizmind-sticker:\s*\]\]?/gi, '')
        .replace(/\[\[bizmind-sticker:[\s\S]*?\]\]/gi, '')
        .replace(/\[\[[\s\S]*:bizmind-sticker\]\]/gi, '');
      return Object.freeze({ value: cleaned, stickerEmoji: null });
    }


    function restoreComposerValue(input, content) {
      const result = sanitizeComposerValue(content);
      input.value = result.value;
      if (result.stickerEmoji) input.dataset.bizmindStickerEmoji = result.stickerEmoji;
      else delete input.dataset.bizmindStickerEmoji;
      return result;
    }

    function sanitizeComposerInput(input) {
      const result = sanitizeComposerValue(input.value);
      if (input.value !== result.value) input.value = result.value;
      if (result.stickerEmoji) input.dataset.bizmindStickerEmoji = result.stickerEmoji;
      else if (input.dataset.bizmindStickerEmoji && input.value.trim() !== input.dataset.bizmindStickerEmoji) delete input.dataset.bizmindStickerEmoji;
      return result;
    }

    function setComposerSticker(input, emoji) {
      if (!STICKERS.includes(emoji)) return false;
      input.value = emoji;
      input.dataset.bizmindStickerEmoji = emoji;
      input.dispatchEvent(new root.Event('input', { bubbles: true }));
      return true;
    }

    function getComposerContent(input) {
      const value = String(input?.value ?? '').trim();
      return input?.dataset?.bizmindStickerEmoji === value ? encodeSticker(value) || value : value;
    }

    function clearComposerSticker(input) {
      if (input?.dataset) delete input.dataset.bizmindStickerEmoji;
    }

    function previewMessage(message, hiddenMessageIds) {
      if (!message) return 'رسالة غير متاحة';
      if (hiddenMessageIds?.has?.(message.id)) return 'رسالة مخفية لديك';
      if (message.deleted_at) return 'تم حذف هذه الرسالة';
      const sticker = preview(message.content);
      if (sticker) return sticker;
      return String(message.content || (message.attachment_path ? 'مرفق' : 'رسالة')).slice(0, 180);
    }

    function previewMessage(message, hiddenMessageIds) {
      if (!message) return 'رسالة غير متاحة';
      if (hiddenMessageIds?.has?.(message.id)) return 'رسالة مخفية لديك';
      if (message.deleted_at) return 'تم حذف هذه الرسالة';
      const stickerPreview = preview(message.content);
      if (stickerPreview) return stickerPreview;
      return String(message.content || (message.attachment_path ? 'مرفق' : 'رسالة')).slice(0, 180);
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
        node.textContent = isStickerToken(content) ? '[ملصق]' : String(content);
      }
      return node;
    }

    function preview(content) {
      const sticker = decodeSticker(content);
      if (sticker) return 'ملصق ' + sticker;
      return isStickerToken(content) ? '[ملصق]' : null;
    }

    return Object.freeze({
      stickers: STICKERS,
      encodeSticker,
      decodeSticker,
      sanitizeComposerValue,
      restoreComposerValue,
      sanitizeComposerInput,
      setComposerSticker,
      getComposerContent,
      clearComposerSticker,
      previewMessage,
      renderContent,
      preview
    });
  }

  root.BizmindMessageTextStickerRenderer = Object.freeze({ create });
})(typeof window !== 'undefined' ? window : globalThis);
