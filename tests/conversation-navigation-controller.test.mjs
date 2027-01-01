import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const moduleSource = read("../modules/conversation-navigation-controller.js");
const worker = read("../service-worker.js");
const templateHtml = read("../index.template.html");

function loadApi() {
  const context = vm.createContext({ console });
  vm.runInContext(moduleSource, context, { filename: "conversation-navigation-controller.js" });
  return context.BizmindConversationNavigation;
}

function element() {
  const classes = new Set();
  return {
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value),
      toggle: (value, force) => {
        const next = force === undefined ? !classes.has(value) : !!force;
        if (next) classes.add(value); else classes.delete(value);
        return next;
      }
    },
    attributes: {},
    setAttribute(name, value) { this.attributes[name] = String(value); },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = [...items]; },
    children: [],
    style: {},
    textContent: "",
    value: "",
    dataset: {},
    listeners: {},
    addEventListener(type, handler) {
      (this.listeners[type] ||= []).push(handler);
    },
    dispatch(type, event = {}) {
      for (const handler of this.listeners[type] || []) handler({ stopPropagation() {}, ...event });
    },
    querySelectorAll() { return []; }
  };
}

test("conversation navigation module exposes an injected controller factory", () => {
  const api = loadApi();
  assert.equal(typeof api.create, "function");
  assert.match(moduleSource, /ConversationNavigationController requires state, document, \$, and getConversationCriteria/);
  assert.match(html, /<script src="\.\/modules\/conversation-navigation-controller\.js"><\/script>/);
  assert.ok(html.indexOf("./modules/conversation-navigation-controller.js") > html.indexOf("./modules/conversation-workspace.js"));
});

test("conversation list renderer keeps the empty state in the controller", () => {
  const api = loadApi();
  const list = element();
  const search = element();
  const state = {
    conversations: [],
    conversationsLoading: false,
    sidebarView: "chats",
    activeListId: null,
    profile: null,
    user: { id: "user-1" },
    chatPrefs: new Map(),
    userConversationSettings: new Map(),
    chatListItems: new Map(),
    pinnedConversationIds: new Set(),
    workspaceClassifications: new Map(),
    workspaceLabelItems: new Map(),
    workspaceActiveLabelId: null,
    workspaceCategory: "all"
  };
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: id => id === "search" ? search : id === "conversationList" ? list : element()
  });
  controller.renderConversations();
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].textContent, "لا توجد محادثات شخصية بعد");
});



test("conversation navigation reads its filter from the List Pane owner rather than Core state", () => {
  const api = loadApi();
  const list = element();
  const state = {
    conversations: [{ id: "conversation-archived-filter", type: "direct", last_message: null }],
    conversationsLoading: false,
    sidebarView: "chats",
    conversationFilter: "all",
    activeListId: null,
    profile: null,
    user: { id: "user-1" },
    chatPrefs: new Map(),
    userConversationSettings: new Map(),
    chatListItems: new Map(),
    pinnedConversationIds: new Set(),
    workspaceClassifications: new Map(),
    workspaceLabelItems: new Map(),
    workspaceActiveLabelId: null,
    workspaceCategory: "all"
  };
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "archived", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: id => id === "conversationList" ? list : element(),
    convName: () => "محادثة اختبار",
    convPreview: () => "رسالة",
    otherMember: () => ({ username: "member" })
  });
  controller.renderConversations();
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].textContent, "لا توجد محادثات مؤرشفة");
  assert.equal(state.conversationFilter, "all");
});

test("unauthorized team navigation is rejected before changing the active sidebar view", () => {
  const api = loadApi();
  const state = { sidebarView: "chats" };
  const notices = [];
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: () => element(),
    toast: message => notices.push(message)
  });
  controller.setSidebarView("team");
  assert.equal(state.sidebarView, "chats");
  assert.deepEqual(notices, ["لا تملك صلاحية إدارة الفريق"]);
});

