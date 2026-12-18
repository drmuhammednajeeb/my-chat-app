import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../modules/user-settings-theme-controller.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const templateHtml = await readFile(new URL("../index.template.html", import.meta.url), "utf8");
const sessionIdentitySource = await readFile(new URL("../modules/session-identity-controller.js", import.meta.url), "utf8");
const timelineStoreSource = await readFile(new URL("../modules/message-timeline-store.js", import.meta.url), "utf8");
const renderIndexSource = await readFile(new URL("../modules/message-render-index.js", import.meta.url), "utf8");
const conversationReadStateSource = await readFile(new URL("../modules/conversation-read-state.js", import.meta.url), "utf8");
const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
const contracts = JSON.parse(await readFile(new URL("../docs/module-dependency-contracts.json", import.meta.url), "utf8"));
const inventory = JSON.parse(await readFile(new URL("../docs/architecture-safety-module-inventory.json", import.meta.url), "utf8"));

function setup({ theme = "light", userId = "u1", settingsResult, rpcResult } = {}) {
  const listeners = new Map();
  const mediaListeners = new Map();
  const classes = new Set();
  const attributes = {};
  const button = {
    innerHTML: "",
    title: "",
    addEventListener(type, fn) { listeners.set("button:" + type, fn); },
    removeEventListener(type, fn) { if (listeners.get("button:" + type) === fn) listeners.delete("button:" + type); },
    setAttribute(name, value) { attributes[name] = value; }
  };
  const rootElement = {
    dataset: { theme },
    style: {},
    classList: {
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); }
    }
  };
  const document = { documentElement: rootElement };
  const mediaQuery = {
    matches: false,
    addEventListener(type, fn) { mediaListeners.set(type, fn); },
    removeEventListener(type, fn) { if (mediaListeners.get(type) === fn) mediaListeners.delete(type); }
  };
  const window = {
    __BIZMIND_THEME_PREFERENCE__: "system",
    localStorage: {
      values: new Map(),
      setItem(key, value) { this.values.set(key, value); },
      removeItem(key) { this.values.delete(key); }
    },
    matchMedia() { return mediaQuery; },
    addEventListener(type, fn) { listeners.set("window:" + type, fn); },
    removeEventListener(type, fn) { if (listeners.get("window:" + type) === fn) listeners.delete("window:" + type); }
  };
  const calls = [];
  let queryUserId = userId;
  const supabaseClient = {
    from(table) {
      calls.push(["from", table]);
      return {
        select(columns) { calls.push(["select", columns]); return this; },
        eq(column, value) { calls.push(["eq", column, value]); return this; },
        maybeSingle() { calls.push(["maybeSingle"]); return Promise.resolve(settingsResult || { data: { settings: { theme: "dark", language: "ar" } }, error: null }); }
      };
    },
    rpc(name, args) {
      calls.push(["rpc", name, args]);
      return Promise.resolve(rpcResult || { data: { theme: args.p_patch.theme, language: "ar" }, error: null });
    }
  };
  const state = { user: { id: userId }, userSettings: {} };
  const context = vm.createContext({ window, console, TypeError });
  vm.runInContext(source, context);
  const api = context.window.BizmindUserSettingsThemeController.create({
    state, supabaseClient, document, window, $: id => id === "appThemeToggle" ? button : null, toast: message => calls.push(["toast", message])
  });
  return { api, state, window, document, button, listeners, mediaListeners, mediaQuery, classes, attributes, calls };
}

test("factory requires explicit injected dependencies and exports a narrow controller", () => {
  const context = vm.createContext({ window: {}, console, TypeError });
  vm.runInContext(source, context);
  assert.throws(() => context.window.BizmindUserSettingsThemeController.create({}), /requires state, supabaseClient, document and \$/);
  const { api } = setup();
  assert.deepEqual(Object.keys(api).sort(), ["applyAppTheme", "dispose", "initialize", "loadUserSettings", "resetUserSettings", "saveUserSetting", "toggleAppTheme"].sort());
});

test("resetUserSettings clears only the account-scoped settings object", () => {
  const x = setup();
  x.state.userSettings = { theme: "dark", language: "ar", privateFlag: true };
  assert.equal(x.api.resetUserSettings(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(x.state.userSettings)), {});
});

