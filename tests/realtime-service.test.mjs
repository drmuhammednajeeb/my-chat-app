import test from "node:test";
import assert from "node:assert/strict";
import RealtimeService from "../services/realtime-service.js";

function deferred() {
  let resolve;
  const promise = new Promise(yes => { resolve = yes; });
  return { promise, resolve };
}

function fakeClient() {
  const channels = [];
  const removed = [];
  const client = {
    channel(topic, config) {
      const channel = {
        topic, config, handlers: [], statusHandler: null, subscribeCalls: 0,
        on(type, filter, callback) { this.handlers.push({ type, filter, callback }); return this; },
        subscribe(callback) { this.subscribeCalls += 1; this.statusHandler = callback; return this; }
      };
      channels.push(channel);
      return channel;
    },
    async removeChannel(channel) { removed.push(channel); return "ok"; },
    auth: {
      async getSession() {
        return { data: { session: { access_token: "synthetic-user-1-jwt", user: { id: "user-1" } } }, error: null };
      }
    },
    realtime: { async setAuth() {} }
  };
  return { client, channels, removed };
}

function options(overrides = {}) {
  return {
    key: "conversation:conversation-1",
    topic: "chat:conversation-1",
    userId: "user-1",
    conversationId: "conversation-1",
    generation: 1,
    configure(channel) { channel.on("postgres_changes", { event: "INSERT" }, () => {}); return channel; },
    ...overrides
  };
}

test("same scoped subscription is deduplicated and channel lifecycle is owned by the service", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const first = await service.subscribe(options());
  const duplicate = await service.subscribe(options());
  assert.equal(first, duplicate);
  assert.equal(fake.channels.length, 1);
  assert.equal(fake.channels[0].subscribeCalls, 1);
  assert.equal(service.size, 1);
  assert.deepEqual(service.getActiveSubscriptions(), [{
    key: "conversation:conversation-1",
    topic: "chat:conversation-1",
    userId: "user-1",
    conversationId: "conversation-1",
    generation: "1"
  }]);
  assert.equal(await service.release(first), true);
  assert.equal(await service.release(first), false);
  assert.equal(fake.removed.length, 1);
  assert.equal(first.isCurrent(), false);
  assert.equal(service.size, 0);
});

test("a newer conversation generation retires the previous channel before opening its replacement", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  let oldStatusCalls = 0, newStatusCalls = 0;
  const old = await service.subscribe(options({ onStatus: () => { oldStatusCalls += 1; } }));
  const next = await service.subscribe(options({ generation: 2, onStatus: () => { newStatusCalls += 1; } }));
  assert.equal(fake.removed.length, 1);
  assert.equal(fake.removed[0], old.channel);
  assert.equal(fake.channels.length, 2);
  assert.equal(old.isCurrent(), false);
  assert.equal(next.isCurrent(), true);
  assert.equal(await service.release(old), false, "a stale handle must never release its replacement");
  assert.equal(service.size, 1);
  old.channel.statusHandler("SUBSCRIBED");
  next.channel.statusHandler("SUBSCRIBED");
  assert.equal(oldStatusCalls, 0, "stale status callbacks must be fenced");
  assert.equal(newStatusCalls, 1);
  assert.equal(service.size, 1);
});

test("a new subscription waits for an explicitly released channel to finish removal", async () => {
  const fake = fakeClient();
  const removal = deferred();
  fake.client.removeChannel = channel => {
    fake.removed.push(channel);
    return removal.promise;
  };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const old = await service.subscribe(options());
  const release = service.release(old);
  const replacement = service.subscribe(options({ generation: 2 }));
  await Promise.resolve();
  assert.equal(fake.channels.length, 1, "new channel must wait for removeChannel to finish");
  removal.resolve("ok");
  assert.equal(await release, true);
  const next = await replacement;
  assert.ok(next);
  assert.equal(fake.channels.length, 2);
  assert.equal(next.isCurrent(), true);
  assert.deepEqual(fake.removed, [old.channel]);
});

test("concurrent replacement requests share one pending creation and cannot duplicate a topic", async () => {
  const fake = fakeClient();
  const removal = deferred();
  let blockRemoval = false;
  fake.client.removeChannel = channel => {
    fake.removed.push(channel);
    return blockRemoval ? removal.promise : Promise.resolve("ok");
  };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await service.subscribe(options());
  blockRemoval = true;
  const replacement = options({ generation: 2 });
  const first = service.subscribe(replacement);
  const second = service.subscribe(replacement);
  await Promise.resolve();
  assert.equal(fake.channels.length, 1, "replacement must wait for old channel removal");
  removal.resolve("ok");
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a, b);
  assert.equal(fake.channels.length, 2);
  assert.equal(service.size, 1);
});

