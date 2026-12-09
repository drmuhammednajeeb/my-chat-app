import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runMessageCleanupBatch } from "../supabase/functions/message-auto-cleanup/worker-core.mjs";

const migration = await readFile(new URL("../supabase/migrations/20261117130000_message_auto_cleanup_100h_storage.sql", import.meta.url), "utf8");
const fencingMigration = await readFile(new URL("../supabase/migrations/20261201120000_message_cleanup_claim_fencing_and_orphan_path_lock.sql", import.meta.url), "utf8");
const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
const lifecycle = await readFile(new URL("../modules/message-lifecycle.js", import.meta.url), "utf8");
const repository = await readFile(new URL("../services/chat-message-repository.js", import.meta.url), "utf8");
const overrides = await readFile(new URL("../app-overrides.css", import.meta.url), "utf8");
const edge = await readFile(new URL("../supabase/functions/message-auto-cleanup/index.ts", import.meta.url), "utf8");
const localRuntime = await readFile(new URL("./staging/local-supabase/message-auto-cleanup-storage-runtime.mjs", import.meta.url), "utf8");

test("retention cutoff is 100 hours from original message creation for all conversation types", () => {
  assert.match(migration, /m\.created_at < pg_catalog\.clock_timestamp\(\) - interval '100 hours'/i);
  assert.match(migration, /join public\.conversations c on c\.id = m\.conversation_id/i);
  assert.doesNotMatch(migration, /c\.type\s*=\s*'group'/i);
});

test("pinned messages and official conversations are excluded and protected against races", () => {
  assert.match(migration, /not c\.is_official/i);
  assert.match(migration, /not exists\s*\(\s*select 1 from public\.message_pins p where p\.message_id = m\.id\s*\)/i);
  assert.match(migration, /prevent_pin_while_cleanup_queued/i);
  assert.match(migration, /guard_official_conversation_flag/i);
});

test("orphaned chat-media objects are queued only after 100 hours and are not deleted with SQL", () => {
  assert.match(migration, /from storage\.objects o[\s\S]*?o\.bucket_id = 'chat-media'[\s\S]*?o\.created_at < pg_catalog\.clock_timestamp\(\) - interval '100 hours'/i);
  assert.match(migration, /not exists\s*\(\s*select 1 from public\.chat_messages m where m\.attachment_path = o\.name\s*\)/i);
  assert.doesNotMatch(migration, /delete\s+from\s+storage\.objects/i);
});

test("the old database-only purge now enqueues work instead of deleting message rows", () => {
  const start = migration.indexOf("CREATE OR REPLACE FUNCTION app_private.purge_expired_chat_messages()");
  const end = migration.indexOf("$function$;", start);
  assert.ok(start >= 0 && end > start);
  const body = migration.slice(start, end);
  assert.match(body, /return app_private\.enqueue_expired_chat_messages\(\)/i);
  assert.doesNotMatch(body, /delete\s+from\s+public\.chat_messages/i);
});

test("message metadata cascades, while separately authored reply messages are preserved", () => {
  assert.match(migration, /user_notifications_message_id_fkey[\s\S]*?on delete cascade/i);
  assert.match(migration, /chat_messages_reply_to_fkey[\s\S]*?set null/i);
  assert.match(migration, /private_reply_contexts rows and all other message metadata already cascade/i);
});

