import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/session-identity-controller.js', import.meta.url), 'utf8');

function harness() {
  const calls = [];
  const elements = new Map();
  for (const id of [
    'messageInput', 'sendBtn', 'chatTitle', 'chatSub', 'chatAvatar',
    'myName', 'myHandle', 'myAvatar', 'notificationsPanel', 'notificationBell', 'groupManagementModal', 'groupManagementBody'
  ]) {
    elements.set(id, {
      value: 'stale draft',
      disabled: false,
      textContent: 'stale',
      className: 'stale',
      attributes: {},
      children: ['stale'],
      classList: { add(name) { calls.push(['classAdd', id, name]); }, remove(name) { calls.push(['classRemove', id, name]); } },
      replaceChildren(...children) { this.children = children; },
      setAttribute(name, value) { this.attributes[name] = value; }
    });
  }
  const $ = id => elements.get(id) || null;
  const state = {
    user: { id: 'account-A' }, profile: { id: 'profile-A' },
    conversations: [{ id: 'conversation-A' }], active: { id: 'conversation-A' },
    notifications: [{ id: 'notification-A' }], notificationUnread: 1,
    directoryUsers: [{ id: 'directory-A' }],
    messageSendGeneration: 2, conversationOpenVersion: 3, messageLoadVersion: 4,
    pendingMessageSends: new Map([['send-A', true]]),
    messageIds: new Set(['message-A']), hiddenMessageIds: new Set(['hidden-A']),
    chatPrefs: new Map([['conversation-A', {}]]),
    userConversationSettings: new Map([['conversation-A', {}]]),
    receiptQueues: new Map([['message-A', []]]),
    messagePollCursor: 'cursor-A', sidebarReturnView: 'team',
    notificationLoading: true, directoryLoading: true
  };
  const conversationReadStateController = { clear() { calls.push(['conversationReadState.clear']); } };
  const teamStateController = { dashboard: { groups: [] }, admin: true, members: [{ user_id: 'member-A' }], loading: true, loadedFor: 'group-A', requestId: 3, reset() { this.dashboard = null; this.admin = false; this.members = []; this.loading = false; this.loadedFor = ''; this.requestId++; calls.push(['team.reset']); } };
  const timelineStore = { clear() { calls.push(['timeline.clear']); } };
  const attachmentDraft = { clear() { calls.push(['attachment.clear']); } };
  const userSettingsThemeController = { resetUserSettings() { calls.push(['settings.reset']); } };
  const voiceMessagePlayer = { stopAll() { calls.push(['voice.stopAll']); } };
  const realtimeService = { releaseUser(id) { calls.push(['realtime.releaseUser', id]); return Promise.resolve(5); } };
  const conversationRealtimeController = { releaseConversation(id) { calls.push(['conversationRealtime.release', id]); return Promise.resolve(2); } };
  const controllerDeps = {
    state, timelineStore, $, attachmentDraft, userSettingsThemeController, voiceMessagePlayer,
    getTeamStateController: () => teamStateController,
    getConversationReadStateController: () => conversationReadStateController,
    getGroupMembershipHistoryController: () => ({ reset() { calls.push(['membershipHistory.reset']); } }),
    getGroupSettingsStateController: () => ({ reset() { calls.push(['groupSettings.reset']); } }),
    realtimeService, getConversationRealtimeController: () => conversationRealtimeController, clearTimeout() {},
    getVoiceRecorder: () => ({ isActive: () => false, cancel() { calls.push(['recorder.cancel']); } }),
    getMessageReactions: () => ({ reset() { calls.push(['reactions.reset']); } }),
    getConversationDraftController: () => ({ resetUser() { calls.push(['draft.reset']); } }),
    stopMessagePolling() { calls.push(['polling.stop']); },
    getUserDirectoryDataController: () => ({ reset() { calls.push(['directory.reset']); } }),
    getCustomListsController: () => ({ reset() { calls.push(['lists.reset']); } }),
    getNotificationsController: () => ({ reset() { calls.push(['notifications.reset']); } }),
    getStatusWorkspace: () => ({ reset() { calls.push(['workspace.reset']); } }),
    stopPresence() { calls.push(['presence.stop']); },
    renderNotificationBadge() { calls.push(['notificationBadge.render']); },
    getNavigationHistoryController: () => ({ destroy() { calls.push(['history.destroy']); } }),
    getConversationNavigationController: () => ({ consumeSidebarReturnView() { calls.push(['navigation.consumeReturn']); } }),
    getListPaneStateController: () => ({ reset() { calls.push(['listPane.reset']); } }),
    console
  };
  const sandbox = { window: {}, console, Promise, Map, Set, Number, String, Object };
  vm.runInNewContext(source, sandbox);
  return { controller: sandbox.window.BizmindSessionIdentityController.create(controllerDeps), state, calls, elements, teamStateController, conversationReadStateController };
}

