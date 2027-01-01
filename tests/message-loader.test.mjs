import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-loader.js', import.meta.url), 'utf8');
const timelineStoreSource = await readFile(new URL('../modules/message-timeline-store.js', import.meta.url), 'utf8');
const renderIndexSource = await readFile(new URL('../modules/message-render-index.js', import.meta.url), 'utf8');
const repositorySource = await readFile(new URL('../services/chat-message-repository.js', import.meta.url), 'utf8');
const sandbox = { console, Date, Set, Map, Array, Number, String, Promise, Object, setTimeout, clearTimeout };
sandbox.window = sandbox;
vm.runInNewContext(repositorySource, sandbox, { filename: 'chat-message-repository.js' });
vm.runInNewContext(timelineStoreSource, sandbox, { filename: 'message-timeline-store.js' });
vm.runInNewContext(renderIndexSource, sandbox, { filename: 'message-render-index.js' });
vm.runInNewContext(source, sandbox, { filename: 'message-loader.js' });
const { loadMessages } = sandbox.BizmindMessageLoader;

class Element {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.children = [];
    this.childNodes = this.children;
    this.dataset = {};
    this.className = '';
    this.textContent = '';
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.clientHeight = 100;
    this.style = {};
  }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this.childNodes = this.children; }
  querySelectorAll(selector) { return selector === '.message' ? this.children.filter(node => node.className === 'message') : []; }
  getBoundingClientRect() { return { top: 0, bottom: 100 }; }
}
function queryResult(result, hooks = {}) {
  const query = {
    select() { return this; },
    eq() { return this; },
    gt() { return this; },
    in() { return this; },
    order() { return this; },
    limit() { return this; },
    then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); }
  };
  return query;
}
function harness({ rows = [], error = null, render = null, metadata = {}, beforeResolve = null } = {}) {
  const area = new Element('section');
  const renderIndex = sandbox.BizmindMessageRenderIndex.create({ initialIds: ['old'] });
  const state = {
    active: { id: 'conversation-1' },
    messageLoadVersion: 0,
    messageTimelineConversationId: 'conversation-1',
    messages: [{ id: 'old', conversation_id: 'conversation-1', created_at: '2025-12-31T00:00:00Z' }],
    replyMessages: new Map(),
    diagnostics: {},
    activeChatPreference: null
  };
  const oldNode = new Element('article'); oldNode.className = 'message'; oldNode.dataset.messageId = 'old';
  area.append(oldNode);
  const calls = { render: [], receipt: 0, toast: [], logs: [] };
  const compareMessagesChronologically = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
  const timelineStore = sandbox.BizmindMessageTimelineStore.create({ state, compare: compareMessagesChronologically });
  const supabaseClient = {
    rpc() { return Promise.resolve({ data: null, error: null }); },
    from(table) {
      if (table === 'chat_messages') return queryResult({ data: rows, error }, {
        then: beforeResolve
      });
      throw new Error('Unexpected table: ' + table);
    }
  };
  const repository = sandbox.window.BizmindChatMessageRepository.create({ supabaseClient });
  const deps = {
    state, $: () => area, supabaseClient, repository, timelineStore, renderIndex,
    document: { visibilityState: 'visible', createElement: tag => new Element(tag) },
    updateNewMessagesIndicator() {},
    diagLog: (...args) => calls.logs.push(args),
    recordPerf() {},
    compareMessagesChronologically,
    loadMessagePins: async () => metadata.pins ?? true,
    loadPrivateReplyContexts: async () => metadata.privateReplies ?? true,
    renderMessage: async message => {
      calls.render.push(message.id);
      if (render) return render(message, area, state);
      const node = new Element('article'); node.className = 'message'; node.dataset.messageId = message.id;
      area.append(node); renderIndex.add(message.id); return true;
    },
    markConversationReceipt: async () => { calls.receipt += 1; },
    toast: message => calls.toast.push(message),
    performance: { now: () => 10 }
  };
  return { area, state, calls, deps, oldNode, renderIndex };
}

