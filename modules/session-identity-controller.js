(function (root) {
  'use strict';

  function create(deps) {
    const state = deps?.state;
    const timelineStore = deps?.timelineStore;
    const renderIndex = deps?.renderIndex;
    const replyParentCache = deps?.replyParentCache;
    const pinStore = deps?.pinStore;
    const historyIndex = deps?.historyIndex;
    const $ = deps?.$;
    const attachmentDraft = deps?.attachmentDraft;
    const userSettingsThemeController = deps?.userSettingsThemeController;
    const voiceMessagePlayer = deps?.voiceMessagePlayer;
    const realtimeService = deps?.realtimeService;
    const clearTimeoutFn = deps?.clearTimeout;
    const log = deps?.console || root.console;
    function safely(label, operation) {
      try { return operation(); }
      catch (error) {
        try { log?.warn?.('Session reset step failed (' + label + '):', error?.message || error); } catch (_) {}
        return undefined;
      }
    }

    const requiredFunctions = [
      'getVoiceRecorder', 'getMessageReactions', 'getConversationDraftController',
      'stopMessagePolling', 'getUserDirectoryDataController', 'getCustomListsController',
      'getNotificationsController', 'getStatusWorkspace', 'stopPresence', 'renderNotificationBadge',
      'getNavigationHistoryController', 'getConversationNavigationController', 'getListPaneStateController'
    ];
    if (!state || !timelineStore?.clear || typeof $ !== 'function' || !attachmentDraft?.clear
      || !userSettingsThemeController?.resetUserSettings || !voiceMessagePlayer?.stopAll
      || !realtimeService?.releaseUser || typeof clearTimeoutFn !== 'function'
      || requiredFunctions.some(name => typeof deps[name] !== 'function')) {
      throw new TypeError('SessionIdentityController requires explicit state, DOM, session and domain-reset dependencies');
    }

    function reset() {
      const previousUserId = state.user?.id || null;
      safely('conversation draft', () => deps.getConversationDraftController()?.resetUser({
        currentValue: $('messageInput')?.value || '',
        shouldCapture: () => !state.editTarget
      }));
      safely('attachment draft', () => attachmentDraft.clear());
      safely('voice playback', () => voiceMessagePlayer.stopAll());
      const recorder = safely('voice recorder lookup', () => deps.getVoiceRecorder());
      if (recorder?.isActive?.()) safely('voice recorder cancellation', () => recorder.cancel());
      safely('message reactions', () => deps.getMessageReactions()?.reset?.());
      safely('message polling', () => deps.stopMessagePolling());
      safely('user directory', () => deps.getUserDirectoryDataController()?.reset?.());
      safely('custom lists', () => deps.getCustomListsController()?.reset?.());
      safely('notifications', () => deps.getNotificationsController()?.reset?.());
      safely('status workspace', () => deps.getStatusWorkspace()?.reset?.());
      safely('navigation history', () => deps.getNavigationHistoryController()?.destroy?.());
      safely('conversation navigation', () => deps.getConversationNavigationController()?.reset?.());
      safely('list pane', () => deps.getListPaneStateController()?.reset?.());
      safely('team state', () => deps.getTeamStateController?.()?.reset?.());
      safely('group membership history', () => deps.getGroupMembershipHistoryController?.()?.reset?.());
      safely('group settings state', () => deps.getGroupSettingsStateController?.()?.reset?.());
      safely('group management modal', () => { $('groupManagementModal')?.classList.remove('open'); $('groupManagementModal')?.setAttribute('aria-hidden', 'true'); $('groupManagementBody')?.replaceChildren(); });
      safely('presence', () => deps.stopPresence());
      if (previousUserId) {
        safely('conversation realtime owner reset', () => {
          Promise.resolve(deps.getConversationRealtimeController?.()?.releaseConversation(previousUserId))
            .catch(error => safely('conversation realtime cleanup logging', () => log?.warn?.('Conversation channel cleanup failed:', error?.message || error)));
        });
        safely('realtime release', () => {
          Promise.resolve(realtimeService.releaseUser(previousUserId))
            .catch(error => safely('realtime release rejection logging', () => log?.warn?.('Session channel cleanup failed:', error?.message || error)));
        });
      }

      state.messageSendGeneration = (Number(state.messageSendGeneration) || 0) + 1;
      state.uploading = false;
      state.uploadingSendGeneration = 0;
      state.pendingMessageSends?.clear?.();
      state.conversationsLoadVersion = (Number(state.conversationsLoadVersion) || 0) + 1;
      state.workspaceDataGeneration = (Number(state.workspaceDataGeneration) || 0) + 1;
      state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1;
      // A superseded fetch must not serialize the next account's timeline behind its unresolved promise.
      state.messageLoadPromise = null;
      state.messageTimelineConversationId = null;
      state.messageTimelineCommitVersion = 0;
      state.messageTimelineRenderOwner = null;
      state.hiddenMessageRequestId = (Number(state.hiddenMessageRequestId) || 0) + 1;
      state.chatSearchRequest = (Number(state.chatSearchRequest) || 0) + 1;
      for (const key of ['chatSearchTimer', 'typingTimer']) {
        if (state[key]) safely('timer ' + key, () => clearTimeoutFn(state[key]));
        state[key] = null;
      }

      state.conversations = [];
      state.conversationsLoading = false;
      safely('conversation read state', () => deps.getConversationReadStateController?.()?.clear?.());
      state.directConversationPromises?.clear?.();
      state.chatPrefs?.clear?.();
      state.pinnedConversationIds?.clear?.();
      state.activeChatPreference = null;
      state.active = null;
      safely('message timeline', () => timelineStore.clear());
      if (renderIndex?.clear) renderIndex.clear(); else state.messageIds?.clear?.();
      state.renderingMessageIds?.clear?.();
      if (pinStore?.clear) pinStore.clear(); else state.pinnedMessages?.clear?.();
      if (replyParentCache?.clear) replyParentCache.clear(); else state.replyMessages?.clear?.();
      state.messageHardDeletedIds?.clear?.();
      state.hiddenMessageIds?.clear?.();
      state.hiddenMessageIdsReady = false;
      state.hasMoreMessages = false;
      state.loadingOlderMessages = false;
      state.loadingOlderRequestId = null;
      state.batchRenderingMessages = false;
      state.batchRenderingConversationId = null;
      state.replyTarget = null;
      state.editTarget = null;
      state.newMessageCount = 0;
      if (historyIndex?.clear) historyIndex.clear(); else state.loadedHistoryIds?.clear?.();
      state.messageRenderPromises?.clear?.();
      state.receiptQueues?.clear?.();

      state.customLists = [];
      state.chatListItems?.clear?.();
      state.userConversationSettings?.clear?.();
      state.starredMessageIds?.clear?.();
      state.selectedMessageIds?.clear?.();
      state.selectionMode = false;


      state.workspaceClassifications?.clear?.();
      state.workspaceEditingNoteId = null;
      state.workspaceLabels = [];
      state.workspaceLabelItems?.clear?.();
      state.workspaceRules = [];
      state.workspaceLoadVersion = (Number(state.workspaceLoadVersion) || 0) + 1;
      safely('conversation workspace UI', () => {
        $('conversationWorkspaceModal')?.classList?.remove?.('open');
        for (const id of ['workspaceNoteInput', 'workspaceAmount', 'workspaceFollowUp', 'workspaceResponsible', 'workspaceDocumentFile']) {
          const node = $(id);
          if (node) node.value = '';
        }
        const orderStatus = $('workspaceOrderStatus');
        if (orderStatus) orderStatus.value = 'none';
        const currency = $('workspaceCurrency');
        if (currency) currency.value = 'SAR';
        const visibility = $('workspaceDocumentVisibility');
        if (visibility) visibility.value = 'private';
        const saveButton = $('workspaceSaveNote');
        if (saveButton) saveButton.textContent = 'حفظ الملاحظة';
        for (const id of ['workspaceNotesList', 'workspaceDocumentsList', 'workspaceLabels']) $(id)?.replaceChildren?.();
        const title = $('workspaceTitle');
        if (title) title.textContent = 'مساحة المحادثة';
      });
      state.privateReplyContexts?.clear?.();
      state.privateReplyPending = null;

      state.channel = null;
      state.typingChannel = null;
      state.personalChannel = null;
      state.profileChannel = null;
      state.typingSent = 0;
      state.messagePollBusy = false;
      state.messagePollCursor = null;
      state.messagePollLastCheckedAt = null;
      state.messagePollOffset = 0;
      state.messagePollOffsetConversationId = null;
      state.profile = null;
      safely('user settings', () => userSettingsThemeController.resetUserSettings());
      state.userSettings = {};
      state.user = null;

      const clearNode = id => safely('DOM node ' + id, () => $(id)?.replaceChildren?.());
      ['conversationList', 'directoryList', 'messages', 'teamMembersList'].forEach(clearNode);
      safely('message input', () => { const input = $('messageInput'); if (input) { input.value = ''; input.disabled = true; } });
      safely('send button', () => { const send = $('sendBtn'); if (send) send.disabled = true; });
      safely('chat title', () => { const title = $('chatTitle'); if (title) title.textContent = 'اختر محادثة'; });
      safely('chat subtitle', () => { const subtitle = $('chatSub'); if (subtitle) subtitle.textContent = 'اختر محادثة من القائمة لبدء التواصل'; });
      safely('chat avatar', () => { const avatar = $('chatAvatar'); if (avatar) { avatar.replaceChildren(); avatar.className = 'avatar'; } });
      safely('profile name', () => { const name = $('myName'); if (name) name.textContent = ''; });
      safely('profile handle', () => { const handle = $('myHandle'); if (handle) handle.textContent = ''; });
      safely('profile avatar', () => $('myAvatar')?.replaceChildren?.());
      safely('notifications panel', () => $('notificationsPanel')?.classList.add('hidden'));
      safely('notification disclosure', () => $('notificationBell')?.setAttribute('aria-expanded', 'false'));
      safely('notification badge', () => deps.renderNotificationBadge());
      return true;
    }

    return Object.freeze({ reset });
  }

  root.BizmindSessionIdentityController = Object.freeze({ create });
})(window);
