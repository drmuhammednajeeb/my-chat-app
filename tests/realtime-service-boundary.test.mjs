import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const template = read("../index.template.html");
const service = read("../services/realtime-service.js");
const conversationRealtime = read("../modules/conversation-realtime-controller.js");
const conversationRealtimeEvents = read("../modules/conversation-realtime-events.js");
const notifications = read("../modules/notifications-controller.js");
const presence = read("../modules/user-directory-view-controller.js");
const conversationImages = read("../modules/profile-status-and-conversation-images.js");
const statusWorkspace = read("../modules/status-workspace.js");
const worker = read("../service-worker.js");
const sessionIdentity = read("../modules/session-identity-controller.js");
const chaos = read("./staging/local-supabase/realtime-network-partition-chaos-e2e.mjs");

test("Realtime service loads before app composition and is created only after the Supabase client", () => {
  for (const source of [html, template]) {
    const serviceTag = source.indexOf('<script src="./services/realtime-service.js"></script>');
    const clientCreation = source.indexOf("const supabaseClient=window.supabase.createClient(");
    const controllerTag = source.indexOf('<script src="./modules/conversation-realtime-controller.js"></script>');
    const serviceCreation = source.indexOf("const realtimeService=window.BizmindRealtimeService.create({supabaseClient});");
    const controllerCreation = source.indexOf("const conversationRealtimeController=window.BizmindConversationRealtimeController.create({realtimeService});");
    assert.ok(serviceTag >= 0);
    assert.ok(clientCreation > serviceTag);
    assert.ok(controllerTag > serviceTag);
    assert.ok(serviceCreation > clientCreation);
    assert.ok(controllerCreation > serviceCreation);
    assert.equal((source.match(/services\/realtime-service\.js/g) || []).length, 1);
  }
  const scriptSources = source => [...source.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi)].map(match => match[1]);
  assert.deepEqual(scriptSources(html), scriptSources(template));
});

test("UI and feature controllers cannot create or remove Supabase channels directly", () => {
  const moduleFiles = readdirSync(new URL("../modules/", import.meta.url)).filter(name => name.endsWith(".js"));
  const serviceFiles = readdirSync(new URL("../services/", import.meta.url)).filter(name => name.endsWith(".js") && name !== "realtime-service.js");
  const managedSources = [
    ["index.html", html],
    ["index.template.html", template],
    ["notifications-controller", notifications],
    ["user-directory-view-controller", presence],
    ...moduleFiles.map(name => ["modules/" + name, read("../modules/" + name)]),
    ...serviceFiles.map(name => ["services/" + name, read("../services/" + name)])
  ];
  for (const [name, source] of managedSources) {
    assert.doesNotMatch(source, /(?:supabaseClient|client)\.(?:channel|removeChannel)\s*\(/, name + " must delegate channel lifecycle");
  }
  assert.match(service, /client\.channel\(topic, options\.channelConfig\)/);
  assert.match(service, /client\.removeChannel\(channel\)/);
});

test("Realtime service requires authenticated scope and fences stale identity generations", () => {
  assert.match(service, /options\.userId/);
  assert.match(service, /Realtime subscription requires a non-empty userId scope/);
  assert.match(service, /function sameIdentity\(left, right\)/);
  assert.match(service, /left\.userId === right\.userId/);
  assert.match(service, /left\.conversationId === right\.conversationId/);
  assert.match(service, /left\.generation === right\.generation/);
  assert.match(service, /subscriptions\.get\(key\) === entry/);
  assert.match(service, /async function releaseUser\(userId\)/);
  assert.match(service, /function removeTrackedChannel\(channel, key, topic\)/);
  assert.match(service, /const topicRelease = retiringTopics\.get\(topic\)/);
  assert.match(service, /existing\.topic === topic/);
});

test("every application Realtime domain uses a stable account-scoped service key", () => {
  for (const key of [
    "conversation:'+userId",
    "typing:'+userId",
    "profile:'+userId",
    "personal:'+uid"
  ]) assert.ok(template.includes("key:'" + key), "missing scoped subscription key: " + key);
  assert.ok(notifications.includes("key: 'notifications:' + userId"));
  assert.ok(presence.includes("key: 'presence:' + userId"));
  assert.ok(conversationImages.includes("key: 'conversation-images:' + userId"));
  assert.ok(statusWorkspace.includes("key:'status-workspace:'+uid"));
  assert.match(sessionIdentity, /realtimeService\.releaseUser\(previousUserId\)/);
  assert.match(template, /releaseConversationRealtimeChannels\(/);
  assert.ok(template.includes("conversationRealtimeController.subscribe('conversation'"));
  assert.ok(template.includes("conversationRealtimeController.subscribe('typing'"));
  assert.ok(template.includes("conversationRealtimeController.releaseConversation(userId)"));
  assert.match(conversationRealtime, /lifecycle \+= 1/);
  assert.match(conversationRealtime, /handle\.isCurrent\(\)/);
});

test("Realtime service is precached under a new shell cache revision", () => {
  assert.match(worker, /CACHE_VERSION = "v112"/);
  assert.ok(worker.includes("./modules/conversation-realtime-controller.js"));
  assert.ok(worker.includes("./modules/conversation-realtime-events.js"));
  assert.ok(worker.includes("./modules/personal-chat-realtime-events.js"));
  for (const entry of [html, template]) {
    assert.ok(entry.includes("conversationRealtimeEvents.registerPostgresChanges(channel,"));
    assert.ok(entry.includes("conversationRealtimeEvents.registerBroadcast(typingChannel,"));
  }
  assert.match(conversationRealtimeEvents, /registerPostgresChanges/);
  assert.match(worker, /new URL\("\.\/services\/realtime-service\.js", base\)\.href/);
});

test("network-partition chaos coverage checks reconnect reconciliation and channel-count stability", () => {
  assert.match(chaos, /REALTIME_NETWORK_PARTITION_RESULT=PASSED/);
  assert.match(chaos, /REALTIME_SUBSCRIPTION_COUNT_STABLE=PASSED/);
  assert.match(chaos, /topics, baseline\.topics/);
  assert.match(chaos, /requestImmediateMessageReconciliation|realtimeStatus/);
});
