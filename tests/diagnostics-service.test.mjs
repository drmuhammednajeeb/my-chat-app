import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../services/diagnostics-service.js", import.meta.url), "utf8");

function harness(fetchImpl = async () => ({ ok: true, status: 200, headers: { get: () => null } })) {
  const listeners = new Map();
  const window = {
    location: { href: "https://app.example.test/" },
    fetch: fetchImpl,
    addEventListener(type, handler) {
      const items = listeners.get(type) || [];
      items.push(handler);
      listeners.set(type, items);
    },
    removeEventListener(type, handler) {
      listeners.set(type, (listeners.get(type) || []).filter(item => item !== handler));
    }
  };
  const sandbox = { window, URL, Date, Error, Promise, Object, String, Number, Set, Map, Array, Math };
  vm.runInNewContext(source, sandbox);
  const service = window.BizmindDiagnosticsService.create({ window, document: {} });
  return { window, service, listeners };
}

test("captures structured errors with file, function, line, category and safe context", () => {
  const { service } = harness();
  const record = service.capture(new Error("message rendering failed"), {
    category: "messages", operation: "render", sourceFile: "modules/message-renderer.js",
    sourceFunction: "renderMessage", line: 42, status: 500
  });
  assert.equal(record.category, "messages");
  assert.equal(record.source.file, "modules/message-renderer.js");
  assert.equal(record.source.function, "renderMessage");
  assert.equal(record.source.line, 42);
  assert.equal(record.context.operation, "render");
  assert.equal(record.context.status, 500);
});

test("redacts credentials, email addresses, URL query strings and does not retain unknown context", () => {
  const { service } = harness();
  const record = service.capture(new Error(
    "failed https://api.example.test/rest/v1/rpc/do?token=supersecret user@example.com password=hunter2"
  ), {
    category: "rpc", operation: "do", password: "hunter2", rawBody: "private message body"
  });
  assert.doesNotMatch(record.message, /supersecret|user@example\.com|hunter2|\?token=/);
  assert.equal(Object.hasOwn(record.context, "password"), false);
  assert.equal(Object.hasOwn(record.context, "rawBody"), false);
});

test("fetch wrapper classifies auth, RPC and storage errors without consuming response bodies", async () => {
  const { service, window } = harness(async () => ({
    ok: false, status: 503,
    headers: { get: name => name === "x-request-id" ? "req-123" : null },
    body: { untouched: true }
  }));
  service.init();
  await window.fetch("https://project.supabase.co/auth/v1/token?grant_type=password", { method: "POST" });
  await window.fetch("https://project.supabase.co/rest/v1/rpc/send_message", { method: "POST" });
  await window.fetch("https://project.supabase.co/storage/v1/object/chat-files/a", { method: "POST" });
  const records = service.getSnapshot();
  assert.deepEqual(Array.from(records, item => item.category), ["auth", "rpc", "attachment"]);
  assert.ok(records.every(item => item.context.status === 503));
  assert.ok(records.every(item => item.context.requestId === "req-123"));
  assert.ok(records.every(item => !item.context.endpoint.includes("?")));
  service.dispose();
});

test("network rejections are captured and rethrown; AbortError is ignored", async () => {
  const { service, window } = harness(async () => { throw new TypeError("Failed to fetch"); });
  service.init();
  await assert.rejects(window.fetch("https://project.supabase.co/rest/v1/chat_messages"), /Failed to fetch/);
  const abort = new Error("cancelled");
  abort.name = "AbortError";
  window.fetch = async () => { throw abort; };
  await assert.rejects(window.fetch("https://project.supabase.co/rest/v1/chat_messages"), /cancelled/);
  assert.equal(service.getSnapshot().length, 1);
  assert.equal(service.getSnapshot()[0].category, "supabase");
  service.dispose();
});