test("the UI displays the exact 100-hour retention notice and keeps media paths for cleanup", () => {
  assert.ok(html.includes("الرسائل والمرفقات تُحذف تلقائياً بعد 100 ساعة من إرسالها تعزيزاً للخصوصية وسرعة الأداء"));
  assert.match(overrides, /\.auto-cleanup-notice/);
  assert.match(html, /messageLifecycle\.deleteForEveryone\(message\)/);
  assert.match(repository, /rpc\(["']delete_message_secure["']/);
  assert.doesNotMatch(lifecycle, /attachment_path\s*:\s*null|attachment_type\s*:\s*null/);
});

test("the Edge Function uses Supabase secret-key auth plus a Vault invocation token", () => {
  assert.match(edge, /x-auto-cleanup-token/);
  assert.match(edge, /withSupabase\(\{ auth: "secret" \}/);
  assert.match(edge, /ctx\.supabaseAdmin/);
  assert.doesNotMatch(edge, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(edge, /verify_message_cleanup_token/);
  assert.match(edge, /runMessageCleanupBatch/);
  assert.match(migration, /message_cleanup_backend_key/);
  assert.match(migration, /sb_secret_/);
  assert.match(migration, /configure_message_auto_cleanup\(text\)/);
  assert.doesNotMatch(migration, /sb_publishable_/);
});

test("Storage API deletion completes before database message deletion", async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push({ kind: "rpc", name, args });
      if (name === "claim_message_cleanup_batch") {
        return { data: [
          { queue_id: 11, item_kind: "message", message_id: "m1", attachment_path: "c1/u1/a.jpg", storage_deleted: false, claim_token: "claim-a" },
          { queue_id: 12, item_kind: "orphan", message_id: null, attachment_path: "c1/u1/orphan.m4a", storage_deleted: false, claim_token: "claim-a" },
          { queue_id: 13, item_kind: "message", message_id: "m2", attachment_path: null, storage_deleted: false, claim_token: "claim-a" }
        ], error: null };
      }
      if (name === "mark_message_cleanup_storage_deleted") return { data: 3, error: null };
      if (name === "complete_message_cleanup_batch") return { data: 3, error: null };
      return { data: 3, error: null };
    },
    storage: {
      from: bucket => ({
        remove: async paths => {
          calls.push({ kind: "storage-remove", bucket, paths });
          return { data: paths, error: null };
        }
      })
    }
  };
  const result = await runMessageCleanupBatch(client, { limit: 100 });
  assert.equal(result.claimed, 3);
  assert.equal(result.completed, 3);
  assert.equal(result.storageObjectsRemoved, 2);
  assert.equal(calls[0].name, "claim_message_cleanup_batch");
  assert.equal(calls[1].kind, "storage-remove");
  assert.equal(calls[1].bucket, "chat-media");
  assert.equal(calls[2].name, "mark_message_cleanup_storage_deleted");
  assert.equal(calls[2].args.p_claim_token, "claim-a");
  assert.deepEqual(calls[2].args.p_queue_ids, [11, 12, 13]);
  assert.equal(calls[3].name, "complete_message_cleanup_batch");
  assert.equal(calls[3].args.p_claim_token, "claim-a");
  assert.deepEqual(calls[3].args.p_queue_ids, [11, 12, 13]);
});

test("Storage API failure releases work for retry and never deletes the database rows", async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push({ kind: "rpc", name, args });
      if (name === "claim_message_cleanup_batch") {
        return { data: [
          { queue_id: 21, item_kind: "message", message_id: "m3", attachment_path: "c1/u1/broken.mp4", storage_deleted: false, claim_token: "claim-b" }
        ], error: null };
      }
      return { data: 1, error: null };
    },
    storage: {
      from: () => ({
        remove: async () => ({ data: null, error: { message: "temporary storage failure" } })
      })
    }
  };
  const result = await runMessageCleanupBatch(client);
  assert.equal(result.retryScheduled, true);
  assert.ok(calls.some(call => call.name === "release_message_cleanup_batch"));
  assert.equal(calls.some(call => call.name === "mark_message_cleanup_storage_deleted"), false);
  assert.equal(calls.some(call => call.name === "complete_message_cleanup_batch"), false);
});

test("already-removed storage paths are not removed a second time after the checkpoint", async () => {
  let storageCalls = 0;
  const names = [];
  const client = {
    rpc: async name => {
      names.push(name);
      if (name === "claim_message_cleanup_batch") {
        return { data: [
          { queue_id: 31, item_kind: "orphan", message_id: null, attachment_path: "old/orphan.png", storage_deleted: true, claim_token: "claim-c" }
        ], error: null };
      }
      if (name === "mark_message_cleanup_storage_deleted") return { data: 1, error: null };
      if (name === "complete_message_cleanup_batch") return { data: 1, error: null };
      return { data: 1, error: null };
    },
    storage: { from: () => ({ remove: async () => { storageCalls++; return { error: null }; } }) }
  };
  await runMessageCleanupBatch(client);
  assert.equal(storageCalls, 0);
  assert.deepEqual(names, [
    "claim_message_cleanup_batch",
    "mark_message_cleanup_storage_deleted",
    "complete_message_cleanup_batch"
  ]);
});

