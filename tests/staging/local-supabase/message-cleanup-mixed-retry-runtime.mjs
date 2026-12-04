#!/usr/bin/env node
// Exercises mixed cleanup checkpoints against disposable local Supabase.
// First attempt forces Storage failure; second attempt resumes and completes.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { runMessageCleanupBatch } from "../../../supabase/functions/message-auto-cleanup/worker-core.mjs";

function fail(message) {
  throw new Error("LOCAL_MESSAGE_CLEANUP_MIXED_RETRY_BLOCKED=" + message);
}

const rawApi = process.env.LOCAL_SUPABASE_URL;
const dbUrl = process.env.LOCAL_SUPABASE_DB_URL;
const serviceKey = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY;
if (!rawApi || !dbUrl || !serviceKey) fail("local API, DB URL, and service role key are required");

const api = new URL(rawApi);
const db = new URL(dbUrl);
const loopback = host => ["127.0.0.1", "localhost", "::1"].includes(host.replace(/^\[|\]$/g, "").toLowerCase());
if (api.protocol !== "http:" || !loopback(api.hostname) || api.port !== (process.env.LOCAL_SUPABASE_EXPECTED_API_PORT || "54321")) {
  fail("refusing non-loopback Storage API");
}
if (!loopback(db.hostname) || db.port !== (process.env.LOCAL_SUPABASE_EXPECTED_DB_PORT || "54322")) {
  fail("refusing non-loopback database");
}

const suffix = randomBytes(12).toString("hex");
const paths = [
  "cleanup-mixed-retry/" + suffix + "-checkpoint.png",
  "cleanup-mixed-retry/" + suffix + "-pending.png"
];
const headers = { apikey: serviceKey, Authorization: "Bearer " + serviceKey };
const objectUrl = path => new URL("/storage/v1/object/chat-media/" + path.split("/").map(encodeURIComponent).join("/"), api.origin);

function psql(sql) {
  const result = spawnSync("psql", [
    "--no-psqlrc", "--quiet", "--set=ON_ERROR_STOP=1",
    "--tuples-only", "--no-align", "--field-separator=|",
    "--command", sql, dbUrl
  ], { encoding: "utf8", env: { ...process.env, PGCONNECT_TIMEOUT: "5" }, timeout: 30000 });
  if (result.error || result.status !== 0) {
    fail("SQL failed: " + (result.stderr || result.error?.message || "unknown").slice(0, 500));
  }
  return result.stdout.trim();
}

async function upload(path) {
  const response = await fetch(objectUrl(path), {
    method: "POST",
    headers: { ...headers, "Content-Type": "image/png", "x-upsert": "false" },
    body: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) fail("synthetic object upload failed: HTTP " + response.status + " " + (await response.text()).slice(0, 250));
}

async function remove(pathsToRemove) {
  const response = await fetch(new URL("/storage/v1/object/chat-media", api.origin), {
    method: "DELETE",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ prefixes: pathsToRemove }),
    signal: AbortSignal.timeout(20000)
  });
  const body = await response.text();
  if (!response.ok) throw new Error("Storage HTTP " + response.status + ": " + body.slice(0, 250));
}

async function rpc(name, args) {
  const response = await fetch(new URL("/rest/v1/rpc/" + name, api.origin), {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(20000)
  });
  const body = await response.text();
  if (!response.ok) return { data: null, error: { message: "HTTP " + response.status + ": " + body.slice(0, 350) } };
  let data = null;
  try { data = body ? JSON.parse(body) : null; } catch { data = body; }
  return { data, error: null };
}

const client = {
  rpc,
  storage: { from: bucket => ({ remove: async requested => {
    if (bucket !== "chat-media") return { error: { message: "unexpected bucket" } };
    if (forceFailure) return { data: null, error: { message: "intentional disposable Storage failure" } };
    try { await remove(requested); return { data: requested, error: null }; }
    catch (error) { return { data: null, error: { message: error.message } }; }
  } }) }
};