test('empty conversation completes without scope errors and renders a deliberate empty state', async () => {
  const h = harness({ rows: [] });
  assert.equal(await loadMessages(h.deps), true);
  assert.equal(h.area.children.length, 1);
  assert.equal(h.area.children[0].children[0].textContent, 'بداية محادثة جديدة');
  assert.equal(h.calls.receipt, 1);
  assert.equal(h.state.isLoadingMessages, false);
  assert.equal(h.state.messageTimelineConversationId, 'conversation-1');
});

test('populated conversation renders all rows and marks receipt once', async () => {
  const rows = [
    { id: 'm2', conversation_id: 'conversation-1', created_at: '2026-01-02T00:00:00Z' },
    { id: 'm1', conversation_id: 'conversation-1', created_at: '2026-01-01T00:00:00Z' }
  ];
  const h = harness({ rows });
  assert.equal(await loadMessages(h.deps), true);
  assert.deepEqual(h.calls.render, ['m1', 'm2']);
  assert.equal(h.state.messages.length, 2);
  assert.equal(h.calls.receipt, 1);
  assert.equal(h.state.hasMoreMessages, false);
});

test('optional pin and private-reply metadata failures do not block authoritative message rendering', async () => {
  const rows = [{ id: 'm1', conversation_id: 'conversation-1', created_at: '2026-01-01T00:00:00Z' }];
  const h = harness({ rows, metadata: { pins: Promise.reject(new Error('pins offline')), privateReplies: Promise.reject(new Error('private replies offline')) } });
  assert.equal(await loadMessages(h.deps), true);
  assert.deepEqual(h.calls.render, ['m1']);
});

test('never-settling optional metadata cannot block the authoritative message timeline', async () => {
  const rows = [{ id: 'm1', conversation_id: 'conversation-1', created_at: '2026-01-01T00:00:00Z' }];
  const never = new Promise(() => {});
  const h = harness({ rows, metadata: { pins: never, privateReplies: never } });
  h.deps.loadMessageReactions = () => never;
  h.deps.optionalMetadataTimeoutMs = 5;

  assert.equal(await loadMessages(h.deps), true);
  assert.deepEqual(h.calls.render, ['m1']);
  assert.equal(h.state.messageTimelineConversationId, 'conversation-1');
  assert.equal(h.state.isLoadingMessages, false);
});

test('transient server errors retry the authoritative history read once', async () => {
  const rows = [{ id: 'm1', conversation_id: 'conversation-1', created_at: '2026-01-01T00:00:00Z' }];
  const h = harness({ rows });
  let attempts = 0;
  h.deps.repository = {
    async fetchLatestPage() {
      attempts += 1;
      if (attempts === 1) return { data: null, error: { status: 503, message: 'temporary service unavailable' } };
      return { data: rows, error: null };
    }
  };
  assert.equal(await loadMessages(h.deps), true);
  assert.equal(attempts, 2);
  assert.deepEqual(h.calls.render, ['m1']);
});

test('never-settling authoritative history fetch is bounded and releases loading state', async () => {
  const h = harness();
  h.deps.repository = { fetchLatestPage: () => new Promise(() => {}) };
  h.deps.messageHistoryTimeoutMs = 1000;
  assert.equal(await loadMessages(h.deps), false);
  assert.equal(h.state.isLoadingMessages, false);
  assert.match(h.state.diagnostics.lastFetchError, /timed out/);
  assert.equal(h.area.children[0], h.oldNode);
});

test('same-conversation fetch failure preserves the rendered timeline and message state', async () => {
  const h = harness({ error: new Error('network unavailable') });
  const beforeMessages = h.state.messages;
  assert.equal(await loadMessages(h.deps), false);
  assert.equal(h.area.children[0], h.oldNode);
  assert.equal(h.state.messages, beforeMessages);
  assert.equal(h.renderIndex.has('old'), true);
  assert.equal(h.state.isLoadingMessages, false);
  assert.ok(h.state.diagnostics.lastFetchError);
});

