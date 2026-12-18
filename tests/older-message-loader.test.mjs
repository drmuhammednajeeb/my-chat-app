import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../modules/older-message-loader.js', import.meta.url), 'utf8');
const timelineStoreSource = await readFile(new URL('../modules/message-timeline-store.js', import.meta.url), 'utf8');
const renderIndexSource = await readFile(new URL('../modules/message-render-index.js', import.meta.url), 'utf8');
const repositorySource = await readFile(new URL('../services/chat-message-repository.js', import.meta.url), 'utf8');
const window = {};
const context = { window, Set, Map, Array, Promise, Number, String, Object, console };
vm.runInNewContext(repositorySource, context);
vm.runInNewContext(timelineStoreSource, context);
vm.runInNewContext(renderIndexSource, context);
vm.runInNewContext(source, context);
const api = window.BizmindOlderHistory;

test('module exposes a pagination API', () => {
  assert.equal(typeof api.loadOlderMessages, 'function');
});

test('pagination exits safely when required state or area is unavailable', async () => {
  assert.equal(await api.loadOlderMessages({ state: {}, $: () => null }), false);
  const renderIndex = window.BizmindMessageRenderIndex.create({ initialIds: ['m3'] });
  const state = { active: { id: 'c' }, loadingOlderMessages: false, hasMoreMessages: true, messages: [] };
  assert.equal(await api.loadOlderMessages({ state, $: () => null }), false);
});

test('older history request uses a stable cursor and commits only in the current conversation', async () => {
  const area = {
    childNodes: [], children: [], style: {}, scrollTop: 0,
    prepend(node) { this.children.unshift(node); this.childNodes = this.children; node.nextSibling=this.children[1]||null; },
    querySelectorAll(selector) { return selector === '.message' ? this.children.filter(node => node.className === 'message') : []; },
    getBoundingClientRect() { return { top: 0, bottom: 400 }; },
    insertBefore(fragment, target) { const at = this.children.indexOf(target); this.children.splice(at < 0 ? this.children.length : at, 0, ...fragment.childNodes); this.childNodes = this.children; },
  };
  const original = { id: 'm3', conversation_id: 'c', created_at: '2026-01-03T00:00:00Z' };
  const renderIndex = window.BizmindMessageRenderIndex.create({ initialIds: ['m3'] });
  const oldNode = { className: 'message', dataset: { messageId: 'm3' }, getBoundingClientRect() { return { top: 300, bottom: 340 }; } };
  area.children.push(oldNode); area.childNodes = area.children;
  const state = { active: { id: 'c' }, loadingOlderMessages: false, hasMoreMessages: true,
    messages: [original], messageLoadVersion: 4,
    loadedHistoryIds: new Set(), replyMessages: new Map() };
  const timelineStore = window.BizmindMessageTimelineStore.create({ state, compare: (a,b) => Date.parse(a.created_at)-Date.parse(b.created_at) });
  const older = [{ id: 'm2', conversation_id: 'c', created_at: '2026-01-02T00:00:00Z' }, { id: 'm1', conversation_id: 'c', created_at: '2026-01-01T00:00:00Z' }];
  let cursor = '';
  const query = {
    select() { return this; }, eq() { return this; }, or(value) { cursor = value; return this; },
    gt() { return this; }, order() { return this; }, limit() { return Promise.resolve({ data: older.slice().reverse(), error: null }); }
  };
  const supabaseClient = { from(table) { assert.equal(table, 'chat_messages'); return query; } };
  const document = { createElement() { return { className: '', textContent: '', remove() { area.children.splice(area.children.indexOf(this), 1); area.childNodes=area.children; } }; },
    createDocumentFragment() { return { childNodes: [], append(node) { const i=area.children.indexOf(node); if(i>=0) area.children.splice(i,1); this.childNodes.push(node); area.childNodes=area.children; } }; },
  };
  const renderMessage = async message => {
    const node = { className: 'message', dataset: { messageId: message.id, createdAt: message.created_at }, getBoundingClientRect() { return { top: 100, bottom: 140 }; }, remove() {} };
    area.children.push(node); area.childNodes=area.children; renderIndex.add(message.id); return true;
  };
  const deps = { state, $: () => area, supabaseClient, document, timelineStore, renderIndex, loadMessagePins: async()=>true,
    loadPrivateReplyContexts: async()=>true, messageReactions:{load:async()=>true}, renderMessage,
    compareMessagesChronologically:(a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at),
    rollbackCancelledOlderHistory:()=>true, reconcileMessageTimeline:()=>{}, toast:()=>{} };
  const result = await api.loadOlderMessages(deps);
  assert.equal(result, true);
  assert.match(cursor, /created_at\.lt\.2026-01-03T00:00:00Z/);
  assert.equal(state.messages.map(row=>row.id).join(','), 'm1,m2,m3');
  assert.equal(state.loadingOlderMessages, false);
  assert.equal(state.hasMoreMessages, false);
});


