import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-render-index.js', import.meta.url), 'utf8');
function create() {
  const sandbox = { Set, Array, Object };
  sandbox.window = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox.BizmindMessageRenderIndex.create();
}

test('render index exposes membership operations without exposing its backing Set', () => {
  const index = create();
  assert.equal(index.add('m1'), true);
  assert.equal(index.add('m1'), false);
  assert.equal(index.has('m1'), true);
  assert.equal(index.size, 1);
  assert.equal(index.delete('m1'), true);
  assert.equal(index.delete('m1'), false);
  assert.equal(index.size, 0);
  assert.equal(Object.keys(index).includes('ids'), false);
});

test('snapshot and restore are defensive and preserve rendered membership', () => {
  const index = create();
  index.add('m1');
  index.add('m2');
  const snapshot = index.snapshot();
  snapshot.clear();
  assert.equal(index.size, 2);
  index.clear();
  index.restore(['m3', 'm4']);
  const second = index.snapshot();
  second.delete('m3');
  assert.equal(index.has('m3'), true);
  assert.equal(index.has('m4'), true);
  assert.equal(index.size, 2);
});

test('restore accepts iterable snapshots and ignores empty identifiers', () => {
  const index = create();
  index.restore(['m1', '', null, 'm2']);
  assert.deepEqual([...index.snapshot()], ['m1', 'm2']);
});