test('stale request cannot render into a conversation opened while fetch is pending', async () => {
  let resolveQuery;
  const pending = new Promise(resolve => { resolveQuery = resolve; });
  const h = harness();
  h.deps.supabaseClient.from = () => ({
    select() { return this; }, eq() { return this; }, gt() { return this; },
    order() { return this; }, limit() { return pending; }
  });
  const operation = loadMessages(h.deps);
  await Promise.resolve();
  h.state.active = { id: 'conversation-2' };
  resolveQuery({ data: [{ id: 'late', conversation_id: 'conversation-1', created_at: '2026-01-03T00:00:00Z' }], error: null });
  assert.equal(await operation, false);
  assert.deepEqual(h.calls.render, []);
});

test('failed render rolls back the entire timeline instead of leaving a partial transcript', async () => {
  const rows = [{ id: 'new', conversation_id: 'conversation-1', created_at: '2026-01-02T00:00:00Z' }];
  const h = harness({ rows, render: async () => false });
  assert.equal(await loadMessages(h.deps), false);
  assert.equal(h.area.children[0], h.oldNode);
  assert.deepEqual(h.state.messages.map(message => message.id), ['old']);
  assert.equal(h.renderIndex.has('old'), true);
  assert.equal(h.state.isLoadingMessages, false);
});

test('source declares render completion before the empty/populated branch', async () => {
  const declaration = source.indexOf('let allMessagesRendered = true;');
  const emptyBranch = source.indexOf('if (!messages.length)');
  assert.ok(declaration >= 0 && emptyBranch > declaration);
});


test('overlapping loads serialize and roll back a superseded partial render before the next commit', async () => {
  const rows = [
    { id: 'm2', conversation_id: 'conversation-1', created_at: '2026-01-02T00:00:00Z' },
    { id: 'm1', conversation_id: 'conversation-1', created_at: '2026-01-01T00:00:00Z' }
  ];
  let releaseFirst, startedFirst;
  const gate = new Promise(resolve => { releaseFirst = resolve; });
  const started = new Promise(resolve => { startedFirst = resolve; });
  const h = harness({ rows });
  let renderCalls = 0;
  h.deps.renderMessage = async message => {
    renderCalls += 1;
    if (renderCalls === 1) {
      const partial = new Element('article'); partial.className = 'message'; partial.dataset.messageId = message.id;
      h.area.append(partial); h.renderIndex.add(message.id);
      startedFirst();
      await gate;
      return true;
    }
    const node = new Element('article'); node.className = 'message'; node.dataset.messageId = message.id;
    h.area.append(node); h.renderIndex.add(message.id);
    return true;
  };
  const first = loadMessages(h.deps);
  await started;
  const second = loadMessages(h.deps);
  releaseFirst();
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.deepEqual(h.area.children.filter(node => node.className === 'message').map(node => node.dataset.messageId), ['m1', 'm2']);
  assert.equal(h.renderIndex.size, 2);
  assert.equal(h.state.isLoadingMessages, false);
});


test('server refresh never overwrites a newer realtime edit or deletion tombstone', () => {
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
  const fetched = [
    { id: 'edited', conversation_id: 'conversation-1', content: 'stale server body', created_at: '2026-01-01T10:00:00Z' },
    { id: 'deleted', conversation_id: 'conversation-1', content: 'old body', created_at: '2026-01-01T11:00:00Z' }
  ];
  const realtime = [
    { ...fetched[0], content: 'new realtime body', updated_at: '2026-01-01T10:05:00Z' },
    { ...fetched[1], content: null, deleted_at: '2026-01-01T11:05:00Z' }
  ];
  const merged = sandbox.BizmindMessageLoader.mergeWindow(
    realtime, fetched, 'conversation-1', '2026-01-01T09:59:00Z', null, compare, new Set()
  );
  assert.equal(merged.find(message => message.id === 'edited').content, 'new realtime body');
  assert.equal(merged.find(message => message.id === 'deleted').deleted_at, '2026-01-01T11:05:00Z');
});