test("cancelling a pending replacement prevents the new channel from being created", async () => {
  const fake = fakeClient();
  const removal = deferred();
  let blockRemoval = false;
  fake.client.removeChannel = channel => {
    fake.removed.push(channel);
    return blockRemoval ? removal.promise : Promise.resolve("ok");
  };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await service.subscribe(options());
  blockRemoval = true;
  const replacement = service.subscribe(options({ generation: 2 }));
  await Promise.resolve();
  const cancellation = service.release("conversation:conversation-1");
  removal.resolve("ok");
  const [handle] = await Promise.all([replacement, cancellation]);
  assert.equal(handle, null);
  assert.equal(fake.channels.length, 1);
  assert.equal(service.size, 0);
  assert.equal(fake.removed.length, 1);
});

test("releaseUser removes only subscriptions owned by the requested authenticated user", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await service.subscribe(options());
  await service.subscribe(options({
    key: "typing:conversation-1", topic: "typing:conversation-1"
  }));
  fake.client.auth.getSession = async () => ({
    data: { session: { access_token: "synthetic-user-2-jwt", user: { id: "user-2" } } }, error: null
  });
  await service.subscribe(options({
    key: "personal:user-2", topic: "personal:user-2", userId: "user-2",
    conversationId: null, generation: null
  }));
  assert.equal(await service.releaseUser("user-1"), 2);
  assert.deepEqual(service.getActiveSubscriptions().map(item => item.userId), ["user-2"]);
  assert.equal(fake.removed.length, 2);
  assert.equal(await service.releaseAll(), 1);
  assert.equal(service.size, 0);
});

test("a released topic cannot be recreated under another key before channel removal completes", async () => {
  const fake = fakeClient();
  const removal = deferred();
  fake.client.removeChannel = channel => { fake.removed.push(channel); return removal.promise; };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const old = await service.subscribe(options());
  const release = service.release(old);
  const replacement = service.subscribe(options({ key: "conversation:other-key", conversationId: "other" }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(fake.channels.length, 1, "the old topic must remain fenced while removal is pending");
  removal.resolve("ok");
  await release;
  const next = await replacement;
  assert.ok(next);
  assert.equal(fake.channels.length, 2);
  assert.equal(fake.removed.length, 1);
});

test("changing a topic under the same key replaces the previous channel even when identity is unchanged", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const old = await service.subscribe(options());
  const next = await service.subscribe(options({ topic: "chat:conversation-1:secondary" }));
  assert.notEqual(old, next);
  assert.equal(fake.removed[0], old.channel);
  assert.equal(next.topic, "chat:conversation-1:secondary");
  assert.equal(fake.channels.length, 2);
});

test("releaseUser waits for channels already in the removal phase", async () => {
  const fake = fakeClient();
  const removal = deferred();
  fake.client.removeChannel = channel => { fake.removed.push(channel); return removal.promise; };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const handle = await service.subscribe(options());
  const firstRelease = service.release(handle);
  let completed = false;
  const userRelease = service.releaseUser("user-1").then(count => { completed = true; return count; });
  await Promise.resolve();
  assert.equal(completed, false, "user cleanup must await in-flight channel removal");
  removal.resolve("ok");
  await firstRelease;
  assert.equal(await userRelease, 1);
  assert.equal(fake.removed.length, 1);
});

test("releaseAll waits for channels already in the removal phase", async () => {
  const fake = fakeClient();
  const removal = deferred();
  fake.client.removeChannel = channel => { fake.removed.push(channel); return removal.promise; };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const handle = await service.subscribe(options());
  const firstRelease = service.release(handle);
  let completed = false;
  const allRelease = service.releaseAll().then(count => { completed = true; return count; });
  await Promise.resolve();
  assert.equal(completed, false, "global cleanup must await in-flight channel removal");
  removal.resolve("ok");
  await firstRelease;
  assert.equal(await allRelease, 1);
  assert.equal(fake.removed.length, 1);
});

test("service rejects unscoped subscriptions and duplicate topics", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await assert.rejects(service.subscribe(options({ userId: "" })), /userId scope/);
  await service.subscribe(options());
  await assert.rejects(service.subscribe(options({
    key: "other-key", topic: "chat:conversation-1"
  })), /already owned/);
  assert.equal(fake.channels.length, 1);
});