test("disposable local runtime exercises the real Storage API and stays loopback-only", () => {
  assert.match(localRuntime, /LOCAL_SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(localRuntime, /127\.0\.0\.1/);
  assert.match(localRuntime, /storage\/v1\/object/);
  assert.match(localRuntime, /runMessageCleanupBatch/);
  assert.match(localRuntime, /LOCAL_MESSAGE_AUTO_CLEANUP_STORAGE_RUNTIME=PASSED/);
});


test("claim fencing prevents stale workers from checkpointing or completing a reclaimed batch", () => {
  assert.match(fencingMigration, /claim_token uuid/i);
  assert.match(fencingMigration, /q\.claim_token = p_claim_token/i);
  assert.match(fencingMigration, /q\.locked_until > pg_catalog\.clock_timestamp\(\)/i);
  assert.match(fencingMigration, /claim_token = v_claim_token/i);
  assert.match(fencingMigration, /status IN \('processing', 'storage_deleted'\)/i);
  assert.match(fencingMigration, /status = 'storage_deleted'[\s\S]*?claim_token = p_claim_token/i);
});

test("orphan queueing and attachment assignment share a transaction advisory lock", () => {
  assert.match(fencingMigration, /pg_advisory_xact_lock[\s\S]*?hashtextextended\(p_path, 20261201\)/i);
  assert.match(fencingMigration, /guard_message_attachment_cleanup_path/i);
  assert.match(fencingMigration, /hashtextextended\(NEW\.attachment_path, 20261201\)/i);
  assert.match(fencingMigration, /Attachment path is reserved for retention cleanup/i);
  assert.match(fencingMigration, /Message attachment must exist in chat-media before linking/i);
  assert.match(fencingMigration, /app_private\.enqueue_orphan_cleanup_path\(v_path\)/i);
});

test("worker rejects a stale claim when the checkpoint RPC updates fewer than all claimed rows", async () => {
  const client = {
    rpc: async name => {
      if (name === "claim_message_cleanup_batch") {
        return { data: [
          { queue_id: 41, item_kind: "message", message_id: "m41", attachment_path: null, storage_deleted: true, claim_token: "old-token" }
        ], error: null };
      }
      if (name === "mark_message_cleanup_storage_deleted") {
        return { data: 0, error: null };
      }
      throw new Error("Unexpected RPC " + name);
    },
    storage: { from: () => ({ remove: async () => ({ error: null }) }) }
  };
  await assert.rejects(
    () => runMessageCleanupBatch(client),
    /claim expired or was replaced/
  );
});

test("worker rejects malformed mixed-token or duplicate-ID claims before Storage mutation", async () => {
  let storageCalls = 0;
  const client = {
    rpc: async name => ({
      data: name === "claim_message_cleanup_batch" ? [
        { queue_id: 51, attachment_path: "a.jpg", storage_deleted: false, claim_token: "token-1" },
        { queue_id: 52, attachment_path: "b.jpg", storage_deleted: false, claim_token: "token-2" }
      ] : 0,
      error: null
    }),
    storage: { from: () => ({ remove: async () => { storageCalls++; return { error: null }; } }) }
  };
  await assert.rejects(() => runMessageCleanupBatch(client), /one consistent claim token/);
  assert.equal(storageCalls, 0);
});


test("worker rejects duplicate queue IDs before touching Storage", async () => {
  let storageCalls = 0;
  const client = {
    rpc: async name => ({
      data: name === "claim_message_cleanup_batch" ? [
        { queue_id: 61, attachment_path: "same.jpg", storage_deleted: false, claim_token: "same-token" },
        { queue_id: 61, attachment_path: "same.jpg", storage_deleted: false, claim_token: "same-token" }
      ] : 0,
      error: null
    }),
    storage: { from: () => ({ remove: async () => { storageCalls++; return { error: null }; } }) }
  };
  await assert.rejects(() => runMessageCleanupBatch(client), /invalid or duplicate queue IDs/);
  assert.equal(storageCalls, 0);
});


test("worker rejects a partial completion count and requires reconciliation", async () => {
  const client = {
    rpc: async name => {
      if (name === "claim_message_cleanup_batch") {
        return { data: [
          { queue_id: 71, attachment_path: null, storage_deleted: true, claim_token: "claim-partial" },
          { queue_id: 72, attachment_path: null, storage_deleted: true, claim_token: "claim-partial" }
        ], error: null };
      }
      if (name === "mark_message_cleanup_storage_deleted") return { data: 2, error: null };
      if (name === "complete_message_cleanup_batch") return { data: 1, error: null };
      throw new Error("Unexpected RPC " + name);
    },
    storage: { from: () => ({ remove: async () => ({ error: null }) }) }
  };
  await assert.rejects(
    () => runMessageCleanupBatch(client),
    /completion count did not match the claimed batch/
  );
});

test("local concurrency runtime refuses a non-disposable target and checks stale A/B ownership", async () => {
  const runtime = await readFile(new URL("./staging/local-supabase/message-cleanup-claim-fencing-runtime.mjs", import.meta.url), "utf8");
  assert.match(runtime, /refusing non-loopback or unexpected database target/);
  assert.match(runtime, /worker A did not claim/);
  assert.match(runtime, /worker B did not reclaim/);
  assert.match(runtime, /staleMark, staleRelease, staleComplete/);
  assert.match(runtime, /LOCAL_MESSAGE_CLEANUP_CLAIM_FENCING_RUNTIME=PASSED/);
});


test("mixed storage-deleted and processing claims release only processing rows after Storage failure", async () => {
  const calls = [];
  const client = {
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "claim_message_cleanup_batch") {
        return { data: [
          { queue_id: 81, item_kind: "message", message_id: "m81", attachment_path: "already/removed.jpg", storage_deleted: true, claim_token: "mixed-claim" },
          { queue_id: 82, item_kind: "orphan", message_id: null, attachment_path: "retry/pending.jpg", storage_deleted: false, claim_token: "mixed-claim" },
          { queue_id: 83, item_kind: "message", message_id: "m83", attachment_path: null, storage_deleted: false, claim_token: "mixed-claim" }
        ], error: null };
      }
      if (name === "release_message_cleanup_batch") return { data: 2, error: null };
      throw new Error("Unexpected RPC " + name);
    },
    storage: {
      from: bucket => ({
        remove: async paths => {
          calls.push({ name: "storage-remove", bucket, paths });
          return { data: null, error: { message: "temporary storage failure" } };
        }
      })
    }
  };

  const result = await runMessageCleanupBatch(client);
  assert.equal(result.retryScheduled, true);
  assert.equal(result.claimed, 3);
  const release = calls.find(call => call.name === "release_message_cleanup_batch");
  assert.deepEqual(release.args.p_queue_ids, [82, 83]);
  assert.equal(release.args.p_claim_token, "mixed-claim");
  assert.deepEqual(calls.find(call => call.name === "storage-remove").paths, ["retry/pending.jpg"]);
  assert.equal(calls.some(call => call.name === "mark_message_cleanup_storage_deleted"), false);
  assert.equal(calls.some(call => call.name === "complete_message_cleanup_batch"), false);
});

