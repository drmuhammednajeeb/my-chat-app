import test from 'node:test';
import assert from 'node:assert/strict';
import reactions from '../modules/message-reactions.js';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
const repositorySource = await readFile(new URL('../services/chat-message-repository.js', import.meta.url), 'utf8');
const repositoryContext = { window: {} };
vm.runInNewContext(repositorySource, repositoryContext);

function fakeReactionDatabase(initialRows = [], options = {}) {
  const rows = new Map(initialRows.map(row => [row.message_id + ':' + row.user_id, { ...row }]));
  const calls = [];
  let failedInserts = Number(options.failedInserts || 0);
  const client = {
    rpc() { return Promise.resolve({ data: null, error: null }); },
    from(table) {
      assert.equal(table, 'message_reactions');
      return {
        insert(payload) {
          calls.push({ kind: 'insert', payload: { ...payload } });
          if (failedInserts > 0) {
            failedInserts -= 1;
            return Promise.resolve({ error: new Error('insert denied') });
          }
          const key = payload.message_id + ':' + payload.user_id;
          if (rows.has(key)) return Promise.resolve({ error: Object.assign(new Error('duplicate key'), { code: '23505' }) });
          rows.set(key, { ...payload });
          return Promise.resolve({ error: null });
        },
        delete() {
          const filters = [];
          const query = {
            eq(key, value) { filters.push([key, value]); return this; },
            then(resolve, reject) {
              calls.push({ kind: 'delete', filters: filters.slice() });
              const messageId = filters.find(([key]) => key === 'message_id')?.[1];
              const userId = filters.find(([key]) => key === 'user_id')?.[1];
              rows.delete(messageId + ':' + userId);
              return Promise.resolve({ error: null }).then(resolve, reject);
            }
          };
          return query;
        },
        select() {
          const filters = [];
          return {
            eq(key, value) { filters.push([key, value]); return this; },
            in(key, values) {
              filters.push([key, values]);
              const conversationId = filters.find(([name]) => name === 'conversation_id')?.[1];
              const messageIds = filters.find(([name]) => name === 'message_id')?.[1] || [];
              return Promise.resolve({ data: [...rows.values()].filter(row => row.conversation_id === conversationId && messageIds.includes(row.message_id)), error: null });
            },
            maybeSingle() {
              const messageId = filters.find(([key]) => key === 'message_id')?.[1];
              const userId = filters.find(([key]) => key === 'user_id')?.[1];
              return Promise.resolve({ data: rows.get(messageId + ':' + userId) || null, error: null });
            }
          };
        }
      };
    }
  };
  return { client, rows, calls };
}

function createHarness(database, notices = []) {
  const state = {
    user: { id: 'u1' }, active: { id: 'c1' }, messageLoadVersion: 4
  };
  const document = {
    querySelectorAll: () => [],
    addEventListener() {},
    documentElement: { dir: 'rtl' }
  };
  const repository = repositoryContext.window.BizmindChatMessageRepository.create({ supabaseClient: database.client });
  const api = reactions.create({
    state, repository, document,
    toast: value => notices.push(value)
  });
  return { state, api };
}

test('reaction options stay aligned with the production database constraint', () => {
  assert.deepEqual(reactions.REACTION_OPTIONS.map(item => item.type), ['like', 'heart']);
  assert.deepEqual(reactions.REACTION_OPTIONS.map(item => item.emoji), ['👍', '❤️']);
});

test('normalizes persisted rows by message and prevents duplicate user reactions', () => {
  const rows = [
    { message_id: 'm1', user_id: 'u1', reaction_type: 'like' },
    { message_id: 'm1', user_id: 'u1', reaction_type: 'heart' },
    { message_id: 'm1', user_id: 'u2', reaction_type: 'heart' },
    { message_id: 'm2', user_id: 'u3', reaction_type: 'fire' }
  ];
  const grouped = reactions.normalizeRows(rows, ['m1']);
  assert.deepEqual(grouped.get('m1').map(row => row.user_id), ['u1', 'u2']);
  assert.equal(grouped.has('m2'), false);
});