test("a failed configuration fences its topic until cleanup finishes", async () => {
  const fake = fakeClient();
  const removal = deferred();
  const removalStarted = deferred();
  fake.client.removeChannel = channel => { fake.removed.push(channel); removalStarted.resolve(); return removal.promise; };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const failed = service.subscribe(options({ configure() { throw new Error("configuration failed"); } }));
  await removalStarted.promise;
  const replacement = service.subscribe(options({ key: "conversation:replacement", conversationId: "replacement" }));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(fake.channels.length, 1, "same topic must not be recreated during failed-channel cleanup");
  removal.resolve("ok");
  await assert.rejects(failed, /configuration failed/);
  const next = await replacement;
  assert.ok(next);
  assert.equal(fake.channels.length, 2);
  assert.equal(fake.removed.length, 1);
});

test("failed channel configuration is cleaned up and does not poison the key", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await assert.rejects(service.subscribe(options({ configure() { throw new Error("configuration failed"); } })), /configuration failed/);
  assert.equal(fake.removed.length, 1);
  assert.equal(service.size, 0);
  const handle = await service.subscribe(options());
  assert.ok(handle);
  assert.equal(service.size, 1);
});

test("destroy permanently closes the service and releases all channels", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await service.subscribe(options());
  assert.equal(await service.destroy(), 1);
  assert.equal(service.size, 0);
  await assert.rejects(service.subscribe(options()), /disposed/);
  assert.equal(fake.removed.length, 1);
});


test("protected application topics are always created as private Realtime channels", async () => {
  const fake = fakeClient();
  const service = RealtimeService.create({ supabaseClient: fake.client });
  const topics = [
    "chat:conversation-1",
    "typing:conversation-1",
    "profile-updates:user-1",
    "personal-chat-data:user-1",
    "user-notifications:user-1",
    "conversation-images:user-1",
    "status-workspace:user-1"
  ];
  for (const [index, topic] of topics.entries()) {
    await service.subscribe(options({
      key: "private-" + index,
      topic,
      channelConfig: { config: { private: false, broadcast: { self: true } } }
    }));
    assert.equal(fake.channels[index].config.config.private, true, topic + " must be private");
    assert.deepEqual(fake.channels[index].config.config.broadcast, { self: true });
  }
  await service.subscribe(options({
    key: "presence:user-1",
    topic: "online-users",
    channelConfig: { config: { private: false, presence: { key: "user-1" } } }
  }));
  assert.equal(fake.channels.at(-1).config.config.private, true, "shared presence must be private to active members");
  await service.subscribe(options({ key: "public-lobby", topic: "public-lobby", channelConfig: { config: { broadcast: { self: true } } } }));
  assert.equal(fake.channels.at(-1).config.config.private, undefined, "unclassified public topics retain their configured access mode");
  await service.destroy();
});


test("private channels synchronize the authenticated user JWT before channel creation", async () => {
  const fake = fakeClient();
  const order = [];
  fake.client.auth = {
    async getSession() {
      order.push("getSession");
      return { data: { session: { access_token: "synthetic-user-jwt", user: { id: "user-1" } } }, error: null };
    }
  };
  fake.client.realtime = {
    async setAuth(token) { order.push("setAuth:" + token); }
  };
  const originalChannel = fake.client.channel.bind(fake.client);
  fake.client.channel = (topic, config) => {
    order.push("channel");
    return originalChannel(topic, config);
  };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await service.subscribe(options());
  assert.deepEqual(order, ["getSession", "setAuth:synthetic-user-jwt", "channel"]);
  await service.destroy();
});

test("private channel auth fails closed when the session belongs to another user", async () => {
  const fake = fakeClient();
  fake.client.auth = {
    async getSession() {
      return { data: { session: { access_token: "wrong-user-jwt", user: { id: "user-2" } } }, error: null };
    }
  };
  fake.client.realtime = { async setAuth() {} };
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await assert.rejects(service.subscribe(options()), /does not match the subscription owner/);
  assert.equal(fake.channels.length, 0);
  await service.destroy();
});


test("private channel auth fails closed when the Supabase Auth client is missing", async () => {
  const fake = fakeClient();
  fake.client.auth = null;
  const service = RealtimeService.create({ supabaseClient: fake.client });
  await assert.rejects(service.subscribe(options()), /authenticated Supabase Auth client/);
  assert.equal(fake.channels.length, 0, "a protected channel must not be created without Auth");
  assert.equal(service.size, 0);
  await service.destroy();
});
