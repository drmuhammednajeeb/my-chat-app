import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(root, "../modules/conversation-workspace.js"), "utf8");
const sessionSource = fs.readFileSync(path.join(root, "../modules/session-identity-controller.js"), "utf8");

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

function harness() {
  const pending = deferred();
  const calls = [];
  const state = {
    user: { id: "account-A" },
    active: { id: "conversation-A" },
    conversationOpenVersion: 8,
    workspaceLoadVersion: 12,
    conversationsLoadVersion: 4,
    workspaceClassifications: new Map(),
    workspaceLabelItems: new Map([["conversation-A", new Set()]]),
    workspaceLabels: [],
    workspaceRules: [],
    conversations: [{ id: "conversation-A" }],
    workspaceEditingNoteId: null
  };
  const elements = new Map([
    ["conversationWorkspaceModal", { classList: { contains: name => name === "open" } }],
    ["workspaceNoteInput", { value: "private note" }],
    ["workspaceAmount", { value: "" }],
    ["workspaceCurrency", { value: "SAR" }],
    ["workspaceFollowUp", { value: "" }],
    ["workspaceOrderStatus", { value: "none" }],
    ["workspaceResponsible", { value: "" }],
    ["workspaceSaveNote", { textContent: "حفظ الملاحظة" }]
  ]);
  const $ = id => elements.get(id) || null;
  const builder = {
    select() { return this; },
    delete() { return this; },
    insert(payload) { calls.push(["insert", payload]); return this; },
    update(payload) { calls.push(["update", payload]); return this; },
    upsert(payload) { calls.push(["upsert", payload]); return this; },
    eq() { return this; },
    single() { return this; },
    then(resolve, reject) { return pending.promise.then(resolve, reject); }
  };
  const sandbox = {
    window: {},
    state,
    $,
    supabaseClient: { from(table) { calls.push(["from", table]); return builder; } },
    toast(message) { calls.push(["toast", message]); },
    renderWorkspaceCategoryButtons() { calls.push(["renderCategory"]); },
    renderConversations() { calls.push(["renderConversations"]); },
    renderWorkspaceLabels() { calls.push(["renderLabels"]); },
    renderWorkspaceInboxTabs() { calls.push(["renderTabs"]); },
    renderWorkspaceDocuments() { calls.push(["renderDocuments"]); },
    prompt() { return null; },
    console,
    crypto: { randomUUID: () => "uuid" }
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  return { sandbox, state, calls, pending, elements };
}

test("late category writes cannot mutate the replacement account state", async () => {
  const h = harness();
  const action = vm.runInContext('setConversationCategory("conversation-A", "work")', h.sandbox);
  assert.equal(h.calls.some(([kind]) => kind === "upsert"), true);
  h.state.user = { id: "account-B" };
  h.pending.resolve({ error: null });
  await action;
  assert.equal(h.state.workspaceClassifications.has("conversation-A"), false);
  assert.equal(h.calls.some(([kind]) => kind === "renderConversations"), false);
});

test("late label writes cannot mutate another conversation's label snapshot", async () => {
  const h = harness();
  const action = vm.runInContext('toggleWorkspaceLabel("label-A", true)', h.sandbox);
  h.state.active = { id: "conversation-B" };
  h.state.workspaceLabelItems.set("conversation-B", new Set());
  h.pending.resolve({ error: null });
  await action;
  assert.equal(h.state.workspaceLabelItems.get("conversation-A").has("label-A"), false);
  assert.equal(h.state.workspaceLabelItems.get("conversation-B").has("label-A"), false);
  assert.equal(h.calls.some(([kind]) => kind === "renderLabels"), false);
});

test("late private-note saves do not clear or report success in a replacement session", async () => {
  const h = harness();
  const action = vm.runInContext("savePrivateConversationNote()", h.sandbox);
  h.state.user = { id: "account-B" };
  h.pending.resolve({ error: null });
  await action;
  assert.equal(h.elements.get("workspaceNoteInput").value, "private note");
  assert.equal(h.state.workspaceEditingNoteId, null);
  assert.equal(h.calls.some(([kind]) => kind === "toast"), false);
});

test("overlapping Realtime workspace loads use a monotonic owner generation", () => {
  assert.match(source, /workspaceDataGeneration=\(Number\(state[.]workspaceDataGeneration\)\|\|0\)\+1/);
  assert.match(source, /state[.]workspaceDataGeneration===loadGeneration/);
  assert.match(source, /runWorkspaceClassificationRules\(requestId,userId,loadGeneration\)/);
  assert.match(sessionSource, /state[.]workspaceDataGeneration = \(Number\(state[.]workspaceDataGeneration\) \|\| 0\) \+ 1/);
});

test("workspace inbox tabs read classification selection from List Pane owner", () => {
  assert.equal(source.includes('getConversationCriteria'), true);
  assert.equal(source.includes('state.workspaceCategory'), false);
  assert.equal(source.includes('state.workspaceActiveLabelId'), false);
});

test("workspace open completion is fenced by account and open-generation identity", () => {
  assert.match(source, /const requestId=state[.]workspaceLoadVersion=.*context=captureWorkspaceContext\(c[.]id\)/);
  assert.match(source, /if\(!isCurrentWorkspaceContext\(context\)\)return;renderWorkspaceLabels\(\)/);
  assert.match(source, /workspaceNoteInput'\)[.]value='';.*workspaceNotesList'\)[.]replaceChildren\(\)/);
});

test("classification controls expose accessible personal/work choices and a clear state", () => {
  assert.match(source, /role="dialog" aria-modal="true" aria-labelledby="workspaceTitle"/);
  assert.match(source, /data-category="personal" aria-pressed="false"/);
  assert.match(source, /data-category="work" aria-pressed="false"/);
  assert.match(source, /workspaceClassificationState/);
  assert.match(source, /setAttribute\('aria-pressed',String\(active\)\)/);
  assert.match(source, /category!==null&&!\['personal','work'\]\.includes\(category\)/);
});

test("successful classification changes refresh the category filter and announce the result", () => {
  assert.match(source, /renderWorkspaceCategoryButtons\(\);renderWorkspaceInboxTabs\(\);renderConversations\(\)/);
  assert.match(source, /صُنّفت المحادثة ضمن العمل/);
  assert.match(source, /صُنّفت المحادثة ضمن الشخصي/);
});
