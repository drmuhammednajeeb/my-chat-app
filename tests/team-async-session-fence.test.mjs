import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(root, "../index.html"), "utf8");
const teamStateSource = fs.readFileSync(path.join(root, "../modules/team-state-controller.js"), "utf8");

function createTeamStateController(initialSelectedGroupId = "") {
  const sandbox = { window: {} };
  vm.runInNewContext(teamStateSource, sandbox);
  return sandbox.window.BizmindTeamStateController.create({ initialSelectedGroupId });
}

function extract(start, end) {
  const from = html.indexOf(start);
  const to = html.indexOf(end, from);
  assert.notEqual(from, -1, `missing source function: ${start}`);
  assert.notEqual(to, -1, `missing source boundary: ${end}`);
  return html.slice(from, to);
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function dashboardHarness(rpc) {
  const state = { user: { id: "account-A" }, sidebarView: "team" };
  const teamStateController = createTeamStateController();
  const elements = { teamTab: { classList: { add() {}, remove() {} } }, teamKpis: { innerHTML: "" }, teamDashboard: { setAttribute() {} } };
  const sandbox = { state, teamStateController, supabaseClient: { rpc }, $: id => elements[id], showTeamDashboardSkeleton() {}, renderTeamDashboard() {}, toast() {}, console };
  vm.runInNewContext(extract("async function loadTeamDashboard", "function teamDate"), sandbox);
  return { state, teamStateController, load: sandbox.loadTeamDashboard };
}

function membersHarness(requests) {
  const state = { user: { id: "account-A" } };
  const elements = { teamMembersList: { innerHTML: "" } };
  let requestIndex = 0;
  const supabaseClient = { from() { return { select() { return { eq() { return { order() { return requests[requestIndex++].promise; } }; } }; } }; } };
  const teamStateController = createTeamStateController("group-A");
  teamStateController.setDashboard({ users: [] });
  const sandbox = { state, teamStateController, supabaseClient, $: id => elements[id], showListSkeleton() {}, renderTeamMembers() {}, console, Map };
  vm.runInNewContext(extract("async function loadTeamMembers", "function renderTeamMembers"), sandbox);
  return { state, teamStateController, load: sandbox.loadTeamMembers, get requestCount() { return requestIndex; } };
}

test("late team dashboard response cannot overwrite a newer account session", async () => {
  const pending = deferred();
  const { state, teamStateController, load } = dashboardHarness(() => pending.promise);
  const request = load();
  state.user = { id: "account-B" };
  teamStateController.reset();
  pending.resolve({ data: { marker: "private-account-A" }, error: null });
  assert.equal(await request, false);
  assert.equal(teamStateController.getDashboard(), null);
  assert.equal(teamStateController.isAdmin(), false);
  assert.equal(teamStateController.isDashboardLoading(), false);
});

test("late group-A members cannot overwrite group-B members", async () => {
  const a = deferred(), b = deferred();
  const { state, teamStateController, load } = membersHarness([a, b]);
  const requestA = load();
  teamStateController.selectGroup("group-B");
  const requestB = load();

  a.resolve({ data: [{ user_id: "from-A" }], error: null });
  await requestA;
  assert.equal(teamStateController.getMembersLoadedFor(), "");
  assert.equal(teamStateController.getMembers().length, 0);

  b.resolve({ data: [{ user_id: "from-B" }], error: null });
  await requestB;
  assert.equal(teamStateController.getMembersLoadedFor(), "group-B");
  assert.equal(teamStateController.getMembers()[0].user_id, "from-B");
});

test("sign-out invalidation prevents pending team-member rows from being committed", async () => {
  const pending = deferred();
  const { state, teamStateController, load } = membersHarness([pending]);
  const request = load();
  teamStateController.clearMembers();
  state.user = null;
  pending.resolve({ data: [{ user_id: "private-user" }], error: null });
  await request;
  assert.equal(teamStateController.getMembers().length, 0);
  assert.equal(teamStateController.getMembersLoadedFor(), "");
});

test("latest team-member request clears loading after an account switch without a replacement request", async () => {
  const pending = deferred();
  const { state, teamStateController, load } = membersHarness([pending]);
  const request = load();
  state.user = { id: "account-B" };
  pending.resolve({ data: [{ user_id: "private-account-A" }], error: null });
  await request;
  assert.equal(teamStateController.isMembersLoading(), false);
  assert.equal(teamStateController.getMembers().length, 0);
  assert.equal(teamStateController.getMembersLoadedFor(), "");
});

test("latest team-member request clears loading after selection changes without a replacement request", async () => {
  const pending = deferred();
  const { state, teamStateController, load } = membersHarness([pending]);
  const request = load();
  teamStateController.selectGroup("group-B");
  pending.resolve({ data: [{ user_id: "from-group-A" }], error: null });
  await request;
  assert.equal(teamStateController.isMembersLoading(), false);
  assert.equal(teamStateController.getMembers().length, 0);
  assert.equal(teamStateController.getMembersLoadedFor(), "");
});

function mutationHarness(operation, pending) {
  const state = { user: { id: "account-A" } };
  const elements = { teamAddMemberSelect: { value: "new-member" }, teamAddMemberBtn: { disabled: false } };
  const calls = { toasts: [], refreshes: 0, mutations: 0 };
  const query = {
    eq() { return this; },
    then(resolve, reject) { return pending.promise.then(resolve, reject); }
  };
  const table = {
    update() { calls.mutations++; return query; },
    delete() { calls.mutations++; return query; },
    insert() { calls.mutations++; return query; }
  };
  const teamStateController = createTeamStateController("group-A");
  teamStateController.setDashboard({ groups: [{ id: "group-A", member_count: 1 }, { id: "group-B", member_count: 1 }] });
  const sandbox = {
    state, teamStateController, supabaseClient: { from() { return table; } },
    $: id => elements[id], toast: value => calls.toasts.push(value),
    confirm: () => true, console,
    async refreshTeamDashboard() { calls.refreshes++; }
  };
  const source = extract("function captureTeamMutationContext", "$('teamRefreshBtn')");
  vm.runInNewContext(source, sandbox);
  return { state, teamStateController, calls, elements, run: sandbox[operation] };
}
const member = { conversation_id: "group-A", user_id: "member-1", profile: { display_name: "عضو" } };

test("role mutation ignores a late response after account switch", async () => {
  const pending = deferred(), h = mutationHarness("changeTeamMemberRole", pending);
  const request = h.run(member, "admin");
  h.state.user = { id: "account-B" };
  pending.resolve({ error: null });
  assert.equal(await request, false);
  assert.equal(h.calls.toasts.length, 0);
  assert.equal(h.calls.refreshes, 0);
});

test("member removal ignores a late response after sign-out and same-account relogin", async () => {
  const pending = deferred(), h = mutationHarness("removeTeamMember", pending);
  const request = h.run(member);
  h.teamStateController.reset();
  h.state.user = null;
  h.state.user = { id: "account-A" };
  pending.resolve({ error: null });
  assert.equal(await request, false);
  assert.equal(h.calls.toasts.length, 0);
  assert.equal(h.calls.refreshes, 0);
});

test("member addition does not re-enable controls or refresh after account switch", async () => {
  const pending = deferred(), h = mutationHarness("addTeamMember", pending);
  const request = h.run();
  assert.equal(h.elements.teamAddMemberBtn.disabled, true);
  h.state.user = { id: "account-B" };
  pending.resolve({ error: null });
  assert.equal(await request, false);
  assert.equal(h.elements.teamAddMemberBtn.disabled, true);
  assert.equal(h.calls.toasts.length, 0);
  assert.equal(h.calls.refreshes, 0);
});

test("same-user group switch allows completed mutation toast but refreshes current context only", async () => {
  const pending = deferred(), h = mutationHarness("changeTeamMemberRole", pending);
  const request = h.run(member, "admin");
  h.teamStateController.selectGroup("group-B");
  pending.resolve({ error: null });
  assert.equal(await request, true);
  assert.equal(h.calls.toasts.length, 1);
  assert.equal(h.calls.refreshes, 1);
});


test("older dashboard refresh cannot replace the latest owner snapshot", async () => {
  const first = deferred(), second = deferred();
  let index = 0;
  const { teamStateController, load } = dashboardHarness(() => [first.promise, second.promise][index++]);
  const older = load();
  const latest = load();
  first.resolve({ data: { marker: "stale" }, error: null });
  assert.equal(await older, false);
  assert.equal(teamStateController.getDashboard(), null);
  assert.equal(teamStateController.isDashboardLoading(), true);
  second.resolve({ data: { marker: "latest" }, error: null });
  assert.equal(await latest, true);
  assert.equal(teamStateController.getDashboard().marker, "latest");
  assert.equal(teamStateController.isDashboardLoading(), false);
});