test("captures uncaught exceptions, unhandled rejections, resource failures and offline transitions", () => {
  const { service, listeners } = harness();
  service.init();
  listeners.get("error")[0]({ message: "boom", filename: "https://app.example.test/modules/nav.js", lineno: 12, colno: 4 });
  listeners.get("unhandledrejection")[0]({ reason: new Error("promise failed") });
  listeners.get("error")[0]({ target: { tagName: "SCRIPT", src: "https://app.example.test/modules/lazy.js?v=secret" } });
  listeners.get("offline")[0]();
  listeners.get("online")[0]();
  const records = service.getSnapshot();
  assert.deepEqual(Array.from(records, item => item.type), [
    "uncaught-exception", "unhandled-rejection", "resource-error", "network-offline", "network-restored"
  ]);
  assert.equal(records[0].source.file, "https://app.example.test/modules/nav.js");
  assert.equal(records[2].category, "module-load");
  assert.doesNotMatch(JSON.stringify(records), /v=secret/);
  service.dispose();
});

test("captures Supabase result errors and tracks rejected operations without swallowing failures", async () => {
  const { service } = harness();
  const result = { data: null, error: { message: "RPC denied", code: "42501" } };
  assert.equal(service.captureResult(result, { category: "rpc", operation: "create_chat" }), result);
  await assert.rejects(service.track(Promise.reject(new Error("session expired")), {
    category: "auth", operation: "getSession"
  }), /session expired/);
  assert.deepEqual(Array.from(service.getSnapshot(), item => item.category), ["rpc", "auth"]);
  assert.equal(service.getSnapshot()[0].code, "42501");
  assert.equal(service.getSnapshot()[0].message, "RPC denied");
});

test("retains only the newest 100 errors and reports category counts", () => {
  const { service } = harness();
  for (let index = 0; index < 125; index += 1) {
    service.capture(new Error("failure-" + index), { category: index % 2 ? "auth" : "messages" });
  }
  assert.equal(service.getSnapshot(200).length, 100);
  assert.equal(service.getSnapshot(1)[0].message, "failure-124");
  assert.equal(service.getStats().total, 125);
  assert.equal(service.getStats().retained, 100);
  assert.equal(service.getStats().byCategory.auth, 62);
  assert.equal(service.getStats().byCategory.messages, 63);
});

test("initialization is idempotent, clear resets retained diagnostics, and dispose restores fetch", () => {
  const originalFetch = async () => ({ ok: true, status: 200, headers: { get: () => null } });
  const { service, window, listeners } = harness(originalFetch);
  assert.equal(service.init(), true);
  const wrapped = window.fetch;
  assert.equal(service.init(), false);
  service.capture(new Error("temporary"));
  assert.equal(service.clear(), true);
  assert.equal(service.getSnapshot().length, 0);
  service.dispose();
  assert.equal(window.fetch, originalFetch);
  assert.equal((listeners.get("error") || []).length, 0);
});

const templateSource = await readFile(new URL("../index.template.html", import.meta.url), "utf8");
const assembledSource = await readFile(new URL("../index.html", import.meta.url), "utf8");
const controllerSource = await readFile(new URL("../modules/diagnostics-controller.js", import.meta.url), "utf8");
const directorySource = await readFile(new URL("../modules/user-directory-data-controller.js", import.meta.url), "utf8");
const messageLoaderSource = await readFile(new URL("../modules/message-loader.js", import.meta.url), "utf8");
const realtimeControllerSource = await readFile(new URL("../modules/conversation-realtime-controller.js", import.meta.url), "utf8");
const workerSource = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
const contracts = JSON.parse(await readFile(new URL("../docs/module-dependency-contracts.json", import.meta.url), "utf8"));

