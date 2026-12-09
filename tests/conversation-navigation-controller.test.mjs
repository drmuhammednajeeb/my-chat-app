import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const moduleSource = read("../modules/conversation-navigation-controller.js");
const worker = read("../service-worker.js");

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
  assert.match(moduleSource, /ConversationNavigationController requires state, document and \$/);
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
    document: { createElement: () => element() },
    window: { innerWidth: 1024 },
    $: id => id === "search" ? search : id === "conversationList" ? list : element()
  });
  controller.renderConversations();
  assert.equal(list.children.length, 1);
  assert.equal(list.children[0].textContent, "لا توجد محادثات شخصية بعد");
});

test("unauthorized team navigation is rejected before changing the active sidebar view", () => {
  const api = loadApi();
  const state = { isTeamAdmin: false, sidebarView: "chats" };
  const notices = [];
  const controller = api.create({
    state,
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
  assert.match(html, /function setSidebarView\(view\)\{return window\.BizmindConversationNavigationController/);
  assert.match(moduleSource, /BizmindListPaneStateController\?\.activate\(view\)/);
  assert.match(html, /function renderConversations\(section\)\{return window\.BizmindConversationNavigationController/);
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
  let opened = null;
  const controller = api.create({
    state,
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
  let archived = null;
  const controller = api.create({
    state,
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
