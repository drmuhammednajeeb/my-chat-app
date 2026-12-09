import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../services/chat-message-repository.js', import.meta.url), 'utf8');
function fixture() {
  const calls = [];
  function query(table) {
    const q = { table, steps: [] };
    for (const method of ['select','eq','gt','order','limit','in','or','insert','delete','maybeSingle']) {
      q[method] = (...args) => { q.steps.push([method, ...args]); return q; };
    }
    q.then = (resolve, reject) => Promise.resolve({ data: [], error: null, query: q }).then(resolve, reject);
    calls.push(q);
    return q;
  }
  const client = { from: query, rpc: async (...args) => { calls.push({ rpc: args }); return { data: [], error: null }; } };
  const context = { window: {}, globalThis: {} };
  vm.runInNewContext(source, context);
  return { repository: context.window.BizmindChatMessageRepository.create({ supabaseClient: client }), calls };
}

test('repository exposes a frozen, narrow API without returning the raw client', () => {
  const { repository } = fixture();
  assert.equal(Object.isFrozen(repository), true);
  assert.deepEqual(Object.keys(repository).sort(), [
    'deleteMessageForEveryone','deleteOwnReaction','fetchLatestPage','fetchOlderPage',
    'fetchReplyParents','getOwnReaction','hideMessageForUser','insertReaction',
    'listReactions','loadHiddenMessageIds'
  ].sort());
  assert.equal('supabaseClient' in repository, false);
});

test('latest page is scoped to conversation, cutoff and bounded ordering', async () => {
  const { repository, calls } = fixture();
  await repository.fetchLatestPage({ conversationId: 'c1', clearedBefore: '2026-01-01', limit: 50 });
  assert.equal(calls[0].table, 'chat_messages');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].steps)), [
    ['select','*'], ['eq','conversation_id','c1'], ['gt','created_at','2026-01-01'],
    ['order','created_at',{ascending:false}], ['order','id',{ascending:false}], ['limit',50]
  ]);
});

test('older page requires a complete cursor and preserves deterministic tie-breaking', async () => {
  const { repository, calls } = fixture();
  await assert.rejects(repository.fetchOlderPage({ conversationId: 'c1' }), /complete cursor/);
  await repository.fetchOlderPage({ conversationId: 'c1', cursor: { created_at: 't1', id: 'm1' } });
  assert.ok(calls[0].steps.some(step => step[0] === 'or' && step[1].includes('id.lt.m1')));
});

test('user-hidden records always require and scope both user and conversation', async () => {
  const { repository, calls } = fixture();
  await assert.rejects(repository.loadHiddenMessageIds({ conversationId: 'c1' }), /userId/);
  await repository.loadHiddenMessageIds({ userId: 'u1', conversationId: 'c1' });
  await repository.hideMessageForUser({ userId: 'u1', conversationId: 'c1', messageId: 'm1' });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].steps.slice(1))), [['eq','user_id','u1'],['eq','conversation_id','c1']]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].steps)), [['insert',{user_id:'u1',conversation_id:'c1',message_id:'m1'}]]);
});

test('secure deletion delegates only to the approved RPC', async () => {
  const { repository, calls } = fixture();
  await repository.deleteMessageForEveryone('m1');
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].rpc)), ['delete_message_secure',{p_message_id:'m1'}]);
});

test('reaction operations remain conversation and user scoped', async () => {
  const { repository, calls } = fixture();
  await repository.listReactions({ conversationId:'c1', messageIds:['m1','m1','m2'] });
  await repository.getOwnReaction({ conversationId:'c1', messageId:'m1', userId:'u1' });
  await repository.insertReaction({ conversation_id:'c1', message_id:'m1', user_id:'u1', reaction_type:'like' });
  await repository.deleteOwnReaction({ conversationId:'c1', messageId:'m1', userId:'u1' });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].steps.at(-1))), ['in','message_id',['m1','m2']]);
  assert.ok(calls[1].steps.some(step => step[0] === 'eq' && step[1] === 'user_id' && step[2] === 'u1'));
  assert.equal(calls[2].table, 'message_reactions');
  assert.ok(calls[3].steps.some(step => step[0] === 'eq' && step[1] === 'user_id' && step[2] === 'u1'));
});
