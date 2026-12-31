import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));
const html = read("../index.html");
const worker = read("../service-worker.js");
const source = read("../modules/list-pane-state-controller.js");
const teamSearchOwnerSource = read("../modules/team-search-state.js");

function element() {
  const classes = new Set();
  return {
    value: "",
    dataset: {},
    attributes: {},
    classList: {
      toggle(name, force) { const on = force === undefined ? !classes.has(name) : !!force; if (on) classes.add(name); else classes.delete(name); return on; },
      contains(name) { return classes.has(name); }
    },
    hasAttribute(name) { return Object.hasOwn(this.attributes, name); },
    setAttribute(name, value) { this.attributes[name] = String(value); }
  };
}

function harness() {
  const search = element(), directorySearch = element(); let teamSearch = element();
  const buttons = [];
  for (const [key, value] of [["filter","all"],["filter","unread"],["directoryFilter","all"],["directoryFilter","online"],["workspaceCategory","all"],["workspaceCategory","work"]]) {
    const button = element(); button.dataset[key] = value; if (key === "filter") button.selector = ".chat-filter";
    else if (key === "directoryFilter") button.selector = ".directory-filter";
    else button.selector = "[data-workspace-category]";
    if (key === "filter" || key === "directoryFilter") button.attributes["aria-pressed"] = "false";
    buttons.push(button);
  }
  const state = { sidebarView: "chats" };
  const calls = { directory: 0, team: 0, teamGroups: 0, channels: 0, conversations: 0 };
  const document = {
    querySelectorAll(selector) { return buttons.filter(button => button.selector === selector); }
  };
  const timers = new Map(); let timerId = 0;
  const apiContext = vm.createContext({});
  vm.runInContext(source, apiContext);
  const ownerContext = vm.createContext({});
  vm.runInContext(teamSearchOwnerSource, ownerContext);
  const teamSearchStateController = ownerContext.BizmindTeamSearchState.create();
  const controller = apiContext.BizmindListPaneState.create({
    state, teamSearchStateController, document, $: id => id === "search" ? search : id === "directorySearchInput" ? directorySearch : id === "teamGroupSearch" ? teamSearch : null,
    normalizeDirectorySearch: value => String(value).trim().toLowerCase(),
    loadDirectory: () => { calls.directory++; },
    renderTeamDashboard: () => { calls.team++; },
    renderTeamGroups: () => { calls.teamGroups++; },
    renderMyChannels: () => { calls.channels++; },
    renderConversations: () => { calls.conversations++; },
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  controller.setFilter("activeListId", "list-a");
  controller.setFilter("workspaceCategory", "work");
  controller.setFilter("workspaceActiveLabelId", "label-a");
  const go = view => { controller.activate(view); state.sidebarView = view; };
  return { state, search, directorySearch, teamSearch, teamSearchStateController, setTeamSearch: value => { teamSearch = value; }, controller, calls, buttons, timers, go };
}

test("List Pane state controller is injected and registered as an eager, offline-safe module", () => {
  assert.match(source, /ListPaneStateController requires/);
  assert.match(html, /modules\/list-pane-state-controller\.js/);
  assert.match(worker, /\.\/modules\/list-pane-state-controller\.js/);
  assert.match(html, /id="directorySearchInput" type="search"/);
  assert.match(html, /\$\('directorySearchInput'\)\.oninput/);
  assert.match(html, /\$\('search'\)\.onkeydown=e=>\{window\.BizmindListPaneStateController\?\.handleSearchKeydown\(e\);\};/);
  assert.match(html, /\$\('directorySearchInput'\)\.onkeydown=e=>\{window\.BizmindListPaneStateController\?\.handleSearchKeydown\(e\);\};/);
  assert.doesNotMatch(html, /\.onkeydown=e=>window\.BizmindListPaneStateController\?\.handleSearchKeydown\(e\)/);
});

test("chat and group panes preserve independent query and custom-list selection", () => {
  const h = harness();
  h.go("chats");
  h.go("chats");
  h.controller.setFilter("conversationFilter", "unread");
  h.search.value = "sales";
  h.go("groups");
  assert.equal(h.search.value, "");
  assert.equal(h.controller.getConversationCriteria().activeListId, null);
  assert.equal(h.controller.getConversationCriteria().workspaceCategory, "all");
  assert.equal(h.controller.getConversationCriteria().workspaceActiveLabelId, null);
  h.search.value = "leadership";
  h.controller.setFilter("activeListId", "group-list");
  h.controller.handleSearchInput();
  h.go("chats");
  assert.equal(h.search.value, "sales");
  assert.equal(h.controller.getConversationFilter(), "unread");
  assert.equal(h.controller.getConversationCriteria().activeListId, "list-a");
  assert.equal(h.controller.getConversationCriteria().workspaceCategory, "work");
  assert.equal(h.controller.getConversationCriteria().workspaceActiveLabelId, "label-a");
  h.go("groups");
  assert.equal(h.search.value, "leadership");
  assert.equal(h.controller.getConversationCriteria().activeListId, "group-list");
});

test("directory search and online filter survive navigation away and back", () => {
  const h = harness();
  h.go("users");
  h.directorySearch.value = "  MEMBER  ";
  h.controller.handleSearchInput();
  h.controller.setFilter("directoryFilter", "online");
  h.go("channels");
  h.search.value = "announcements";
  h.controller.handleSearchInput();
  h.go("users");
  assert.equal(h.directorySearch.value, "  MEMBER  ");
  assert.equal(h.controller.getDirectoryCriteria().search, "member");
  assert.equal(h.controller.getDirectoryCriteria().filter, "online");
  assert.equal(h.buttons.find(x => x.dataset.directoryFilter === "online").classList.contains("active"), true);
});

test("channels and team search state remain isolated from other sections", () => {
  const h = harness();
  h.go("channels");
  h.search.value = "official";
  h.controller.handleSearchInput();
  h.go("team");
  h.teamSearchStateController.setQuery("regional sales");
  h.teamSearch.value = "Regional Sales";
  h.go("status");
  h.go("channels");
  assert.equal(h.search.value, "official");
  h.go("team");
  assert.equal(h.teamSearchStateController.getQuery(), "regional sales");
  assert.equal(h.teamSearch.value, "Regional Sales");
});

test("section search handlers dispatch only to the active section and Escape clears only its query", () => {
  const h = harness();
  h.search.value = "query";
  h.controller.handleSearchInput();
  assert.equal(h.calls.conversations, 1);
  h.controller.handleSearchKeydown({ key: "Escape" });
  assert.equal(h.search.value, "");
  assert.equal(h.calls.conversations, 2);
  h.go("channels");
  h.search.value = "channel";
  h.controller.handleSearchInput();
  assert.equal(h.calls.channels, 1);
  assert.equal(h.calls.conversations, 2);
});

test("directory debounce is cancelled on repeated input and does not fire after leaving the section", () => {
  const h = harness();
  h.go("users");
  h.directorySearch.value = "one";
  h.controller.handleSearchInput();
  h.directorySearch.value = "two";
  h.controller.handleSearchInput();
  assert.equal(h.timers.size, 1);
  h.go("groups");
  assert.equal(h.timers.size, 0);
  h.go("users");
  assert.equal(h.calls.directory, 0);
});

test("Escape in the directory clears immediately and cancels the pending debounce", () => {
  const h = harness();
  h.go("users");
  h.directorySearch.value = "member";
  h.controller.handleSearchInput();
  assert.equal(h.timers.size, 1);
  assert.equal(h.controller.handleSearchKeydown({ key: "Escape" }), true);
  assert.equal(h.directorySearch.value, "");
  assert.equal(h.controller.getDirectoryCriteria().search, "");
  assert.equal(h.timers.size, 0);
  assert.equal(h.calls.directory, 1);
});


test("session reset clears every section snapshot, search value, filter and pending debounce", () => {
  const h = harness();
  h.go("users");
  h.directorySearch.value = "private member";
  h.controller.handleSearchInput();
  assert.equal(h.timers.size, 1);
  h.controller.setFilter("directoryFilter", "online");
  h.teamSearchStateController.setQuery("private team");
  h.go("chats");
  h.controller.setFilter("conversationFilter", "unread");
  h.controller.setFilter("activeListId", "private-list");
  h.controller.setFilter("workspaceCategory", "work");
  h.controller.setFilter("workspaceActiveLabelId", "private-label");
  h.teamSearch.value = "private team";
  assert.equal(h.controller.reset(), true);
  assert.equal(h.timers.size, 0);
  assert.equal(h.state.sidebarView, "chats");
  assert.equal(h.search.value, "");
  assert.equal(h.directorySearch.value, "");
  assert.equal(h.teamSearch.value, "");
  assert.equal(h.controller.getDirectoryCriteria().search, "");
  assert.equal(h.controller.getDirectoryCriteria().filter, "all");
  assert.equal(h.teamSearchStateController.getQuery(), "");
  assert.equal(h.controller.getConversationFilter(), "all");
  assert.equal(h.controller.getConversationCriteria().activeListId, null);
  assert.equal(h.controller.getConversationCriteria().workspaceCategory, "all");
  assert.equal(h.controller.getConversationCriteria().workspaceActiveLabelId, null);
  assert.deepEqual(plain(h.controller.snapshot("users")), { query: "", directorySearch: "", directoryFilter: "all" });
  assert.equal(Object.hasOwn(h.state, "directorySearch"), false);
  assert.equal(Object.hasOwn(h.state, "directoryFilter"), false);
  assert.equal(Object.hasOwn(h.state, "directorySearchTimer"), false);
  assert.equal(Object.hasOwn(h.state, "conversationFilter"), false);
  assert.deepEqual(plain(h.controller.snapshot("chats")), {
    query: "", conversationFilter: "all", activeListId: null,
    workspaceCategory: "all", workspaceActiveLabelId: null
  });
});


test("team group search updates team-owned state through the controller and renders only team groups", () => {
  const h = harness();
  h.go("team");
  h.teamSearch.value = "  Regional Sales  ";
  assert.equal(h.controller.handleTeamSearchInput(), true);
  assert.equal(h.teamSearchStateController.getQuery(), "regional sales");
  assert.equal(h.controller.snapshot("team").teamSearch, "regional sales");
  assert.equal(h.calls.teamGroups, 1);
  assert.equal(h.calls.team, 0);
  assert.equal(h.calls.conversations, 0);
});

test("team group search safely ignores a missing input element", () => {
  const h = harness();
  h.setTeamSearch(null);
  assert.equal(h.controller.handleTeamSearchInput(), false);
  assert.equal(h.teamSearchStateController.getQuery(), "");
});


test("List Pane no longer reads or writes teamSearch on shared Core state", () => {
  assert.equal(source.includes("state.teamSearch"), false);
  assert.equal(source.includes("teamSearchStateController.getQuery()"), true);
  assert.equal(source.includes("teamSearchStateController.setQuery("), true);
  const h = harness();
  assert.equal(Object.hasOwn(h.state, "teamSearch"), false);
});


test("List Pane reset clears pane criteria without mutating the active navigation section", () => {
  const h = harness();
  h.go("users");
  assert.equal(h.state.sidebarView, "users");
  h.controller.reset();
  assert.equal(h.state.sidebarView, "users");
  assert.equal(source.includes("state.sidebarView = 'chats'"), false);
});

test("conversation filter, list selection and workspace criteria are private to List Pane", () => {
  const h = harness();
  assert.equal(h.controller.getConversationFilter(), "all");
  assert.deepEqual(plain(h.controller.getConversationCriteria()), { conversationFilter: "all", activeListId: "list-a", workspaceCategory: "work", workspaceActiveLabelId: "label-a" });
  assert.equal(Object.hasOwn(h.state, "conversationFilter"), false);
  for (const key of ["activeListId", "workspaceCategory", "workspaceActiveLabelId"]) assert.equal(Object.hasOwn(h.state, key), false);
  assert.equal(h.controller.setFilter("conversationFilter", "unread"), true);
  assert.equal(h.controller.getConversationFilter(), "unread");
  assert.equal(h.controller.snapshot("chats").conversationFilter, "unread");
  assert.equal(h.controller.setConversationCriteria({ workspaceCategory: "invalid" }), false);
  assert.equal(h.controller.setConversationCriteria({ activeListId: "bad", unknown: true }), false);
  assert.equal(Object.isFrozen(h.controller.getConversationCriteria()), true);
  h.controller.reset();
  assert.equal(h.controller.getConversationFilter(), "all");
  assert.deepEqual(plain(h.controller.getConversationCriteria()), { conversationFilter: "all", activeListId: null, workspaceCategory: "all", workspaceActiveLabelId: null });
  assert.equal(Object.hasOwn(h.state, "conversationFilter"), false);
  for (const key of ["activeListId", "workspaceCategory", "workspaceActiveLabelId"]) assert.equal(Object.hasOwn(h.state, key), false);
});


test("directory search uses its dedicated input without changing the conversation search", () => {
  const h = harness();
  h.search.value = "chat query";
  h.go("users");
  h.directorySearch.value = "  ٩٧١١٢٣٤٥٦٧٨٩  ";
  h.controller.handleSearchInput();
  assert.equal(h.controller.getDirectoryCriteria().search, "٩٧١١٢٣٤٥٦٧٨٩");
  assert.equal(h.search.value, "chat query");
  h.go("chats");
  assert.equal(h.search.value, "chat query");
  assert.equal(h.directorySearch.value, "  ٩٧١١٢٣٤٥٦٧٨٩  ");
});
