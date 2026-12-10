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
  const channels = [];
  const client = {
    channel(name) {
      const handlers = [];
      const channel = { name, handlers, on(event, filter, callback) { handlers.push({ event, filter, callback }); return this; },
        subscribe(callback) { this.statusCallback = callback; return this; } };
      channels.push(channel); return channel;
    },
    removeChannel(channel) { channel.removed = true; return Promise.resolve('ok'); },
    from(table) {
      const query = { table, filters: [], select() { return this; }, eq(...args) { this.filters.push(args); return this; },
        is(...args) { this.filters.push(args); return this; }, order() { return this; }, limit() { return this; },
        update(value) { this.updateValue = value; return this; },
        then(resolve) { resolve({ data: [], count: 0, error: null }); } };
      return query;
    }
  };
  const realtimeService = RealtimeService.create({ supabaseClient: client });
  const state = { user: { id: 'user-1' }, notifications: [], notificationUnread: 0,
    notificationFilter: 'unread', notificationLoading: false, userConversationSettings: new Map() };
  const sandbox = { window: {}, document, console, Date, Set, Map, Array, Number, String, Object, JSON, Math, Promise };
  vm.runInNewContext(source, sandbox);
  const controller = sandbox.window.BizmindNotificationsController.create({
    state, supabaseClient: client, realtimeService, document, $: id => elements[id],
    toast() {}, openConversation: async () => {}, loadConversations: async () => {},
    jumpToMessage: async () => {}, isMessagesNearBottom: () => false, playNotificationTone() {}
  });
  return { controller, state, elements, document, channels, realtimeService };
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
  assert.doesNotMatch(source, /deps\\.document\\s*\\|\\|\\s*root\\.document/);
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
  assert.equal(h.state.notificationChannel, null);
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
  assert.equal(h.state.notifications.length, 1);
  assert.equal(h.state.notificationUnread, 1);
  update({ new: { ...item, read_at: new Date().toISOString() } });
  assert.equal(h.state.notificationUnread, 0);
  assert.ok(h.state.notifications[0].read_at);
});

test('stale realtime callbacks are ignored after reset', async () => {
  const h = harness();
  await h.controller.subscribe();
  const insert = h.channels[0].handlers.find(item => item.filter.event === 'INSERT').callback;
  await h.controller.reset();
  insert({ new: { id: 'late', recipient_id: 'user-1', created_at: new Date().toISOString() } });
  assert.equal(h.state.notifications.length, 0);
});
