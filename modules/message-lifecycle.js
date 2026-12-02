/* Message lifecycle policy and persistence. UI rendering stays in the application facade. */
(function (root) {
  "use strict";

  function create(dependencies) {
    const deps = dependencies || {};
    const state = deps.state || {};
    const supabaseClient = deps.supabaseClient;
    const now = typeof deps.now === "function" ? deps.now : Date.now;
    const warn = typeof deps.warn === "function" ? deps.warn : function () {};

    function canDeleteForMe(message) {
      if (!message || message.deleted_at) return false;
      const createdAt = Date.parse(message.created_at);
      return Number.isFinite(createdAt) && now() <= createdAt + 15 * 60 * 1000;
    }

    function canEdit(message) {
      if (!message || message.deleted_at || message.sender_id !== state.user?.id
        || !state.active || !["direct", "group"].includes(state.active.type)) return false;
      if (message.attachment_path || message.attachment_type) return false;
      const createdAt = Date.parse(message.created_at);
      return Number.isFinite(createdAt) && now() <= createdAt + 15 * 60 * 1000;
    }

    function canDeleteForEveryone(message) {
      return !!message && !message.deleted_at && message.sender_id === state.user?.id
        && canDeleteForMe(message);
    }

    function isCurrent(requestId, conversationId, userId) {
      return requestId === state.hiddenMessageRequestId
        && state.active?.id === conversationId
        && state.user?.id === userId;
    }

    async function loadHiddenMessageIds(conversationId) {
      const requestId = state.hiddenMessageRequestId = (state.hiddenMessageRequestId || 0) + 1;
      const userId = state.user?.id;
      state.hiddenMessageIdsReady = false;
      state.hiddenMessageIds = new Set();

      if (!userId || !conversationId) {
        if (!isCurrent(requestId, conversationId, userId)) return false;
        state.hiddenMessageIdsReady = true;
        return true;
      }

      const result = await supabaseClient.from("user_hidden_messages")
        .select("message_id")
        .eq("user_id", userId)
        .eq("conversation_id", conversationId);
      if (!isCurrent(requestId, conversationId, userId)) return false;
      if (result.error) {
        warn("Per-user hidden-message state could not be loaded:", result.error.message);
        return false;
      }
      state.hiddenMessageIds = new Set((result.data || []).map(row => row.message_id));
      state.hiddenMessageIdsReady = true;
      return true;
    }

    async function hideForMe(message) {
      if (!canDeleteForMe(message)) throw new Error("حذف الرسالة من حسابك متاح خلال أول 15 دقيقة من إرسالها");
      if (!message?.id || !message.conversation_id || !state.user?.id) return false;
      const result = await supabaseClient.from("user_hidden_messages").insert({
        user_id: state.user.id,
        conversation_id: message.conversation_id,
        message_id: message.id
      });
      if (result.error && result.error.code !== "23505") throw result.error;
      state.hiddenMessageIds ||= new Set();
      state.hiddenMessageIds.add(message.id);
      return true;
    }

    async function deleteForEveryone(message) {
      if (!canDeleteForEveryone(message)) {
        throw new Error("حذف الرسالة لدى الجميع متاح لصاحبها خلال أول 15 دقيقة فقط");
      }
      const result = await supabaseClient.rpc("delete_message_secure", { p_message_id: message.id });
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