test('realtime insert and update replace one member row; delete is idempotent', () => {
  const initial = [{ message_id: 'm1', user_id: 'u1', reaction_type: 'like' }];
  const updated = reactions.applyRealtimeEvent(initial, {
    eventType: 'UPDATE',
    new: { message_id: 'm1', conversation_id: 'c1', user_id: 'u1', reaction_type: 'heart' },
    old: initial[0]
  }, 'c1');
  assert.deepEqual(updated.map(row => [row.user_id, row.reaction_type]), [['u1', 'heart']]);
  const removed = reactions.applyRealtimeEvent(updated, {
    eventType: 'DELETE',
    old: { message_id: 'm1', conversation_id: 'c1', user_id: 'u1' }
  }, 'c1');
  assert.deepEqual(removed, []);
  assert.deepEqual(reactions.applyRealtimeEvent(removed, {
    eventType: 'DELETE',
    old: { message_id: 'm1', conversation_id: 'c1', user_id: 'u1' }
  }, 'c1'), []);
});

test('add, switch and remove use only INSERT and DELETE privileges', async () => {
  const database = fakeReactionDatabase();
  const { state, api } = createHarness(database);
  const message = { id: 'm1', conversation_id: 'c1' };

  assert.equal(await api.toggle(message, 'like'), true);
  assert.equal(api.getRows('m1')[0].reaction_type, 'like');
  assert.equal(await api.toggle(message, 'heart'), true);
  assert.equal(api.getRows('m1')[0].reaction_type, 'heart');
  assert.equal(await api.toggle(message, 'heart'), true);
  assert.equal(api.getSnapshot().has('m1'), false);

  assert.deepEqual(database.calls.map(call => call.kind), ['insert', 'delete', 'insert', 'delete']);
  assert.equal(database.rows.size, 0);
  assert.equal(database.calls.some(call => call.kind === 'upsert'), false);
});

test('failed reaction switch restores the previous persisted reaction', async () => {
  const previous = {
    conversation_id: 'c1', message_id: 'm1', user_id: 'u1', reaction_type: 'like'
  };
  const database = fakeReactionDatabase([previous], { failedInserts: 1 });
  const notices = [];
  const { state, api } = createHarness(database, notices);

  assert.equal(await api.load('c1', [{ id: 'm1', conversation_id: 'c1' }], 4), true);
  assert.equal(await api.toggle({ id: 'm1', conversation_id: 'c1' }, 'heart'), false);
  assert.equal(database.rows.get('m1:u1')?.reaction_type, 'like');
  assert.equal(api.getRows('m1')[0].reaction_type, 'like');
  assert.equal(database.calls.map(call => call.kind).join(','), 'delete,insert,insert');
  assert.equal(notices.length, 1);
});

test('failed first insert leaves no optimistic reaction behind', async () => {
  const database = fakeReactionDatabase([], { failedInserts: 1 });
  const notices = [];
  const { state, api } = createHarness(database, [], notices);

  assert.equal(await api.toggle({ id: 'm1', conversation_id: 'c1' }, 'like'), false);
  assert.equal(api.getSnapshot().has('m1'), false);
  assert.equal(database.rows.size, 0);
  assert.equal(notices.length, 1);
});

test('stale conversation cannot mutate a different conversation', async () => {
  const database = fakeReactionDatabase();
  const { state, api } = createHarness(database);
  state.active = { id: 'c2' };
  assert.equal(await api.toggle({ id: 'm1', conversation_id: 'c1' }, 'like'), false);
  assert.equal(database.calls.length, 0);
});

test("factory requires explicitly injected browser dependencies", () => {
  assert.throws(() => reactions.create({
    state: { user: { id: "u1" }, active: { id: "c1" } },
    supabaseClient: {}
  }), /require state, Supabase client, and document/);
});


test('realtime reaction received during load is not overwritten by the older query result', async () => {
  let resolveQuery;
  const client = {
    from(table) {
      assert.equal(table, 'message_reactions');
      return {
        select() { return this; },
        eq() { return this; },
        in() { return new Promise(resolve => { resolveQuery = resolve; }); }
      };
    }
  };
  const { state, api } = createHarness({ client });
  const loadPromise = api.load('c1', [{ id: 'm1', conversation_id: 'c1' }], 4);

  assert.equal(api.handleRealtime({
    eventType: 'INSERT',
    new: {
      conversation_id: 'c1', message_id: 'm1',
      user_id: 'u2', reaction_type: 'heart'
    }
  }, 'c1'), true);

  resolveQuery({ data: [], error: null });
  assert.equal(await loadPromise, true);
  assert.deepEqual(api.getRows('m1').map(row => [row.user_id, row.reaction_type]), [['u2', 'heart']]);
});

