(function (root) {
  'use strict';

  function create(deps) {
    const state = deps?.state;
    const $ = deps?.$;
    const attachmentDraft = deps?.attachmentDraft;
    const userSettingsThemeController = deps?.userSettingsThemeController;
    const voiceMessagePlayer = deps?.voiceMessagePlayer;
    const realtimeService = deps?.realtimeService;
    const clearTimeoutFn = deps?.clearTimeout;
    const log = deps?.console || root.console;

    const requiredFunctions = [
      'getVoiceRecorder', 'getMessageReactions', 'getConversationDraftController',
      'stopMessagePolling', 'getUserDirectoryDataController', 'getCustomListsController',
      'getNotificationsController', 'getStatusWorkspace', 'stopPresence', 'renderNotificationBadge',
      'getNavigationHistoryController', 'getConversationNavigationController', 'getListPaneStateController'
    ];
    if (!state || typeof $ !== 'function' || !attachmentDraft?.clear
      || !userSettingsThemeController?.resetUserSettings || !voiceMessagePlayer?.stopAll
      || !realtimeService?.releaseUser || typeof clearTimeoutFn !== 'function'
      || requiredFunctions.some(name => typeof deps[name] !== 'function')) {
      throw new TypeError('SessionIdentityController requires explicit state, DOM, session and domain-reset dependencies');
    }

    function reset() {
      const previousUserId = state.user?.id || null;
      deps.getConversationDraftController()?.resetUser({
        currentValue: $('messageInput')?.value || '',
        shouldCapture: () => !state.editTarget
      });
      attachmentDraft.clear();
      voiceMessagePlayer.stopAll();
      const recorder = deps.getVoiceRecorder();
      if (recorder?.isActive?.()) recorder.cancel();
      deps.getMessageReactions()?.reset?.();
      deps.stopMessagePolling();
      deps.getUserDirectoryDataController()?.reset?.();
      deps.getCustomListsController()?.reset?.();
      deps.getNotificationsController()?.reset?.();
      deps.getStatusWorkspace()?.reset?.();
      deps.getNavigationHistoryController()?.destroy?.();
      deps.getConversationNavigationController()?.consumeSidebarReturnView?.();
      deps.getListPaneStateController()?.reset?.();
      state.sidebarView = 'chats';
      deps.stopPresence();
      if (previousUserId) {
        Promise.resolve(realtimeService.releaseUser(previousUserId))
          .catch(error => log?.warn?.('Session channel cleanup failed:', error?.message || error));
      }

      state.messageSendGeneration = (Number(state.messageSendGeneration) || 0) + 1;
      state.uploading = false;
      state.uploadingSendGeneration = 0;
      state.pendingMessageSends?.clear?.();
      state.conversationsLoadVersion = (Number(state.conversationsLoadVersion) || 0) + 1;
      state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1;
      state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1;
      // A superseded fetch must not serialize the next account's timeline behind its unresolved promise.
      state.messageLoadPromise = null;
      state.messageTimelineConversationId = null;
      state.messageTimelineCommitVersion = 0;
      state.messageTimelineRenderOwner = null;
      state.hiddenMessageRequestId = (Number(state.hiddenMessageRequestId) || 0) + 1;
      state.directoryRequestId = (Number(state.directoryRequestId) || 0) + 1;
      state.teamDashboardRequestId = (Number(state.teamDashboardRequestId) || 0) + 1;
      state.teamMembersRequestId = (Number(state.teamMembersRequestId) || 0) + 1;
      state.teamMutationRequestId = (Number(state.teamMutationRequestId) || 0) + 1;
      state.chatSearchRequest = (Number(state.chatSearchRequest) || 0) + 1;
      for (const key of ['chatSearchTimer', 'directorySearchTimer', 'typingTimer']) {
        if (state[key]) clearTimeoutFn(state[key]);
        state[key] = null;
      }

      state.conversations = [];
      state.conversationsLoading = false;
      state.memberReads = {};
      state.directConversationPromises?.clear?.();
      state.chatPrefs?.clear?.();
      state.pinnedConversationIds?.clear?.();
      state.activeChatPreference = null;
      state.active = null;
      state.messages = [];
      state.messageIds?.clear?.();
      state.renderingMessageIds?.clear?.();
      state.reactions?.clear?.();
      state.pinnedMessages?.clear?.();
      state.replyMessages?.clear?.();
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
      state.loadedHistoryIds?.clear?.();
      state.messageRenderPromises?.clear?.();
      state.receiptQueues?.clear?.();

      state.customLists = [];
      state.chatListItems?.clear?.();
      state.userConversationSettings?.clear?.();
      state.starredMessageIds?.clear?.();
      state.activeListId = null;
      state.selectedMessageIds?.clear?.();
      state.selectionMode = false;
      state.groupSettings = null;
      state.teamLoading = false;
      state.teamData = null;
      state.isTeamAdmin = false;
      state.teamSelectedGroupId = '';
      state.teamMembers = [];
      state.teamMembersLoading = false;
      state.teamMembersLoadedFor = '';

      state.notifications = [];
      state.notificationUnread = 0;
      state.notificationLoading = false;
      state.onlineUsers?.clear?.();
      state.directoryUsers = [];
      state.directoryLoading = false;
      state.directoryOffset = 0;
      state.directoryHasMore = false;

      state.workspaceClassifications?.clear?.();
      state.workspaceActiveLabelId = null;
      state.workspaceEditingNoteId = null;
      state.workspaceLabels = [];
      state.workspaceLabelItems?.clear?.();
      state.workspaceRules = [];
      state.privateReplyContexts?.clear?.();
      state.privateReplyPending = null;

      state.channel = null;
      state.typingChannel = null;
      state.personalChannel = null;
      state.profileChannel = null;
      state.notificationChannel = null;
      state.presenceChannel = null;
      state.sidebarReturnView = null;
      state.typingSent = 0;
      state.messagePollBusy = false;
      state.messagePollCursor = null;
      state.messagePollLastCheckedAt = null;
      state.messagePollOffset = 0;
      state.messagePollOffsetConversationId = null;
      state.profile = null;
      userSettingsThemeController.resetUserSettings();
      state.user = null;

      const clearNode = id => $(id)?.replaceChildren?.();
      ['conversationList', 'directoryList', 'messages', 'teamMembersList'].forEach(clearNode);
      const input = $('messageInput');
      if (input) { input.value = ''; input.disabled = true; }
      const send = $('sendBtn');
      if (send) send.disabled = true;
      const title = $('chatTitle');
      if (title) title.textContent = 'اختر محادثة';
      const subtitle = $('chatSub');
      if (subtitle) subtitle.textContent = 'اختر محادثة من القائمة لبدء التواصل';
      const avatar = $('chatAvatar');
      if (avatar) { avatar.replaceChildren(); avatar.className = 'avatar'; }
      const name = $('myName');
      if (name) name.textContent = '';
      const handle = $('myHandle');
      if (handle) handle.textContent = '';
      $('myAvatar')?.replaceChildren?.();
      $('notificationsPanel')?.classList.add('hidden');
      $('notificationBell')?.setAttribute('aria-expanded', 'false');
      deps.renderNotificationBadge();
      return true;
    }

    return Object.freeze({ reset });
  }

  root.BizmindSessionIdentityController = Object.freeze({ create });
})(window);
