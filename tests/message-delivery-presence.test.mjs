import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const viewSource = await readFile(new URL('../modules/user-directory-view-controller.js', import.meta.url), 'utf8');
const receiptStateSource = await readFile(new URL('../modules/conversation-read-state.js', import.meta.url), 'utf8');

function extractFunction(name, input = source) {
  const pattern = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const match = pattern.exec(input);
  assert.ok(match, 'Function not found: ' + name);
  const start = match.index;
  const open = input.indexOf('{', start);
  let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let i = open; i < input.length; i += 1) {
    const char = input[i], next = input[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) { if (escaped) { escaped = false; continue; } if (char === '\\') { escaped = true; continue; } if (char === quote) quote = null; continue; }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') { depth -= 1; if (depth === 0) return input.slice(start, i + 1); }
  }
  throw new Error('Unbalanced function: ' + name);
}

test('receipt timestamps are monotonic under out-of-order realtime and async responses', () => {
  const latest = vm.runInNewContext('(' + extractFunction('latestReceiptTimestamp', receiptStateSource) + ')', { Date });
  assert.equal(latest('2026-12-01T10:00:02.000Z', '2026-12-01T10:00:01.000Z'), '2026-12-01T10:00:02.000Z');
  assert.equal(latest('2026-12-01T10:00:01.000Z', '2026-12-01T10:00:02.000Z'), '2026-12-01T10:00:02.000Z');
  assert.equal(latest(null, 'invalid'), null);
  assert.equal(latest('invalid', '2026-12-01T10:00:02.000Z'), '2026-12-01T10:00:02.000Z');
});

test('membership realtime merges receipt columns without regressing either cursor', () => {
  const context = vm.createContext({ Date });
  context.latestReceiptTimestamp = vm.runInContext('(' + extractFunction('latestReceiptTimestamp', receiptStateSource) + ')', context);
  const merge = vm.runInContext('(' + extractFunction('mergeConversationMemberReceipts', receiptStateSource) + ')', context);
  const merged = merge(
    { user_id: 'u1', role: 'member', last_delivered_at: '2026-12-01T10:00:04Z', last_read_at: '2026-12-01T10:00:03Z' },
    { user_id: 'u1', role: 'admin', last_delivered_at: '2026-12-01T10:00:02Z', last_read_at: '2026-12-01T10:00:05Z' }
  );
  assert.equal(merged.role, 'admin');
  assert.equal(merged.last_delivered_at, '2026-12-01T10:00:04Z');
  assert.equal(merged.last_read_at, '2026-12-01T10:00:05Z');
});

test('receipt writes are independently monotonic at the database filter boundary', () => {
  const fn = extractFunction('markConversationReceipt');
  assert.match(fn, /\.or\('last_delivered_at\.is\.null,last_delivered_at\.lt\.'\+stamp\)/);
  assert.match(fn, /\.or\('last_read_at\.is\.null,last_read_at\.lt\.'\+stamp\)/);
  assert.match(fn, /if\(state\.user\?\.id!==userId\|\|state\.active\?\.id!==conversationId/);
  assert.match(fn, /mergeConversationMemberReceipts\(current/);
  assert.doesNotMatch(fn, /\.update\(patch\)/);
});

test('presence snapshots and async track completions are fenced by channel and authenticated user', () => {
  const fn = extractFunction('startPresence', viewSource);
  assert.match(source, /function startPresence\(\)\{return window\.BizmindUserDirectoryViewController/);
  assert.match(fn, /presenceChannel === channel && state\.user\?\.id === userId/);
  assert.match(fn, /status === 'CHANNEL_ERROR' \|\| status === 'TIMED_OUT' \|\| status === 'CLOSED'/);
  assert.match(fn, /channel\.track\(\{ user_id: userId, online_at: new Date\(\)\.toISOString\(\) \}\)/);
  assert.match(fn, /onlineUserIds = new Set\(\)/);
});

test('typing state is cleared on channel loss and callbacks are fenced to the active conversation', () => {
  const fn = extractFunction('subscribeConversation');
  assert.match(fn, /state\.typingChannel!==typingChannel\|\|state\.active\?\.id!==id/);
  assert.match(fn, /if\(status!=='SUBSCRIBED'\)/);
  assert.match(fn, /clearTimeout\(state\.typingTimer\)/);
  assert.match(fn, /\$\('typing'\)\.textContent=''/);
});