test("navigation and conversation-list implementations are no longer embedded in index.html", () => {
  assert.doesNotMatch(html, /const rows=state\.conversations\.filter/);
  assert.doesNotMatch(html, /function bindConversationSwipe\(/);
  assert.doesNotMatch(moduleSource, /state\.conversationFilter/);
  assert.match(html, /function setSidebarView\(view\)\{return window\.BizmindConversationNavigationController/);
  assert.match(moduleSource, /BizmindListPaneStateController\?\.activate\(view\)/);
  assert.match(html, /function renderConversations\(section\)\{return window\.BizmindConversationNavigationController/);
});


test("team navigation reads dashboard state from the team owner, not the removed Core alias", () => {
  assert.equal(moduleSource.includes("state.teamData"), false);
  assert.equal(moduleSource.includes("teamStateController?.getDashboard()"), true);
  assert.equal(moduleSource.includes("teamStateController?.isDashboardLoading?.()"), true);
  assert.equal(moduleSource.includes("state.teamLoading"), false);
  const calls = { render: 0, skeleton: 0, load: 0 };
  const owner = { getDashboard: () => null, isDashboardLoading: () => false, isAdmin: () => true };
  const state = { sidebarView: "chats", active: null };
  const elements = new Map();
  const controller = loadApi().create({
    state, getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }), teamStateController: owner,
    document: { createElement: () => element(), querySelector: () => element() },
    window: { innerWidth: 1024 },
    $: id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); },
    showTeamDashboardSkeleton: () => calls.skeleton++,
    renderTeamDashboard: () => calls.render++,
    loadTeamDashboard: () => calls.load++
  });
  controller.setSidebarView("team");
  assert.deepEqual(calls, { render: 0, skeleton: 1, load: 1 });
  owner.getDashboard = () => ({ groups: [] });
  state.sidebarView = "chats";
  controller.setSidebarView("team");
  assert.equal(calls.render, 1);
  assert.equal(calls.load, 1);
  assert.equal(moduleSource.includes("teamStateController: typeof teamStateController !== 'undefined' ? teamStateController : null"), true);
});

test("service worker precaches the extracted navigation controller", () => {
  assert.match(worker, /new URL\("\.\/modules\/conversation-navigation-controller\.js", base\)\.href/);
});

test("direct conversation row opens the selected conversation", () => {
  const api = loadApi();
  const list = element();
  const state = {
    conversations: [{ id: "conversation-1", type: "direct", last_message: null }],
    conversationsLoading: false,
    sidebarView: "chats",
    activeListId: null,
    profile: null,
    user: { id: "user-1" },
    chatPrefs: new Map(),
    userConversationSettings: new Map(),
    chatListItems: new Map(),
    pinnedConversationIds: new Set(),
    workspaceClassifications: new Map(),
    workspaceLabelItems: new Map(),
    workspaceActiveLabelId: null,
    workspaceCategory: "all"
  };
  let opened = null;
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: id => id === "conversationList" ? list : element(),
    convName: () => "محادثة اختبار",
    convPreview: () => "رسالة",
    otherMember: () => ({ username: "member" }),
    openConversation: conversation => { opened = conversation; }
  });
  controller.renderConversations();
  const row = list.children[0].children[1];
  row.dispatch("click");
  assert.equal(opened.id, "conversation-1");
});

test("swipe archive action invokes the existing archive operation", () => {
  const api = loadApi();
  const list = element();
  const state = {
    conversations: [{ id: "conversation-2", type: "direct", last_message: null }],
    conversationsLoading: false,
    sidebarView: "chats",
    activeListId: null,
    profile: null,
    user: { id: "user-1" },
    chatPrefs: new Map(),
    userConversationSettings: new Map(),
    chatListItems: new Map(),
    pinnedConversationIds: new Set(),
    workspaceClassifications: new Map(),
    workspaceLabelItems: new Map(),
    workspaceActiveLabelId: null,
    workspaceCategory: "all"
  };
  let archived = null;
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: id => id === "conversationList" ? list : element(),
    convName: () => "محادثة اختبار",
    convPreview: () => "رسالة",
    otherMember: () => ({ username: "member" }),
    archiveConversation: (conversation, value) => { archived = [conversation.id, value]; }
  });
  controller.renderConversations();
  const action = list.children[0].children[0];
  action.dispatch("click");
  assert.deepEqual(archived, ["conversation-2", true]);
});