test('session reset invalidates and clears account-scoped state before returning', () => {
  const h = harness();
  assert.equal(h.controller.reset(), true);

  assert.equal(h.state.user, null);
  assert.equal(h.state.profile, null);
  assert.equal(h.state.active, null);
  assert.equal(h.state.conversations.length, 0);
  assert.equal(h.state.notifications.length, 0);
  assert.equal(h.state.notificationUnread, 0);
  assert.equal(h.state.directoryUsers.length, 0);
  assert.equal(h.teamStateController.members.length, 0);
  assert.equal(h.teamStateController.loading, false);
  assert.equal(h.teamStateController.loadedFor, '');
  assert.equal(h.teamStateController.dashboard, null);
  assert.equal(h.teamStateController.admin, false);
  assert.ok(h.calls.some(call => call[0] === 'team.reset'));
  assert.ok(h.calls.some(call => call[0] === 'membershipHistory.reset'));
  assert.ok(h.calls.some(call => call[0] === 'groupSettings.reset'));
  assert.ok(h.calls.some(call => call[0] === 'conversationReadState.clear'));
  assert.ok(h.calls.some(call => call[0] === 'classRemove' && call[1] === 'groupManagementModal' && call[2] === 'open'));
  assert.equal(h.elements.get('groupManagementModal').attributes['aria-hidden'], 'true');
  assert.deepEqual(h.elements.get('groupManagementBody').children, []);
  assert.equal(h.state.notificationLoading, false);
  assert.equal(h.state.directoryLoading, false);
  assert.equal(h.state.messagePollCursor, null);
  assert.equal(h.state.sidebarReturnView, null);
  assert.equal(h.state.messageSendGeneration, 3);
  assert.equal(h.state.conversationOpenVersion, 4);
  assert.equal(h.state.messageLoadVersion, 5);
  assert.equal(h.state.messageLoadPromise, null);
  assert.equal(h.state.messageIds.size, 0);
  assert.equal(h.state.hiddenMessageIds.size, 0);
  assert.equal(h.state.pendingMessageSends.size, 0);
  assert.equal(h.state.chatPrefs.size, 0);
  assert.equal(h.state.userConversationSettings.size, 0);
  assert.equal(h.state.receiptQueues.size, 0);
  assert.ok(h.calls.some(call => call[0] === 'timeline.clear'));
  assert.ok(h.calls.some(call => call[0] === 'conversationRealtime.release' && call[1] === 'account-A'));
  assert.ok(h.calls.some(call => call[0] === 'realtime.releaseUser' && call[1] === 'account-A'));
});

test('session reset clears sensitive composer and notification UI surfaces', () => {
  const h = harness();
  h.controller.reset();

  assert.equal(h.elements.get('messageInput').value, '');
  assert.equal(h.elements.get('messageInput').disabled, true);
  assert.equal(h.elements.get('sendBtn').disabled, true);
  assert.equal(h.elements.get('chatTitle').textContent, 'اختر محادثة');
  assert.deepEqual(h.elements.get('chatAvatar').children, []);
  assert.deepEqual(h.elements.get('myAvatar').children, []);
  assert.ok(h.calls.some(call => call[0] === 'notifications.reset'));
  assert.ok(h.calls.some(call => call[0] === 'history.destroy'));
  assert.ok(h.calls.some(call => call[0] === 'listPane.reset'));
});