test("mixed-batch release detects a stale processing claim without counting checkpointed rows", async () => {
  const client = {
    rpc: async (name, args) => {
      if (name === "claim_message_cleanup_batch") {
        return { data: [
          { queue_id: 91, attachment_path: "checkpointed.jpg", storage_deleted: true, claim_token: "stale-mixed" },
          { queue_id: 92, attachment_path: "pending.jpg", storage_deleted: false, claim_token: "stale-mixed" }
        ], error: null };
      }
      if (name === "release_message_cleanup_batch") {
        assert.deepEqual(args.p_queue_ids, [92]);
        return { data: 0, error: null };
      }
      throw new Error("Unexpected RPC " + name);
    },
    storage: { from: () => ({ remove: async () => ({ error: { message: "storage unavailable" } }) }) }
  };

  await assert.rejects(
    () => runMessageCleanupBatch(client),
    /active processing claims expired or were replaced before release/
  );
});

test("disposable runtime proves mixed-batch Storage failure, checkpoint preservation, and resume", async () => {
  const runtime = await readFile(new URL("./staging/local-supabase/message-cleanup-mixed-retry-runtime.mjs", import.meta.url), "utf8");
  assert.match(runtime, /refusing non-loopback Storage API/);
  assert.match(runtime, /intentional disposable Storage failure/);
  assert.match(runtime, /storage_deleted/);
  assert.match(runtime, /LOCAL_MESSAGE_CLEANUP_MIXED_RETRY_RUNTIME=PASSED/);
  assert.match(runtime, /LOCAL_MESSAGE_CLEANUP_RESUME_STORAGE_REMOVALS=1/);
});