function navigationHarness({ active = true, closeResult = true, directorySnapshot = { users: [], loading: false, hasMore: false } } = {}) {
  const api = loadApi();
  const elements = new Map();
  const state = {
    isTeamAdmin: false,
    sidebarView: "chats",
    sidebarReturnView: null,
    active: active ? { id: "conversation-1" } : null,
    conversations: [],
    conversationsLoading: false,
    activeListId: null,
    profile: null,
    user: { id: "user-1" },
    chatPrefs: new Map(),
    userConversationSettings: new Map(),
    chatListItems: new Map(),
    pinnedConversationIds: new Set(),
    workspaceClassifications: new Map(),
    workspaceLabelItems: new Map(),
    workspaceActiveLabelId: null,
    workspaceCategory: "all"
  };
  let closeCalls = 0;
  let hostActivations = 0;
  let listActivations = 0;
  let loadDirectoryCalls = 0;
  let historyRecord = null;
  const window = {
    innerWidth: 1024,
    BizmindNavigationHistoryController: {
      record(snapshot) { historyRecord = snapshot; }
    },
    BizmindWorkspaceHostController: {
      activate() { hostActivations += 1; return true; }
    },
    BizmindListPaneStateController: {
      activate() { listActivations += 1; }
    },
    BizmindStatusWorkspace: { close() {} }
  };
  const document = {
    createElement: () => element(),
    querySelector: () => element()
  };
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document,
    window,
    $: id => {
      if (!elements.has(id)) elements.set(id, element());
      return elements.get(id);
    },
    closeActiveConversation: () => {
      closeCalls += 1;
      if (closeResult) state.active = null;
      return closeResult;
    },
    renderMyChannels: () => {},
    loadDirectory: () => { loadDirectoryCalls += 1; },
    getDirectorySnapshot: () => directorySnapshot
  });
  return {
    controller, state,
    get historyRecord() { return historyRecord; },
    get closeCalls() { return closeCalls; },
    get hostActivations() { return hostActivations; },
    get listActivations() { return listActivations; },
    get loadDirectoryCalls() { return loadDirectoryCalls; },
    getElement: id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); }
  };
}

test("users navigation tolerates an uninitialized directory cache after session restoration", () => {
  assert.match(moduleSource, /getDirectorySnapshot/);
  assert.doesNotMatch(moduleSource, /state\.directoryUsers|state\.directoryLoading/);
  const harness = navigationHarness({ active: false });
  delete harness.state.directoryUsers;
  assert.doesNotThrow(() => harness.controller.setSidebarView("users"));
  assert.equal(harness.state.sidebarView, "users");
});

test("opening the user directory loads through the private data-controller snapshot", () => {
  const empty = navigationHarness({ active: false });
  empty.controller.setSidebarView("users");
  assert.equal(empty.loadDirectoryCalls, 1, "an empty, idle directory must load automatically");

  const pending = navigationHarness({ active: false, directorySnapshot: { users: [], loading: true, hasMore: false } });
  pending.controller.setSidebarView("users");
  assert.equal(pending.loadDirectoryCalls, 0, "an existing initial request must not be duplicated");

  const populated = navigationHarness({ active: false, directorySnapshot: { users: [{ id: "member-1" }], loading: false, hasMore: true } });
  populated.controller.setSidebarView("users");
  assert.equal(populated.loadDirectoryCalls, 0, "cached directory rows must not trigger a redundant initial request");
  assert.equal(populated.getElement("loadMoreUsers").classList.contains("hidden"), false,
    "pagination visibility must come from the data-controller snapshot");
});

test("switching sections closes the active conversation before changing the workspace", () => {
  const harness = navigationHarness();
  harness.controller.setSidebarView("channels");
  assert.equal(harness.closeCalls, 1);
  assert.equal(harness.state.active, null);
  assert.equal(harness.state.sidebarView, "channels");
  assert.equal(harness.hostActivations, 1);
  assert.equal(harness.listActivations, 1);
});

