#!/usr/bin/env node
// Exercises the real restore journal and Storage API against disposable loopback Supabase only.
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { runBackupRestoreReconciliationBatch } from "../../../supabase/functions/backup-restore-reconcile/worker-core.mjs";

function fail(message) {
  throw new Error("BACKUP_RESTORE_RECONCILIATION_BLOCKED=" + message);
}

const rawApi = process.env.LOCAL_SUPABASE_URL;
const dbUrl = process.env.LOCAL_SUPABASE_DB_URL;
const anonKey = process.env.LOCAL_SUPABASE_ANON_KEY;
const serviceKey = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY;
const expectedApiPort = process.env.LOCAL_SUPABASE_EXPECTED_API_PORT || "54321";
const expectedDbPort = process.env.LOCAL_SUPABASE_EXPECTED_DB_PORT || "54322";
let users = {};
try { users = JSON.parse(process.env.LOCAL_SYNTHETIC_AUTH_USERS_JSON || "{}"); }
catch { fail("invalid synthetic Auth user map"); }

if (process.env.ALLOW_DISPOSABLE_LOCAL_REPLAY !== "1") fail("disposable replay flag is required");
for (const forbidden of ["SUPABASE_ACCESS_TOKEN", "SUPABASE_DB_PASSWORD", "SUPABASE_PROJECT_ID"]) {
  if (process.env[forbidden]) fail("cloud-linked environment variable is present: " + forbidden);
}
if (!rawApi || !dbUrl || !anonKey || !serviceKey || !users.direct_a || !users.direct_b) {
  fail("loopback API/database credentials and synthetic direct_a/direct_b users are required");
}

let api, database;
try { api = new URL(rawApi); } catch { fail("invalid local Supabase URL"); }
try { database = new URL(dbUrl); } catch { fail("invalid local database URL"); }
const loopback = host => ["127.0.0.1", "localhost", "::1"].includes(host.replace(/^\[|\]$/g, "").toLowerCase());
if (api.protocol !== "http:" || !loopback(api.hostname) || api.port !== expectedApiPort || api.pathname !== "/"
  || api.username || api.password || api.search || api.hash) fail("refusing non-loopback Storage/Auth API target");
if (!["postgres:", "postgresql:"].includes(database.protocol) || !loopback(database.hostname)
  || database.port !== expectedDbPort || database.username !== "postgres" || database.pathname !== "/postgres"
  || database.search || database.hash) fail("refusing non-loopback PostgreSQL target");

const trackedObjects = [];
const trackedDocs = [];
const userIds = [users.direct_a, users.direct_b];

