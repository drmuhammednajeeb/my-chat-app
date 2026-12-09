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
  return {
    dataset: {},
    attributes: {},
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

test("workspace host remains a presentation-state boundary without data or realtime dependencies", () => {
  assert.doesNotMatch(source, /supabase|realtime|fetch\s*\(|\.from\s*\(/i);
  assert.match(source, /Object\.freeze\(\{ activate, getSnapshot \}\)/);
});
