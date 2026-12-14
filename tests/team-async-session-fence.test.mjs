import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const html = fs.readFileSync(path.join(root, "../index.html"), "utf8");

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
  const state = { user: { id: "account-A" }, teamDashboardRequestId: 0, teamLoading: false, sidebarView: "team", teamData: null, isTeamAdmin: false };
  const elements = { teamTab: { classList: { add() {}, remove() {} } }, teamKpis: { innerHTML: "" }, teamDashboard: { setAttribute() {} } };
  const sandbox = { state, supabaseClient: { rpc }, $: id => elements[id], showTeamDashboardSkeleton() {}, renderTeamDashboard() {}, toast() {}, console };
  vm.runInNewContext(extract("async function loadTeamDashboard", "function teamDate"), sandbox);
  return { state, load: sandbox.loadTeamDashboard };
}

function membersHarness(requests) {
  const state = { user: { id: "account-A" }, teamMembersRequestId: 0, teamSelectedGroupId: "group-A", teamMembersLoading: false, teamMembers: [], teamMembersLoadedFor: "", teamData: { users: [] } };
  const elements = { teamMembersList: { innerHTML: "" } };
  let requestIndex = 0;
  const supabaseClient = { from() { return { select() { return { eq() { return { order() { return requests[requestIndex++].promise; } }; } }; } }; } };
  const sandbox = { state, supabaseClient, $: id => elements[id], showListSkeleton() {}, renderTeamMembers() {}, console, Map };
  vm.runInNewContext(extract("async function loadTeamMembers", "function renderTeamMembers"), sandbox);
  return { state, load: sandbox.loadTeamMembers, get requestCount() { return requestIndex; } };
}

test("late team dashboard response cannot overwrite a newer account session", async () => {
  const pending = deferred();
  const { state, load } = dashboardHarness(() => pending.promise);
  const request = load();
  state.user = { id: "account-B" };
  state.teamDashboardRequestId++;
  state.teamLoading = false;
  pending.resolve({ data: { marker: "private-account-A" }, error: null });
  assert.equal(await request, false);
  assert.equal(state.teamData, null);
  assert.equal(state.isTeamAdmin, false);
  assert.equal(state.teamLoading, false);
});

test("late group-A members cannot overwrite group-B members", async () => {
  const a = deferred(), b = deferred();
  const { state, load } = membersHarness([a, b]);
  const requestA = load();
  state.teamSelectedGroupId = "group-B";
  const requestB = load();

  a.resolve({ data: [{ user_id: "from-A" }], error: null });
  await requestA;
  assert.equal(state.teamMembersLoadedFor, "");
  assert.equal(state.teamMembers.length, 0);

  b.resolve({ data: [{ user_id: "from-B" }], error: null });
  await requestB;
  assert.equal(state.teamMembersLoadedFor, "group-B");
  assert.equal(state.teamMembers[0].user_id, "from-B");
});

test("sign-out invalidation prevents pending team-member rows from being committed", async () => {
  const pending = deferred();
  const { state, load } = membersHarness([pending]);
  const request = load();
  state.teamMembersRequestId++;
  state.user = null;
  state.teamMembers = [];
  state.teamMembersLoadedFor = "";
  pending.resolve({ data: [{ user_id: "private-user" }], error: null });
  await request;
  assert.equal(state.teamMembers.length, 0);
  assert.equal(state.teamMembersLoadedFor, "");
});

test("latest team-member request clears loading after an account switch without a replacement request", async () => {
  const pending = deferred();
  const { state, load } = membersHarness([pending]);
  const request = load();
  state.user = { id: "account-B" };
  pending.resolve({ data: [{ user_id: "private-account-A" }], error: null });
  await request;
  assert.equal(state.teamMembersLoading, false);
  assert.equal(state.teamMembers.length, 0);
  assert.equal(state.teamMembersLoadedFor, "");
});

test("latest team-member request clears loading after selection changes without a replacement request", async () => {
  const pending = deferred();
  const { state, load } = membersHarness([pending]);
  const request = load();
  state.teamSelectedGroupId = "group-B";
  pending.resolve({ data: [{ user_id: "from-group-A" }], error: null });
  await request;
  assert.equal(state.teamMembersLoading, false);
  assert.equal(state.teamMembers.length, 0);
  assert.equal(state.teamMembersLoadedFor, "");
});
