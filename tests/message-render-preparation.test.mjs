import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../modules/message-render-preparation.js", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const worker = await readFile(new URL("../service-worker.js", import.meta.url), "utf8");
const contracts = JSON.parse(await readFile(new URL("../docs/module-dependency-contracts.json", import.meta.url), "utf8"));
const inventory = JSON.parse(await readFile(new URL("../docs/architecture-safety-module-inventory.json", import.meta.url), "utf8"));
const workflow = await readFile(new URL("../.github/workflows/module-dependency-contracts.yml", import.meta.url), "utf8");
const plain = value => JSON.parse(JSON.stringify(value));

function setup() {
  const context = vm.createContext({});
  vm.runInContext(source, context);
  return context.BizmindMessageRenderPreparation.create();
}

function client(options = {}) {
  const calls = [];
  const query = {
    select(value) { calls.push(["select", value]); return this; },
    eq(field, value) { calls.push(["eq", field, value]); return this; },
    maybeSingle() { calls.push(["maybeSingle"]); return Promise.resolve(options.replyResult || { data: null, error: null }); }
  };
  return {
    calls,
    from(table) { calls.push(["from", table]); return query; },
    storage: {
      from(bucket) {
        calls.push(["storage.from", bucket]);
        return {
          createSignedUrl(path, expiresIn) {
            calls.push(["createSignedUrl", path, expiresIn]);
            return options.signedResult instanceof Error
              ? Promise.reject(options.signedResult)
              : Promise.resolve(options.signedResult || { data: { signedUrl: "https://signed.example/media" }, error: null });
          }
        };
      }
    }
  };
}

const current = () => true;
const preview = message => message ? String(message.content || "رسالة") : "رسالة غير متاحة";

test("module exposes a frozen data-preparation API and safely rejects incomplete or stale requests", async () => {
  const api = setup();
  assert.equal(typeof api.prepare, "function");
  assert.ok(Object.isFrozen(api));
  assert.equal(await api.prepare({ message: null, isCurrent: current }), null);
  assert.equal(await api.prepare({ message: { id: "m1" } }), null);
  assert.equal(await api.prepare({ message: { id: "m1" }, isCurrent: () => false }), null);
});