test('message reconciliation retains explicitly loaded older history and excludes unrelated or untracked rows', () => {
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
  // Keep the server window below 50 rows so only the explicit history marker
  // can preserve the older row; the full-page retention path must not mask it.
  const fetched = Array.from({ length: 49 }, (_, index) => ({
    id: 'page-' + index,
    conversation_id: 'conversation-1',
    created_at: new Date(Date.UTC(2026, 0, 2, 0, 0, 48 - index)).toISOString()
  }));
  const loadedHistory = {
    id: 'older-loaded',
    conversation_id: 'conversation-1',
    created_at: '2026-01-01T23:59:00Z'
  };
  const untrackedHistory = {
    id: 'older-not-loaded',
    conversation_id: 'conversation-1',
    created_at: '2026-01-01T23:58:00Z'
  };
  const unrelated = {
    id: 'other-chat',
    conversation_id: 'conversation-2',
    created_at: '2026-01-03T00:00:00Z'
  };
  const merged = sandbox.BizmindMessageLoader.mergeWindow(
    [loadedHistory, untrackedHistory, unrelated], fetched, 'conversation-1',
    '2026-01-02T00:00:00Z', null, compare, new Set(['older-loaded'])
  );
  assert.ok(merged.some(message => message.id === 'older-loaded'));
  assert.equal(merged.some(message => message.id === 'older-not-loaded'), false);
  assert.equal(merged.some(message => message.id === 'other-chat'), false);
  assert.equal(merged.length, 50);
});

test('cleared-before boundary is strict and filters messages at or before the cutoff', () => {
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at);
  const cutoff = '2026-01-02T00:00:00Z';
  const rows = [
    { id: 'before', conversation_id: 'conversation-1', created_at: '2026-01-01T23:59:59Z' },
    { id: 'at-boundary', conversation_id: 'conversation-1', created_at: cutoff },
    { id: 'after', conversation_id: 'conversation-1', created_at: '2026-01-02T00:00:01Z' }
  ];
  const merged = sandbox.BizmindMessageLoader.mergeWindow(
    rows, rows, 'conversation-1', cutoff, cutoff, compare, new Set()
  );
  assert.deepEqual(merged.map(message => message.id), ['after']);
});

test('render rollback cannot restore a hard-deleted row from its pre-render snapshot', async () => {
  const rows = [
    { id: 'new-1', conversation_id: 'conversation-1', created_at: '2026-01-01T00:00:00Z' },
    { id: 'new-2', conversation_id: 'conversation-1', created_at: '2026-01-02T00:00:00Z' }
  ];
  const h = harness({ rows });
  h.state.messageHardDeletedIds = new Map([['conversation-1', new Set()]]);
  h.state.replyMessages.set('old', { id: 'old', conversation_id: 'conversation-1', content: 'cached parent' });
  let count = 0;
  h.deps.renderMessage = async message => {
    count += 1;
    if (count === 1) {
      h.state.messageHardDeletedIds.get('conversation-1').add('old');
      h.deps.timelineStore.remove('old', { conversationId: 'conversation-1' });
      h.renderIndex.delete('old');
      h.area.children = h.area.children.filter(node => node.dataset?.messageId !== 'old');
      const node = new Element('article'); node.className = 'message'; node.dataset.messageId = message.id;
      h.area.append(node); h.renderIndex.add(message.id); return true;
    }
    return false;
  };
  assert.equal(await loadMessages(h.deps), false);
  assert.deepEqual(Array.from(h.state.messages, message => message.id), []);
  assert.equal(h.renderIndex.has('old'), false);
  assert.equal(h.state.replyMessages.has('old'), false);
  assert.equal(h.area.querySelectorAll('.message').some(node => node.dataset.messageId === 'old'), false);
  assert.equal(h.area.querySelectorAll('.message').length, 0);
});


