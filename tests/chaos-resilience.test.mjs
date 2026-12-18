import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/message-loader.js', import.meta.url), 'utf8');
const timelineStoreSource = await readFile(new URL('../modules/message-timeline-store.js', import.meta.url), 'utf8');
const repositorySource = await readFile(new URL('../services/chat-message-repository.js', import.meta.url), 'utf8');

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
  querySelectorAll(selector) {
    return selector === '.message' ? this.children.filter(node => node.className === 'message') : [];
  }
  getBoundingClientRect() { return { top: 0, bottom: 100 }; }
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function makeHarness({ rows = [], fetchError = null, renderFailureAt = 0, metadata = {}, fetchGate = null } = {}) {
  const area = new Element('section');
  const state = {
    active: { id: 'conversation-chaos' },
    messageLoadVersion: 0,
    messageTimelineConversationId: 'conversation-chaos',
    messages: [{ id: 'preserved', conversation_id: 'conversation-chaos', content: 'previous', created_at: '2026-12-01T00:00:00.000Z' }],
    messageIds: new Set(['preserved']),
    replyMessages: new Map(),
    diagnostics: {},
    activeChatPreference: null
  };
  const previousNode = new Element('article');
  previousNode.className = 'message';
  previousNode.dataset.messageId = 'preserved';
  area.append(previousNode);

  const fetchStarted = deferred();
  const calls = { fetch: 0, rendered: [], receipts: 0, toasts: [], logs: [] };
  const client = {
    from(table) {
      assert.equal(table, 'chat_messages');
      const query = {
        columns: '',
        select(columns) { this.columns = columns; return this; },
        eq() { return this; },
        gt() { return this; },
        in() { return this; },
        order() { return this; },
        limit() { return this; },
        then(resolve, reject) {
          if (this.columns === '*') {
            calls.fetch += 1;
            fetchStarted.resolve();
            const result = fetchGate ? fetchGate.promise : Promise.resolve({ data: rows, error: fetchError });
            return result.then(resolve, reject);
          }
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        }
      };
      return query;
    }
  };

  const sandbox = {
    console: { warn() {}, error() {} },
    Date, Set, Map, Array, Number, String, Promise, Object,
    setTimeout, clearTimeout, performance: { now: () => 10 }, window: null
  };
  sandbox.window = sandbox;
  vm.runInNewContext(repositorySource, sandbox, { filename: 'chat-message-repository.js' });
  vm.runInNewContext(timelineStoreSource, sandbox, { filename: 'message-timeline-store.js' });
  vm.runInNewContext(source, sandbox, { filename: 'message-loader.js' });

  let renderCount = 0;
  const compareMessagesChronologically = (a,b) => Date.parse(a.created_at)-Date.parse(b.created_at)||String(a.id).localeCompare(String(b.id));
  const timelineStore = sandbox.BizmindMessageTimelineStore.create({ state, compare: compareMessagesChronologically });
  const deps = {
    state,
    timelineStore,
    $: () => area,
    supabaseClient: client,
    repository: sandbox.BizmindChatMessageRepository.create({ supabaseClient: client }),
    document: { visibilityState: 'visible', createElement: tag => new Element(tag) },
    updateNewMessagesIndicator() {},
    diagLog: (...args) => calls.logs.push(args),
    recordPerf() {},
    compareMessagesChronologically,
    loadMessageReactions: async () => metadata.reactions ?? true,
    loadMessagePins: async () => metadata.pins ?? true,
    loadPrivateReplyContexts: async () => metadata.privateReplies ?? true,
    optionalMetadataTimeoutMs: 8,
    renderMessage: async message => {
      renderCount += 1;
      if (renderFailureAt && renderCount === renderFailureAt) return false;
      const node = new Element('article');
      node.className = 'message';
      node.dataset.messageId = message.id;
      area.append(node);
      state.messageIds.add(message.id);
      calls.rendered.push(message.id);
      return true;
    },
    markConversationReceipt: async () => { calls.receipts += 1; },
    toast: message => calls.toasts.push(message),
    performance: { now: () => 10 }
  };

  return {
    area, state, calls, deps, previousNode, fetchStarted,
    load: sandbox.BizmindMessageLoader.loadMessages
  };
}

function rows50() {
  return Array.from({ length: 50 }, (_, index) => ({
    id: 'm-' + String(index + 1).padStart(3, '0'),
    conversation_id: 'conversation-chaos',
    content: 'synthetic-' + index,
    created_at: new Date(Date.UTC(2026, 11, 1, 0, index)).toISOString()
  })).reverse();
}

