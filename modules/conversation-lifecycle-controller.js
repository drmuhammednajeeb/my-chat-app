/* Conversation lifecycle orchestration: active selection, generation fencing, direct-chat creation and close invalidation. */
(function (root) {
  'use strict';

  function create(deps) {
    const state = deps?.state;
    const performOpen = deps?.performOpenConversation;
    const performClose = deps?.performCloseActiveConversation;
    const findDirectConversation = deps?.findDirectConversation;
    const loadConversations = deps?.loadConversations;
    const supabaseClient = deps?.supabaseClient;
    const toast = deps?.toast || (() => {});
    const logger = deps?.console || root.console || { error() {} };

    if (!state || typeof performOpen !== 'function' || typeof performClose !== 'function') {
      throw new TypeError('ConversationLifecycleController requires state and open/close operations');
    }

    function isCurrent(token, conversationId, userId) {
      return state.conversationOpenVersion === token
        && state.active?.id === conversationId
        && state.user?.id === userId;
    }

    function openConversation(conversation) {
      if (!conversation?.id || !state.user?.id) return Promise.resolve(false);
      const userId = state.user.id;
      const openToken = state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      state.active = conversation;
      const lifecycle = Object.freeze({
        openToken,
        isCurrentOpen: () => isCurrent(openToken, conversation.id, userId)
      });
      try {
        return Promise.resolve(performOpen(conversation, lifecycle))
          .then(() => {
          const current = lifecycle.isCurrentOpen();
          if (current && typeof deps.afterOpen === 'function') deps.afterOpen(conversation);
          return current;
        });
      } catch (error) {
        return Promise.reject(error);
      }
    }

    function resetActiveConversation() {
      state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1;
      state.active = null;
      state.activeChatPreference = null;
      return true;
    }

    function closeActiveConversation() {
      if (!state.active) return false;
      if (typeof deps.canClose === 'function' && !deps.canClose()) return false;
      // Invalidate every pending open and message-load continuation before clearing UI state.
      state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1;
      return performClose() !== false;
    }

    async function openDirectConversation(profile, button) {
      if (!state.user || !profile?.id || profile.id === state.user.id) return false;
      if (button?.disabled) return false;
      if (button) { button.disabled = true; button.textContent = 'جارٍ الفتح…'; }
      const pending = state.directConversationPromises.get(profile.id);
      if (pending) {
        try {
          const conversation = await pending;
          if (conversation) return await openConversation(conversation);
        } catch (error) {
          logger.error('Direct conversation failed:', error);
          toast(error?.message || 'تعذر فتح المحادثة الخاصة');
        } finally {
          if (button) { button.disabled = false; button.textContent = 'مراسلة'; }
        }
        return false;
      }

      const task = (async () => {
        let existing = findDirectConversation(profile.id);
        if (!existing) {
          const refreshed = await loadConversations();
          if (!refreshed) throw new Error('تعذر التحقق من المحادثات الحالية. حاول مجدداً قبل إنشاء محادثة جديدة.');
          existing = findDirectConversation(profile.id);
        }
        if (existing) return existing;
        const { data: conversationId, error: rpcError } = await supabaseClient.rpc(
          'get_or_create_direct_conversation',
          { p_other_user_id: profile.id }
        );
        if (rpcError) throw rpcError;
        const refreshed = await loadConversations();
        if (!refreshed) throw new Error('تم تجهيز المحادثة، لكن تعذر تحديث القائمة. أعد المحاولة.');
        const conversation = state.conversations.find(item => item.id === conversationId)
          || findDirectConversation(profile.id);
        if (!conversation) throw new Error('لم تظهر المحادثة في قائمتك. تحقق من صلاحيات قراءة أعضاء المحادثات.');
        return conversation;
      })();

      state.directConversationPromises.set(profile.id, task);
      try {
        const conversation = await task;
        const opened = await openConversation(conversation);
        if (opened) toast('تم فتح المحادثة الخاصة');
        return opened;
      } catch (error) {
        logger.error('Direct conversation failed:', error);
        toast(error?.message || 'تعذر بدء المحادثة. تحقق من صلاحيات إنشاء المحادثات وإضافة الأعضاء.');
        return false;
      } finally {
        if (state.directConversationPromises.get(profile.id) === task) {
          state.directConversationPromises.delete(profile.id);
        }
        if (button) { button.disabled = false; button.textContent = 'مراسلة'; }
      }
    }

    return Object.freeze({ openConversation, openDirectConversation, closeActiveConversation, resetActiveConversation, isCurrent });
  }

  root.BizmindConversationLifecycle = Object.freeze({ create });
  if (root.document && typeof state !== 'undefined'
      && typeof performOpenConversation === 'function'
      && typeof performCloseActiveConversation === 'function') {
    const controller = create({
      state,
      performOpenConversation,
      performCloseActiveConversation,
      findDirectConversation,
      loadConversations,
      supabaseClient,
      toast,
      console: root.console,
      afterOpen: () => { applyGroupComposerOnOpen(); updateConversationMenu(); },
      canClose: () => {
        if (!voiceRecorder.isActive()) return true;
        toast('أرسل التسجيل أو ألغِه قبل إغلاق الدردشة');
        return false;
      }
    });
    root.BizmindConversationLifecycleController = controller;
    root.openConversation = controller.openConversation;
    root.openDirectConversation = controller.openDirectConversation;
    root.closeActiveConversation = controller.closeActiveConversation;
  }
})(typeof window !== 'undefined' ? window : globalThis);
