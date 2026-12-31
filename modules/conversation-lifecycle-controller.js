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
    const toast = deps?.toast || root.BizmindToast || (() => {});
    const logger = deps?.console || root.console || { error() {} };
    const openPromises = new Map();

    if (!state || typeof performOpen !== 'function' || typeof performClose !== 'function') {
      throw new TypeError('ConversationLifecycleController requires state and open/close operations');
    }

    function isCurrent(token, conversationId, userId) {
      return state.conversationOpenVersion === token
        && state.active?.id === conversationId
        && state.user?.id === userId;
    }

    // Tombstones are needed only for the active conversation: every navigation
    // advances the open generation, fencing pending work from the conversation
    // being left. Keep the destination's set, and evict all inactive sets.
    function retainActiveConversationTombstones(conversationId) {
      const tombstones = state.messageHardDeletedIds;
      if (!tombstones || typeof tombstones.keys !== 'function' || typeof tombstones.delete !== 'function') return 0;
      for (const id of tombstones.keys()) {
        if (id !== conversationId) tombstones.delete(id);
      }
      return tombstones.size;
    }

    function openConversation(conversation) {
      if (!conversation?.id || !state.user?.id) return Promise.resolve(false);
      const existingOpen = openPromises.get(conversation.id);
      if (existingOpen && state.active?.id === conversation.id) return existingOpen;
      // Selecting the already-rendered active conversation is not a new open.
      // Keep its timeline, realtime channel and composer intact instead of replaying
      // the loading lifecycle and issuing another full history request.
      if (state.active?.id === conversation.id
        && state.messageTimelineConversationId === conversation.id
        && Number(state.messageTimelineCommitVersion) > 0
        && state.isLoadingMessages !== true) return Promise.resolve(true);
      const userId = state.user.id;
      const openToken = state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      retainActiveConversationTombstones(conversation.id);
      state.active = conversation;
      try { deps.onOpenStart?.(conversation); } catch (error) { logger.error('Navigation history open hook failed:', error); }
      const lifecycle = Object.freeze({
        openToken,
        isCurrentOpen: () => isCurrent(openToken, conversation.id, userId)
      });
      let operation;
      try {
        operation = Promise.resolve(performOpen(conversation, lifecycle)).then(() => {
          const current = lifecycle.isCurrentOpen();
          if (current && typeof deps.afterOpen === 'function') deps.afterOpen(conversation);
          return current;
        });
      } catch (error) {
        operation = Promise.reject(error);
      }
      openPromises.set(conversation.id, operation);
      return operation.finally(() => {
        if (openPromises.get(conversation.id) === operation) openPromises.delete(conversation.id);
      });
    }

    function resetActiveConversation() {
      state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1;
      state.messageHardDeletedIds?.clear?.();
      state.active = null;
      state.activeChatPreference = null;
      return true;
    }

    function closeActiveConversation(options = {}) {
      if (!state.active) return false;
      if (typeof deps.canClose === 'function' && !deps.canClose()) return false;
      // Invalidate every pending open and message-load continuation before clearing UI state.
      state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1;
      const closed = performClose() !== false;
      if (closed) state.messageHardDeletedIds?.clear?.();
      if (closed && options.recordHistory !== false) {
        try { deps.onClose?.(); } catch (error) { logger.error('Navigation history close hook failed:', error); }
      }
      return closed;
    }

    async function openDirectConversation(profile, button) {
      if (!state.user || !profile?.id || profile.id === state.user.id) return false;
      if (button?.disabled) return false;
      if (button) { button.disabled = true; button.textContent = 'جارٍ الفتح…'; }
      const userId = state.user.id;
      const pending = state.directConversationPromises.get(profile.id);
      if (pending) {
        try {
          const conversation = await pending;
          if (state.user?.id !== userId) return false;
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
          if (state.user?.id !== userId) throw new Error('تغير الحساب أثناء تجهيز المحادثة. أعد المحاولة.');
          if (!refreshed) throw new Error('تعذر التحقق من المحادثات الحالية. حاول مجدداً قبل إنشاء محادثة جديدة.');
          existing = findDirectConversation(profile.id);
        }
        if (existing) return existing;
        if (state.user?.id !== userId) throw new Error('تغير الحساب أثناء تجهيز المحادثة. أعد المحاولة.');
        const { data: conversationId, error: rpcError } = await supabaseClient.rpc(
          'get_or_create_direct_conversation',
          { p_other_user_id: profile.id }
        );
        if (rpcError) throw rpcError;
        if (state.user?.id !== userId) throw new Error('تغير الحساب أثناء تجهيز المحادثة. أعد المحاولة.');
        const refreshed = await loadConversations();
        if (state.user?.id !== userId) throw new Error('تغير الحساب أثناء تجهيز المحادثة. أعد المحاولة.');
        if (!refreshed) throw new Error('تم تجهيز المحادثة، لكن تعذر تحديث القائمة. أعد المحاولة.');
        const conversation = state.conversations.find(item => item.id === conversationId)
          || findDirectConversation(profile.id);
        if (!conversation) throw new Error('لم تظهر المحادثة في قائمتك. تحقق من صلاحيات قراءة أعضاء المحادثات.');
        return conversation;
      })();

      state.directConversationPromises.set(profile.id, task);
      try {
        const conversation = await task;
        if (state.user?.id !== userId) return false;
        const opened = await openConversation(conversation);
        if (opened) toast('تم فتح المحادثة الخاصة');
        return opened;
      } catch (error) {
        root.BizmindDiagnostics?.capture?.(error, { category: "navigation", operation: "open-direct-conversation", sourceFile: "modules/conversation-lifecycle-controller.js", sourceFunction: "openDirectConversation" });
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
      toast: root.BizmindToast,
      console: root.console,
      onClose: () => {
        window.BizmindNavigationHistoryController?.record({ view: state.sidebarView || 'chats', conversationId: null, sidebarOpen: !$('sidebar')?.classList.contains('closed') });
        window.updateNavigationBackButton?.();
      },
      onOpenStart: conversation => {
        window.BizmindNavigationHistoryController?.record({ view: state.sidebarView || 'chats', conversationId: conversation.id, sidebarOpen: false });
        window.updateNavigationBackButton?.();
      },
      afterOpen: () => { applyGroupComposerOnOpen(); updateConversationMenu(); window.updateNavigationBackButton?.(); },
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
