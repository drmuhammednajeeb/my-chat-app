import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const source = read("../modules/conversation-organization-controller.js");
const html = read("../index.html");
const worker = read("../service-worker.js");

function loadApi() {
  const context = { console };
  vm.runInNewContext(source, context, { filename: "conversation-organization-controller.js" });
  return context.BizmindConversationOrganization;
}

function queryResult(result) {
  const query = {
    select() { return this; }, eq() { return this; }, in() { return this; },
    upsert() { return this; }, insert() { return this; }, delete() { return this; },
    maybeSingle() { return Promise.resolve(result); },
    single() { return Promise.resolve(result); },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
  };
  return query;
}

function harness(overrides = {}) {
  const calls = [];
  const resultByTable = overrides.resultByTable || {};
  const state = {
    user: { id: "user-1" }, active: { id: "conversation-1", type: "direct" },
    conversations: [{ id: "conversation-1" }], conversationsLoadVersion: 4,
    conversationOpenVersion: 8, chatPrefs: new Map(), userConversationSettings: new Map(),
    pinnedConversationIds: new Set(), ...overrides.state
  };
  const deps = {
    state,
    supabaseClient: { from(table) { calls.push(table); return queryResult(resultByTable[table] || { data: null, error: null }); }, removeChannel() {} },
    toast: message => calls.push(["toast", message]),
    renderConversations: () => calls.push("render"),
    applyDirectChatTheme: () => calls.push("apply-theme"),
    updateConversationMenu: () => calls.push("update-menu"),
    onActiveArchived: () => calls.push("active-archived"),
    isSelfConversation: () => false,
    ...overrides.deps
  };
  return { api: loadApi(), deps, state, calls };
}

test("conversation organization module exposes an injected factory", () => {
  const { api, deps } = harness();
  assert.equal(typeof api.create, "function");
  assert.throws(() => api.create({}), /requires state/);
  assert.ok(html.includes('<script src="./modules/conversation-organization-controller.js"></script>'));
  assert.ok(html.indexOf("./modules/conversation-organization-controller.js") > html.indexOf("./modules/conversation-navigation-controller.js"));
  assert.match(worker, /CACHE_VERSION = "v100"/);
  assert.match(worker, /\.\/modules\/conversation-organization-controller\.js/);
});

test("stale conversation preference loads do not overwrite current state", async () => {
  const { api, deps, calls } = harness();
  await api.create(deps).loadDirectChatPreferences(3, "user-1");
  assert.deepEqual(calls, []);
});

test("loading direct-chat preferences replaces the preference map for the current user", async () => {
  const { api, deps, state, calls } = harness({
    resultByTable: { user_chat_preferences: { data: [{ conversation_id: "conversation-1", is_archived: true }], error: null } }
  });
  await api.create(deps).loadDirectChatPreferences(4, "user-1");
  assert.equal(state.chatPrefs.get("conversation-1").is_archived, true);
  assert.deepEqual(calls, ["user_chat_preferences"]);
});

test("self-conversation archive is rejected without a database write", async () => {
  const { api, deps, calls } = harness({ deps: { isSelfConversation: () => true } });
  const result = await api.create(deps).archiveConversation({ id: "self" }, true);
  assert.equal(result, false);
  assert.equal(calls.some(item => item === "user_chat_preferences"), false);
});

test("archive updates only the account preference and runs the active-conversation hook", async () => {
  const row = { conversation_id: "conversation-1", is_archived: true };
  const { api, deps, state, calls } = harness({
    resultByTable: { user_chat_preferences: { data: row, error: null } }
  });
  const result = await api.create(deps).archiveConversation(state.active, true);
  assert.equal(result, true);
  assert.equal(state.chatPrefs.get("conversation-1"), row);
  assert.ok(calls.includes("active-archived"));
  assert.ok(calls.includes("render"));
});

test("favorite changes use the user-scoped conversation settings controller", async () => {
  const row = { is_muted: false, notification_tone: "default", is_favorite: true };
  const { api, deps, state, calls } = harness({
    resultByTable: { user_conversation_settings: { data: row, error: null } }
  });
  const result = await api.create(deps).toggleFavoriteConversation();
  assert.equal(result, true);
  assert.equal(state.userConversationSettings.get("conversation-1"), row);
  assert.ok(calls.includes("update-menu"));
  assert.ok(calls.includes("render"));
});