function sqlLiteral(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

function psql(sql) {
  const result = spawnSync("psql", [
    "--no-psqlrc", "--set=ON_ERROR_STOP=1", "--tuples-only", "--no-align",
    "--command", sql, dbUrl
  ], { encoding: "utf8", env: { ...process.env, PGCONNECT_TIMEOUT: "5" }, timeout: 30000 });
  if (result.error || result.status !== 0) {
    fail("local PostgreSQL assertion failed: " + (result.stderr || result.error?.message || "unknown").slice(0, 500));
  }
  return result.stdout.trim();
}

function assertTerminalMarkerRejected(objectId, objectPath, marker, state) {
  const sql = [
    "DO $assert$",
    "DECLARE v_message text; v_rejected boolean := false;",
    "BEGIN",
    "  BEGIN",
    "    UPDATE storage.objects",
    "    SET user_metadata = COALESCE(user_metadata, '{}'::jsonb) || " +
      sqlLiteral(JSON.stringify(marker)) + "::jsonb",
    "    WHERE bucket_id = 'avatars' AND name = " + sqlLiteral(objectPath) + ";",
    "  EXCEPTION WHEN SQLSTATE '55000' THEN",
    "    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;",
    "    IF v_message <> 'Storage restore provenance does not match an eligible journal object' THEN",
    "      RAISE EXCEPTION 'unexpected SQLSTATE 55000 rejection for " + state + " marker: %', v_message;",
    "    END IF;",
    "    v_rejected := true;",
    "  END;",
    "  IF NOT v_rejected THEN",
    "    RAISE EXCEPTION '" + state + " journal marker was accepted by storage.objects trigger';",
    "  END IF;",
    "END",
    "$assert$;"
  ].join("\n");
  psql(sql);
  const actualState = psql(
    "SELECT state FROM app_private.backup_restore_objects WHERE object_id = " +
    sqlLiteral(objectId) + "::uuid;"
  );
  if (actualState !== state) fail(state + " journal state changed during direct trigger assertion: " + actualState);
}

async function request(path, { method = "GET", key = anonKey, token = null, body, headers = {} } = {}) {
  const response = await fetch(new URL(path, api.origin), {
    method,
    headers: {
      apikey: key,
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000)
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { response, data, text };
}

async function rpc(name, args, { token = null, key = anonKey } = {}) {
  const result = await request("/rest/v1/rpc/" + name, { method: "POST", key, token, body: args });
  if (!result.response.ok) return { data: null, error: { message: "HTTP " + result.response.status + ": " + String(result.text).slice(0, 400), status: result.response.status } };
  return { data: result.data, error: null };
}

async function login(userKey) {
  const email = userKey === "direct_a" ? "direct-a@bizmindmakers.test" : "direct-b@bizmindmakers.test";
  const response = await request("/auth/v1/token?grant_type=password", {
    method: "POST",
    body: { email, password: process.env.LOCAL_SYNTHETIC_AUTH_PASSWORD }
  });
  if (!response.response.ok || !response.data?.access_token) {
    fail("could not sign in synthetic user " + userKey + ": " + response.text.slice(0, 300));
  }
  return response.data.access_token;
}

async function storageUpload(bucket, objectPath, bytes, marker, token, { upsert = false, contentType = "application/octet-stream" } = {}) {
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(new URL("/storage/v1/object/" + bucket + "/" + encodedPath, api.origin), {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + token,
      "Content-Type": contentType,
      "x-upsert": upsert ? "true" : "false",
      "x-metadata": Buffer.from(JSON.stringify(marker), "utf8").toString("base64")
    },
    body: bytes,
    signal: AbortSignal.timeout(20000)
  });
  const body = await response.text();
  if (!response.ok) fail("synthetic Storage upload failed: HTTP " + response.status + ": " + body.slice(0, 300));
}

async function storageRemove(bucket, paths) {
  if (!paths.length) return;
  const response = await fetch(new URL("/storage/v1/object/" + bucket, api.origin), {
    method: "DELETE",
    headers: {
      apikey: serviceKey,
      Authorization: "Bearer " + serviceKey,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ prefixes: paths }),
    signal: AbortSignal.timeout(20000)
  });
  const body = await response.text();
  if (!response.ok && response.status !== 404 && !/not found|does not exist|object not found/i.test(body)) fail("synthetic Storage cleanup failed: HTTP " + response.status + ": " + body.slice(0, 300));
}

function isExplicitMissingStorageObject(status, body) {
  if (status === 404) return true;
  if (status < 400) return false;
  let payload = null;
  try { payload = JSON.parse(body); } catch {}
  const details = payload && typeof payload === "object"
    ? [payload.error, payload.message, payload.msg, payload.code, payload.statusCode]
      .filter(value => typeof value === "string").join(" ")
    : String(body || "");
  return /(?:object|file|resource)\s+(?:was\s+)?(?:not found|does not exist)|(?:not found|does not exist)\s+(?:for|:)?\s*(?:object|file|resource)|object_not_found/i.test(details);
}

async function storageExists(bucket, objectPath) {
  const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(new URL("/storage/v1/object/authenticated/" + bucket + "/" + encodedPath, api.origin), {
    headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey },
    signal: AbortSignal.timeout(20000)
  });
  if (response.ok) {
    await response.arrayBuffer();
    return true;
  }
  const body = await response.text();
  if (isExplicitMissingStorageObject(response.status, body)) return false;
  fail("Storage existence probe failed: HTTP " + response.status + ": " + body.slice(0, 400));
}

