import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../modules/conversation-realtime-controller.js", import.meta.url), "utf8");
function load(service) {
  const context = vm.createContext({});
  context.window = context;
  vm.runInContext(source, context);
  return context.BizmindConversationRealtimeController.create({ realtimeService: service });
}
function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}
function handle(channel = {}) {
  return { channel, isCurrent: () => true };
}
function options(overrides = {}) {
  return {
    key: "conversation:user-1",
    topic: "chat:conversation-1",
    userId: "user-1",
    conversationId: "conversation-1",
    generation: 4,
    configure(channel) { channel.configured = true; return channel; },
    ...overrides
  };
}

test("controller requires an authenticated conversation scope", async () => {
  const controller = load({ subscribe: async () => null, release: async () => false });
  await assert.rejects(controller.subscribe("conversation", options({ userId: "" })), /complete authenticated scope/);
  await assert.rejects(controller.subscribe("conversation", options({ conversationId: "" })), /complete authenticated scope/);
});

test("controller owns successful conversation and typing handles and reports only scoped metadata", async () => {
  const released = [];
  const service = {
    async subscribe(value) {
      const channel = {};
      value.configure(channel);
      value.onStatus?.("SUBSCRIBED");
      return handle(channel);
    },
    async release(key) { released.push(key); return true; }
  };
  const controller = load(service);
  let status = "";
  const conversation = await controller.subscribe("conversation", options({ onStatus: value => { status = value; } }));
  const typing = await controller.subscribe("typing", options({
    key: "typing:user-1", topic: "typing:conversation-1",
    configure(channel) { return channel; }
  }));
  assert.ok(conversation);
  assert.ok(typing);
  assert.equal(status, "SUBSCRIBED", "status emitted before subscribe resolves must not be lost");
  assert.deepEqual(JSON.parse(JSON.stringify(controller.getActiveSubscriptions().map(item => item.kind))), ["conversation", "typing"]);
  assert.equal(controller.getActiveSubscriptions()[0].userId, "user-1");
  assert.equal(controller.getActiveSubscriptions()[0].conversationId, "conversation-1");
});

test("release invalidates pending subscription completion and releases the scoped keys", async () => {
  const pending = deferred();
  const released = [];
  const service = {
    subscribe: () => pending.promise,
    async release(keyOrHandle) { released.push(keyOrHandle); return true; }
  };
  const controller = load(service);
  const subscribing = controller.subscribe("conversation", options());
  assert.equal(await controller.releaseConversation("user-1"), 2);
  pending.resolve(handle());
  assert.equal(await subscribing, null);
  assert.deepEqual(released.slice(0, 2), ["conversation:user-1", "typing:user-1"]);
  assert.equal(released.length, 3, "the late handle must also be retired");
  assert.equal(controller.getActiveSubscriptions().length, 0);
});

test("releaseConversation is idempotent and does not release another account", async () => {
  const released = [];
  const service = {
    async subscribe(value) { const channel = {}; value.configure(channel); return handle(channel); },
    async release(key) { released.push(key); return true; }
  };
  const controller = load(service);
  await controller.subscribe("conversation", options());
  await controller.subscribe("conversation", options({
    key: "conversation:user-2", userId: "user-2", conversationId: "conversation-2",
    topic: "chat:conversation-2", generation: 1
  }));
  await controller.releaseConversation("user-1");
  assert.deepEqual(released, ["conversation:user-1", "typing:user-1"]);
  assert.deepEqual(JSON.parse(JSON.stringify(controller.getActiveSubscriptions().map(item => item.userId))), ["user-2"]);
});

test("releaseAll invalidates outstanding completions and delegates global cleanup", async () => {
  const pending = deferred();
  let releaseAllCalls = 0, releaseHandleCalls = 0;
  const service = {
    subscribe: () => pending.promise,
    async release() { releaseHandleCalls += 1; return true; },
    async releaseAll() { releaseAllCalls += 1; }
  };
  const controller = load(service);
  const subscribing = controller.subscribe("conversation", options());
  assert.equal(await controller.releaseAll(), 0);
  pending.resolve(handle());
  assert.equal(await subscribing, null);
  assert.equal(releaseAllCalls, 1);
  assert.equal(releaseHandleCalls, 1);
  assert.equal(controller.getActiveSubscriptions().length, 0);
});
