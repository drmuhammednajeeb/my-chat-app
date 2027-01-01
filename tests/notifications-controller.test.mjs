import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import RealtimeService from '../services/realtime-service.js';

const source = await readFile(new URL('../modules/notifications-controller.js', import.meta.url), 'utf8');

class FakeElement {
  constructor() { this.listeners = {}; this.attributes = {}; this.classes = new Set(['hidden']); this.style = {}; this.children = []; this.textContent = ''; this.disabled = false; this.classList = {
    add: name => this.classes.add(name), remove: name => this.classes.delete(name),
    contains: name => this.classes.has(name), toggle: (name, force) => {
      const next = force === undefined ? !this.classes.has(name) : Boolean(force);
      if (next) this.classes.add(name); else this.classes.delete(name);
      return next;
    }
  }; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(item => item !== fn); }
  setAttribute(key, value) { this.attributes[key] = value; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = [...nodes]; }
}
function harness() {
  const ids = ['notificationBadge','markAllNotificationsRead','notificationBell','notificationList',
    'notificationUnreadTab','notificationAllTab','notificationsPanel','closeNotifications'];
  const elements = Object.fromEntries(ids.map(id => [id, new FakeElement()]));
  const document = {
    visibilityState: 'visible', listeners: {},
    getElementById: id => elements[id] || null,
    createElement: () => new FakeElement(),
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(item => item !== fn); }
  };
  const channels = [], toasts = [], opened = [], jumped = [];
  const client = {
    channel(name) {
      const handlers = [];
      const channel = { name, handlers, on(event, filter, callback) { handlers.push({ event, filter, callback }); return this; },
        subscribe(callback) { this.statusCallback = callback; return this; } };
      channels.push(channel); return channel;
    },
    removeChannel(channel) { channel.removed = true; return Promise.resolve('ok'); },
    auth: {
      async getSession() {
        return { data: { session: { access_token: 'synthetic-' + state.user.id, user: { id: state.user.id } } }, error: null };
      }
    },
    realtime: { async setAuth() {} },
    from(table) {
      const query = { table, filters: [], select() { return this; }, eq(...args) { this.filters.push(args); return this; },
        is(...args) { this.filters.push(args); return this; }, order() { return this; }, limit() { return this; },
        update(value) { this.updateValue = value; return this; },
        then(resolve) { resolve({ data: [], count: 0, error: null }); } };
      return query;
    }
  };
  const realtimeServiceBase = RealtimeService.create({ supabaseClient: client });
  const realtimeService = {
    subscribe: (...args) => realtimeServiceBase.subscribe(...args),
    release: (...args) => realtimeServiceBase.release(...args),
    releaseUser: (...args) => realtimeServiceBase.releaseUser(...args),
    releaseAll: (...args) => realtimeServiceBase.releaseAll(...args),
    getActiveSubscriptions: (...args) => realtimeServiceBase.getActiveSubscriptions(...args)
  };
  const state = { user: { id: 'user-1' }, userConversationSettings: new Map() };
  const sandbox = { window: {}, document, console, Date, Set, Map, Array, Number, String, Object, JSON, Math, Promise };
  vm.runInNewContext(source, sandbox);
  const controller = sandbox.window.BizmindNotificationsController.create({
    state, supabaseClient: client, realtimeService, document, $: id => elements[id],
    toast: message => toasts.push(message), openConversation: async conversation => { opened.push(conversation); }, loadConversations: async () => {},
    jumpToMessage: async id => { jumped.push(id); }, isMessagesNearBottom: () => false, playNotificationTone() {}
  });
  return { controller, state, elements, document, channels, realtimeService, client, toasts, opened, jumped };
}

test('factory validates required dependencies', () => {
  const sandbox = { window: {} };
  vm.runInNewContext(source, sandbox);
  assert.throws(() => sandbox.window.BizmindNotificationsController.create({}), /requires state/);
});

test('factory requires an injected document and never falls back to the export namespace', () => {
  const sandbox = { window: { document: {} } };
  vm.runInNewContext(source, sandbox);
  assert.throws(() => sandbox.window.BizmindNotificationsController.create({
    state: {}, supabaseClient: {}, realtimeService: {}
  }), /requires state, supabaseClient, realtimeService and document/);
  assert.doesNotMatch(source, /deps\.document\s*\|\|\s*root\.document/);
});

test('init is idempotent and dispose removes only controller listeners', () => {
  const h = harness();
  assert.equal(h.controller.init(), true);
  assert.equal(h.controller.init(), true);
  assert.equal(h.document.listeners.keydown.length, 1);
  h.controller.dispose();
  assert.equal(h.document.listeners.keydown.length, 0);
  assert.equal(h.controller.init(), false);
});

test('realtime subscription is idempotent for the same user and reset releases it', async () => {
  const h = harness();
  await h.controller.subscribe();
  await h.controller.subscribe();
  assert.equal(h.channels.length, 1);
  assert.equal(h.channels[0].handlers.length, 2);
  await h.controller.reset();
  assert.equal(h.channels[0].removed, true);
  assert.equal(h.controller.getChannel(), null);
});

test('session reset clears notification rows and closes the panel before another account is shown', async () => {
  const h = harness();
  h.controller.init();
  await h.controller.subscribe();
  h.channels[0].handlers.find(item => item.filter.event === 'INSERT').callback({
    new: { id: 'private-row', recipient_id: 'user-1', title: 'Private', read_at: null }
  });
  assert.equal(h.elements.notificationList.children.length, 1);
  h.elements.notificationsPanel.classes.delete('hidden');
  h.elements.notificationBell.setAttribute('aria-expanded', 'true');

  await h.controller.reset();

  assert.equal(h.controller.getSnapshot().notifications.length, 0);
  assert.equal(h.controller.getSnapshot().unreadCount, 0);
  assert.equal(h.elements.notificationList.children.length, 0);
  assert.equal(h.elements.notificationsPanel.classList.contains('hidden'), true);
  assert.equal(h.elements.notificationBell.attributes['aria-expanded'], 'false');
});

