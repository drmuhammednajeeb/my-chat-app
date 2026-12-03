import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { runBackupRestoreReconciliationBatch } from "../supabase/functions/backup-restore-reconcile/worker-core.mjs";

const ROOT = new URL("../", import.meta.url);
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const item = (bytes, overrides = {}) => ({
  object_id: "restore-object-0001",
  restore_id: "restore-session-0001",
  bucket_id: "avatars",
  object_path: "user-0001/avatar",
  expected_sha256: digest(bytes),
  expected_size_bytes: bytes.byteLength,
  claim_token: "claim-0001",
  ...overrides
});

function fakeClient(rows, { downloadError = null, removeError = null, completeData = true, bytes = new Uint8Array([1, 2, 3]) } = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ kind: "rpc", name, args });
      if (name === "claim_backup_restore_reconciliation_batch") return { data: rows, error: null };
      if (name === "complete_backup_restore_reconciliation") return { data: completeData, error: null };
      throw new Error("Unexpected RPC " + name);
    },
    storage: {
      from(bucket) {
        return {
          download: async path => {
            calls.push({ kind: "download", bucket, path });
            return downloadError
              ? { data: null, error: downloadError }
              : { data: new Blob([bytes]), error: null };
          },
          remove: async paths => {
            calls.push({ kind: "remove", bucket, paths });
            return { data: null, error: removeError };
          }
        };
      }
    }
  };
}

test("verified unreferenced restore object is removed through Storage API and checkpointed", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = fakeClient([item(bytes)], { bytes });
  const result = await runBackupRestoreReconciliationBatch(client);
  assert.deepEqual(result, {
    claimed: 1, deleted: 1, missing: 0, retained: 0, quarantined: 0, retryScheduled: 0
  });
  assert.equal(client.calls[0].name, "claim_backup_restore_reconciliation_batch");
  assert.equal(client.calls[1].kind, "download");
  assert.deepEqual(client.calls[2].paths, ["user-0001/avatar"]);
  assert.equal(client.calls[3].name, "complete_backup_restore_reconciliation");
  assert.equal(client.calls[3].args.p_outcome, "deleted");
  assert.equal(client.calls[3].args.p_claim_token, "claim-0001");
});

test("missing Storage object is checkpointed without attempting deletion", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = fakeClient([item(bytes)], {
    bytes,
    downloadError: { statusCode: "404", message: "Object not found" }
  });
  const result = await runBackupRestoreReconciliationBatch(client);
  assert.equal(result.missing, 1);
  assert.equal(client.calls.some(call => call.kind === "remove"), false);
  assert.equal(client.calls.at(-1).args.p_outcome, "missing");
});

test("HTTP 400 explicitly identifying a missing object is reconciled as missing", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = fakeClient([item(bytes)], {
    bytes,
    downloadError: { statusCode: "400", message: 'HTTP 400: {"message":"Object not found"}' }
  });
  const result = await runBackupRestoreReconciliationBatch(client);
  assert.equal(result.missing, 1);
  assert.equal(result.retryScheduled, 0);
  assert.equal(client.calls.some(call => call.kind === "remove"), false);
  assert.equal(client.calls.at(-1).args.p_outcome, "missing");
});

test("generic HTTP 400 errors are retried and not mistaken for missing objects", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = fakeClient([item(bytes)], {
    bytes,
    downloadError: { statusCode: "400", message: "HTTP 400: invalid request payload" }
  });
  const result = await runBackupRestoreReconciliationBatch(client);
  assert.equal(result.missing, 0);
  assert.equal(result.retryScheduled, 1);
  assert.equal(client.calls.at(-1).args.p_outcome, "retry");
});

test("digest mismatch is quarantined and never deleted", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = fakeClient([item(bytes, { expected_sha256: "f".repeat(64) })], { bytes });
  const result = await runBackupRestoreReconciliationBatch(client);
  assert.equal(result.quarantined, 1);
  assert.equal(client.calls.some(call => call.kind === "remove"), false);
  assert.equal(client.calls.at(-1).args.p_outcome, "quarantined");
});

test("Storage API failure is released to retry with the same claim fence", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = fakeClient([item(bytes)], {
    bytes,
    removeError: { statusCode: "503", message: "temporary Storage outage" }
  });
  const result = await runBackupRestoreReconciliationBatch(client);
  assert.equal(result.retryScheduled, 1);
  assert.equal(client.calls.at(-1).args.p_outcome, "retry");
  assert.match(client.calls.at(-1).args.p_error, /temporary Storage outage/);
});

