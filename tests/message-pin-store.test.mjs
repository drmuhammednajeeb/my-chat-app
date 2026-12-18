import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-pin-store.js', import.meta.url), 'utf8');
function create(options = {}) {
  const sandbox = { Map, Object, Array };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox.BizmindMessagePinStore.create(options);
}

test('pin store validates message identity and returns defensive rows', () => {
  const store = create();
  const pin = { message_id: 'm1', conversation_id: 'c1', pinned_by: 'u1' };
  assert.equal(store.set('m1', pin), true);
  assert.equal(store.set('other', pin), false);
  const row = store.get('m1');
  row.pinned_by = 'outside';
  assert.equal(store.get('m1').pinned_by, 'u1');
  assert.equal(store.has('m1'), true);
  assert.equal(store.size, 1);
});

test('replace and snapshot never expose the backing Map', () => {
  const store = create();
  store.replace(new Map([
    ['m1', { message_id: 'm1', pinned_by: 'u1' }],
    ['m2', { message_id: 'm2', pinned_by: 'u2' }]
  ]));
  const snapshot = store.snapshot();
  snapshot.get('m1').pinned_by = 'tampered';
  snapshot.clear();
  assert.equal(store.get('m1').pinned_by, 'u1');
  assert.equal(store.values().length, 2);
  store.replace(new Map([['m3', { message_id: 'm3', pinned_by: 'u3' }]]));
  assert.deepEqual(store.values().map(row => row.message_id), ['m3']);
});

test('delete and clear are idempotent and scoped to pin records', () => {
  const store = create({ initialRows: [['m1', { message_id: 'm1' }]] });
  assert.equal(store.delete('m1'), true);
  assert.equal(store.delete('m1'), false);
  store.set('m2', { message_id: 'm2' });
  store.clear();
  assert.equal(store.size, 0);
});