test("initialization applies system theme and registers listeners exactly once", () => {
  const x = setup();
  assert.equal(x.api.initialize(), true);
  assert.equal(x.api.initialize(), false);
  assert.equal(x.document.documentElement.dataset.theme, "light");
  assert.ok(x.classes.has("light"));
  assert.equal(x.listeners.size, 2);
  assert.equal(x.mediaListeners.size, 1);
  assert.equal(x.button.title, "التبديل إلى الوضع المظلم");
  assert.equal(x.attributes["aria-pressed"], "false");
});

test("account settings load only applies to the same authenticated user", async () => {
  const x = setup();
  x.api.initialize();
  assert.equal(await x.api.loadUserSettings(), true);
  assert.deepEqual(JSON.parse(JSON.stringify(x.state.userSettings)), { theme: "dark", language: "ar" });
  assert.equal(x.document.documentElement.dataset.theme, "dark");

  const stale = setup();
  stale.state.user.id = "u2";
  stale.supabaseClient = null;
  const context = vm.createContext({ window: stale.window, console, TypeError });
  vm.runInContext(source, context);
  let resolveQuery;
  const client = { from() { return { select() { return this; }, eq() { return this; }, maybeSingle() { return new Promise(resolve => { resolveQuery = resolve; }); } }; } };
  const api = context.window.BizmindUserSettingsThemeController.create({ state: stale.state, supabaseClient: client, document: stale.document, window: stale.window, $: () => stale.button });
  const pending = api.loadUserSettings();
  stale.state.user.id = "other-user";
  resolveQuery({ data: { settings: { theme: "light" } }, error: null });
  assert.equal(await pending, false);
  assert.deepEqual(JSON.parse(JSON.stringify(stale.state.userSettings)), {});
});

test("setting writes use the patch RPC and update the active user settings", async () => {
  const x = setup();
  assert.equal(await x.api.saveUserSetting("theme", "dark"), true);
  assert.deepEqual(JSON.parse(JSON.stringify(x.calls.find(call => call[0] === "rpc"))), ["rpc", "patch_my_user_settings", { p_patch: { theme: "dark" } }]);
  assert.deepEqual(JSON.parse(JSON.stringify(x.state.userSettings)), { theme: "dark", language: "ar" });
});

test("system preference and cross-tab storage changes update the theme", () => {
  const x = setup();
  x.api.initialize();
  x.mediaQuery.matches = true;
  x.mediaListeners.get("change")();
  assert.equal(x.document.documentElement.dataset.theme, "dark");
  x.listeners.get("window:storage")({ key: "bizmindmakers-chat-theme", newValue: "light" });
  assert.equal(x.document.documentElement.dataset.theme, "light");
  x.listeners.get("window:storage")({ key: "unrelated-key", newValue: "dark" });
  assert.equal(x.document.documentElement.dataset.theme, "light");
  x.listeners.get("window:storage")({ key: "bizmindmakers-chat-theme", newValue: null });
  x.mediaQuery.matches = false;
  x.mediaListeners.get("change")();
  assert.equal(x.document.documentElement.dataset.theme, "light");
});

test("failed account reads are contained and stale account writes do not mutate new-user state", async () => {
  const failed = setup({ settingsResult: { data: null, error: { message: "offline" } } });
  assert.equal(await failed.api.loadUserSettings(), false);
  assert.deepEqual(JSON.parse(JSON.stringify(failed.state.userSettings)), {});

  const x = setup();
  let resolveRpc;
  const client = { rpc() { return new Promise(resolve => { resolveRpc = resolve; }); } };
  const context = vm.createContext({ window: x.window, console, TypeError });
  vm.runInContext(source, context);
  const api = context.window.BizmindUserSettingsThemeController.create({
    state: x.state, supabaseClient: client, document: x.document, window: x.window, $: () => x.button
  });
  const pending = api.saveUserSetting("theme", "dark");
  x.state.user.id = "u2";
  resolveRpc({ data: { theme: "dark" }, error: null });
  assert.equal(await pending, false);
  assert.deepEqual(JSON.parse(JSON.stringify(x.state.userSettings)), {});
});

test("account write errors are propagated to the caller", async () => {
  const x = setup({ rpcResult: { data: null, error: { message: "denied" } } });
  await assert.rejects(() => x.api.saveUserSetting("theme", "dark"), error => error?.message === "denied");
});

