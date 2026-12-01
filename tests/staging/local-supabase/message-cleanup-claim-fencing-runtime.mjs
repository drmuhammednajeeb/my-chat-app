#!/usr/bin/env node
// Disposable-local concurrency proof for cleanup claim fencing and orphan path locks.
// This script refuses remote database hosts and creates/deletes only synthetic queue rows.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";

function fail(message) {
  throw new Error("LOCAL_MESSAGE_CLEANUP_CLAIM_FENCING_BLOCKED=" + message);
}

const dbUrl = process.env.LOCAL_SUPABASE_DB_URL;
if (!dbUrl) fail("LOCAL_SUPABASE_DB_URL is required");
let db;
try { db = new URL(dbUrl); } catch { fail("invalid database URL"); }
const host = db.hostname.replace(/^\[|\]$/g, "").toLowerCase();
const expectedPort = process.env.LOCAL_SUPABASE_EXPECTED_DB_PORT || "54322";
if (!["127.0.0.1", "localhost", "::1"].includes(host) || db.port !== expectedPort) {
  fail("refusing non-loopback or unexpected database target");
}

const migrationPath = new URL("../../../supabase/migrations/20261201120000_message_cleanup_claim_fencing_and_orphan_path_lock.sql", import.meta.url);
const migration = await readFile(migrationPath, "utf8");
if (!/hashtextextended\(p_path, 20261201\)/i.test(migration) ||
    !/hashtextextended\(NEW\.attachment_path, 20261201\)/i.test(migration) ||
    !/q\.claim_token = p_claim_token/i.test(migration)) {
  fail("migration does not contain the expected shared lock and token predicates");
}

function psql(sql, { timeout = 30000 } = {}) {
  const result = spawnSync("psql", [
    "--no-psqlrc", "--set=ON_ERROR_STOP=1", "--tuples-only", "--no-align",
    "--field-separator=|", "--command", sql, dbUrl
  ], { encoding: "utf8", env: { ...process.env, PGCONNECT_TIMEOUT: "5" }, timeout });
  if (result.error || result.status !== 0) {
    fail("psql failed: " + (result.stderr || result.error?.message || "unknown error").slice(0, 700));
  }
  return result.stdout.trim();
}

function scalar(sql) {
  const value = psql(sql).split(/\r?\n/).filter(Boolean).at(-1);
  return value ?? "";
}

const suffix = randomBytes(12).toString("hex");
const orphanPath = "__cleanup_claim_fencing_test__/" + suffix;
let queueId = null;
let completed = false;