test("section history snapshots preserve the authenticated user identity", () => {
  const harness = navigationHarness();
  harness.controller.setSidebarView("channels");
  assert.deepEqual(JSON.parse(JSON.stringify(harness.historyRecord)), {
    view: "channels",
    userId: "user-1",
    conversationId: null,
    sidebarOpen: true
  });
});

test("returning to the chats section closes the selected conversation and leaves the list visible", () => {
  const harness = navigationHarness();
  harness.controller.setSidebarView("chats");
  assert.equal(harness.closeCalls, 1);
  assert.equal(harness.state.active, null);
  assert.equal(harness.state.sidebarView, "chats");
});

test("navigation is blocked when the active conversation cannot be closed", () => {
  const harness = navigationHarness({ closeResult: false });
  harness.controller.setSidebarView("status");
  assert.equal(harness.closeCalls, 1);
  assert.equal(harness.state.active.id, "conversation-1");
  assert.equal(harness.state.sidebarView, "chats");
  assert.equal(harness.hostActivations, 0);
  assert.equal(harness.listActivations, 0);
});

test("list refresh never opens the active or first conversation implicitly", () => {
  const refreshStart = html.indexOf("$('refreshBtn').onclick=async()=>{");
  const refreshEnd = html.indexOf("$('chatsTab').onclick=", refreshStart);
  assert.notEqual(refreshStart, -1);
  assert.notEqual(refreshEnd, -1);
  const refreshHandler = html.slice(refreshStart, refreshEnd);
  assert.match(refreshHandler, /await loadConversations\(\)/);
  assert.doesNotMatch(refreshHandler, /openConversation\(/);
  assert.doesNotMatch(refreshHandler, /state\.conversations\[0\]/);
});


test("navigation owns the active section and resets both navigation values through one API", () => {
  const harness = navigationHarness({ active: false });
  harness.state.sidebarView = "channels";
  harness.state.sidebarReturnView = "groups";
  assert.equal(harness.controller.getSidebarView(), "channels");
  const viewDescriptor = Object.getOwnPropertyDescriptor(harness.state, "sidebarView");
  const returnDescriptor = Object.getOwnPropertyDescriptor(harness.state, "sidebarReturnView");
  assert.equal(typeof viewDescriptor.get, "function");
  assert.equal(typeof returnDescriptor.get, "function");
  assert.equal(harness.controller.reset(), true);
  assert.equal(harness.controller.getSidebarView(), "chats");
  assert.equal(harness.state.sidebarView, "chats");
  assert.equal(harness.state.sidebarReturnView, null);
  assert.equal(harness.hostActivations, 1);
});

test("Core no longer initializes navigation-owned fields", () => {
  for (const source of [html, templateHtml]) {
    assert.doesNotMatch(source, /sidebarView:'chats',sidebarReturnView:null/);
  }
});

test("sidebar return-view state is created independently and consumed by its navigation owner", () => {
  const api = loadApi();
  const first = api.createState("channels");
  const second = api.createState();
  assert.equal(first.sidebarReturnView, "channels");
  assert.equal(second.sidebarReturnView, null);
  first.sidebarReturnView = "groups";
  assert.equal(second.sidebarReturnView, null);

  const harness = navigationHarness({ active: false });
  harness.state.sidebarView = "channels";
  harness.state.sidebarReturnView = null;
  harness.controller.setSidebarView("users");
  assert.equal(harness.state.sidebarReturnView, "channels");
  assert.equal(harness.controller.consumeSidebarReturnView(), "channels");
  assert.equal(harness.state.sidebarReturnView, null);
  assert.equal(harness.controller.consumeSidebarReturnView(), null);
});


test("team navigation does not start a duplicate dashboard request while the owner is loading", () => {
  const calls = { render: 0, skeleton: 0, load: 0 };
  const owner = { getDashboard: () => null, isDashboardLoading: () => true, isAdmin: () => true };
  const state = { isTeamAdmin: true, sidebarView: "chats", active: null };
  const controller = loadApi().create({
    state, getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }), teamStateController: owner,
    document: { createElement: () => element(), querySelector: () => element() },
    window: { innerWidth: 1024 }, $: () => element(),
    showTeamDashboardSkeleton: () => calls.skeleton++,
    renderTeamDashboard: () => calls.render++,
    loadTeamDashboard: () => calls.load++
  });
  controller.setSidebarView("team");
  assert.deepEqual(calls, { render: 0, skeleton: 1, load: 0 });
});