test("theme toggle persists locally, syncs remotely, and dispose removes all listeners", async () => {
  const x = setup();
  x.api.initialize();
  x.api.toggleAppTheme();
  assert.equal(x.document.documentElement.dataset.theme, "dark");
  assert.equal(x.window.localStorage.values.get("bizmindmakers-chat-theme"), "dark");
  await Promise.resolve();
  assert.ok(x.calls.some(call => call[0] === "rpc" && call[1] === "patch_my_user_settings"));
  assert.equal(x.api.dispose(), true);
  assert.equal(x.api.dispose(), false);
  assert.equal(x.listeners.size, 0);
  assert.equal(x.mediaListeners.size, 0);
});

test("index, dependency registry, inventory and service-worker cache include Wave 12 module", () => {
  assert.match(html, /<script src="\.\/modules\/user-settings-theme-controller\.js"><\/script>/);
  assert.match(html, /BizmindUserSettingsThemeController\.create\(/);
  assert.match(html, /userSettingsThemeController\.loadUserSettings\(\)/);
  assert.doesNotMatch(html, /function (?:applyAppTheme|loadUserSettings|saveUserSetting|toggleAppTheme)\s*\(/);
  assert.equal(contracts.modules.filter(item => item.path === "modules/user-settings-theme-controller.js").length, 1);
  const item = contracts.modules.find(entry => entry.path === "modules/user-settings-theme-controller.js");
  assert.equal(item.dependencyMode, "injected");
  for (const dependency of ["deps.state", "deps.supabaseClient", "deps.document", "deps.window", "deps.$", "deps.toast"]) {
    assert.ok(item.dependsOn.includes(dependency), "missing declared dependency " + dependency);
  }
  assert.ok(inventory.modules.includes("user-settings-theme-controller.js"));
  assert.match(worker, /CACHE_VERSION = "v115"/);
  assert.match(worker, /\.\/modules\/user-settings-theme-controller\.js/);
  assert.match(worker, /\.\/modules\/session-identity-controller\.js/);
});

test("shared identity reset clears account data and sensitive UI before the next account is revealed", () => {
  const start = html.indexOf("function resetSessionIdentityState()");
  const end = html.indexOf("async function enterApp(user)", start);
  const templateStart = templateHtml.indexOf("function resetSessionIdentityState()");
  const templateEnd = templateHtml.indexOf("async function enterApp(user)", templateStart);
  assert.notEqual(start, -1, "session identity reset helper must exist in assembled source");
  assert.notEqual(end, -1, "session identity reset helper must end before enterApp");
  assert.equal(html.slice(start, end), templateHtml.slice(templateStart, templateEnd),
    "assembled and template reset implementations must remain identical");

  const state = {
    user: { id: "account-A" },
    profile: { id: "account-A", display_name: "Private profile" },
    userSettings: { theme: "dark", language: "ar" },
    messageSendGeneration: 0, uploading: true, uploadingSendGeneration: 1,
    pendingMessageSends: new Map([["pending", {}]]),
    conversationsLoadVersion: 0, conversationOpenVersion: 0, messageLoadVersion: 0,
    hiddenMessageRequestId: 0, teamDashboardRequestId: 0,
    teamMutationRequestId: 0, chatSearchRequest: 0,
    conversations: [{ id: "private-conversation-A" }], conversationsLoading: true,
    chatPrefs: new Map([["private-conversation-A", {}]]),
    pinnedConversationIds: new Set(["private-conversation-A"]), activeChatPreference: { cleared_before: "private" },
    active: { id: "private-conversation-A" }, messages: [{ id: "private-message-A" }],
    messageIds: new Set(["private-message-A"]), renderingMessageIds: new Set(["private-message-A"]),
    reactions: new Map([["private-message-A", []]]), pinnedMessages: new Map([["private-message-A", {}]]),
    replyMessages: new Map([["private-message-A", {}]]), hiddenMessageIds: new Set(["private-message-A"]),
    hiddenMessageIdsReady: true, hasMoreMessages: true, loadingOlderMessages: true,
    messagePollCursor: { conversationId: "private-conversation-A", id: "private-message-A" },
    messagePollLastCheckedAt: "2026-12-14T12:00:00.000Z", messagePollOffset: 200,
    messagePollOffsetConversationId: "private-conversation-A",
    messageLoadPromise: new Promise(() => {}),
    messageTimelineConversationId: "private-conversation-A",
    messageTimelineCommitVersion: 41, messageTimelineRenderOwner: 42,
    loadingOlderRequestId: "old-request", batchRenderingMessages: true,
    batchRenderingConversationId: "private-conversation-A", replyTarget: { id: "private-message-A" },
    editTarget: { id: "private-message-A" }, newMessageCount: 3,
    customLists: [{ id: "private-list-A" }], chatListItems: new Map([["private-conversation-A", new Set(["private-list-A"])]]),
    userConversationSettings: new Map([["private-conversation-A", {}]]), starredMessageIds: new Set(["private-message-A"]),
    activeListId: "private-list-A", selectedMessageIds: new Set(["private-message-A"]), selectionMode: true,
    groupSettings: { private: true }, teamLoading: true,
    onlineUsers: new Set(["account-A"]),
    workspaceClassifications: new Map([["private-conversation-A", "work"]]),
    workspaceActiveLabelId: "private-label-A", workspaceEditingNoteId: "private-note-A",
    workspaceLabels: [{ id: "private-label-A" }], workspaceLabelItems: new Map([["private-conversation-A", []]]),
    workspaceRules: [{ id: "private-rule-A" }], privateReplyContexts: new Map([["private-message-A", {}]]),
    privateReplyPending: { messageId: "private-message-A" }, channel: {}, typingChannel: {},
    personalChannel: {}, profileChannel: {}, presenceChannel: {},
    sidebarView: "users", sidebarReturnView: "team",
    chatSearchTimer: 1, typingTimer: 3
  };
  const domIds = ["conversationList", "directoryList", "messages", "teamMembersList", "messageInput", "sendBtn", "chatTitle", "chatSub", "chatAvatar", "myName", "myHandle", "myAvatar", "notificationsPanel", "notificationBell"];
  const nodes = Object.fromEntries(domIds.map(id => [id, {
    children: ["private"], value: "private", disabled: false, textContent: "private", className: "private",
    classList: { add() {} }, setAttribute() {}, replaceChildren() { this.children = []; }
  }]));
  const teamStateController = { members: [{ user_id: "private-user-A" }], loading: true, loadedFor: "private-group-A", reset() { this.members = []; this.loading = false; this.loadedFor = ""; } };
  const userSettingsThemeController = { resetUserSettings() { state.userSettings = {}; } };
  const attachmentDraft = { clear() { state.attachment = null; state.voiceDuration = 0; } };
  const clearedTimers = [];
  const sessionBoundaryCalls = { history: 0, conversation: 0, listPane: 0 };
  let pollStops = 0;
  let notificationResetCount = 0;
  let directoryResetCount = 0;
  const context = vm.createContext({
    state, userSettingsThemeController, attachmentDraft,
    $: id => nodes[id] || null,
    window: { BizmindUserDirectoryDataController: { reset() { directoryResetCount++; } }, BizmindStatusWorkspace: { reset() {} } },
    clearTimeout: id => clearedTimers.push(id),
    stopMessagePolling() { pollStops++; },
    voiceMessagePlayer: { stopAll() {} },
    voiceRecorder: { isActive: () => false, cancel() {} },
    messageReactions: { reset() {} },
    notificationsController: { reset() { notificationResetCount++; } },
    customListsController: { reset() {} },
    getConversationDraftController: () => ({ resetUser() {} }),
    realtimeService: { releaseUser: async () => true },
    stopPresence() {},
    renderNotificationBadge() {}
  });
  vm.runInContext(sessionIdentitySource, context);
  vm.runInContext(timelineStoreSource, context);
   vm.runInContext(renderIndexSource, context);
  vm.runInContext(conversationReadStateSource, context);
  const conversationReadState = context.window.BizmindConversationReadState.create();
  conversationReadState.set('private-conversation-A', 'read');
  const timelineStore = context.window.BizmindMessageTimelineStore.create({ state });
   const renderIndex = context.window.BizmindMessageRenderIndex.create({ initialIds: ["private-message-A"] });
  context.sessionIdentityController = context.window.BizmindSessionIdentityController.create({
    state, timelineStore, renderIndex, $: context.$, clearTimeout: context.clearTimeout, attachmentDraft,
    userSettingsThemeController, voiceMessagePlayer: context.voiceMessagePlayer,
    realtimeService: context.realtimeService, console,
    getVoiceRecorder: () => context.voiceRecorder,
    getMessageReactions: () => context.messageReactions,
    getConversationDraftController: context.getConversationDraftController,
    stopMessagePolling: context.stopMessagePolling,
    getUserDirectoryDataController: () => context.window.BizmindUserDirectoryDataController,
    getCustomListsController: () => context.customListsController,
    getNotificationsController: () => context.notificationsController,
    getStatusWorkspace: () => context.window.BizmindStatusWorkspace,
    stopPresence: context.stopPresence,
    renderNotificationBadge: context.renderNotificationBadge,
    getNavigationHistoryController: () => ({ destroy() { sessionBoundaryCalls.history++; } }),
    getConversationNavigationController: () => ({ reset() { state.sidebarView = 'chats'; state.sidebarReturnView = null; sessionBoundaryCalls.conversation++; } }),
    getListPaneStateController: () => ({ reset() { sessionBoundaryCalls.listPane++; } }),
    getTeamStateController: () => teamStateController,
    getConversationReadStateController: () => conversationReadState
  });
  vm.runInContext(html.slice(start, end), context);
  context.resetSessionIdentityState();

  assert.deepEqual(sessionBoundaryCalls, { history: 1, conversation: 1, listPane: 1 });
  assert.equal(state.user, null);
  assert.equal(state.profile, null);
  assert.deepEqual(JSON.parse(JSON.stringify(state.userSettings)), {});
  assert.equal(state.conversations.length, 0);
  assert.equal(state.messages.length, 0);
  assert.equal(renderIndex.size, 0);
  assert.equal(state.active, null);
  assert.equal(conversationReadState.snapshot().size, 0);
  assert.equal(state.pinnedConversationIds.size, 0);
  assert.equal(state.chatPrefs.size, 0);
  assert.equal(state.hiddenMessageIdsReady, false);
  assert.equal(state.messagePollCursor, null);
  assert.equal(state.messagePollLastCheckedAt, null);
  assert.equal(state.messagePollOffset, 0);
  assert.equal(state.messagePollOffsetConversationId, null);
  assert.equal(state.messageLoadPromise, null);
  assert.equal(state.messageTimelineConversationId, null);
  assert.equal(state.messageTimelineCommitVersion, 0);
  assert.equal(state.messageTimelineRenderOwner, null);
  assert.equal(notificationResetCount, 1, "session reset must delegate notification cleanup to its owner");
  assert.equal(Object.hasOwn(state, "notifications"), false);
  assert.equal(Object.hasOwn(state, "notificationUnread"), false);
  assert.equal(Object.hasOwn(state, "notificationLoading"), false);
  assert.equal(Object.hasOwn(state, "notificationChannel"), false);
  assert.equal(teamStateController.members.length, 0);
  assert.equal(teamStateController.loading, false);
  assert.equal(teamStateController.loadedFor, '');
  assert.equal(directoryResetCount, 1, "session reset must delegate directory cleanup to its owner");
  for (const key of ["directoryUsers", "directoryLoading", "directoryRequestId", "directoryOffset", "directoryHasMore"]) assert.equal(Object.hasOwn(state, key), false);
  assert.equal(state.pendingMessageSends.size, 0);
  assert.equal(state.uploading, false);
  assert.equal(state.conversationsLoadVersion > 0, true);
  assert.equal(state.conversationOpenVersion > 0, true);
  assert.equal(state.messageLoadVersion > 0, true);
  assert.equal(pollStops, 1);
  assert.deepEqual(clearedTimers, [1, 3]);
  for (const id of ["conversationList", "directoryList", "messages", "teamMembersList"]) {
    assert.deepEqual(nodes[id].children, [], id + " must not retain previous-account content");
  }
  assert.equal(nodes.messageInput.value, "");
  assert.equal(nodes.messageInput.disabled, true);
  assert.equal(nodes.sendBtn.disabled, true);
  assert.equal(nodes.chatTitle.textContent, "اختر محادثة");
  assert.equal(nodes.myName.textContent, "");
  assert.deepEqual(nodes.myAvatar.children, []);

  const entryStart = html.indexOf("async function enterAppInternal");
  const resetAt = html.indexOf("resetSessionIdentityState();state.user=user", entryStart);
  const homeViewAt = html.indexOf("setSidebarView('chats')", entryStart);
  const revealAt = html.indexOf("$('app').classList.remove('hidden')", entryStart);
  assert.ok(resetAt >= 0 && revealAt > resetAt,
    "previous-account data must be cleared before the next account's app shell is revealed");
  assert.ok(homeViewAt >= 0 && revealAt > homeViewAt,
    "the previous account's active workspace must be switched to Home before the app shell is revealed");
});
