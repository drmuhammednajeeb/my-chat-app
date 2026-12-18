import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-reply-parent-cache.js', import.meta.url), 'utf8');
function create(options = {}) {
  const sandbox = { Map, Object, Array };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox.BizmindMessageReplyParentCache.create(options);
}

test('reply-parent cache validates keys and returns defensive row copies', () => {
  const cache = create();
  const parent = { id: 'p1', conversation_id: 'c1', content: 'quoted text' };
  assert.equal(cache.set('p1', parent), true);
  assert.equal(cache.set('wrong-key', parent), false);
  const result = cache.get('p1');
  result.content = 'mutated outside';
  assert.equal(cache.get('p1').content, 'quoted text');
  assert.equal(cache.has('p1'), true);
  assert.equal(cache.size, 1);
});

test('replace, snapshot and restore do not expose the private backing Map', () => {
  const cache = create();
  cache.replace(new Map([['p1', { id: 'p1', content: 'one' }], ['p2', { id: 'p2', content: 'two' }]]));
  const snapshot = cache.snapshot();
  snapshot.get('p1').content = 'tampered';
  snapshot.clear();
  assert.equal(cache.get('p1').content, 'one');
  cache.clear();
  cache.restore(new Map([['p3', { id: 'p3', content: 'three' }]]));
  assert.equal(cache.has('p3'), true);
  assert.equal(cache.size, 1);
});

test('delete and clear remove only cached reply parents', () => {
  const cache = create({ initialRows: [['p1', { id: 'p1' }]] });
  cache.set('p2', { id: 'p2' });
  assert.equal(cache.delete('p1'), true);
  assert.equal(cache.delete('p1'), false);
  cache.clear();
  assert.equal(cache.size, 0);
});
