import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
const moduleSource = await readFile(new URL('../modules/personal-chat-realtime-events.js', import.meta.url), 'utf8');
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const template = await readFile(new URL('../index.template.html', import.meta.url), 'utf8');
function api() { const sandbox = { window: {} }; vm.runInNewContext(moduleSource, sandbox); return sandbox.window.BizmindPersonalChatRealtimeEvents.create(); }
test('personal chat registrar preserves filters, callbacks and channel identity', () => {
  const calls = [], channel = { on(...args) { calls.push(args); return this; } };
  const registrations = [{ filter: { event: '*', table: 'chat_lists' }, handler: () => 1 }, { filter: { event: '*', table: 'chat_list_items' }, handler: () => 2 }];
  assert.equal(api().registerPostgresChanges(channel, registrations), channel);
  assert.equal(calls.length, 2); assert.equal(calls[0][0], 'postgres_changes');
  assert.equal(calls[0][1], registrations[0].filter); assert.equal(calls[0][2], registrations[0].handler);
});
test('both HTML entry points delegate all ten personal-chat event registrations', () => {
  for (const source of [html, template]) {
    assert.ok(source.includes('./modules/personal-chat-realtime-events.js'));
    assert.ok(source.includes('const personalChatRealtimeEvents=window.BizmindPersonalChatRealtimeEvents.create();'));
    const bodyStart = source.indexOf('async function subscribePersonalChatData()'), bodyEnd = source.indexOf('async function loadCustomLists', bodyStart);
    const body = source.slice(bodyStart, bodyEnd);
    assert.ok(body.includes('personalChatRealtimeEvents.registerPostgresChanges(channel,'));
    assert.equal(body.split(".on('postgres_changes'").length - 1, 0);
    const start = body.indexOf('registerPostgresChanges(channel,['), end = body.indexOf('     ]);', start);
    assert.equal(body.slice(start, end).split('{filter:').length - 1, 10);
  }
});
