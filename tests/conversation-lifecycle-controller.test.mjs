import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../modules/conversation-lifecycle-controller.js', import.meta.url), 'utf8');
function load() { const context = vm.createContext({ console }); vm.runInContext(source, context); return context.BizmindConversationLifecycle; }
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }

test('newer conversation selection invalidates an older in-flight open', async () => {
  const api = load(), first = deferred(), calls = [];
  const state = { user: { id: 'u1' }, active: null, conversationOpenVersion: 0, messageLoadVersion: 0, directConversationPromises: new Map(), conversations: [] };
  const controller = api.create({ state, performOpenConversation: c => { calls.push(c.id); return c.id === 'a' ? first.promise : Promise.resolve(); }, performCloseActiveConversation: () => true });
  const older = controller.openConversation({ id: 'a' });
  const newer = controller.openConversation({ id: 'b' });
  assert.equal(await newer, true);
  first.resolve();
  assert.equal(await older, false);
  assert.equal(state.active.id, 'b');
  assert.deepEqual(calls, ['a', 'b']);
});

test('closing invalidates pending open continuations before the close operation', async () => {
  const api = load(), pending = deferred();
  const state = { user: { id: 'u1' }, active: null, conversationOpenVersion: 0, messageLoadVersion: 0, directConversationPromises: new Map(), conversations: [] };
  const controller = api.create({ state, performOpenConversation: () => pending.promise, performCloseActiveConversation: () => { state.active = null; return true; }, canClose: () => true });
  const opening = controller.openConversation({ id: 'a' });
  assert.equal(controller.closeActiveConversation(), true);
  pending.resolve();
  assert.equal(await opening, false);
  assert.equal(state.active, null);
  assert.equal(state.messageLoadVersion, 1);
});

test('close is rejected without invalidating lifecycle when a recorder blocks it', () => {
  const api = load();
  const state = { user: { id: 'u1' }, active: { id: 'a' }, conversationOpenVersion: 4, messageLoadVersion: 8, directConversationPromises: new Map() };
  let closed = false;
  const controller = api.create({ state, performOpenConversation: async () => true, performCloseActiveConversation: () => { closed = true; }, canClose: () => false });
  assert.equal(controller.closeActiveConversation(), false);
  assert.equal(closed, false);
  assert.equal(state.conversationOpenVersion, 4);
  assert.equal(state.messageLoadVersion, 8);
});

test('direct-conversation creation deduplicates concurrent requests for the same member', async () => {
  const api = load(), pending = deferred();
  let loads = 0, rpcCalls = 0, opens = 0;
  const state = { user: { id: 'u1' }, active: null, conversationOpenVersion: 0, messageLoadVersion: 0, directConversationPromises: new Map(), conversations: [] };
  const controller = api.create({
    state,
    performOpenConversation: async c => { opens++; state.active = c; },
    performCloseActiveConversation: () => true,
    findDirectConversation: () => null,
    loadConversations: async () => { loads++; await pending.promise; state.conversations = [{ id: 'd1', type: 'direct' }]; return true; },
    supabaseClient: { rpc: async () => { rpcCalls++; return { data: 'd1', error: null }; } },
    toast: () => {}
  });
  const one = controller.openDirectConversation({ id: 'u2' });
  const two = controller.openDirectConversation({ id: 'u2' });
  pending.resolve();
  await Promise.all([one, two]);
  assert.equal(loads, 2);
  assert.equal(rpcCalls, 1);
  assert.equal(opens, 1);
});

test('repeated opens for the already-opening conversation share one operation', async () => {
  const api = load(), pending = deferred();
  const state = { user: { id: 'u1' }, active: null, conversationOpenVersion: 0, messageLoadVersion: 0, directConversationPromises: new Map(), conversations: [] };
  let opens = 0, afterOpen = 0;
  const controller = api.create({ state, performOpenConversation: () => { opens++; return pending.promise; }, performCloseActiveConversation: () => true, afterOpen: () => { afterOpen++; } });
  const first = controller.openConversation({ id: 'same' });
  const second = controller.openConversation({ id: 'same' });
  assert.equal(opens, 1);
  pending.resolve();
  assert.equal(await first, true);
  assert.equal(await second, true);
  assert.equal(afterOpen, 1);
});

test('Home reset invalidates the current open generation and clears active selection', () => {
  const api = load();
  const state = { user: { id: 'u1' }, active: { id: 'a' }, activeChatPreference: { theme: 'light' }, conversationOpenVersion: 3, messageLoadVersion: 7 };
  const controller = api.create({ state, performOpenConversation: async () => true, performCloseActiveConversation: () => true });
  assert.equal(controller.resetActiveConversation(), true);
  assert.equal(state.active, null);
  assert.equal(state.activeChatPreference, null);
  assert.equal(state.conversationOpenVersion, 4);
  assert.equal(state.messageLoadVersion, 8);
});

test("successful conversation close records a list navigation snapshot", () => {
  const api = load();
  const state = { active: { id: "conversation-1" }, conversationOpenVersion: 1, messageLoadVersion: 1 };
  let closeRecords = 0;
  const controller = api.create({
    state,
    performOpenConversation: async () => true,
    performCloseActiveConversation: () => { state.active = null; return true; },
    onClose: () => { closeRecords++; }
  });
  assert.equal(controller.closeActiveConversation(), true);
  assert.equal(closeRecords, 1);
  assert.equal(state.active, null);
});

test("section transitions can close a conversation without inserting an intermediate history entry", () => {
  const api = load();
  const state = { active: { id: "conversation-1" }, conversationOpenVersion: 1, messageLoadVersion: 1 };
  let closeRecords = 0;
  const controller = api.create({
    state,
    performOpenConversation: async () => true,
    performCloseActiveConversation: () => { state.active = null; return true; },
    onClose: () => { closeRecords++; }
  });
  assert.equal(controller.closeActiveConversation({ recordHistory: false }), true);
  assert.equal(closeRecords, 0);
});