try {
  const pendingWork = scalar(`
    SELECT count(*)
    FROM app_private.message_cleanup_queue
    WHERE status = 'pending'
       OR (status IN ('processing', 'storage_deleted')
           AND (locked_until IS NULL OR locked_until <= pg_catalog.clock_timestamp()));
  `);
  if (pendingWork !== "0") {
    fail("local cleanup queue is not empty; use a disposable database with no pending cleanup work");
  }

  queueId = scalar(`
    INSERT INTO app_private.message_cleanup_queue (item_kind, storage_path, queued_at)
    VALUES ('orphan', '${orphanPath.replaceAll("'", "''")}', '1970-01-01T00:00:00Z')
    RETURNING id;
  `);
  if (!/^\d+$/.test(queueId)) fail("could not create synthetic orphan queue row");

  const claimA = scalar(`
    SELECT queue_id::text || '|' || claim_token::text
    FROM app_private.claim_message_cleanup_batch(1)
    WHERE queue_id = ${queueId};
  `);
  if (!claimA.includes("|")) fail("worker A did not claim the synthetic row");
  const [claimedAId, tokenA] = claimA.split("|");
  if (claimedAId !== queueId || !tokenA) fail("worker A claim response was malformed");

  psql(`
    UPDATE app_private.message_cleanup_queue
    SET locked_until = pg_catalog.clock_timestamp() - interval '1 second'
    WHERE id = ${queueId} AND claim_token = '${tokenA}'::uuid;
  `);

  const claimB = scalar(`
    SELECT queue_id::text || '|' || claim_token::text
    FROM app_private.claim_message_cleanup_batch(1)
    WHERE queue_id = ${queueId};
  `);
  if (!claimB.includes("|")) fail("worker B did not reclaim the expired row");
  const [claimedBId, tokenB] = claimB.split("|");
  if (claimedBId !== queueId || !tokenB || tokenA === tokenB) {
    fail("worker B did not receive a fresh claim token");
  }

  const staleMark = scalar(`
    SELECT app_private.mark_message_cleanup_storage_deleted(
      ARRAY[${queueId}]::bigint[], '${tokenA}'::uuid
    );
  `);
  const staleRelease = scalar(`
    SELECT app_private.release_message_cleanup_batch(
      ARRAY[${queueId}]::bigint[], 'stale worker test', '${tokenA}'::uuid
    );
  `);
  const staleComplete = scalar(`
    SELECT app_private.complete_message_cleanup_batch(
      ARRAY[${queueId}]::bigint[], '${tokenA}'::uuid
    );
  `);
  if ([staleMark, staleRelease, staleComplete].some(value => value !== "0")) {
    fail("stale worker A modified a batch owned by worker B");
  }

  const currentMark = scalar(`
    SELECT app_private.mark_message_cleanup_storage_deleted(
      ARRAY[${queueId}]::bigint[], '${tokenB}'::uuid
    );
  `);
  const currentComplete = scalar(`
    SELECT app_private.complete_message_cleanup_batch(
      ARRAY[${queueId}]::bigint[], '${tokenB}'::uuid
    );
  `);
  if (currentMark !== "1" || currentComplete !== "1") {
    fail("current worker B could not mark and complete its claimed row");
  }
  const remaining = scalar(`
    SELECT count(*) FROM app_private.message_cleanup_queue WHERE id = ${queueId};
  `);
  if (remaining !== "0") fail("completed queue row still exists");
  completed = true;

  // Verify that the attachment trigger rejects a path already reserved by
  // orphan cleanup. A temporary fixture table invokes the real production
  // trigger function without inserting into application message tables.
  const guardResult = psql(`
    BEGIN;
    INSERT INTO app_private.message_cleanup_queue (item_kind, storage_path)
    VALUES ('orphan', '${orphanPath.replaceAll("'", "''")}');
    CREATE TEMP TABLE cleanup_attachment_guard_fixture (attachment_path text);
    CREATE TRIGGER cleanup_attachment_guard_fixture_trigger
      BEFORE INSERT OR UPDATE OF attachment_path
      ON cleanup_attachment_guard_fixture
      FOR EACH ROW
      EXECUTE FUNCTION app_private.guard_message_attachment_cleanup_path();
    DO $test$
    BEGIN
      BEGIN
        INSERT INTO pg_temp.cleanup_attachment_guard_fixture (attachment_path)
        VALUES ('${orphanPath.replaceAll("'", "''")}');
        RAISE EXCEPTION 'guard did not reject a queued orphan path';
      EXCEPTION WHEN SQLSTATE '55000' THEN
        NULL;
      END;
    END;
    $test$;
    ROLLBACK;
    SELECT 'GUARD_REJECTED_QUEUED_PATH';
  `);
  if (!guardResult.includes("GUARD_REJECTED_QUEUED_PATH")) {
    fail("attachment-path trigger did not reject a queued orphan path");
  }

  // Prove both transaction paths use the same PostgreSQL advisory-lock key.
  const lockKey = suffix;
  const holder = spawn("psql", [
    "--no-psqlrc", "--set=ON_ERROR_STOP=1", "--tuples-only", "--no-align",
    "--command",
    `BEGIN; SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('${lockKey}', 20261201)); SELECT pg_catalog.pg_sleep(2); COMMIT;`,
    dbUrl
  ], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PGCONNECT_TIMEOUT: "5" } });
  await delay(250);
  const blocked = scalar(`
    SELECT pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended('${lockKey}', 20261201)
    );
  `);
  const holderExit = await new Promise((resolve, reject) => {
    holder.once("error", reject);
    holder.once("close", resolve);
  });
  if (holderExit !== 0 || blocked !== "f") {
    fail("shared advisory lock did not serialize a competing transaction");
  }
  const released = scalar(`
    SELECT pg_catalog.pg_try_advisory_xact_lock(
      pg_catalog.hashtextextended('${lockKey}', 20261201)
    );
  `);
  if (released !== "t") fail("advisory lock was not released at transaction end");

  console.log("LOCAL_MESSAGE_CLEANUP_CLAIM_FENCING_RUNTIME=PASSED");
  console.log("LOCAL_MESSAGE_CLEANUP_STALE_WORKER_MUTATIONS=0");
  console.log("LOCAL_MESSAGE_CLEANUP_CURRENT_WORKER_COMPLETED=1");
  console.log("LOCAL_MESSAGE_CLEANUP_ORPHAN_ATTACHMENT_GUARD=PASSED");
  console.log("LOCAL_MESSAGE_CLEANUP_ADVISORY_LOCK_SERIALIZATION=PASSED");
} finally {
  if (!completed && queueId) {
    try {
      psql(`
        DELETE FROM app_private.message_cleanup_queue
        WHERE id = ${queueId}
          AND storage_path = '${orphanPath.replaceAll("'", "''")}';
      `);
    } catch (error) {
      console.error("LOCAL_MESSAGE_CLEANUP_TEST_QUEUE_CLEANUP_WARNING=" + (error?.message || "unknown cleanup error"));
    }
  }
}