test("central diagnostics is loaded before the controller in both HTML entry documents and the offline shell", () => {
  for (const [name, html] of [["template", templateSource], ["assembled", assembledSource]]) {
    const service = html.indexOf('src="./services/diagnostics-service.js"');
    const controller = html.indexOf('src="./modules/diagnostics-controller.js"');
    const bootstrap = html.indexOf("window.BizmindDiagnostics=window.BizmindDiagnosticsService.create");
    assert.ok(service >= 0 && bootstrap > service && controller > bootstrap, name + " has an invalid diagnostics boot order");
    assert.ok(html.includes("window.BizmindDiagnostics.init()"), name + " must initialize central diagnostics before app startup");
    assert.ok(html.includes("const diagnosticsService=window.BizmindDiagnostics;"), name + " must reuse the early diagnostics instance");
  }
  assert.match(workerSource, /const CACHE_VERSION = ["']v125["']/);
  assert.ok(workerSource.includes('new URL("./services/diagnostics-service.js", base).href'));
  const controllerEntry = contracts.modules.find(item => item.path === "modules/diagnostics-controller.js");
  assert.ok(controllerEntry?.dependsOn.includes("deps.diagnosticsService"));
});

test("diagnostics service keeps endpoint context sanitized and does not persist records", () => {
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|sendBeacon|fetch\(["']https?:/);
  assert.match(source, /MAX_ERRORS = 100/);
  assert.match(source, /SAFE_CONTEXT_KEYS/);
});

test("storage endpoint paths and identifiers are redacted from diagnostics", () => {
  const { service } = harness();
  const record = service.capture(new Error("object 123e4567-e89b-12d3-a456-426614174000 failed"), {
    category: "attachment",
    endpoint: "https://project.supabase.co/storage/v1/object/sign/chat-files/user-123/private-photo.png"
  });
  assert.equal(record.context.endpoint, "/storage/v1/object/sign/chat-files/:object");
  assert.doesNotMatch(record.message, /123e4567-e89b-12d3-a456-426614174000/);
});

test("diagnostics panel subscribers are notified for new records and detach cleanly", () => {
  const { service } = harness();
  let notifications = 0;
  const unsubscribe = service.subscribe(() => { notifications += 1; });
  service.capture(new Error("first"));
  assert.equal(notifications, 1);
  unsubscribe();
  service.capture(new Error("second"));
  assert.equal(notifications, 1);
});

test("stack attribution prefers the originating application frame over vendor internals", () => {
  const { service } = harness();
  const error = new Error("rpc rejected");
  error.stack = [
    "Error: rpc rejected",
    "    at capture (https://app.example.test/services/diagnostics-service.js:90:3)",
    "    at fetchWithAuth (https://cdn.example.test/supabase.js:120:5)",
    "    at sendMessage (https://app.example.test/modules/message-loader.js:91:7)"
  ].join("\n");
  const record = service.capture(error, { category: "rpc" });
  assert.equal(record.source.file, "https://app.example.test/modules/message-loader.js");
  assert.equal(record.source.function, "sendMessage");
  assert.equal(record.source.line, 91);
});

test("zero snapshot limit returns an empty list", () => {
  const { service } = harness();
  service.capture(new Error("one"));
  assert.equal(service.getSnapshot(0).length, 0);
});


test("journey stages correlate failures with the active user-flow stage", async () => {
  const { service } = harness();
  const stage = service.beginStage("message_send", {
    category: "messages", operation: "send-message", component: "composer"
  });
  const record = service.capture(new Error("send failed"), { category: "messages", operation: "insert-message" });
  assert.equal(record.journey.stage, "message_send");
  assert.equal(record.journey.stageId, stage.id);
  assert.equal(record.journey.id, stage.journeyId);
  const snapshot = service.getJourneySnapshot();
  assert.equal(snapshot.activeStage.stage, "message_send");
  assert.equal(snapshot.byStatus.running, 1);
  service.completeStage(stage);
  assert.equal(service.getJourneySnapshot().latest.status, "completed");
  assert.equal(service.getJourneySnapshot().latest.durationMs >= 0, true);
});

test("failed stages create categorized errors with stage and operation attribution", () => {
  const { service } = harness();
  const stage = service.beginStage("realtime_connect", {
    category: "realtime", operation: "conversation-subscribe"
  });
  const diagnostic = service.failStage(stage, new Error("channel timed out"));
  assert.equal(diagnostic.category, "realtime");
  assert.equal(diagnostic.journey.stage, "realtime_connect");
  assert.equal(diagnostic.context.operation, "conversation-subscribe");
  assert.equal(service.getJourneySnapshot().latest.status, "failed");
  assert.equal(service.getJourneySnapshot().byStatus.failed, 1);
});

test("runStage preserves results and rejection semantics while recording outcomes", async () => {
  const { service } = harness();
  const result = await service.runStage("user_directory_search", async () => ({ data: ["safe"] }), {
    category: "navigation", operation: "directory-search"
  });
  assert.deepEqual(result, { data: ["safe"] });
  await assert.rejects(service.runStage("conversation_open", async () => {
    throw new Error("conversation unavailable");
  }, { category: "navigation", operation: "open-conversation" }), /conversation unavailable/);
  const snapshot = service.getJourneySnapshot();
  assert.equal(snapshot.byStatus.completed, 1);
  assert.equal(snapshot.byStatus.failed, 1);
  assert.equal(service.getSnapshot(1)[0].journey.stage, "conversation_open");
});

test("journey history is bounded and diagnostics remain page-memory-only", () => {
  const { service } = harness();
  for (let index = 0; index < 45; index += 1) {
    const stage = service.beginStage("stage-" + index);
    service.completeStage(stage);
  }
  const snapshot = service.getJourneySnapshot();
  assert.equal(snapshot.stages.length, 40);
  assert.equal(snapshot.stages[0].stage, "stage-5");
  assert.equal(snapshot.byStatus.completed, 40);
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|sendBeacon/);
});


test("browser entry and domain controllers instrument the critical journey boundaries", () => {
  for (const [name, html] of [["template", templateSource], ["assembled", assembledSource]]) {
    for (const stage of ["conversation_open"]) {
      assert.ok(html.includes("'" + stage + "'"), name + " is missing " + stage + " journey instrumentation");
    }
  }
  assert.ok(source.includes('"attachment_upload"'), "central fetch boundary must start attachment upload stages");
  assert.ok(source.includes('"message_send"'), "central fetch boundary must start message send stages");
  assert.ok(directorySource.includes("beginStage?.('user_directory_search'"), "directory controller must start a search stage");
  assert.ok(directorySource.includes("failStage?.(diagnosticStage"), "directory controller must record failed searches");
  assert.ok(messageLoaderSource.includes("beginStage?.('message_history_load'"), "message loader must start a history stage");
  assert.ok(realtimeControllerSource.includes("beginStage?.('realtime_connect'"), "Realtime controller must start a connection stage");
  assert.ok(controllerSource.includes("journey:diagnosticsService?.getJourneySnapshot?.()"), "diagnostics panel must expose journey history");
});


test("Supabase write requests are correlated with message and attachment journey stages", async () => {
  const { window, service } = harness(async () => ({
    ok: false, status: 503, headers: { get: () => "request-test-1" }
  }));
  service.init();
  await window.fetch("https://project.supabase.co/rest/v1/chat_messages", { method: "POST" });
  let record = service.getSnapshot(1)[0];
  assert.equal(record.category, "messages");
  assert.equal(record.journey.stage, "message_send");
  assert.equal(record.context.requestId, "request-test-1");
  service.clear();
  await window.fetch("https://project.supabase.co/storage/v1/object/chat-media/example.bin", { method: "POST" });
  record = service.getSnapshot(1)[0];
  assert.equal(record.category, "attachment");
  assert.equal(record.journey.stage, "attachment_upload");
  assert.equal(service.getJourneySnapshot().byStatus.failed, 1);
});