let forceFailure = true;
let uploaded = [];
let insertedIds = [];
try {
  for (const path of paths) { await upload(path); uploaded.push(path); }

  // The first object is already physically gone and represented by a durable
  // storage_deleted checkpoint. The second remains pending Storage deletion.
  await remove([paths[0]]);
  psql(`
    UPDATE app_private.message_cleanup_queue
    SET status = CASE WHEN status = 'pending' THEN 'processing' ELSE status END,
        locked_until = pg_catalog.clock_timestamp() + interval '1 hour'
    WHERE status IN ('pending','processing','storage_deleted');
    UPDATE storage.objects
    SET created_at = pg_catalog.clock_timestamp() - interval '101 hours'
    WHERE bucket_id = 'chat-media'
      AND name IN ('${paths[0]}','${paths[1]}');
    INSERT INTO app_private.message_cleanup_queue
      (item_kind, storage_path, status, attempts, queued_at, locked_until)
    VALUES
      ('orphan', '${paths[0]}', 'storage_deleted', 1, '-infinity', pg_catalog.clock_timestamp() - interval '1 second'),
      ('orphan', '${paths[1]}', 'pending', 0, '-infinity', NULL)
    RETURNING id;
  `);
  const idsRaw = psql(`
    SELECT id FROM app_private.message_cleanup_queue
    WHERE item_kind='orphan' AND storage_path IN ('${paths[0]}','${paths[1]}')
    ORDER BY storage_path;
  `);
  insertedIds = idsRaw.split(/\s+/).filter(Boolean);
  if (insertedIds.length !== 2 || insertedIds.some(id => !/^\d+$/.test(id))) fail("could not locate both synthetic queue rows");

  const failedAttempt = await runMessageCleanupBatch(client, { limit: 2 });
  if (!failedAttempt.retryScheduled || failedAttempt.completed !== 0) fail("Storage failure did not schedule a retry");

  const firstStates = psql(`
    SELECT storage_path || '|' || status
    FROM app_private.message_cleanup_queue
    WHERE id IN (${insertedIds.join(",")})
    ORDER BY storage_path;
  `).split(/\r?\n/).filter(Boolean);
  if (!firstStates.includes(paths[0] + "|storage_deleted") || !firstStates.includes(paths[1] + "|pending")) {
    fail("failure retry changed the durable checkpoint or failed to release pending work: " + firstStates.join(";"));
  }

  // Make only the checkpoint lease reclaimable. The pending row is already free.
  psql(`
    UPDATE app_private.message_cleanup_queue
    SET locked_until = pg_catalog.clock_timestamp() - interval '1 second'
    WHERE id = ${insertedIds[0]} AND status = 'storage_deleted';
  `);
  forceFailure = false;
  const resumed = await runMessageCleanupBatch(client, { limit: 2 });
  if (resumed.claimed !== 2 || resumed.completed !== 2 || resumed.storageObjectsRemoved !== 1 || resumed.retryScheduled) {
    fail("resumed mixed batch did not complete exactly once: " + JSON.stringify(resumed));
  }

  const leftovers = psql(`
    SELECT count(*) FROM storage.objects
    WHERE bucket_id='chat-media' AND name IN ('${paths[0]}','${paths[1]}');
  `).split(/\s+/).at(-1);
  const queueLeftovers = psql(`
    SELECT count(*) FROM app_private.message_cleanup_queue WHERE id IN (${insertedIds.join(",")});
  `).split(/\s+/).at(-1);
  if (leftovers !== "0" || queueLeftovers !== "0") fail("objects or queue records remain after successful resume");

  uploaded = [];
  console.log("LOCAL_MESSAGE_CLEANUP_MIXED_RETRY_RUNTIME=PASSED");
  console.log("LOCAL_MESSAGE_CLEANUP_FAILURE_RELEASED_PROCESSING_ONLY=1");
  console.log("LOCAL_MESSAGE_CLEANUP_CHECKPOINT_PRESERVED=1");
  console.log("LOCAL_MESSAGE_CLEANUP_RESUME_COMPLETED=2");
  console.log("LOCAL_MESSAGE_CLEANUP_RESUME_STORAGE_REMOVALS=1");
} finally {
  if (insertedIds.length) {
    try { psql("DELETE FROM app_private.message_cleanup_queue WHERE id IN (" + insertedIds.join(",") + ");"); } catch {}
  }
  if (uploaded.length) {
    try { await remove(uploaded); } catch (error) {
      console.error("LOCAL_MESSAGE_CLEANUP_MIXED_RETRY_OBJECT_CLEANUP_WARNING=" + error.message);
    }
  }
}