test("conversation list orders by latest message time while keeping pinned conversations first", () => {
  const api = loadApi();
  const list = element();
  const search = element();
  const state = {
    conversations: [
      { id: "older", type: "direct", created_at: "2026-12-01T00:00:00Z", last_message: { id: "m1", created_at: "2026-12-16T10:00:00Z", content: "old" } },
      { id: "newer", type: "direct", created_at: "2026-12-01T00:00:00Z", last_message: { id: "m2", created_at: "2026-12-18T11:00:00Z", content: "new" } },
      { id: "pinned", type: "direct", created_at: "2026-12-01T00:00:00Z", last_message: { id: "m3", created_at: "2026-12-10T10:00:00Z", content: "pinned" } }
    ],
    conversationsLoading: false, sidebarView: "chats", active: null,
    user: { id: "user-1" }, profile: null,
    chatPrefs: new Map(), userConversationSettings: new Map(), chatListItems: new Map(),
    pinnedConversationIds: new Set(["pinned"]), workspaceClassifications: new Map(), workspaceLabelItems: new Map()
  };
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: id => id === "search" ? search : id === "conversationList" ? list : element()
  });
  controller.renderConversations("direct");
  const ids = list.children.map(shell => shell.children[1].dataset.conversationId);
  assert.deepEqual(ids, ["pinned", "newer", "older"]);
});


test("navigation owner synchronizes the latest visible conversation preview and rejects stale messages", () => {
  const api = loadApi();
  let renders = 0;
  const list = element();
  const originalReplaceChildren = list.replaceChildren;
  list.replaceChildren = function (...items) { renders++; originalReplaceChildren.apply(this, items); };
  const search = element();
  const state = {
    conversations: [
      { id: "a", type: "direct", created_at: "2026-12-01T00:00:00Z", last_message: { id: "old", created_at: "2026-12-17T10:00:00Z" } },
      { id: "b", type: "direct", created_at: "2026-12-01T00:00:00Z", last_message: { id: "other", created_at: "2026-12-16T10:00:00Z" } }
    ],
    conversationsLoading: false, sidebarView: "chats", active: null,
    hiddenMessageIds: new Set(["hidden"]), user: { id: "user-1" }, profile: null,
    chatPrefs: new Map(), userConversationSettings: new Map(), chatListItems: new Map(),
    pinnedConversationIds: new Set(), workspaceClassifications: new Map(), workspaceLabelItems: new Map()
  };
  const controller = api.create({
    state,
    getConversationCriteria: () => ({ conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null }),
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: id => id === "search" ? search : id === "conversationList" ? list : element()
  });
  const newest = { id: "new", conversation_id: "a", created_at: "2026-12-18T12:00:00Z", content: "latest" };
  assert.equal(controller.updateConversationPreviewFromMessage(newest), true);
  assert.equal(state.conversations[0].id, "a");
  assert.equal(state.conversations[0].last_message.id, "new");
  assert.equal(renders, 1);
  const stale = { id: "stale", conversation_id: "a", created_at: "2026-12-15T12:00:00Z", content: "old arrival" };
  assert.equal(controller.updateConversationPreviewFromMessage(stale), false);
  assert.equal(state.conversations[0].last_message.id, "new");
  assert.equal(renders, 1);
  assert.equal(controller.updateConversationPreviewFromMessage({ id: "hidden", conversation_id: "a", created_at: "2026-12-19T12:00:00Z" }), false);
  assert.equal(state.conversations[0].last_message.id, "new");
  assert.equal(controller.updateConversationPreviewFromMessage({ id: "new", conversation_id: "a", created_at: "2026-12-18T12:00:00Z", updated_at: "2026-12-18T12:00:00Z", content: "stale edit" }), false);
});
