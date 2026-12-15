import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(root, "../modules/team-state-controller.js"), "utf8");
const template = fs.readFileSync(path.join(root, "../index.template.html"), "utf8");
const assembled = fs.readFileSync(path.join(root, "../index.html"), "utf8");
const session = fs.readFileSync(path.join(root, "../modules/session-identity-controller.js"), "utf8");

function create(initialSelectedGroupId = "") {
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  return sandbox.window.BizmindTeamStateController.create({ initialSelectedGroupId });
}

test("team state owner selects, reads, clears and reconciles group identity", () => {
  const owner = create("group-A");
  assert.equal(owner.getSelectedGroupId(), "group-A");
  assert.equal(owner.selectGroup("group-B"), "group-B");
  assert.equal(owner.reconcileGroups([{ id: "group-B" }, { id: "group-C" }]), "group-B");
  assert.equal(owner.reconcileGroups([{ id: "group-C" }]), "");
  assert.equal(owner.selectGroup(null), "");
  assert.equal(owner.selectGroup("group-C"), "group-C");
  assert.equal(owner.clearSelection(), "");
});

test("session reset clears the team selection owner", () => {
  const owner = create("group-A");
  assert.ok(session.includes("deps.getTeamStateController?.()?.reset?.()"));
  assert.equal(owner.reset(), true);
  assert.equal(owner.getSelectedGroupId(), "");
});

test("Core entry files use the team selection owner without legacy state writes", () => {
  for (const html of [template, assembled]) {
    assert.doesNotMatch(html, /state[.]teamSelectedGroupId/);
    assert.match(html, /BizmindTeamStateController[.]create/);
    assert.match(html, /teamStateController[.]getSelectedGroupId\(\)/);
    assert.match(html, /teamStateController[.]selectGroup\(/);
    assert.match(html, /teamStateController[.]reconcileGroups\(/);
    assert.ok(html.includes("getTeamStateController:()=>teamStateController"));
  }
});
