import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/group-membership-history-controller.js', import.meta.url), 'utf8');

function create() {
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  return sandbox.window.BizmindGroupMembershipHistoryController.create();
}

test('membership history accepts only the latest request for the same conversation', () => {
  const owner = create();
  const older = owner.beginLoad('account-A', 'group-A', 7);
  const latest = owner.beginLoad('account-A', 'group-A', 7);
  assert.equal(owner.setEvents(latest, 'account-A', 'group-A', 7, [{ id: 'latest' }]), true);
  assert.equal(owner.setEvents(older, 'account-A', 'group-A', 7, [{ id: 'late-older' }]), false);
  assert.equal(owner.getEvents()[0].id, 'latest');
});

test('membership history rejects results after conversation, account or open-version changes', () => {
  const owner = create();
  const token = owner.beginLoad('account-A', 'group-A', 7);
  assert.equal(owner.setEvents(token, 'account-B', 'group-A', 7, [{ id: 'wrong-account' }]), false);
  assert.equal(owner.setEvents(token, 'account-A', 'group-B', 7, [{ id: 'wrong-group' }]), false);
  assert.equal(owner.setEvents(token, 'account-A', 'group-A', 8, [{ id: 'reopened' }]), false);
  assert.equal(owner.getEvents().length, 0);
});

test('clear and session reset invalidate pending membership-history reads and rows', () => {
  const owner = create();
  const token = owner.beginLoad('account-A', 'group-A', 7);
  assert.equal(owner.setEvents(token, 'account-A', 'group-A', 7, [{ id: 'private-event' }]), true);
  assert.equal(owner.clear(), true);
  assert.equal(owner.getEvents().length, 0);
  assert.equal(owner.setEvents(token, 'account-A', 'group-A', 7, [{ id: 'late-event' }]), false);
  const next = owner.beginLoad('account-B', 'group-B', 1);
  owner.setEvents(next, 'account-B', 'group-B', 1, [{ id: 'account-B-event' }]);
  assert.equal(owner.reset(), true);
  assert.equal(owner.getEvents().length, 0);
  assert.equal(owner.isCurrentLoad(next, 'account-B', 'group-B', 1), false);
});

test('Core owns membership history through its controller in both HTML sources', async () => {
  const [template, assembled, session] = await Promise.all([
    readFile(new URL('../index.template.html', import.meta.url), 'utf8'),
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../modules/session-identity-controller.js', import.meta.url), 'utf8')
  ]);
  for (const html of [template, assembled]) {
    assert.doesNotMatch(html, /state\\.membershipEvents/);
    assert.match(html, /membershipHistoryController\\.beginLoad\\(/);
    assert.match(html, /membershipHistoryController\\.setEvents\\(/);
    assert.match(html, /membershipHistoryController\\.getEvents\\(\\)/);
    assert.match(html, /membershipHistoryController\\.clear\\(\\)/);
    assert.match(html, /BizmindGroupMembershipHistoryController\\.create\\(/);
    assert.match(html, /getGroupMembershipHistoryController:\\(\\)=>membershipHistoryController/);
    assert.match(html, /group-membership-history-controller\\.js/);
  }
  assert.match(session, /deps\\.getGroupMembershipHistoryController\\?\\.\\(\\)\\?\\.reset\\?\\.\\(\\)/);
});
