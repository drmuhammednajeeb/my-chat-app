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
const navigation = fs.readFileSync(path.join(root, "../modules/conversation-navigation-controller.js"), "utf8");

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

test("team dashboard and member snapshots cannot mutate owner-held state", () => {
  const owner = create("group-A");
  const inputDashboard = {
    groups: [{ id: "group-A", title: "Original group" }],
    users: [{ id: "user-A", display_name: "Original user" }]
  };
  owner.setDashboard(inputDashboard);
  inputDashboard.groups[0].title = "Mutated after set";
  assert.equal(owner.getDashboard().groups[0].title, "Original group");

  const dashboardSnapshot = owner.getDashboard();
  assert.throws(() => { dashboardSnapshot.groups[0].title = "Mutated snapshot"; }, TypeError);
  assert.throws(() => { dashboardSnapshot.users[0].display_name = "Mutated snapshot"; }, TypeError);
  assert.equal(owner.getDashboard().groups[0].title, "Original group");
  assert.equal(owner.getDashboard().users[0].display_name, "Original user");

  const token = owner.beginMembersLoad("account-A", "group-A");
  const inputMembers = [{ user_id: "member-A", role: "member", profile: { display_name: "Original member" } }];
  assert.equal(owner.setMembers(token, "account-A", "group-A", inputMembers), true);
  inputMembers[0].profile.display_name = "Mutated after set";
  assert.equal(owner.getMembers()[0].profile.display_name, "Original member");

  const memberSnapshot = owner.getMembers();
  assert.throws(() => { memberSnapshot[0].role = "owner"; }, TypeError);
  assert.throws(() => { memberSnapshot[0].profile.display_name = "Mutated snapshot"; }, TypeError);
  assert.throws(() => { memberSnapshot.push({ user_id: "injected-member" }); }, TypeError);
  assert.equal(owner.getMembers().length, 1);
  assert.equal(owner.getMembers()[0].role, "member");
  assert.equal(owner.getMembers()[0].profile.display_name, "Original member");
});

test("session reset clears the team selection owner", () => {
  const owner = create("group-A");
  assert.ok(session.includes("deps.getTeamStateController?.()?.reset?.()"));
  owner.setDashboard({ groups: [{ id: "private-group" }] });
  const token = owner.beginMembersLoad("account-A", "private-group");
  assert.equal(owner.setMembers(token, "account-A", "private-group", [{ user_id: "private-member" }]), true);
  assert.equal(owner.reset(), true);
  assert.equal(owner.getSelectedGroupId(), "");
  assert.equal(owner.getDashboard(), null);
  assert.equal(owner.isAdmin(), false);
  assert.equal(owner.getMembers().length, 0);
  assert.equal(owner.getMembersLoadedFor(), "");
  assert.equal(owner.isMembersLoading(), false);
  assert.equal(owner.setMembers(token, "account-A", "private-group", [{ user_id: "late-member" }]), false);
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

test("changing or reconciling the selected group invalidates member rows and requests", () => {
  const owner = create("group-A");
  const token = owner.beginMembersLoad("account-A", "group-A");
  assert.equal(owner.setMembers(token, "account-A", "group-A", [{ user_id: "member-A" }]), true);
  owner.selectGroup("group-B");
  assert.equal(owner.getMembers().length, 0);
  assert.equal(owner.getMembersLoadedFor(), "");
  assert.equal(owner.isMembersLoading(), false);
  assert.equal(owner.setMembers(token, "account-A", "group-A", [{ user_id: "late-A" }]), false);
  const groupB = owner.beginMembersLoad("account-A", "group-B");
  owner.setMembers(groupB, "account-A", "group-B", [{ user_id: "member-B" }]);
  owner.reconcileGroups([]);
  assert.equal(owner.getSelectedGroupId(), "");
  assert.equal(owner.getMembers().length, 0);
  assert.equal(owner.setMembers(groupB, "account-A", "group-B", [{ user_id: "late-B" }]), false);
});


test("dashboard request ownership serializes loading and rejects stale completions", () => {
  const owner = create("group-A");
  const first = owner.beginDashboardLoad("account-A");
  const second = owner.beginDashboardLoad("account-A");
  assert.equal(owner.isDashboardLoading(), true);
  assert.equal(owner.isCurrentDashboardLoad(first, "account-A"), false);
  assert.equal(owner.isCurrentDashboardLoad(second, "account-A"), true);
  assert.equal(owner.finishDashboardLoad(first), false);
  assert.equal(owner.isDashboardLoading(), true);
  assert.equal(owner.finishDashboardLoad(second), true);
  assert.equal(owner.isDashboardLoading(), false);
});

test("session reset invalidates dashboard and membership mutation generations", () => {
  const owner = create("group-A");
  const dashboard = owner.beginDashboardLoad("account-A");
  const mutation = owner.captureMutationContext("account-A", "group-A");
  assert.equal(owner.isCurrentMutation(mutation, "account-A"), true);
  owner.reset();
  assert.equal(owner.isCurrentDashboardLoad(dashboard, "account-A"), false);
  assert.equal(owner.finishDashboardLoad(dashboard), false);
  assert.equal(owner.isDashboardLoading(), false);
  assert.equal(owner.isCurrentMutation(mutation, "account-A"), false);
});

test("membership mutation remains session-valid across a same-user group switch", () => {
  const owner = create("group-A");
  const context = owner.captureMutationContext("account-A", "group-A");
  owner.selectGroup("group-B");
  assert.equal(owner.isCurrentMutation(context, "account-A"), true);
  owner.reset();
  assert.equal(owner.isCurrentMutation(context, "account-A"), false);
});

test("Core entry files no longer own team dashboard loading or mutation generations", () => {
  for (const html of [template, assembled]) {
    assert.doesNotMatch(html, /state[.]team(?:Loading|DashboardRequestId|MutationRequestId)/);
    assert.match(html, /teamStateController[.]beginDashboardLoad\(/);
    assert.match(html, /teamStateController[.]isCurrentDashboardLoad\(/);
    assert.match(html, /teamStateController[.]finishDashboardLoad\(/);
    assert.match(html, /teamStateController[.]captureMutationContext\(/);
    assert.match(html, /teamStateController[.]isCurrentMutation\(/);
  }
  assert.match(navigation, /teamStateController\?\.isDashboardLoading\?\.\(\)/);
  assert.doesNotMatch(navigation, /state[.]teamLoading/);
});