function serviceClient() {
  return {
    async rpc(name, args) {
      return rpc(name, args, { key: serviceKey, token: serviceKey });
    },
    storage: {
      from(bucket) {
        return {
          async download(objectPath) {
            const encodedPath = objectPath.split("/").map(encodeURIComponent).join("/");
            const response = await fetch(new URL("/storage/v1/object/authenticated/" + bucket + "/" + encodedPath, api.origin), {
              headers: { apikey: serviceKey, Authorization: "Bearer " + serviceKey },
              signal: AbortSignal.timeout(20000)
            });
            if (!response.ok) {
              const body = await response.text();
              if (isExplicitMissingStorageObject(response.status, body)) {
                return { data: null, error: { statusCode: "404", message: "Object not found" } };
              }
              return {
                data: null,
                error: { statusCode: String(response.status), message: "HTTP " + response.status + ": " + body.slice(0, 250) }
              };
            }
            return { data: await response.blob(), error: null };
          },
          async remove(paths) {
            const response = await fetch(new URL("/storage/v1/object/" + bucket, api.origin), {
              method: "DELETE",
              headers: {
                apikey: serviceKey,
                Authorization: "Bearer " + serviceKey,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({ prefixes: paths }),
              signal: AbortSignal.timeout(20000)
            });
            const body = await response.text();
            return response.ok
              ? { data: body, error: null }
              : { data: null, error: { statusCode: String(response.status), message: "HTTP " + response.status + ": " + body.slice(0, 250) } };
          }
        };
      }
    }
  };
}

async function prepareObject({ token, userId, bucket, path, bytes, conversationId = null, expectedBytes = bytes }) {
  const restoreId = randomUUID();
  const objectId = randomUUID();
  const sha = createHash("sha256").update(expectedBytes).digest("hex");
  const descriptor = {
    object_id: objectId,
    bucket_id: bucket,
    object_path: path,
    expected_sha256: sha,
    expected_size_bytes: expectedBytes.byteLength,
    conversation_id: conversationId
  };
  const prepared = await rpc("backup_restore_prepare", {
    p_restore_id: restoreId,
    p_objects: [descriptor]
  }, { token });
  if (prepared.error || prepared.data !== 1) fail("authenticated restore journal prepare failed: " + (prepared.error?.message || prepared.data));
  const marker = {
    bizmind_restore_id: restoreId,
    bizmind_restore_object_id: objectId,
    bizmind_restore_sha256: sha
  };
  await storageUpload(bucket, path, bytes, marker, token, {
    contentType: bucket === "avatars" ? "image/png" : "application/pdf"
  });
  trackedObjects.push({ bucket, path, restoreId, objectId, userId });
  return { restoreId, objectId, sha, size: expectedBytes.byteLength, path, bucket, conversationId };
}

async function finish(token, restoreId, status) {
  const result = await rpc("backup_restore_finish", {
    p_restore_id: restoreId, p_status: status, p_error: null
  }, { token });
  if (result.error || result.data !== true) fail("restore journal finish failed: " + (result.error?.message || result.data));
}

async function runWorker() {
  return runBackupRestoreReconciliationBatch(serviceClient(), { limit: 50 });
}

async function profileAvatar(userId, token, publicUrl) {
  const response = await request("/rest/v1/profiles?id=eq." + userId, {
    method: "PATCH",
    token,
    body: { avatar_url: publicUrl },
    headers: { Prefer: "return=representation" }
  });
  if (!response.response.ok) return { error: "HTTP " + response.response.status + ": " + String(response.text).slice(0, 300) };
  return { error: null };
}

async function createConversationId(token, userId) {
  await rpc("ensure_self_chat", {}, { token });
  const value = psql(
    "SELECT cm.conversation_id FROM public.conversation_members cm " +
    "WHERE cm.user_id = " + sqlLiteral(userId) + "::uuid ORDER BY cm.joined_at LIMIT 1;"
  ).split(/\s+/).at(-1);
  if (!/^[0-9a-f-]{36}$/i.test(value || "")) fail("synthetic account has no conversation membership for document-path tests");
  return value;
}

async function insertDocument(token, userId, conversationId, objectPath, size) {
  const id = randomUUID();
  const result = await request("/rest/v1/conversation_documents", {
    method: "POST",
    token,
    body: {
      id,
      owner_id: userId,
      conversation_id: conversationId,
      storage_path: objectPath,
      file_name: "reconciliation-runtime.pdf",
      mime_type: "application/pdf",
      size_bytes: size,
      visibility: "private"
    },
    headers: { Prefer: "return=minimal" }
  });
  if (!result.response.ok) fail("could not create synthetic document reference: HTTP " + result.response.status + ": " + result.text.slice(0, 300));
  trackedDocs.push(id);
  return id;
}

async function assertState(objectId, expected) {
  const state = psql(
    "SELECT state FROM app_private.backup_restore_objects WHERE object_id = " + sqlLiteral(objectId) + "::uuid;"
  ).trim();
  if (state !== expected) fail("journal object state expected " + expected + " but got " + state);
}

let tokenA = null;
let tokenB = null;
let userA = users.direct_a;
let conversationId = null;
const avatarPath = userA + "/avatar";
let avatarReferenceUrl = null;

try {
  tokenA = await login("direct_a");
  tokenB = await login("direct_b");
  conversationId = await createConversationId(tokenA, userA);

  // Reset only synthetic local fixtures.
  await profileAvatar(userA, tokenA, null);
  await storageRemove("avatars", [avatarPath]);
  const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

  // A retry can retire a stale journal whose upload never created a Storage object.
  const staleRestoreId = randomUUID();
  const staleObjectId = randomUUID();
  const staleSha = createHash("sha256").update(bytes).digest("hex");
  const stalePrepare = await rpc("backup_restore_prepare", {
    p_restore_id: staleRestoreId,
    p_objects: [{
      object_id: staleObjectId,
      bucket_id: "avatars",
      object_path: avatarPath,
      expected_sha256: staleSha,
      expected_size_bytes: bytes.byteLength,
      conversation_id: null
    }]
  }, { token: tokenA });
  if (stalePrepare.error || stalePrepare.data !== 1) fail("could not create stale pre-upload journal fixture");
  psql(
    "UPDATE app_private.backup_restore_sessions SET last_activity_at = pg_catalog.clock_timestamp() - interval '3 hours' " +
    "WHERE restore_id = " + sqlLiteral(staleRestoreId) + "::uuid;"
  );
  const retry = await prepareObject({
    token: tokenA, userId: userA, bucket: "avatars", path: avatarPath, bytes
  });
  await assertState(staleObjectId, "deleted");
  await finish(tokenA, retry.restoreId, "aborted");
  psql(
    "UPDATE app_private.backup_restore_sessions SET closed_at = pg_catalog.clock_timestamp() - interval '20 minutes' " +
    "WHERE restore_id = " + sqlLiteral(retry.restoreId) + "::uuid;"
  );
  await runWorker();
  await assertState(retry.objectId, "deleted");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_RETRY_AFTER_STALE_SESSION=PASSED");

  // An existing object is leased by a new restore attempt so an older aborted journal cannot delete it mid-retry.
  const oldAttempt = await prepareObject({
    token: tokenA, userId: userA, bucket: "avatars", path: avatarPath, bytes
  });
  await finish(tokenA, oldAttempt.restoreId, "aborted");
  psql(
    "UPDATE app_private.backup_restore_sessions SET closed_at = pg_catalog.clock_timestamp() - interval '20 minutes' " +
    "WHERE restore_id = " + sqlLiteral(oldAttempt.restoreId) + "::uuid;"
  );
  const leaseRestoreId = randomUUID();
  const leaseObjectId = randomUUID();
  const leasePrepare = await rpc("backup_restore_prepare", {
    p_restore_id: leaseRestoreId,
    p_objects: [{
      object_id: leaseObjectId,
      bucket_id: "avatars",
      object_path: avatarPath,
      expected_sha256: createHash("sha256").update(bytes).digest("hex"),
      expected_size_bytes: bytes.byteLength,
      conversation_id: null
    }]
  }, { token: tokenA });
  if (leasePrepare.error || leasePrepare.data !== 1) fail("could not create existing-object restore lease");
  const leaseTouch = await rpc("backup_restore_touch", { p_restore_id: leaseRestoreId }, { token: tokenA });
  if (leaseTouch.error || leaseTouch.data !== true) fail("existing-object restore lease could not be refreshed");
  await assertState(leaseObjectId, "retained");
  const protectedBatch = await runWorker();
  if (protectedBatch.claimed !== 0 || !(await storageExists("avatars", avatarPath))) {
    fail("an older restore journal deleted an object leased by a newer active restore");
  }
  const blockedOverwrite = await fetch(new URL("/storage/v1/object/avatars/" + avatarPath.split("/").map(encodeURIComponent).join("/"), api.origin), {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + tokenA,
      "Content-Type": "image/png",
      "x-upsert": "true"
    },
    body: new Uint8Array([...bytes, 99, 98, 97]),
    signal: AbortSignal.timeout(20000)
  });
  const blockedOverwriteBody = await blockedOverwrite.text();
  if (blockedOverwrite.ok || !/55000/.test(blockedOverwriteBody)) {
    fail("normal Storage overwrite was not rejected with the active restore path lock SQLSTATE (HTTP " +
      blockedOverwrite.status + "): " + blockedOverwriteBody.slice(0, 500));
  }
  await assertState(oldAttempt.objectId, "pending");
  await finish(tokenA, leaseRestoreId, "aborted");
  const releasedBatch = await runWorker();
  if (releasedBatch.deleted !== 1 || await storageExists("avatars", avatarPath)) {
    fail("the older orphan was not cleaned after the newer restore lease ended");
  }
  await assertState(oldAttempt.objectId, "deleted");
  await assertState(leaseObjectId, "deleted");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_ACTIVE_RETRY_LEASE=PASSED");

  // Crash/abort after upload: the durable marker lets the server worker find and remove it.
  const aborted = await prepareObject({
    token: tokenA, userId: userA, bucket: "avatars", path: avatarPath, bytes
  });
  await finish(tokenA, aborted.restoreId, "aborted");
  psql(
    "UPDATE app_private.backup_restore_sessions SET closed_at = pg_catalog.clock_timestamp() - interval '20 minutes' " +
    "WHERE restore_id = " + sqlLiteral(aborted.restoreId) + "::uuid;"
  );
  const cleaned = await runWorker();
  if (cleaned.deleted !== 1 || await storageExists("avatars", avatarPath)) {
    fail("aborted unreferenced avatar was not removed through the Storage API");
  }
  await assertState(aborted.objectId, "deleted");

  // A committed profile reference wins over cleanup; the object must be retained.
  const retained = await prepareObject({
    token: tokenA, userId: userA, bucket: "avatars", path: avatarPath, bytes
  });
  avatarReferenceUrl = "https://local.supabase.co/storage/v1/object/public/avatars/" + avatarPath + "?v=restore-runtime";
  const profileUpdate = await profileAvatar(userA, tokenA, avatarReferenceUrl);
  if (profileUpdate.error) fail("profile reference setup failed: " + profileUpdate.error);
  await finish(tokenA, retained.restoreId, "committed");
  const retainedResult = await runWorker();
  if (retainedResult.claimed !== 0 || !(await storageExists("avatars", avatarPath))) {
    fail("referenced avatar was not retained");
  }
  await assertState(retained.objectId, "retained");

  // Terminal journal states are historical evidence, never authority for a new upload.
  const retainedMarker = {
    bizmind_restore_id: retained.restoreId,
    bizmind_restore_object_id: retained.objectId,
    bizmind_restore_sha256: retained.sha
  };
  const retainedMarkerProbe = () => psql(
    "SELECT pg_catalog.jsonb_build_object(" +
    "'trigger_enabled', (SELECT t.tgenabled FROM pg_catalog.pg_trigger t WHERE t.tgrelid = 'storage.objects'::regclass AND t.tgname = 'guard_backup_restore_storage_write'), " +
    "'trigger_definition', (SELECT pg_catalog.pg_get_triggerdef(t.oid) FROM pg_catalog.pg_trigger t WHERE t.tgrelid = 'storage.objects'::regclass AND t.tgname = 'guard_backup_restore_storage_write'), " +
    "'journal_state', (SELECT o.state FROM app_private.backup_restore_objects o WHERE o.object_id = " + sqlLiteral(retained.objectId) + "::uuid), " +
    "'stored_user_metadata', (SELECT o.user_metadata FROM storage.objects o WHERE o.bucket_id = 'avatars' AND o.name = " + sqlLiteral(avatarPath) + ") " +
    ")::text;"
  );
  const retainedBefore = JSON.parse(retainedMarkerProbe());
  if (retainedBefore.journal_state !== "retained" || retainedBefore.trigger_enabled !== "O") {
    fail("retained marker fixture is not protected by the enabled Storage trigger: " + JSON.stringify(retainedBefore));
  }
  assertTerminalMarkerRejected(retained.objectId, avatarPath, retainedMarker, "retained");
  const retainedMarkerUpload = await fetch(new URL("/storage/v1/object/avatars/" + encodeURIComponent(avatarPath), api.origin), {
    method: "POST",
    headers: {
      apikey: anonKey, Authorization: "Bearer " + tokenA,
      "Content-Type": "image/png", "x-upsert": "true",
      "x-metadata": Buffer.from(JSON.stringify(retainedMarker), "utf8").toString("base64")
    },
    body: bytes,
    signal: AbortSignal.timeout(20000)
  });
  const retainedMarkerBody = await retainedMarkerUpload.text();
  if (retainedMarkerUpload.ok || !/database error,\s*code:\s*55000/i.test(retainedMarkerBody)) {
    fail("Storage API did not expose the expected SQLSTATE 55000 rejection for retained provenance (HTTP " +
      retainedMarkerUpload.status + "): " + retainedMarkerBody.slice(0, 500));
  }
  const retainedAfter = JSON.parse(retainedMarkerProbe());
  if (retainedAfter.journal_state !== retainedBefore.journal_state ||
      JSON.stringify(retainedAfter.stored_user_metadata) !== JSON.stringify(retainedBefore.stored_user_metadata)) {
    fail("rejected retained-marker upload changed the journal or stored Storage metadata");
  }
  const quarantinedPath = userA + "/quarantined-marker";
  const quarantinedObject = await prepareObject({
    token: tokenA, userId: userA, bucket: "avatars", path: quarantinedPath, bytes
  });
  await finish(tokenA, quarantinedObject.restoreId, "aborted");
  psql(
    "UPDATE app_private.backup_restore_objects SET state = 'quarantined' WHERE object_id = " +
    sqlLiteral(quarantinedObject.objectId) + "::uuid;"
  );
  const quarantinedMarker = {
    bizmind_restore_id: quarantinedObject.restoreId,
    bizmind_restore_object_id: quarantinedObject.objectId,
    bizmind_restore_sha256: quarantinedObject.sha
  };
  const quarantinedMarkerProbe = () => psql(
    "SELECT pg_catalog.jsonb_build_object(" +
    "'journal_state', (SELECT o.state FROM app_private.backup_restore_objects o WHERE o.object_id = " + sqlLiteral(quarantinedObject.objectId) + "::uuid), " +
    "'stored_user_metadata', (SELECT o.user_metadata FROM storage.objects o WHERE o.bucket_id = 'avatars' AND o.name = " + sqlLiteral(quarantinedPath) + ") " +
    ")::text;"
  );
  const quarantinedBefore = JSON.parse(quarantinedMarkerProbe());
  if (quarantinedBefore.journal_state !== "quarantined") {
    fail("quarantined marker fixture did not reach its terminal journal state");
  }
  assertTerminalMarkerRejected(quarantinedObject.objectId, quarantinedPath, quarantinedMarker, "quarantined");
  const quarantinedMarkerUpload = await fetch(new URL("/storage/v1/object/avatars/" + encodeURIComponent(quarantinedPath), api.origin), {
    method: "POST",
    headers: {
      apikey: anonKey, Authorization: "Bearer " + tokenA,
      "Content-Type": "image/png", "x-upsert": "true",
      "x-metadata": Buffer.from(JSON.stringify(quarantinedMarker), "utf8").toString("base64")
    },
    body: bytes,
    signal: AbortSignal.timeout(20000)
  });
  const quarantinedMarkerBody = await quarantinedMarkerUpload.text();
  if (quarantinedMarkerUpload.ok || !/database error,\s*code:\s*55000/i.test(quarantinedMarkerBody)) {
    fail("Storage API did not expose the expected SQLSTATE 55000 rejection for quarantined provenance (HTTP " +
      quarantinedMarkerUpload.status + "): " + quarantinedMarkerBody.slice(0, 500));
  }
  const quarantinedAfter = JSON.parse(quarantinedMarkerProbe());
  if (quarantinedAfter.journal_state !== quarantinedBefore.journal_state ||
      JSON.stringify(quarantinedAfter.stored_user_metadata) !== JSON.stringify(quarantinedBefore.stored_user_metadata)) {
    fail("rejected quarantined-marker upload changed the journal or stored Storage metadata");
  }
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_TERMINAL_MARKER_REJECTION=PASSED");

  // A deleting claim fences both reference writes and new Storage writes on the same path.
  await profileAvatar(userA, tokenA, null);
  await storageRemove("avatars", [avatarPath]);
  const fenced = await prepareObject({
    token: tokenA, userId: userA, bucket: "avatars", path: avatarPath, bytes
  });
  await finish(tokenA, fenced.restoreId, "committed");
  const claim = await rpc("claim_backup_restore_reconciliation_batch", { p_limit: 1 }, { key: serviceKey, token: serviceKey });
  if (claim.error || !Array.isArray(claim.data) || claim.data.length !== 1) fail("worker did not claim the expected avatar object");
  if (claim.data[0].object_id !== fenced.objectId || claim.data[0].bucket_id !== "avatars" || claim.data[0].object_path !== avatarPath) {
    fail("worker claimed a different journal object than the active Storage path-fencing fixture: " + JSON.stringify({ expected_object_id: fenced.objectId, claimed: claim.data[0] }));
  }
  const blockedReference = await profileAvatar(userA, tokenA, avatarReferenceUrl);
  if (!blockedReference.error || !/reserved for backup restore reconciliation/i.test(blockedReference.error)) fail("profile avatar reference bypassed the active cleanup trigger");
  psql([
    "DO $assert$",
    "DECLARE v_message text; v_rejected boolean := false;",
    "BEGIN",
    "  BEGIN",
    "    UPDATE storage.objects",
    "    SET user_metadata = COALESCE(user_metadata, '{}'::jsonb) || '{\"active_claim_probe\":true}'::jsonb",
    "    WHERE bucket_id = 'avatars' AND name = " + sqlLiteral(avatarPath) + ";",
    "  EXCEPTION WHEN SQLSTATE '55000' THEN",
    "    GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT;",
    "    IF v_message <> 'Storage path is reserved for backup restore reconciliation' THEN",
    "      RAISE EXCEPTION 'unexpected active-claim Storage trigger rejection: %', v_message;",
    "    END IF;",
    "    v_rejected := true;",
    "  END;",
    "  IF NOT v_rejected THEN",
    "    RAISE EXCEPTION 'active cleanup claim did not reject direct storage.objects write';",
    "  END IF;",
    "END",
    "$assert$;"
  ].join("\n"));
  const blockedUpload = await fetch(new URL("/storage/v1/object/" + "avatars/" + encodeURIComponent(avatarPath), api.origin), {
    method: "POST",
    headers: {
      apikey: anonKey, Authorization: "Bearer " + tokenA,
      "Content-Type": "image/png", "x-upsert": "true"
    },
    body: bytes,
    signal: AbortSignal.timeout(20000)
  });
  const blockedUploadBody = await blockedUpload.text();
  if (blockedUpload.ok || !/database error,\s*code:\s*55000/i.test(blockedUploadBody)) fail("Storage API did not expose SQLSTATE 55000 for an active cleanup claim (HTTP " + blockedUpload.status + "): " + blockedUploadBody.slice(0, 500));
  await storageRemove("avatars", [avatarPath]);
  const expiredClaim = psql(
    "UPDATE app_private.backup_restore_objects SET locked_until = pg_catalog.clock_timestamp() - interval '1 second' " +
    "WHERE object_id = " + sqlLiteral(fenced.objectId) + "::uuid;"
  );
  void expiredClaim;
  await runWorker();
  await assertState(fenced.objectId, "deleted");

  // Conversation-document metadata is the authoritative reference for the private bucket.
  const documentPath = conversationId + "/" + userA + "/" + randomUUID() + "-restore.pdf";
  const documentBytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55, 10, 1, 2]);
  const document = await prepareObject({
    token: tokenA, userId: userA, bucket: "conversation-documents",
    path: documentPath, bytes: documentBytes, conversationId
  });
  await finish(tokenA, document.restoreId, "committed");
  const documentCleanup = await runWorker();
  if (documentCleanup.deleted !== 1 || await storageExists("conversation-documents", documentPath)) {
    fail("unreferenced conversation document was not reconciled");
  }
  await assertState(document.objectId, "deleted");

  const referencedDocumentPath = conversationId + "/" + userA + "/" + randomUUID() + "-retained.pdf";
  const referencedDocument = await prepareObject({
    token: tokenA, userId: userA, bucket: "conversation-documents",
    path: referencedDocumentPath, bytes: documentBytes, conversationId
  });
  await insertDocument(tokenA, userA, conversationId, referencedDocumentPath, documentBytes.byteLength);
  await finish(tokenA, referencedDocument.restoreId, "committed");
  await runWorker();
  if (!(await storageExists("conversation-documents", referencedDocumentPath))) {
    fail("document metadata reference did not retain the Storage object");
  }
  await assertState(referencedDocument.objectId, "retained");

  // Cross-account callers cannot touch or reuse another user's journal.
  const crossAccount = await rpc("backup_restore_touch", { p_restore_id: retained.restoreId }, { token: tokenB });
  if (crossAccount.error || crossAccount.data !== false) {
    fail("cross-account restore journal access was not denied");
  }

  // Crash after Storage deletion but before DB checkpoint: a later worker observes absence and completes.
  const crashPath = conversationId + "/" + userA + "/" + randomUUID() + "-crash.pdf";
  const crashObject = await prepareObject({
    token: tokenA, userId: userA, bucket: "conversation-documents",
    path: crashPath, bytes: documentBytes, conversationId
  });
  await finish(tokenA, crashObject.restoreId, "committed");
  const crashClaim = await rpc("claim_backup_restore_reconciliation_batch", { p_limit: 1 }, { key: serviceKey, token: serviceKey });
  if (crashClaim.error || !Array.isArray(crashClaim.data) || crashClaim.data.length !== 1) {
    fail("crash-window test could not claim its document object");
  }
  await storageRemove("conversation-documents", [crashPath]);
  psql(
    "UPDATE app_private.backup_restore_objects SET locked_until = pg_catalog.clock_timestamp() - interval '1 second' " +
    "WHERE object_id = " + sqlLiteral(crashObject.objectId) + "::uuid;"
  );
  await runWorker();
  await assertState(crashObject.objectId, "deleted");

  const missingAvatarReference = await profileAvatar(userA, tokenA, avatarReferenceUrl);
  if (!missingAvatarReference.error || !/must exist in Storage/i.test(missingAvatarReference.error)) fail("a profile reference to a missing Storage object bypassed the reference trigger");

  const staleMarker = {
    bizmind_restore_id: crashObject.restoreId,
    bizmind_restore_object_id: crashObject.objectId,
    bizmind_restore_sha256: crashObject.sha
  };
  const stalePath = crashPath.split("/").map(encodeURIComponent).join("/");
  const staleUpload = await fetch(new URL("/storage/v1/object/conversation-documents/" + stalePath, api.origin), {
    method: "POST",
    headers: {
      apikey: anonKey,
      Authorization: "Bearer " + tokenA,
      "Content-Type": "application/pdf",
      "x-upsert": "false",
      "x-metadata": Buffer.from(JSON.stringify(staleMarker), "utf8").toString("base64")
    },
    body: documentBytes,
    signal: AbortSignal.timeout(20000)
  });
  const staleUploadBody = await staleUpload.text();
  let staleUploadPayload = null;
  try { staleUploadPayload = JSON.parse(staleUploadBody); } catch {}
  // Storage intentionally wraps a BEFORE trigger's SQLSTATE 55000 as a generic
  // HTTP 500 DatabaseError; the SQL trigger's exact message is asserted directly
  // by assertTerminalMarkerRejected above. Validate the stable API contract here.
  if (staleUpload.ok
    || staleUpload.status !== 500
    || !/55000/.test(staleUploadBody)
    || staleUploadPayload?.error !== "DatabaseError"
    || await storageExists("conversation-documents", crashPath)) {
    fail("late Storage upload was not safely rejected by the terminal journal fence: HTTP " +
      staleUpload.status + "; body=" + staleUploadBody.slice(0, 600));
  }
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_STALE_UPLOAD_FENCING=PASSED");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_DANGLING_REFERENCE_REJECTION=PASSED");

  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_RUNTIME=PASSED");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_AVATAR_CLEANUP=PASSED");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_REFERENCE_RETENTION=PASSED");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_PATH_FENCING=PASSED");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_DOCUMENT_CLEANUP=PASSED");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_CRASH_RECOVERY=PASSED");
  console.log("LOCAL_BACKUP_RESTORE_RECONCILIATION_CROSS_ACCOUNT_ISOLATION=PASSED");
} finally {
  try { await profileAvatar(userA, tokenA, null); } catch {}
  if (trackedDocs.length) {
    try {
      psql("DELETE FROM public.conversation_documents WHERE id IN (" + trackedDocs.map(sqlLiteral).join(",") + ");");
    } catch {}
  }
  try {
    const byBucket = new Map();
    for (const item of trackedObjects) {
      if (!byBucket.has(item.bucket)) byBucket.set(item.bucket, new Set());
      byBucket.get(item.bucket).add(item.path);
    }
    if (!byBucket.has("avatars")) byBucket.set("avatars", new Set());
    byBucket.get("avatars").add(avatarPath);
    for (const [bucket, paths] of byBucket) await storageRemove(bucket, [...paths]);
  } catch (error) {
    console.error("LOCAL_BACKUP_RESTORE_RECONCILIATION_CLEANUP_WARNING=" + (error?.message || "unknown"));
  }
}
