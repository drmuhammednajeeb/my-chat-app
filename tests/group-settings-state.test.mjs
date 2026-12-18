import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../modules/group-settings-state.js', import.meta.url), 'utf8');
function createOwner() {
  const context = vm.createContext({});
  context.window = context;
  vm.runInContext(source, context);
  return context.BizmindGroupSettingsState.create();
}

test('group settings are private to the owner and scoped reads reject another conversation', () => {
  const owner = createOwner();
  owner.set({ conversation_id: 'group-a', theme_color: 'blue' });
  assert.equal(owner.get().theme_color, 'blue');
  assert.equal(owner.get('group-a').theme_color, 'blue');
  assert.equal(owner.get('group-b'), null);
});

test('newer reads and writes invalidate older load tokens', () => {
  const owner = createOwner();
  const first = owner.beginLoad();
  assert.equal(owner.isCurrentLoad(first), true);
  const second = owner.beginLoad();
  assert.equal(owner.isCurrentLoad(first), false);
  assert.equal(owner.isCurrentLoad(second), true);
  const write = owner.beginWrite();
  assert.equal(owner.isCurrentLoad(second), false);
  assert.equal(owner.isCurrentWrite(write), true);
  owner.invalidate();
  assert.equal(owner.isCurrentWrite(write), false);
});

test('per-conversation saves are serialized without coupling separate groups', async () => {
  const owner = createOwner();
  const events = [];
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const first = owner.enqueueSave('group-a', async () => { events.push('a1:start'); await gate; events.push('a1:end'); });
  const second = owner.enqueueSave('group-a', async () => { events.push('a2'); });
  const other = owner.enqueueSave('group-b', async () => { events.push('b1'); });
  await other;
  await Promise.resolve();
  assert.deepEqual(events, ['a1:start', 'b1']);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(events, ['a1:start', 'b1', 'a1:end', 'a2']);
  assert.equal(owner.getPendingSaveCount(), 0);
});

test('session reset releases old save queues so a replacement session is not blocked', async () => {
  const owner = createOwner();
  let releaseOld;
  const oldGate = new Promise(resolve => { releaseOld = resolve; });
  const oldSave = owner.enqueueSave('group-a', () => oldGate);
  assert.equal(owner.getPendingSaveCount(), 1);
  owner.reset();
  assert.equal(owner.getPendingSaveCount(), 0);
  let replacementStarted = false;
  const replacement = owner.enqueueSave('group-a', async () => { replacementStarted = true; return true; });
  assert.equal(await replacement, true);
  assert.equal(replacementStarted, true);
  releaseOld(false);
  await oldSave;
  assert.equal(owner.getPendingSaveCount(), 0);
});

test('session reset clears settings and invalidates pending lifecycle tokens', () => {
  const owner = createOwner();
  owner.set({ conversation_id: 'group-a', theme_color: 'rose' });
  const load = owner.beginLoad();
  const write = owner.beginWrite();
  assert.equal(owner.reset(), true);
  assert.equal(owner.get(), null);
  assert.equal(owner.isCurrentLoad(load), false);
  assert.equal(owner.isCurrentWrite(write), false);
  assert.equal(owner.getLifecycleGeneration(), 1);
});


test('group settings snapshots isolate caller-owned objects and freeze nested values', () => {
  const owner = createOwner();
  const input = {
    conversation_id: 'group-a',
    theme_color: 'blue',
    policy: { allowed_roles: ['owner', 'admin'] }
  };
  owner.set(input);
  assert.equal(Object.getPrototypeOf(owner.get()), Object.getPrototypeOf(input));
  input.theme_color = 'red';
  input.policy.allowed_roles.push('member');

  const snapshot = owner.get('group-a');
  assert.equal(snapshot.theme_color, 'blue');
  assert.deepEqual(Array.from(snapshot.policy.allowed_roles), ['owner', 'admin']);
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.policy), true);
  assert.equal(Object.isFrozen(snapshot.policy.allowed_roles), true);
  assert.throws(() => { snapshot.theme_color = 'green'; }, TypeError);
  assert.throws(() => { snapshot.policy.allowed_roles.push('guest'); }, TypeError);
  assert.equal(owner.get('group-a').theme_color, 'blue');
});

test('group settings getters do not expose mutable owner-held references', () => {
  const owner = createOwner();
  owner.set({ conversation_id: 'group-a', preferences: { pinned: ['one'] } });
  const first = owner.get();
  const second = owner.get('group-a');
  assert.equal(first, second);
  assert.equal(Object.isFrozen(first.preferences), true);
  assert.throws(() => { first.preferences.pinned[0] = 'changed'; }, TypeError);
  assert.equal(owner.get().preferences.pinned[0], 'one');
});