test('insert and update events deduplicate rows and maintain unread count', async () => {
  const h = harness();
  h.controller.init();
  await h.controller.subscribe();
  const channel = h.channels[0];
  const insert = channel.handlers.find(item => item.filter.event === 'INSERT').callback;
  const update = channel.handlers.find(item => item.filter.event === 'UPDATE').callback;
  const item = { id: 'n1', recipient_id: 'user-1', title: 'Hello', created_at: new Date().toISOString(), read_at: null };
  insert({ new: item });
  insert({ new: item });
  assert.equal(h.controller.getSnapshot().notifications.length, 1);
  assert.equal(h.controller.getSnapshot().unreadCount, 1);
  update({ new: { ...item, read_at: new Date().toISOString() } });
  assert.equal(h.controller.getSnapshot().unreadCount, 0);
  assert.ok(h.controller.getSnapshot().notifications[0].read_at);
});

test('stale realtime callbacks are ignored after reset', async () => {
  const h = harness();
  await h.controller.subscribe();
  const insert = h.channels[0].handlers.find(item => item.filter.event === 'INSERT').callback;
  await h.controller.reset();
  insert({ new: { id: 'late', recipient_id: 'user-1', created_at: new Date().toISOString() } });
  assert.equal(h.controller.getSnapshot().notifications.length, 0);
});

function deferredQuery() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  const query = { update() { return this; }, eq() { return this; }, is() { return this; },
    then(onFulfilled, onRejected) { return promise.then(onFulfilled, onRejected); } };
  return { query, resolve };
}

test('late markRead completion is ignored after same-account sign-out and relogin', async () => {
  const h = harness(), pending = deferredQuery();
  h.controller.init();
  await h.controller.subscribe();
  h.channels[0].handlers.find(item => item.filter.event === 'INSERT').callback({ new: { id: 'n-stale', recipient_id: 'user-1', read_at: null } });
  h.client.from = () => pending.query;
  const request = h.controller.markRead('n-stale');
  await h.controller.reset();
  h.state.user = { id: 'user-1' };
  pending.resolve({ error: null });
  assert.equal(await request, false);
  assert.equal(h.controller.getSnapshot().notifications.length, 0);
  assert.equal(h.controller.getSnapshot().unreadCount, 0);
});

test('late markAllRead completion cannot update a replacement session or its controls', async () => {
  const h = harness(), pending = deferredQuery();
  h.controller.init();
  await h.controller.subscribe();
  h.elements.notificationsPanel.classes.delete('hidden'); // Keep setup events from producing user-facing toasts.
  const insert = h.channels[0].handlers.find(item => item.filter.event === 'INSERT').callback;
  insert({ new: { id: 'n1', recipient_id: 'user-1', read_at: null } });
  insert({ new: { id: 'n2', recipient_id: 'user-1', read_at: null } });
  h.client.from = () => pending.query;
  const request = h.controller.markAllRead();
  assert.equal(h.elements.markAllNotificationsRead.disabled, true);
  await h.controller.reset();
  h.state.user = { id: 'user-1' };
  pending.resolve({ error: null });
  assert.equal(await request, false);
  assert.equal(h.controller.getSnapshot().unreadCount, 0);
  assert.equal(h.controller.getSnapshot().notifications.length, 0);
  assert.equal(h.elements.markAllNotificationsRead.disabled, true);
  assert.deepEqual(h.toasts, []);
});

test('opening an old notification cannot reopen the panel or navigate after session reset', async () => {
  const h = harness(), pending = deferredQuery();
  h.controller.init();
  await h.controller.subscribe();
  h.channels[0].handlers.find(item => item.filter.event === 'INSERT').callback({ new: { id: 'n-stale', recipient_id: 'user-1', read_at: null } });
  h.client.from = () => pending.query;
  h.elements.notificationsPanel.classes.delete('hidden');
  const request = h.controller.open({ id: 'n-stale', conversation_id: 'old-conversation', message_id: 'old-message' });
  await h.controller.reset();
  h.state.user = { id: 'user-1' };
  pending.resolve({ error: null });
  await request;
  assert.equal(h.elements.notificationsPanel.classList.contains('hidden'), true);
  assert.equal(h.elements.notificationBell.attributes['aria-expanded'], 'false');
  assert.deepEqual(h.opened, []);
  assert.deepEqual(h.jumped, []);
});


test('a notification subscribe suspended during channel release cannot adopt a replacement session generation', async () => {
  const h = harness();
  await h.controller.subscribe();
  const originalRelease = h.realtimeService.release.bind(h.realtimeService);
  let finishRelease;
  h.realtimeService.release = key => new Promise(resolve => {
    finishRelease = async () => resolve(await originalRelease(key));
  });

  h.state.user = { id: 'user-2' };
  const staleSubscribe = h.controller.subscribe();
  await Promise.resolve();
  assert.equal(typeof finishRelease, 'function');

  await h.controller.reset();
  h.state.user = { id: 'user-2' };
  await finishRelease();

  assert.equal(await staleSubscribe, false);
  assert.equal(h.controller.getChannel(), null);
  assert.equal(h.channels.length, 1, 'stale subscribe must not create a channel after session reset');
});
