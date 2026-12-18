import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-history-index.js', import.meta.url), 'utf8');
function create(options = {}) {
  const sandbox = { Set, Object, Array };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox.BizmindMessageHistoryIndex.create(options);
}

test('history index deduplicates IDs and exposes defensive snapshots', () => {
  const index = create({ initialIds: ['m1', 'm1', '', null, 'm2'] });
  assert.equal(index.size, 2);
  const snapshot = index.snapshot();
  snapshot.add('external');
  snapshot.delete('m1');
  assert.equal(index.has('external'), false);
  assert.equal(index.has('m1'), true);
  assert.deepEqual(index.values(), ['m1', 'm2']);
});

test('history index supports rollback replacement and lifecycle clearing', () => {
  const index = create();
  index.add('m1');
  index.add('m2');
  const rollback = index.snapshot();
  index.add('m3');
  index.replace(rollback);
  assert.deepEqual(index.values(), ['m1', 'm2']);
  assert.equal(index.delete('m1'), true);
  assert.equal(index.delete('missing'), false);
  index.clear();
  assert.equal(index.size, 0);
});