test("stale claim checkpoint is rejected and not retried with an unfenced mutation", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const client = fakeClient([item(bytes)], { bytes, completeData: false });
  await assert.rejects(
    () => runBackupRestoreReconciliationBatch(client),
    /claim expired or was replaced/
  );
  assert.equal(client.calls.filter(call => call.kind === "remove").length, 1);
  assert.equal(client.calls.filter(call => call.name === "complete_backup_restore_reconciliation").length, 1);
});

test("invalid or duplicate claim descriptors are rejected before Storage mutation", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  const invalid = fakeClient([item(bytes, { bucket_id: "chat-media" })], { bytes });
  await assert.rejects(() => runBackupRestoreReconciliationBatch(invalid), /invalid object descriptor/);
  assert.equal(invalid.calls.some(call => call.kind === "download" || call.kind === "remove"), false);

  const duplicate = item(bytes);
  const duplicated = fakeClient([duplicate, { ...duplicate }], { bytes });
  await assert.rejects(() => runBackupRestoreReconciliationBatch(duplicated), /duplicate object IDs/);
  assert.equal(duplicated.calls.some(call => call.kind === "download" || call.kind === "remove"), false);
});

test("empty queue is a successful no-op", async () => {
  const client = fakeClient([]);
  const result = await runBackupRestoreReconciliationBatch(client);
  assert.deepEqual(result, {
    claimed: 0, deleted: 0, missing: 0, retained: 0, quarantined: 0, retryScheduled: 0
  });
  assert.equal(client.calls.length, 1);
});

test("restore source journals eligible objects before upload and leaves chat-media to its existing worker", async () => {
  const [module, migration, edge, readme, runtime] = await Promise.all([
    readFile(new URL("../modules/backup-restore.js", import.meta.url), "utf8"),
    readFile(new URL("../supabase/migrations/20261203070000_backup_restore_storage_reconciliation.sql", import.meta.url), "utf8"),
    readFile(new URL("../supabase/functions/backup-restore-reconcile/index.ts", import.meta.url), "utf8"),
    readFile(new URL("../supabase/functions/backup-restore-reconcile/README.md", import.meta.url), "utf8"),
    readFile(new URL("../tests/staging/local-supabase/backup-restore-reconciliation-storage-runtime.mjs", import.meta.url), "utf8")
  ]);
  assert.ok(module.indexOf("backup_restore_prepare") < module.indexOf(".upload(item.path"));
  assert.match(module, /bizmind_restore_object_id/);
  assert.match(module, /backup_restore_finish/);
  assert.match(module, /backup_restore_touch/);
  assert.doesNotMatch(module, /backupCleanupStagedObjects/);
  assert.match(migration, /guard_backup_restore_storage_write/);
  assert.match(migration, /v_restore_id_text/);
  assert.match(migration, /AND o\\.state = 'pending'\\s+AND o\\.expected_sha256 = v_sha256/);
  assert.doesNotMatch(migration, /o\\.state IN \\('retained', 'quarantined'\\)/);
  assert.match(runtime, /LOCAL_BACKUP_RESTORE_RECONCILIATION_TERMINAL_MARKER_REJECTION=PASSED/);
  assert.match(migration, /Storage path is reserved by an active backup restore session/);
  assert.match(migration, /lease_s\.last_activity_at > pg_catalog\.clock_timestamp\(\) - interval '2 hours'/);
  assert.match(migration, /NEW\.user_metadata/);
  assert.match(migration, /A profile avatar or conversation document must exist in Storage before it can be referenced/);
  assert.match(migration, /backup_restore_path_is_referenced/);
  assert.match(migration, /user_metadata->>'bizmind_restore_id'/);
  assert.doesNotMatch(migration, /interval '100 hours'/i);
  assert.match(edge, /verify_message_cleanup_token/);
  assert.match(readme, /chat-media.*existing 100-hour message cleanup worker/s);
  assert.match(runtime, /refusing non-loopback/i);
  assert.match(runtime, /LOCAL_BACKUP_RESTORE_RECONCILIATION_RUNTIME=PASSED/);
  assert.match(runtime, /LOCAL_BACKUP_RESTORE_RECONCILIATION_RETRY_AFTER_STALE_SESSION=PASSED/);
  assert.match(runtime, /LOCAL_BACKUP_RESTORE_RECONCILIATION_ACTIVE_RETRY_LEASE=PASSED/);
  assert.match(runtime, /LOCAL_BACKUP_RESTORE_RECONCILIATION_STALE_UPLOAD_FENCING=PASSED/);
  assert.match(runtime, /LOCAL_BACKUP_RESTORE_RECONCILIATION_DANGLING_REFERENCE_REJECTION=PASSED/);
});
