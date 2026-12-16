import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));
const source = read("../modules/navigation-history-controller.js");

function harness({ initialState = null, restore = async () => true, fallback = () => false } = {}) {
  const entries = [{ state: initialState, url: "https://app.test/" }];
  let index = 0;
  const listeners = new Map();
  const window = {
    location: { href: "https://app.test/" },
    history: {
      get state() { return entries[index].state; },
      pushState(state, _title, url) {
        entries.splice(index + 1);
        entries.push({ state, url });
        index++;
      },
      replaceState(state, _title, url) { entries[index] = { state, url }; },
      back() {
        if (index > 0) {
          index--;
          for (const listener of listeners.get("popstate") || []) {
            listener({ state: entries[index].state });
          }
        }
      }
    },
    addEventListener(type, listener) {
      (listeners.get(type) || listeners.set(type, []).get(type)).push(listener);
    },
    removeEventListener(type, listener) {
      listeners.set(type, (listeners.get(type) || []).filter(item => item !== listener));
    }
  };
  const context = vm.createContext({ window, globalThis: window });
  vm.runInContext(source, context, { filename: "navigation-history-controller.js" });
  let snapshot = { view: "chats", conversationId: null };
  const controller = window.BizmindNavigationHistory.create({
    window,
    getSnapshot: () => snapshot,
    restoreSnapshot: async target => {
      const result = await restore(target);
      if (result !== false) snapshot = { ...target };
      return result;
    },
    fallbackBack: fallback
  });
  return { controller, window, entries, get index() { return index; }, get snapshot() { return snapshot; }, setSnapshot(value) { snapshot = { ...value }; } };
}

test("navigation history seeds the current browser entry without discarding unrelated state", () => {
  const harnessState = { router: { page: "app" } };
  const h = harness({ initialState: harnessState });
  assert.equal(h.controller.start(), true);
  assert.deepEqual(plain(h.window.history.state.router), { page: "app" });
  assert.deepEqual(plain(h.window.history.state.__bizmindNavigation.snapshot), { view: "chats", conversationId: null });
  assert.equal(h.window.history.state.__bizmindNavigation.index, 0);
});

test("record pushes view snapshots and browser back restores the previous snapshot", async () => {
  const restored = [];
  const h = harness({ restore: async snapshot => { restored.push(snapshot); return true; } });
  h.controller.start();
  h.controller.record({ view: "groups", conversationId: null });
  h.controller.record({ view: "groups", conversationId: "conversation-1" });
  assert.equal(h.entries.length, 3);
  assert.equal(h.controller.back(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(restored), [{ view: "groups", conversationId: null }]);
  assert.deepEqual(plain(h.snapshot), { view: "groups", conversationId: null });
});

test("a refused popstate restore re-establishes the prior entry instead of losing the active view", async () => {
  const h = harness({ restore: async () => false });
  h.controller.start();
  h.controller.record({ view: "channels", conversationId: null });
  assert.equal(h.controller.back(), true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(h.window.history.state.__bizmindNavigation.snapshot), { view: "channels", conversationId: null });
  assert.equal(h.window.history.state.__bizmindNavigation.index, 1);
});

test("back falls through to the app fallback when there is no in-app history", () => {
  let fallbackCalls = 0;
  const h = harness({ fallback: () => { fallbackCalls++; return true; } });
  h.controller.start();
  assert.equal(h.controller.back(), true);
  assert.equal(fallbackCalls, 1);
});


test("overlapping popstate events restore serially and keep recording locked until the newest destination completes", async () => {
  const started = [];
  const releases = [];
  const h = harness({
    restore: target => new Promise(resolve => {
      started.push(target);
      releases.push(resolve);
    })
  });
  h.controller.start();
  h.controller.record({ view: "groups", conversationId: null });
  h.controller.record({ view: "groups", conversationId: "conversation-1" });

  h.window.history.back();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started.length, 1);
  assert.deepEqual(plain(started[0]), { view: "groups", conversationId: null });

  h.window.history.back();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started.length, 1, "the second destination waits for the first restore to settle");
  assert.equal(h.controller.isRestoring(), true);
  assert.equal(h.controller.record({ view: "status", conversationId: null }), false);

  releases[0](true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(started.length, 2);
  assert.deepEqual(plain(started[1]), { view: "chats", conversationId: null });
  assert.equal(h.controller.isRestoring(), true);
  assert.equal(h.controller.record({ view: "channels", conversationId: null }), false);

  releases[1](true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(plain(h.snapshot), { view: "chats", conversationId: null });
  assert.equal(h.controller.isRestoring(), false);
});

test("history recording is suppressed while restoring a browser entry", async () => {
  let release;
  const h = harness({ restore: () => new Promise(resolve => { release = resolve; }) });
  h.controller.start();
  h.controller.record({ view: "status", conversationId: null });
  h.controller.back();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.controller.isRestoring(), true);
  assert.equal(h.controller.record({ view: "groups", conversationId: null }), false);
  release(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.controller.isRestoring(), false);
});

test("application shell wires the same history controller to browser, section and conversation back actions", () => {
  const html = read("../index.html");
  const lifecycle = read("../modules/conversation-lifecycle-controller.js");
  const navigation = read("../modules/conversation-navigation-controller.js");
  const worker = read("../service-worker.js");
  assert.match(html, /id="mobileMenu"[^>]*navigation-back/);
  assert.match(html, /getNavigationHistoryController\(\)\?\.start/);
  assert.match(html, /getNavigationHistoryController\(\);if\(!history\?\.back\(\)/);
  assert.match(lifecycle, /onOpenStart: conversation/);
  assert.match(lifecycle, /onClose: \(\) =>/);
  assert.match(navigation, /BizmindNavigationHistoryController\?\.record/);
  assert.match(worker, /navigation-history-controller\.js/);
});



test("browser back cannot restore a history entry owned by a previous account", async () => {
  const restored = [];
  const h = harness({ restore: async snapshot => { restored.push(snapshot); return true; } });
  h.controller.start({ view: "chats", conversationId: null, userId: "user-a" });
  h.controller.record({ view: "groups", conversationId: null, userId: "user-a" });
  h.controller.destroy();
  h.controller.start({ view: "chats", conversationId: null, userId: "user-b" });
  h.setSnapshot({ view: "chats", conversationId: null, userId: "user-b" });
  h.controller.back();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(restored, []);
  assert.deepEqual(plain(h.window.history.state.__bizmindNavigation.snapshot), {
    view: "chats", conversationId: null, userId: "user-b"
  });
  assert.equal(h.window.history.state.__bizmindNavigation.index, 0);
  assert.equal(h.controller.isRestoring(), false);
});
