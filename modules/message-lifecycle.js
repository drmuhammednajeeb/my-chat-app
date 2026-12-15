/* Message lifecycle policy and persistence. UI rendering stays in the application facade. */
(function (root) {
  "use strict";

  function create(dependencies) {
    const deps = dependencies || {};
    const state = deps.state || {};
    const hasRepositoryClient = typeof deps.supabaseClient?.from === "function" || typeof deps.supabaseClient?.rpc === "function";
    const repository = deps.repository || (hasRepositoryClient ? root.BizmindChatMessageRepository?.create({ supabaseClient: deps.supabaseClient }) : null);

    const now = typeof deps.now === "function" ? deps.now : Date.now;
    const warn = typeof deps.warn === "function" ? deps.warn : function () {};

    function canDeleteForMe(message) {
      if (!message || message.deleted_at) return false;
      return Number.isFinite(Date.parse(message.created_at));
    }

    function canEdit(message) {
      if (!message || message.deleted_at || message.sender_id !== state.user?.id
        || !state.active || !["direct", "group"].includes(state.active.type)) return false;
      if (message.attachment_path || message.attachment_type) return false;
      const createdAt = Date.parse(message.created_at);
      return Number.isFinite(createdAt) && now() <= createdAt + 15 * 60 * 1000;
    }

    function canDeleteForEveryone(message) {
      if (!message || message.deleted_at || message.sender_id !== state.user?.id) return false;
      const createdAt = Date.parse(message.created_at);
      return Number.isFinite(createdAt) && now() <= createdAt + 15 * 60 * 1000;
    }

    const getAuthLifecycleVersion = typeof deps.getAuthLifecycleVersion === "function"
      ? deps.getAuthLifecycleVersion : () => 0;

    function captureIdentity() {
      return { userId: state.user?.id || null, authLifecycleVersion: getAuthLifecycleVersion() };
    }

    function isCurrentIdentity(conversationId, identity) {
      return state.active?.id === conversationId
        && state.user?.id === identity.userId
        && getAuthLifecycleVersion() === identity.authLifecycleVersion;
    }

    function isCurrent(requestId, conversationId, identity) {
      return requestId === state.hiddenMessageRequestId
        && isCurrentIdentity(conversationId, identity);
    }

    async function loadHiddenMessageIds(conversationId) {
      const requestId = state.hiddenMessageRequestId = (state.hiddenMessageRequestId || 0) + 1;
      const identity = captureIdentity();
      const userId = identity.userId;
      state.hiddenMessageIdsReady = false;
      state.hiddenMessageIds = new Set();

      if (!userId || !conversationId) {
        if (!isCurrent(requestId, conversationId, identity)) return false;
        state.hiddenMessageIdsReady = true;
        return true;
      }

      const result = await repository.loadHiddenMessageIds({ userId, conversationId });
      if (!isCurrent(requestId, conversationId, identity)) return false;
      if (result.error) {
        warn("Per-user hidden-message state could not be loaded:", result.error.message);
        return false;
      }
      state.hiddenMessageIds = new Set((result.data || []).map(row => row.message_id));
      state.hiddenMessageIdsReady = true;
      return true;
    }

    async function hideForMe(message) {
      if (!canDeleteForMe(message)) throw new Error("لا يمكن إخفاء رسالة غير متاحة");
      const identity = captureIdentity();
      const userId = identity.userId;
      const conversationId = message?.conversation_id;
      if (!message?.id || !conversationId || !userId || state.active?.id !== conversationId) return false;
      const result = await repository.hideMessageForUser({
        userId,
        conversationId,
        messageId: message.id
      });
      if (!isCurrentIdentity(conversationId, identity)) return false;
      if (result.error && result.error.code !== "23505") throw result.error;
      state.hiddenMessageIds ||= new Set();
      state.hiddenMessageIds.add(message.id);
      return true;
    }

    async function deleteForEveryone(message) {
      if (!canDeleteForEveryone(message)) {
        throw new Error("حذف الرسالة لدى الجميع متاح لصاحبها خلال أول 15 دقيقة فقط");
      }
      const identity = captureIdentity();
      const userId = identity.userId;
      const conversationId = message?.conversation_id;
      if (!message?.id || !userId || !conversationId || state.active?.id !== conversationId) return false;

      const result = await repository.deleteMessageForEveryone(message.id);
      if (!isCurrentIdentity(conversationId, identity)) return false;
      if (result.error) throw result.error;
      const deleted = Array.isArray(result.data) ? result.data[0] : result.data;
      if (!deleted?.id) throw new Error("لم يتم تأكيد حذف الرسالة من الخادم");
      return deleted;
    }

    return Object.freeze({
      canEdit,
      canDeleteForMe,
      canDeleteForEveryone,
      loadHiddenMessageIds,
      hideForMe,
      deleteForEveryone
    });
  }

  root.BizmindMessageLifecycle = Object.freeze({ create });
})(typeof window !== "undefined" ? window : globalThis);