test('clear-before invalidation fences pending loads and clears pre-boundary timeline metadata', () => {
  const h = harness();
  h.state.messagePollGeneration = 4;
  h.state.messagePollBusy = true;
  h.state.messagePollCursor = { id: 'old' };
  h.state.messagePollLastCheckedAt = '2026-01-01T00:00:00Z';
  h.state.messagePollOffset = 12;
  h.state.loadedHistoryIds = new Set(['old']);
  h.state.renderingMessageIds = new Set(['old']);
  h.state.privateReplyContexts = new Map([['old', { quoted_content: 'old quote' }]]);
  h.state.pinnedMessages = new Map([['old', {}]]);
  h.state.messageHardDeletedIds = new Map([['conversation-1', new Set(['hard-deleted'])]]);
  h.state.replyTarget = { id: 'old' };
  h.state.editTarget = { id: 'old' };
  const oldLoadVersion = h.state.messageLoadVersion;
  const oldPollGeneration = h.state.messagePollGeneration;
  assert.equal(sandbox.BizmindMessageLoader.invalidateVisibilityBoundary(h.state, 'conversation-1', h.deps.timelineStore, h.renderIndex), true);
  assert.equal(h.state.messageLoadVersion, oldLoadVersion + 1);
  assert.equal(h.state.messagePollGeneration, oldPollGeneration + 1);
  assert.equal(h.state.messagePollBusy, false);
  assert.equal(h.state.messagePollCursor, null);
  assert.equal(h.state.messagePollLastCheckedAt, null);
  assert.equal(h.state.messagePollOffset, 0);
  assert.equal(h.state.messageLoadPromise, null);
  assert.equal(h.state.isLoadingMessages, false);
  assert.equal(h.state.hasMoreMessages, false);
  assert.equal(h.state.loadingOlderMessages, false);
  assert.equal(h.state.loadingOlderRequestId, null);
  assert.equal(h.state.batchRenderingMessages, false);
  assert.equal(h.state.messages.length, 0);
  assert.equal(h.renderIndex.size, 0);
  assert.equal(h.state.renderingMessageIds.size, 0);
  assert.equal(h.state.loadedHistoryIds.size, 0);
  assert.equal(h.state.replyMessages.size, 0);
  assert.equal(h.state.privateReplyContexts.size, 0);
  assert.equal(h.state.pinnedMessages.size, 0);
  assert.equal(h.state.messageHardDeletedIds.get('conversation-1').has('hard-deleted'), true);
  assert.equal(sandbox.BizmindMessageLoader.invalidateVisibilityBoundary(h.state, 'other-conversation', h.deps.timelineStore, h.renderIndex), false);
});


test('jump-to-message fails closed before querying when hidden-message readiness is unknown', async () => {
  const state = { active: { id: 'conversation-1' }, hiddenMessageIdsReady: false };
  let queries = 0;
  const notices = [];
  const result = await sandbox.BizmindMessageLoader.jumpToMessage({
    state,
    $: () => null,
    document: { querySelectorAll: () => [] },
    supabaseClient: { from() { queries += 1; throw new Error('must not query'); } },
    timelineStore: { replace() {} },
    toast: message => notices.push(message)
  }, 'hidden-target');
  assert.equal(result, false);
  assert.equal(queries, 0);
  assert.equal(notices.length, 1);
  assert.equal(state.isLoadingMessages, undefined);
});

test('jump-to-message scrolls an existing visible row without starting a fetch', async () => {
  const state = { active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, hiddenMessageIds: new Set() };
  const events = [];
  const row = {
    dataset: { messageId: 'already-rendered' },
    classList: { add: value => events.push(['add', value]), remove: value => events.push(['remove', value]) },
    scrollIntoView: options => events.push(['scroll', options])
  };
  let queries = 0;
  const result = await sandbox.BizmindMessageLoader.jumpToMessage({
    state,
    $: () => null,
    document: { querySelectorAll: () => [row] },
    supabaseClient: { from() { queries += 1; throw new Error('existing rows must not fetch'); } },
    timelineStore: { replace() {} }
  }, 'already-rendered');
  assert.equal(result, true);
  assert.equal(queries, 0);
  assert.equal(events[0][0], 'scroll');
  assert.equal(events[0][1].behavior, 'smooth');
  assert.equal(events[0][1].block, 'center');
  assert.deepEqual(events[1], ['add', 'flash']);
});

