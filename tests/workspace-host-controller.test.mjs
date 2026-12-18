import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const template = read("../index.template.html");
const worker = read("../service-worker.js");
const navigation = read("../modules/conversation-navigation-controller.js");
const source = read("../modules/workspace-host-controller.js");

function surface() {
  const classes = new Set();
  return {
    dataset: {},
    attributes: {},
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
    style: {},
    setAttribute(name, value) { this.attributes[name] = String(value); }
  };
}

function harness(authorized = true) {
  const roots = { chat: surface(), statusPage: surface(), teamDashboard: surface() };
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const controller = context.BizmindWorkspaceHost.create({
    document: { getElementById: id => roots[id] || null },
    isAuthorized: section => section !== "team" || authorized
  });
  return { roots, controller };
}

test("workspace host is loaded and precached in both authoritative and generated entry points", () => {
  assert.match(template, /modules\/workspace-host-controller\.js/);
  assert.match(html, /modules\/workspace-host-controller\.js/);
  assert.match(worker, /\.\/modules\/workspace-host-controller\.js/);
  assert.match(navigation, /BizmindWorkspaceHostController && !window\.BizmindWorkspaceHostController\.activate\(view\)/);
});

test("conversation, channel and directory sections resolve to isolated workspace identities", () => {
  const h = harness();
  for (const [section, workspace] of [["chats", "conversation"], ["groups", "conversation"], ["channels", "channels"], ["users", "directory"]]) {
    assert.equal(h.controller.activate(section), true);
    assert.equal(h.controller.getSnapshot().section, section);
    assert.equal(h.controller.getSnapshot().workspace, workspace);
    assert.equal(h.roots.chat.dataset.activeSection, section);
    assert.equal(h.roots.chat.dataset.activeWorkspace, workspace);
    assert.equal(h.roots.statusPage.attributes["aria-hidden"], "true");
    assert.equal(h.roots.teamDashboard.attributes["aria-hidden"], "true");
  }
  assert.equal(h.controller.getSnapshot().workspace, "directory");
});

test("status and team surfaces expose exclusive accessible activation", () => {
  const h = harness();
  assert.equal(h.controller.activate("status"), true);
  assert.equal(h.roots.statusPage.attributes["aria-hidden"], "false");
  assert.equal(h.roots.teamDashboard.attributes["aria-hidden"], "true");
  assert.equal(h.controller.activate("team"), true);
  assert.equal(h.roots.statusPage.attributes["aria-hidden"], "true");
  assert.equal(h.roots.teamDashboard.attributes["aria-hidden"], "false");
  assert.equal(h.roots.chat.dataset.activeWorkspace, "team");
});

test("unauthorized team activation and unknown sections leave the current workspace unchanged", () => {
  const h = harness(false);
  assert.equal(h.controller.activate("channels"), true);
  const before = h.controller.getSnapshot();
  assert.equal(h.controller.activate("team"), false);
  assert.equal(h.controller.activate("unknown"), false);
  assert.deepEqual({ ...h.controller.getSnapshot() }, { ...before });
  assert.equal(h.roots.chat.dataset.activeSection, "channels");
});

test("real navigation and workspace-host controllers stay synchronized across section changes and session reset", () => {
  const context = vm.createContext({ console });
  context.window = context;
  vm.runInContext(source, context, { filename: "workspace-host-controller.js" });
  vm.runInContext(navigation, context, { filename: "conversation-navigation-controller.js" });

  const roots = { chat: surface(), statusPage: surface(), teamDashboard: surface() };
  const document = {
    getElementById: id => roots[id] || null,
    querySelector: () => surface()
  };
  const host = context.BizmindWorkspaceHost.create({
    document,
    isAuthorized: section => section !== "team"
  });
  const elements = new Map();
  const $ = id => {
    if (!elements.has(id)) elements.set(id, surface());
    return elements.get(id);
  };
  const state = { active: null };
  const listPaneActivations = [];
  const historyRecords = [];
  context.BizmindWorkspaceHostController = host;
  context.BizmindListPaneStateController = { activate: section => listPaneActivations.push(section) };
  context.BizmindNavigationHistoryController = { record: snapshot => historyRecords.push(snapshot) };
  context.updateNavigationBackButton = () => {};
  const navigationController = context.BizmindConversationNavigation.create({
    state,
    document,
    window: context,
    $,
    getConversationCriteria: () => ({
      conversationFilter: "all", activeListId: null,
      workspaceCategory: "all", workspaceActiveLabelId: null
    }),
    teamStateController: { isAdmin: () => false },
    renderMyChannels: () => {}
  });

  assert.equal(navigationController.setSidebarView("channels"), undefined);
  assert.equal(navigationController.getSidebarView(), "channels");
  assert.deepEqual({ ...host.getSnapshot() }, { section: "channels", workspace: "channels", revision: 1 });
  assert.deepEqual(listPaneActivations, ["channels"]);
  assert.equal(roots.chat.dataset.activeSection, "channels");

  assert.equal(navigationController.reset(), true);
  assert.equal(navigationController.getSidebarView(), "chats");
  assert.equal(state.sidebarView, "chats");
  assert.deepEqual({ ...host.getSnapshot() }, { section: "chats", workspace: "conversation", revision: 2 });
  assert.deepEqual(listPaneActivations, ["channels"]);
  assert.equal(roots.chat.dataset.activeSection, "chats");
  assert.equal(typeof Object.getOwnPropertyDescriptor(state, "sidebarView").get, "function");
});

test("workspace host remains a presentation-state boundary without data or realtime dependencies", () => {
  assert.doesNotMatch(source, /supabase|realtime|fetch\s*\(|\.from\s*\(/i);
  assert.match(source, /Object\.freeze\(\{ activate, getSnapshot \}\)/);
});