test('stale older-page response cannot mutate the newly opened conversation after a session switch', async () => {
  let resolvePage;
  const pendingPage = new Promise(resolve => { resolvePage = resolve; });
  const originalMessage = { id: 'current-m3', conversation_id: 'conversation-1', created_at: '2026-01-03T00:00:00Z' };
  const renderIndex = window.BizmindMessageRenderIndex.create({ initialIds: ['current-m3'] });
  const state = {
    active: { id: 'conversation-1' },
    loadingOlderMessages: false,
    hasMoreMessages: true,
    messages: [originalMessage],
    messageLoadVersion: 7,
    loadedHistoryIds: new Set(['current-m3']),
    replyMessages: new Map([['parent-current', { id: 'parent-current' }]])
  };
  const originalMessages = state.messages;
  const originalIds = [...renderIndex.snapshot()];
  const originalReplies = [...state.replyMessages];
  const replacements = [];
  const area = {
    style: {}, scrollTop: 0, childNodes: [],
    prepend(node) { this.childNodes.unshift(node); node.nextSibling = null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { top: 0, bottom: 400 }; }
  };
  const loader = { className: '', textContent: '', remove() { area.childNodes = area.childNodes.filter(node => node !== this); } };
  const timelineStore = { replace(rows) { replacements.push(rows); state.messages = rows; return rows; } };
  const repository = {
    fetchOlderPage() { return pendingPage; },
    fetchReplyParents: async () => ({ data: [], error: null })
  };
  const operation = api.loadOlderMessages({
    state,
    $: () => area,
    repository,
    timelineStore,
    renderIndex,
    document: { createElement: () => loader, createDocumentFragment: () => ({ childNodes: [], append() {} }) },
    loadMessagePins: async () => true,
    loadPrivateReplyContexts: async () => true,
    messageReactions: { load: async () => true },
    renderMessage: async () => true,
    compareMessagesChronologically: (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
    rollbackCancelledOlderHistory: () => { throw new Error('stale response must exit before rollback'); },
    reconcileMessageTimeline: () => { throw new Error('stale response must not reconcile the new conversation'); },
    toast: () => { throw new Error('stale response must not notify against the new conversation'); }
  });

  assert.equal(state.loadingOlderMessages, true);
  assert.equal(state.loadingOlderRequestId, 7);
  state.active = { id: 'conversation-2' };
  state.messageLoadVersion = 8;
  state.messages = [{ id: 'conversation-2-m1', conversation_id: 'conversation-2', created_at: '2026-01-04T00:00:00Z' }];
  const newConversationMessages = state.messages;
  renderIndex.restore(['conversation-2-m1']);
  state.replyMessages = new Map([['parent-new', { id: 'parent-new' }]]);
  const newConversationIds = [...renderIndex.snapshot()];
  const newConversationReplies = [...state.replyMessages];

  resolvePage({
    data: [{ id: 'late-old-m2', conversation_id: 'conversation-1', created_at: '2026-01-02T00:00:00Z' }],
    error: null
  });

  assert.equal(await operation, false);
  assert.deepEqual(replacements, [], 'stale page must not call the timeline mutation boundary');
  assert.equal(state.messages, newConversationMessages);
  assert.deepEqual([...renderIndex.snapshot()], newConversationIds);
  assert.deepEqual([...state.replyMessages], newConversationReplies);
  assert.deepEqual([...state.loadedHistoryIds], ['current-m3']);
  assert.equal(state.hasMoreMessages, true);
  assert.equal(state.loadingOlderMessages, false);
  assert.equal(state.loadingOlderRequestId, null);
  assert.equal(state.messageLoadVersion, 8);
  assert.equal(area.childNodes.length, 0, 'temporary loader must be removed');
});
