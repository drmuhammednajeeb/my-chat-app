(() => {
  'use strict';

  const IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
  const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

  function isSupportedImageFile(file) {
    return Boolean(file && IMAGE_TYPES.includes(file.type) && !(file.size > MAX_IMAGE_BYTES));
  }

  function extensionForPreparedImageType(type) {
    return type === 'image/png' ? 'png' : type === 'image/jpeg' ? 'jpg' : 'webp';
  }

  function canManageConversation(conversation, userId) {
    if (!conversation || !['group', 'channel'].includes(conversation.type) || !userId) return false;
    const member = (conversation.members || []).find(item => item.user_id === userId);
    return conversation.created_by === userId || ['owner', 'admin'].includes(member?.role);
  }

  window.BizmindConversationImagePolicy = Object.freeze({
    IMAGE_TYPES,
    MAX_IMAGE_BYTES,
    isSupportedImageFile,
    extensionForPreparedImageType,
    canManageConversation
  });
})();