test('jump-to-message reconciles realtime inserts and excludes hidden and hard-deleted rows', async () => {
  const conversationId = 'conversation-1';
  const target = { id: 'target', conversation_id: conversationId, created_at: '2026-01-02T00:00:00Z' };
  const hardDeleted = { id: 'deleted', conversation_id: conversationId, created_at: '2026-01-01T00:00:00Z' };
  const hidden = { id: 'hidden', conversation_id: conversationId, created_at: '2026-01-03T00:00:00Z' };
  const realtime = { id: 'realtime', conversation_id: conversationId, created_at: '2026-01-04T00:00:00Z' };
  const state = {
    active: { id: conversationId }, user: { id: 'user-1' }, hiddenMessageIdsReady: true,
    hiddenMessageIds: new Set(['hidden']), messageLoadVersion: 0, messages: [],
    messageHardDeletedIds: new Map([[conversationId, new Set(['deleted'])]]),
    messageIds: new Set(), renderingMessageIds: new Set(), replyMessages: new Map(),
    activeChatPreference: null
  };
  const area = {
    children: [],
    replaceChildren(...nodes) { this.children = nodes; },
    querySelectorAll(selector) { return selector === '.message' ? this.children.filter(node => node.className === 'message') : []; }
  };
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
  const query = result => {
    let filter = '';
    const builder = {
      select() { return this; }, eq() { return this; }, gt() { return this; },
      or(value) { filter = value; return this; }, order() { return this; }, limit() { return this; },
      in() { return this; },
      maybeSingle() { return Promise.resolve({ data: target, error: null }); },
      then(resolve, reject) {
        if (filter.includes('created_at.gt.')) state.messages = [realtime];
        return Promise.resolve({ data: result, error: null }).then(resolve, reject);
      }
    };
    return builder;
  };
  const supabaseClient = {
    from(table) {
      assert.equal(table, 'chat_messages');
      return query(table === 'chat_messages' ? [] : []);
    }
  };
  let rendered = [];
  const timelineStore = {
    replace(rows) { state.messages = rows.slice(); },
    remove(id) { state.messages = state.messages.filter(message => message.id !== id); }
  };
  const result = await sandbox.BizmindMessageLoader.jumpToMessage({
    state, $: () => area, document: { querySelectorAll: () => area.querySelectorAll('.message') },
    supabaseClient, timelineStore, toast: message => { throw new Error(message); },
    isHardDeletedMessage: (id, messageId) => state.messageHardDeletedIds.get(id)?.has(messageId) === true,
    pruneHardDeletedPollRows: (rows, id) => rows.filter(message => message.conversation_id !== id || !state.messageHardDeletedIds.get(id)?.has(message.id)),
    isMessageRevisionNewer: (incoming, current) => Date.parse(incoming.updated_at || incoming.created_at) > Date.parse(current.updated_at || current.created_at),
    compareMessagesChronologically: compare,
    loadMessagePins: async () => true, loadPrivateReplyContexts: async () => true,
    messageReactions: { load: async () => true },
    renderMessage: async message => {
      rendered.push(message.id);
      const node = {
        className: 'message', dataset: { messageId: message.id },
        scrollIntoView() {},
        classList: { add() {}, remove() {} }
      };
      area.children.push(node); state.messageIds.add(message.id); return true;
    }
  }, 'target');
  assert.equal(result, true);
  assert.deepEqual(rendered, ['target', 'realtime']);
  assert.deepEqual(state.messages.map(message => message.id), ['target', 'realtime']);
  assert.equal(state.messageIds.has('deleted'), false);
  assert.equal(state.messageIds.has('hidden'), false);
  assert.equal(state.isLoadingMessages, false);
});


