import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const worker = read("../service-worker.js");
const source = read("../modules/list-pane-state-controller.js");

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
  const search = element(), teamSearch = element();
  const buttons = [];
  for (const [key, value] of [["filter","all"],["filter","unread"],["directoryFilter","all"],["directoryFilter","online"],["workspaceCategory","all"],["workspaceCategory","work"]]) {
    const button = element(); button.dataset[key] = value; if (key === "filter") button.selector = ".chat-filter";
    else if (key === "directoryFilter") button.selector = ".directory-filter";
    else button.selector = "[data-workspace-category]";
    if (key === "filter" || key === "directoryFilter") button.attributes["aria-pressed"] = "false";
    buttons.push(button);
  }
  const state = {
    sidebarView: "chats", conversationFilter: "unread", activeListId: "list-a",
    workspaceCategory: "work", workspaceActiveLabelId: "label-a",
    directorySearch: "", directoryFilter: "all", teamSearch: "", directorySearchTimer: null
  };
  const calls = { directory: 0, team: 0, channels: 0, conversations: 0 };
  const document = {
    querySelectorAll(selector) { return buttons.filter(button => button.selector === selector); }
  };
  const timers = new Map(); let timerId = 0;
  const apiContext = vm.createContext({});
  vm.runInContext(source, apiContext);
  const controller = apiContext.BizmindListPaneState.create({
    state, document, $: id => id === "search" ? search : id === "teamGroupSearch" ? teamSearch : null,
    normalizeDirectorySearch: value => String(value).trim().toLowerCase(),
    loadDirectory: () => { calls.directory++; },
    renderTeamDashboard: () => { calls.team++; },
    renderMyChannels: () => { calls.channels++; },
    renderConversations: () => { calls.conversations++; },
    setTimeout(callback) { const id = ++timerId; timers.set(id, callback); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  return { state, search, teamSearch, controller, calls, buttons, timers };
}

test("List Pane state controller is injected and registered as an eager, offline-safe module", () => {
  assert.match(source, /ListPaneStateController requires/);
  assert.match(html, /modules\/list-pane-state-controller\.js/);
  assert.match(worker, /\.\/modules\/list-pane-state-controller\.js/);
});

test("chat and group panes preserve independent query and custom-list selection", () => {
  const h = harness();
  h.search.value = "sales";
  h.controller.activate("groups");
  assert.equal(h.search.value, "");
  assert.equal(h.state.activeListId, null);
  h.search.value = "leadership";
  h.state.activeListId = "group-list";
  h.controller.handleSearchInput();
  h.controller.activate("chats");
  assert.equal(h.search.value, "sales");
  assert.equal(h.state.conversationFilter, "unread");
  assert.equal(h.state.activeListId, "list-a");
  assert.equal(h.state.workspaceCategory, "work");
  assert.equal(h.state.workspaceActiveLabelId, "label-a");
  h.controller.activate("groups");
  assert.equal(h.search.value, "leadership");
  assert.equal(h.state.activeListId, "group-list");
});

test("directory search and online filter survive navigation away and back", () => {
  const h = harness();
  h.controller.activate("users");
  h.search.value = "  MEMBER  ";
  h.controller.handleSearchInput();
  h.state.directoryFilter = "online";
  h.controller.activate("channels");
  h.search.value = "announcements";
  h.controller.handleSearchInput();
  h.controller.activate("users");
  assert.equal(h.search.value, "  MEMBER  ");
  assert.equal(h.state.directorySearch, "member");
  assert.equal(h.state.directoryFilter, "online");
  assert.equal(h.buttons.find(x => x.dataset.directoryFilter === "online").classList.contains("active"), true);
});

test("channels and team search state remain isolated from other sections", () => {
  const h = harness();
  h.controller.activate("channels");
  h.search.value = "official";
  h.controller.handleSearchInput();
  h.controller.activate("team");
  h.state.teamSearch = "regional";
  h.teamSearch.value = "regional";
  h.controller.activate("status");
  h.controller.activate("channels");
  assert.equal(h.search.value, "official");
  h.controller.activate("team");
  assert.equal(h.state.teamSearch, "regional");
  assert.equal(h.teamSearch.value, "regional");
});

test("section search handlers dispatch only to the active section and Escape clears only its query", () => {
  const h = harness();
  h.search.value = "query";
  h.controller.handleSearchInput();
  assert.equal(h.calls.conversations, 1);
  h.controller.handleSearchKeydown({ key: "Escape" });
  assert.equal(h.search.value, "");
  assert.equal(h.calls.conversations, 2);
  h.controller.activate("channels");
  h.search.value = "channel";
  h.controller.handleSearchInput();
  assert.equal(h.calls.channels, 1);
  assert.equal(h.calls.conversations, 2);
});

test("directory debounce is cancelled on repeated input and does not fire after leaving the section", () => {
  const h = harness();
  h.controller.activate("users");
  h.search.value = "one";
  h.controller.handleSearchInput();
  h.search.value = "two";
  h.controller.handleSearchInput();
  assert.equal(h.timers.size, 1);
  const callback = [...h.timers.values()][0];
  h.controller.activate("groups");
  callback();
  assert.equal(h.calls.directory, 0);
});