test('stale reaction load cannot overwrite the newly active conversation snapshot', async () => {
  const pending = [];
  const client = {
    from(table) {
      assert.equal(table, 'message_reactions');
      return {
        select() { return this; },
        eq() { return this; },
        in() { return new Promise(resolve => pending.push(resolve)); }
      };
    }
  };
  const { state, api } = createHarness({ client });
  const oldLoad = api.load('c1', [{ id: 'm1', conversation_id: 'c1' }], 4);
  state.active = { id: 'c2' };
  const newLoad = api.load('c2', [{ id: 'm2', conversation_id: 'c2' }], 4);

  pending[1]({ data: [{
    conversation_id: 'c2', message_id: 'm2',
    user_id: 'u3', reaction_type: 'like'
  }], error: null });
  assert.equal(await newLoad, true);

  pending[0]({ data: [{
    conversation_id: 'c1', message_id: 'm1',
    user_id: 'u2', reaction_type: 'heart'
  }], error: null });
  assert.equal(await oldLoad, false);
  assert.deepEqual([...api.getSnapshot().keys()], ['m2']);
  assert.equal(api.getRows('m2')[0].user_id, 'u3');
});


test('duplicate rapid toggles for the same user and message are serialized by pending guard', async () => {
  let resolveInsert;
  const calls = [];
  const client = {
    from(table) {
      assert.equal(table, 'message_reactions');
      return {
        insert(payload) {
          calls.push({ kind: 'insert', payload });
          return new Promise(resolve => { resolveInsert = resolve; });
        },
        delete() {
          return { eq() { return this; }, then(resolve) { calls.push({ kind: 'delete' }); resolve({ error: null }); } };
        }
      };
    }
  };
  const { state, api } = createHarness({ client });
  const message = { id: 'm1', conversation_id: 'c1' };
  const first = api.toggle(message, 'like');
  assert.equal(await api.toggle(message, 'heart'), false);
  assert.equal(calls.length, 1);
  resolveInsert({ error: null });
  assert.equal(await first, true);
  assert.equal(api.getRows('m1')[0].reaction_type, 'like');
  assert.equal(calls.length, 1);
});


test('session reset releases an old pending guard so the same user can react after reauthentication', async () => {
  const resolvers = [];
  const calls = [];
  const client = {
    from(table) {
      assert.equal(table, 'message_reactions');
      return {
        insert(payload) {
          calls.push({ ...payload });
          return new Promise(resolve => resolvers.push(resolve));
        },
        delete() {
          return { eq() { return this; }, then(resolve) { resolve({ error: null }); } };
        }
      };
    }
  };
  const { state, api } = createHarness({ client });
  const message = { id: 'm1', conversation_id: 'c1' };

  const oldOperation = api.toggle(message, 'like');
  assert.equal(calls.length, 1);

  api.reset();
  state.messageLoadVersion += 1;
  state.user = { id: 'u1' };
  state.active = { id: 'c1' };

  const newOperation = api.toggle(message, 'heart');
  assert.equal(calls.length, 2, 'a new session must not be blocked by the previous session pending token');

  resolvers[1]({ error: null });
  assert.equal(await newOperation, true);
  resolvers[0]({ error: null });
  assert.equal(await oldOperation, true);
  assert.equal(api.getRows('m1')[0].reaction_type, 'heart');
});


test('reaction cache is private and read APIs return defensive snapshots', async () => {
  const database = fakeReactionDatabase();
  const { state, api } = createHarness(database);
  assert.equal(Object.hasOwn(state, 'reactions'), false);
  await api.toggle({ id: 'm1', conversation_id: 'c1' }, 'like');
  const rows = api.getRows('m1');
  rows[0].reaction_type = 'tampered';
  const snapshot = api.getSnapshot();
  snapshot.clear();
  assert.equal(api.getRows('m1')[0].reaction_type, 'like');
  assert.equal(api.getSnapshot().has('m1'), true);
});