test('jump-to-message keeps the authoritative timeline coherent when optional reply-parent lookup fails', async () => {
  const conversationId = 'conversation-parent-failure';
  const target = { id: 'target', conversation_id: conversationId, reply_to: 'missing-parent', created_at: '2026-01-02T00:00:00Z' };
  const state = {
    active: { id: conversationId }, user: { id: 'user-1' },
    hiddenMessageIdsReady: true, hiddenMessageIds: new Set(),
    messageLoadVersion: 0, messages: [{ id: 'old', conversation_id: conversationId, created_at: '2026-01-01T00:00:00Z' }],
    messageHardDeletedIds: new Map([[conversationId, new Set()]]),
    messageIds: new Set(['old']), renderingMessageIds: new Set(),
    replyMessages: new Map([['old-parent', { id: 'old-parent', conversation_id: conversationId }]]),
    activeChatPreference: null
  };
  const oldNode = { className: 'message', dataset: { messageId: 'old' } };
  const area = {
    children: [oldNode],
    replaceChildren(...nodes) { this.children = nodes; },
    querySelectorAll(selector) { return selector === '.message' ? this.children.filter(node => node.className === 'message') : []; }
  };
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
  let parentLookups = 0;
  const supabaseClient = {
    from(table) {
      assert.equal(table, 'chat_messages');
      let isParentLookup = false;
      return {
        select() { return this; }, eq() { return this; }, gt() { return this; },
        or() { return this; }, order() { return this; }, limit() { return this; },
        in() { isParentLookup = true; parentLookups += 1; return this; },
        maybeSingle() { return Promise.resolve({ data: target, error: null }); },
        then(resolve, reject) {
          const result = isParentLookup
            ? { data: null, error: new Error('reply-parent service unavailable') }
            : { data: [], error: null };
          return Promise.resolve(result).then(resolve, reject);
        }
      };
    }
  };
  const timelineStore = {
    replace(rows) { state.messages = rows.slice(); },
    remove(id) { state.messages = state.messages.filter(message => message.id !== id); }
  };
  const rendered = [], notices = [];
  const result = await sandbox.BizmindMessageLoader.jumpToMessage({
    state, $: () => area, document: { querySelectorAll: () => area.querySelectorAll('.message') },
    supabaseClient, timelineStore, toast: message => notices.push(message),
    isHardDeletedMessage: (id, messageId) => state.messageHardDeletedIds.get(id)?.has(messageId) === true,
    pruneHardDeletedPollRows: (rows, id) => rows.filter(message => message.conversation_id !== id || !state.messageHardDeletedIds.get(id)?.has(message.id)),
    isMessageRevisionNewer: (incoming, current) => Date.parse(incoming.updated_at || incoming.created_at) > Date.parse(current.updated_at || current.created_at),
    compareMessagesChronologically: compare,
    loadMessagePins: async () => true, loadPrivateReplyContexts: async () => true,
    messageReactions: { load: async () => true },
    renderMessage: async message => {
      rendered.push(message.id);
      area.children.push({ className: 'message', dataset: { messageId: message.id }, scrollIntoView() {}, classList: { add() {}, remove() {} } });
      state.messageIds.add(message.id);
      return true;
    }
  }, 'target');
  assert.equal(parentLookups, 1);
  assert.equal(result, true);
  assert.deepEqual(rendered, ['target']);
  assert.deepEqual(state.messages.map(message => message.id), ['target']);
  assert.deepEqual(area.querySelectorAll('.message').map(node => node.dataset.messageId), ['target']);
  assert.equal(state.replyMessages.has('old-parent'), false);
  assert.equal(state.replyMessages.has('missing-parent'), false);
  assert.equal(state.isLoadingMessages, false);
  assert.deepEqual(notices, []);
});
