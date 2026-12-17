import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

const moduleSource = await readFile(new URL('../modules/conversation-realtime-events.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const template = await readFile(new URL('../index.template.html', import.meta.url), 'utf8');

function api() {
  const sandbox = { window: {} };
  vm.runInNewContext(moduleSource, sandbox);
  return sandbox.window.BizmindConversationRealtimeEvents.create();
}

test('Postgres event registration preserves filters, callbacks and channel identity', () => {
  const calls = [];
  const channel = { on(...args) { calls.push(args); return this; } };
  const registrations = [
    { filter: { event: 'INSERT' }, handler: () => 1 },
    { filter: { event: 'UPDATE' }, handler: () => 2 }
  ];
  assert.equal(api().registerPostgresChanges(channel, registrations), channel);
  assert.equal(calls.length, 2);
  assert.equal(calls[0][0], 'postgres_changes');
  assert.equal(calls[0][1], registrations[0].filter);
  assert.equal(calls[0][2], registrations[0].handler);
  assert.equal(calls[1][1], registrations[1].filter);
});

test('Broadcast event registration preserves callback identity', () => {
  const calls = [];
  const channel = { on(...args) { calls.push(args); return this; } };
  const filter = { event: 'typing' };
  const handler = () => {};
  assert.equal(api().registerBroadcast(channel, [{ filter, handler }]), channel);
  assert.equal(calls[0][0], 'broadcast');
  assert.equal(calls[0][1], filter);
  assert.equal(calls[0][2], handler);
});

test('both HTML entry points delegate all 16 Postgres and one typing registration', () => {
  for (const source of [html, template]) {
    assert.ok(source.includes('./modules/conversation-realtime-events.js'));
    assert.ok(source.includes('const conversationRealtimeEvents=window.BizmindConversationRealtimeEvents.create();'));
    assert.ok(source.includes('conversationRealtimeEvents.registerPostgresChanges(channel,'));
    assert.ok(source.includes('conversationRealtimeEvents.registerBroadcast(typingChannel,'));
    const bodyStart = source.indexOf('async function subscribeConversation(openToken=');
    const bodyEnd = source.indexOf('async function editMessage', bodyStart);
    const body = source.slice(bodyStart, bodyEnd);
    assert.equal(body.split(".on('postgres_changes'").length - 1, 0);
    assert.equal(body.split('guardConversationRealtimeHandler(').length - 1, 17);
    const registrationStart = source.indexOf('registerPostgresChanges(channel,[');
    const registrationEnd = source.indexOf('     ]);', registrationStart);
    assert.equal(source.slice(registrationStart, registrationEnd).split('{filter:').length - 1, 16);
  }
});
