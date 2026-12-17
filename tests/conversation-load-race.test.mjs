import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const workspaceSource = await readFile(new URL('../modules/conversation-workspace.js', import.meta.url), 'utf8');
const organizationSource = await readFile(new URL('../modules/conversation-organization-controller.js', import.meta.url), 'utf8');

function extractAsyncFunction(name, source = html) {
  const marker = 'async function ' + name + '(';
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, 'missing function: ' + name);
  const open = source.indexOf('{', start);
  let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let i = open; i < source.length; i += 1) {
    const char = source[i], next = source[i + 1];
    if (lineComment) { if (char === '\\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\\\') { escaped = true; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error('unbalanced function: ' + name);
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function makeHarness() {
  const pendingMembers = [deferred(), deferred()];
  let memberListCalls = 0;
  const state = {
    user: { id: 'user-1' },
    conversations: [],
    conversationsLoading: false,
    sidebarView: 'direct'
  };
  const calls = { rendered: 0, toasts: [], perf: [] };
  const client = {
    from(table) {
      const query = {
        columns: '', ids: [],
        select(columns) { this.columns = columns; return this; },
        eq() { return this; },
        in(_column, ids) { this.ids = ids; return this; },
        order() { return this; },
        then(resolve, reject) {
          let result;
          if (table === 'conversation_members' && this.columns === 'conversation_id,role,last_read_at') {
            return pendingMembers[memberListCalls++].promise.then(resolve, reject);
          }
          if (table === 'conversations') {
            result = { data: this.ids.map(id => ({ id, type: 'direct', created_at: '2026-12-01T00:00:00Z' })), error: null };
          } else if (table === 'conversation_members') {
            result = { data: this.ids.map(id => ({ conversation_id: id, user_id: 'user-1', role: 'member', profiles: {} })), error: null };
          } else if (table === 'user_conversation_pins' || table === 'user_conversation_settings') {
            result = { data: [], error: null };
          } else {
            throw new Error('Unexpected table query: ' + table + ' / ' + this.columns);
          }
          return Promise.resolve(result).then(resolve, reject);
        }
      };
      return query;
    },
    rpc(_name, args) {
      return Promise.resolve({ data: [], error: null, args });
    }
  };
  const sandbox = {
    state,
    conversationReadState: { reads: new Map(), setAll(rows) { this.reads = new Map((rows || []).map(row => [row.conversation_id, row.last_read_at])); }, get(id) { return this.reads.get(id) || null; }, set(id, value) { this.reads.set(id, value); }, clear() { this.reads.clear(); } },
    performance: { now: () => 1 },
    recordPerf: (...args) => calls.perf.push(args),
    showListSkeleton() {},
    $: () => ({}),
    supabaseClient: client,
    toast: message => calls.toasts.push(message),
    console,
    renderConversations: () => { calls.rendered += 1; },
    renderMyChannels() {},
    loadDirectChatPreferences: async () => {},
    loadWorkspaceData: async () => {}
  };
  const load = vm.runInNewContext('(' + extractAsyncFunction('loadConversations') + ')', sandbox);
  return { state, calls, pendingMembers, load };
}

test('out-of-order conversation list responses cannot replace the newest committed list', async () => {
  const h = makeHarness();
  const olderRequest = h.load();
  const newerRequest = h.load();

  h.pendingMembers[1].resolve({
    data: [{ conversation_id: 'conversation-new', last_read_at: null }],
    error: null
  });
  assert.equal(await newerRequest, true);
  assert.deepEqual(h.state.conversations.map(item => item.id), ['conversation-new']);

  h.pendingMembers[0].resolve({
    data: [{ conversation_id: 'conversation-old', last_read_at: null }],
    error: null
  });
  assert.equal(await olderRequest, false);
  assert.deepEqual(h.state.conversations.map(item => item.id), ['conversation-new']);
  assert.equal(h.state.conversationsLoading, false);
  assert.equal(h.state.conversationsLoadVersion, 2);
});

test('conversation list requests are fenced to the authenticated user and each async boundary', () => {
  const source = extractAsyncFunction('loadConversations');
  assert.ok(source.includes('const userId=state.user?.id'));
  assert.ok(source.includes('state.conversationsLoadVersion=(Number(state.conversationsLoadVersion)||0)+1'));
  assert.ok(source.includes('state.user?.id===userId'));
  assert.ok(source.split('if(!isCurrent())return false;').length - 1 >= 6);
});

test('preference and workspace hydration reject stale conversation generations', () => {
  const preferences = extractAsyncFunction('loadDirectChatPreferences', organizationSource);
  const workspace = extractAsyncFunction('loadWorkspaceData', workspaceSource);
  const rules = extractAsyncFunction('runWorkspaceClassificationRules', workspaceSource);
  assert.ok(preferences.includes('state.conversationsLoadVersion===requestId'));
  for (const source of [workspace, rules]) {
    assert.ok(source.includes('state.conversationsLoadVersion===conversationLoadVersion'));
    assert.ok(source.includes('state.user?.id===userId'));
  }
  assert.ok(preferences.includes('state.user?.id===userId'));
});


test('conversation workspace is loaded as an isolated classic script after the core script', () => {
  assert.ok(html.includes('<script src="./modules/conversation-workspace.js"></script>'));
  assert.ok(html.includes("document.addEventListener('load'"));
  assert.ok(html.includes("document.addEventListener('error'"));
  assert.ok(html.includes('__conversationWorkspaceScriptMatches(event)'));
  assert.match(html, /window\.__BIZMIND_CONVERSATION_WORKSPACE_STATE__=false/);
  assert.ok(workspaceSource.includes('window.__BIZMIND_CONVERSATION_WORKSPACE_STATE__=true;'));
  assert.ok(html.indexOf('./modules/conversation-workspace.js') > html.indexOf('__bootMainScriptStarted'), 'workspace module must load after the core state owner');
  assert.equal(html.includes('async function loadWorkspaceData('), false);
  assert.equal(html.includes('async function runWorkspaceClassificationRules('), false);
  for (const name of ['loadWorkspaceData', 'runWorkspaceClassificationRules', 'openConversationWorkspace', 'loadPrivateConversationNotes', 'savePrivateConversationNote', 'loadConversationDocuments', 'uploadConversationDocument']) {
    assert.ok(workspaceSource.includes('function ' + name + '(') || workspaceSource.includes('async function ' + name + '('), 'missing workspace function: ' + name);
  }
});

test('authenticated startup waits for the workspace classic script to finish executing', async () => {
  const source = extractAsyncFunction('enterApp');
  const readiness = deferred();
  const calls = [];
  const sandbox = {
    __conversationWorkspaceReady: readiness.promise,
    authLifecycleVersion: 4,
    appEntryPromise: null,
    appEntryUserId: null,
    authError: message => calls.push(['error', message]),
    enterAppInternal: async (user, version) => {
      calls.push(['enter', user.id, version]);
      return true;
    }
  };
  const enterApp = vm.runInNewContext('(' + source + ')', sandbox);
  const startup = enterApp({ id: 'user-1' });
  await Promise.resolve();
  assert.deepEqual(calls, [], 'authenticated entry must not begin before module readiness');
  readiness.resolve(true);
  assert.equal(await startup, true);
  assert.deepEqual(calls, [['enter', 'user-1', 4]]);
});

test('workspace script load failure stops authenticated startup cleanly', async () => {
  const source = extractAsyncFunction('enterApp');
  const readiness = deferred();
  const calls = [];
  const sandbox = {
    __conversationWorkspaceReady: readiness.promise,
    authLifecycleVersion: 4,
    appEntryPromise: null,
    appEntryUserId: null,
    authError: message => calls.push(['error', message]),
    enterAppInternal: async () => { calls.push(['enter']); return true; }
  };
  const enterApp = vm.runInNewContext('(' + source + ')', sandbox);
  const startup = enterApp({ id: 'user-1' });
  readiness.resolve(false);
  assert.equal(await startup, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'error');
  assert.match(calls[0][1], /تعذر تهيئة مساحة المحادثات/);
});

test('workspace readiness is signalled by the module after execution and script failure is handled', () => {
  assert.match(html, /const __conversationWorkspaceReady=new Promise\(resolve=>\{/);
  assert.match(html, /document\.addEventListener\('load',event=>/);
  assert.match(html, /document\.addEventListener\('error',event=>\{if\(__conversationWorkspaceScriptMatches\(event\)\)/);
  assert.ok(html.indexOf('const __conversationWorkspaceReady=') < html.indexOf('async function enterApp(user)'));
  assert.ok(workspaceSource.indexOf('async function uploadConversationDocument') < workspaceSource.indexOf('window.__BIZMIND_CONVERSATION_WORKSPACE_READY__?.(true)'));
});