test("preparation derives day and sender without creating DOM or querying Supabase", async () => {
  const api = setup();
  const supabaseClient = client();
  const result = await api.prepare({
    message: { id: "m1", sender_id: "u2", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", type: "group", members: [{ user_id: "u2", profile: { display_name: "سارة" } }] },
    currentUserId: "u1",
    supabaseClient,
    isCurrent: current
  });
  assert.equal(result.senderName, "سارة");
  assert.equal(result.day, new Date("2026-12-02T10:00:00Z").toLocaleDateString("ar-SA", { weekday: "long", day: "numeric", month: "long" }));
  assert.equal(result.reply, null);
  assert.equal(result.attachment, null);
  assert.deepEqual(supabaseClient.calls, []);
  assert.ok(Object.isFrozen(result));
});

test("direct private-reply context is prepared only for non-deleted direct messages", async () => {
  const api = setup();
  const contexts = new Map([["m1", { quoted_content: "اقتباس خاص" }]]);
  const result = await api.prepare({
    message: { id: "m1", sender_id: "u1", created_at: "2026-12-02T10:00:00Z" },
    conversation: { type: "direct", members: [] },
    privateReplyContexts: contexts,
    isCurrent: current
  });
  assert.deepEqual(plain(result.privateReply), { quotedContent: "اقتباس خاص" });
  const deleted = await api.prepare({
    message: { id: "m1", deleted_at: "2026-12-02T11:00:00Z", created_at: "2026-12-02T10:00:00Z" },
    conversation: { type: "direct", members: [] },
    privateReplyContexts: contexts,
    isCurrent: current
  });
  assert.equal(deleted.privateReply, null);
});

test("reply preparation prefers in-memory rows and produces the same sender label and preview", async () => {
  const api = setup();
  const parent = { id: "parent-1", sender_id: "u2", content: "رسالة أصلية" };
  const supabaseClient = client();
  const result = await api.prepare({
    message: { id: "m1", reply_to: "parent-1", sender_id: "u1", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [{ user_id: "u2", profile: { display_name: "محمد" } }] },
    currentUserId: "u1",
    messages: [parent],
    replyMessages: new Map(),
    supabaseClient,
    messagePreview: preview,
    isCurrent: current
  });
  assert.deepEqual(plain(result.reply), { targetId: "parent-1", senderLabel: "محمد", preview: "رسالة أصلية" });
  assert.deepEqual(supabaseClient.calls, []);
});

test("missing reply parent is fetched within the conversation and cached only after the request fence", async () => {
  const api = setup();
  const parent = { id: "parent-2", conversation_id: "c1", sender_id: "u1", content: "رد محفوظ" };
  const supabaseClient = client({ replyResult: { data: parent, error: null } });
  const replyMessages = new Map();
  const result = await api.prepare({
    message: { id: "m2", reply_to: "parent-2", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    currentUserId: "u1",
    messages: [],
    replyMessages,
    supabaseClient,
    messagePreview: preview,
    isCurrent: current
  });
  assert.equal(replyMessages.get("parent-2"), parent);
  assert.deepEqual(plain(result.reply), { targetId: "parent-2", senderLabel: "أنت", preview: "رد محفوظ" });
  assert.deepEqual(supabaseClient.calls.slice(0, 4), [
    ["from", "chat_messages"],
    ["select", "id,conversation_id,sender_id,content,deleted_at,created_at"],
    ["eq", "conversation_id", "c1"],
    ["eq", "id", "parent-2"]
  ]);
});

test("reply-parent read failures remain best-effort and are reported without aborting message preparation", async () => {
  const api = setup();
  const warnings = [];
  const supabaseClient = client({ replyResult: { data: null, error: { message: "RLS denied" } } });
  const result = await api.prepare({
    message: { id: "m3", reply_to: "missing", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    supabaseClient,
    messagePreview: preview,
    warn: (...args) => warnings.push(args),
    isCurrent: current
  });
  assert.deepEqual(plain(result.reply), { targetId: "missing", senderLabel: "رد على رسالة", preview: "رسالة غير متاحة" });
  assert.deepEqual(warnings, [["Reply parent could not be loaded:", "RLS denied"]]);
});

test("stale conversation fences stop after reply and signed-URL awaits", async () => {
  const api = setup();
  let active = true;
  const replyMessages = new Map();
  const replyClient = client({ replyResult: { data: { id: "p", sender_id: "u2", content: "x" }, error: null } });
  const replyResult = await api.prepare({
    message: { id: "m4", reply_to: "p", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    replyMessages,
    supabaseClient: replyClient,
    messagePreview: preview,
    isCurrent: () => { const value = active; active = false; return value; }
  });
  assert.equal(replyResult, null);
  assert.equal(replyMessages.size, 0);

  let attachmentCurrent = true;
  const attachmentClient = client();
  const attachmentResult = await api.prepare({
    message: { id: "m5", attachment_path: "c1/file.png", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    supabaseClient: attachmentClient,
    isCurrent: () => { const value = attachmentCurrent; attachmentCurrent = false; return value; }
  });
  assert.equal(attachmentResult, null);
});

test("attachment preparation signs only live attachments for one hour and preserves storage errors", async () => {
  const api = setup();
  const supabaseClient = client();
  const result = await api.prepare({
    message: { id: "m6", attachment_path: "c1/image.png", attachment_type: "image/png", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    supabaseClient,
    isCurrent: current
  });
  assert.deepEqual(plain(result.attachment), { signedUrl: "https://signed.example/media", error: null });
  assert.ok(supabaseClient.calls.some(call => JSON.stringify(call) === JSON.stringify(["createSignedUrl", "c1/image.png", 3600])));

  const failedClient = client({ signedResult: { data: null, error: { message: "expired" } } });
  const failed = await api.prepare({
    message: { id: "m7", attachment_path: "c1/file.png", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    supabaseClient: failedClient,
    isCurrent: current
  });
  assert.deepEqual(plain(failed.attachment), { signedUrl: null, error: { message: "expired" } });

  const deleted = await api.prepare({
    message: { id: "m8", attachment_path: "c1/deleted.png", deleted_at: "2026-12-02T11:00:00Z", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    supabaseClient: client(),
    isCurrent: current
  });
  assert.equal(deleted.attachment, null);
});

test("module wiring, injected contract, inventory, precache and focused CI test are explicit", async () => {
  assert.equal(html.split("./modules/message-render-preparation.js").length - 1, 1);
  assert.match(html, /messageRenderPreparation\.prepare\(/);
  assert.match(worker, /new URL\("\.\/modules\/message-render-preparation\.js", base\)\.href/);
  assert.match(worker, /CACHE_VERSION = "v117"/);
  assert.ok(contracts.modules.some(item => item.path === "modules/message-render-preparation.js"
    && item.loadOrder === 19 && item.dependencyMode === "injected"
    && item.dependsOn.includes("deps.supabaseClient") && item.dependsOn.includes("deps.messagePreview")));
  assert.ok(inventory.modules.includes("message-render-preparation.js"));
  assert.match(workflow, /tests\/message-render-preparation\.test\.mjs/);
});

test('hard-deleted reply parents are not reused from cache or written after an in-flight fetch', async () => {
  const api = setup();
  const parent = { id: 'parent-deleted', conversation_id: 'c1', sender_id: 'u2', content: 'stale parent' };
  let deleted = false;
  let resolveParent;
  const replyMessages = new Map();
  const query = { select() { return this; }, eq() { return this; }, maybeSingle() { return new Promise(resolve => { resolveParent = resolve; }); } };
  const supabaseClient = { from() { return query; } };
  const pending = api.prepare({
    message: { id: 'reply-1', reply_to: parent.id, created_at: '2026-12-02T10:00:00Z' },
    conversation: { id: 'c1', members: [] }, messages: [], replyMessages, supabaseClient,
    messagePreview: preview, isCurrent: current, isHardDeletedMessage: id => deleted && id === parent.id
  });
  deleted = true;
  resolveParent({ data: parent, error: null });
  const result = await pending;
  assert.equal(replyMessages.has(parent.id), false, 'a tombstoned parent is evicted from the compatibility cache');
  assert.deepEqual(plain(result.reply), { targetId: parent.id, senderLabel: 'رد على رسالة', preview: 'رسالة غير متاحة' });
});

test('render preparation rejects a message whose own hard-delete tombstone is already present', async () => {
  const api = setup();
  const result = await api.prepare({ message: { id: 'deleted-message', created_at: '2026-12-02T10:00:00Z' }, conversation: { id: 'c1', members: [] }, isCurrent: current, isHardDeletedMessage: id => id === 'deleted-message' });
  assert.equal(result, null);
});


test("hidden reply parents are neither fetched nor exposed through a quote", async () => {
  const api = setup();
  const hiddenIds = new Set(["parent-hidden"]);
  const cached = new Map([["parent-hidden", { id: "parent-hidden", content: "محتوى خاص" }]]);
  const supabaseClient = client();
  const result = await api.prepare({
    message: { id: "reply-hidden-parent", reply_to: "parent-hidden", created_at: "2026-12-02T10:00:00Z" },
    conversation: { id: "c1", members: [] },
    messages: [{ id: "parent-hidden", content: "محتوى خاص" }],
    replyMessages: cached,
    hiddenMessageIds: hiddenIds,
    supabaseClient,
    messagePreview: preview,
    isCurrent: current
  });
  assert.deepEqual(plain(result.reply), {
    targetId: "parent-hidden",
    senderLabel: "رد على رسالة",
    preview: "رسالة مخفية لديك"
  });
  assert.deepEqual(supabaseClient.calls, [], "hidden parent must not trigger a refetch");
});