test('CHAOS-01: full 50-row page renders completely, chronologically, and commits one receipt', async () => {
  const h = makeHarness({ rows: rows50() });
  assert.equal(await h.load(h.deps), true);
  assert.equal(h.calls.rendered.length, 50);
  assert.equal(h.state.messages.length, 50);
  assert.equal(h.state.messages[0].id, 'm-001');
  assert.equal(h.state.messages[49].id, 'm-050');
  assert.equal(h.calls.receipts, 1);
  assert.equal(h.state.isLoadingMessages, false);
  assert.equal(h.state.messageTimelineCommitVersion, 1);
});

test('CHAOS-01B: initial transcript is not blocked by slow reaction or pin enrichment', async () => {
  const reactions = deferred();
  const pins = deferred();
  const h = makeHarness({
    rows: [{ id: 'fast-first-paint', conversation_id: 'conversation-chaos', content: 'hello', created_at: '2026-12-01T00:00:00.000Z' }],
    metadata: { reactions: reactions.promise, pins: pins.promise }
  });
  assert.equal(await h.load(h.deps), true);
  assert.ok(h.calls.rendered.includes('fast-first-paint'), 'authoritative message must render while reactions and pins remain pending');
  assert.equal(h.state.messageTimelineCommitVersion, 1);
  reactions.resolve(true);
  pins.resolve(true);
  await Promise.resolve();
  await Promise.resolve();
});

test('CHAOS-02: database outage preserves the previous visible transcript and model', async () => {
  const h = makeHarness({ fetchError: new Error('injected network outage') });
  const previousMessages = h.state.messages;
  assert.equal(await h.load(h.deps), false);
  assert.equal(h.area.children[0], h.previousNode);
  assert.equal(h.state.messages, previousMessages);
  assert.deepEqual([...h.state.messageIds], ['preserved']);
  assert.equal(h.state.isLoadingMessages, false);
  assert.match(h.state.diagnostics.lastFetchError, /injected network outage/);
});

test('CHAOS-03: three permanently stalled optional services cannot block authoritative messages', async () => {
  const never = new Promise(() => {});
  const h = makeHarness({
    rows: rows50().slice(0, 4),
    metadata: { reactions: never, pins: never, privateReplies: never }
  });
  assert.equal(await h.load(h.deps), true);
  assert.equal(h.state.messages.length, 4);
  assert.equal(h.calls.rendered.length, 4);
  assert.equal(h.state.isLoadingMessages, false);
});

test('CHAOS-04: partial DOM rendering failure rolls back the whole transcript', async () => {
  const h = makeHarness({ rows: rows50().slice(0, 20), renderFailureAt: 7 });
  const previousMessages = h.state.messages;
  assert.equal(await h.load(h.deps), false);
  assert.equal(h.area.children.length, 1);
  assert.equal(h.area.children[0], h.previousNode);
  assert.equal(h.state.messages, previousMessages);
  assert.deepEqual([...h.state.messageIds], ['preserved']);
  assert.equal(h.state.isLoadingMessages, false);
  assert.ok(h.calls.toasts.length > 0);
});

test('CHAOS-05: twenty simultaneous refresh requests are fenced; only the newest request commits', async () => {
  const h = makeHarness({ rows: rows50().slice(0, 3) });
  const operations = Array.from({ length: 20 }, () => h.load(h.deps));
  const results = await Promise.all(operations);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(h.calls.fetch, 1);
  assert.equal(h.state.messageLoadVersion, 20);
  assert.equal(h.state.messageTimelineCommitVersion, 20);
  assert.equal(h.state.isLoadingMessages, false);
  assert.equal(h.state.messages.length, 3);
});

test('CHAOS-06: late response from an obsolete conversation cannot overwrite the active timeline', async () => {
  const gate = deferred();
  const h = makeHarness({ fetchGate: gate });
  const operation = h.load(h.deps);
  await h.fetchStarted.promise;
  h.state.active = { id: 'conversation-switched' };
  gate.resolve({ data: rows50().slice(0, 2), error: null });
  assert.equal(await operation, false);
  assert.equal(h.state.messageTimelineConversationId, 'conversation-chaos');
  assert.equal(h.area.children[0], h.previousNode);
  assert.equal(h.calls.fetch, 1);
  assert.equal(h.state.messageTimelineCommitVersion, undefined);
});
