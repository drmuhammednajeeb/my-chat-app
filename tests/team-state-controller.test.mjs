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
  assert.equal(owner.setDashboard({ groups: [{ id: "group-A" }] }).groups.length, 1);
  assert.equal(owner.isAdmin(), true);
  assert.equal(owner.getDashboard().groups[0].id, "group-A");
  owner.clearDashboard();
  assert.equal(owner.getDashboard(), null);
  assert.equal(owner.isAdmin(), false);
  const token = owner.beginMembersLoad("account-A", "group-A");
  assert.equal(owner.isMembersLoading(), true);
  assert.equal(owner.setMembers(token, "account-A", "group-A", [{ user_id: "member-A" }]), true);
  assert.equal(owner.getMembersLoadedFor(), "group-A");
  assert.equal(owner.getMembers()[0].user_id, "member-A");
  assert.equal(owner.isMembersLoading(), false);
  const stale = owner.beginMembersLoad("account-A", "group-A");
  owner.clearMembers();
  assert.equal(owner.setMembers(stale, "account-A", "group-A", [{ user_id: "stale" }]), false);
  assert.equal(owner.getMembers().length, 0);
});

test("session reset clears the team selection owner", () => {
  const owner = create("group-A");
  assert.ok(session.includes("deps.getTeamStateController?.()?.reset?.()"));
  owner.setDashboard({ groups: [{ id: "private-group" }] });
  assert.equal(owner.reset(), true);
  assert.equal(owner.getSelectedGroupId(), "");
  assert.equal(owner.getDashboard(), null);
  assert.equal(owner.isAdmin(), false);
});

test("Core entry files use the team selection owner without legacy state writes", () => {
  for (const html of [template, assembled]) {
    assert.doesNotMatch(html, /state[.]teamSelectedGroupId/);
    assert.doesNotMatch(html, /state[.]teamMembers(?:RequestId|Loading|LoadedFor)?/);
    assert.doesNotMatch(html, /state[.](?:teamData|isTeamAdmin)/);
    assert.match(html, /teamStateController[.]setDashboard\(/);
    assert.match(html, /teamStateController[.]clearDashboard\(/);
    assert.match(html, /teamStateController[.]getDashboard\(\)/);
    assert.match(html, /teamStateController[.]isAdmin\(\)/);
    assert.match(html, /BizmindTeamStateController[.]create/);
    assert.match(html, /teamStateController[.]getSelectedGroupId\(\)/);
    assert.match(html, /teamStateController[.]selectGroup\(/);
    assert.match(html, /teamStateController[.]reconcileGroups\(/);
    assert.match(html, /teamStateController[.]beginMembersLoad\(/);
    assert.match(html, /teamStateController[.]setMembers\(/);
    assert.match(html, /teamStateController[.]clearMembers\(/);
    assert.ok(html.includes("getTeamStateController:()=>teamStateController"));
  }
});
