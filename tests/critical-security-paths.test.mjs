import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");

test("critical SECURITY DEFINER RPCs are moved behind private implementations and invoker wrappers", async () => {
  const migration = await read("../supabase/migrations/20270101180000_harden_critical_security_paths.sql");
  const lockMigration = await read("../supabase/migrations/20261119113000_harden_privileged_rpc_active_membership.sql");
  const directMigration = await read("../supabase/migrations/20261112160000_harden_direct_conversation_eligibility.sql");
  const signatures = [
    "record_profile_status_view(uuid)",
    "get_profile_status_viewers(uuid)",
    "get_profile_status_audience_candidates()",
    "create_profile_status(text,text,text,text,uuid[])",
    "delete_message_secure(uuid)"
  ];
  for (const signature of signatures) {
    const name = signature.slice(0, signature.indexOf("("));
    assert.ok(migration.includes("ALTER FUNCTION public." + signature + " SET SCHEMA app_private"));
    assert.ok(migration.includes("RENAME TO " + name + "_impl"));
    assert.ok(migration.includes("CREATE FUNCTION public." + name + "("));
  }
  assert.ok((migration.match(/SECURITY INVOKER/g) || []).length >= 5);
  assert.match(migration, /app_private\.lock_active_member\(\)/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION app_private\.can_manage_conversation/);
  assert.match(migration, /app_private\.is_active_verified_member\(\)[\s\S]*?cm\.role IN \(\x27owner\x27,\x27admin\x27\)/);
  assert.match(directMigration, /FOR SHARE OF p, u/);
  assert.match(directMigration, /v_eligible_count <> 2/);
  assert.match(migration, /ALTER FUNCTION app_private\.transfer_group_ownership_impl\(uuid,uuid\) OWNER TO postgres/);
  assert.match(lockMigration, /FOR SHARE OF p, u/);
  assert.match(lockMigration, /FOR UPDATE/);
  assert.match(lockMigration, /CREATE OR REPLACE FUNCTION app_private\.join_channel_by_invite/);
  assert.match(lockMigration, /p\.membership_number_verified IS TRUE/);
  assert.match(migration, /REVOKE ALL ON FUNCTION app_private\.delete_message_secure_impl\(uuid\) FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION app_private\.delete_message_secure_impl\(uuid\) TO authenticated/);
});

test("profile status expiry and delete eligibility are database-enforced", async () => {
  const migration = await read("../supabase/migrations/20270101180000_harden_critical_security_paths.sql");
  const fixture = await read("../tests/staging/local-supabase/fixtures/critical-security-paths.runtime.test.sql");
  assert.match(migration, /NEW\.expires_at := NEW\.created_at \+ interval '24 hours'/);
  assert.match(migration, /REVOKE INSERT, UPDATE ON public\.profile_statuses FROM authenticated/);
  assert.match(migration, /GRANT SELECT, DELETE ON public\.profile_statuses TO authenticated/);
  assert.match(migration, /user_id = \(SELECT auth\.uid\(\)\)[\s\S]*?app_private\.is_active_verified_member\(\)/);
  assert.match(fixture, /Direct profile status INSERT was not denied/);
  assert.match(fixture, /Direct profile status expiry UPDATE was not denied/);
  assert.match(fixture, /A member deleted another member profile status/);
});

test("private reply quotes are checked against the server-derived preview", async () => {
  const migration = await read("../supabase/migrations/20270101180000_harden_critical_security_paths.sql");
  const fixture = await read("../tests/staging/local-supabase/fixtures/critical-security-paths.runtime.test.sql");
  const renderer = await read("../modules/message-text-sticker-renderer.js");
  assert.match(migration, /CREATE OR REPLACE FUNCTION app_private\.private_reply_quote_preview/);
  assert.match(migration, /quoted_content = app_private\.private_reply_quote_preview\(/);
  assert.match(fixture, /Forged client quote/);
  assert.match(fixture, /'ملصق ❤️'/);
  assert.match(fixture, /'ملصق 😎'/);
  assert.match(fixture, /'مرفق'/);
  assert.match(renderer, /Array\.from\(previewText\)\.slice\(0, 180\)\.join/);
  assert.match(fixture, /repeat\('😀',180\)/);
});

test("private Realtime authorization is scoped to verified members and topic ownership", async () => {
  const migration = await read("../supabase/migrations/20270101180000_harden_critical_security_paths.sql");
  const service = await read("../services/realtime-service.js");
  const runtimeTest = await read("../tests/realtime-service.test.mjs");
  assert.match(migration, /ON realtime\.messages AS RESTRICTIVE FOR SELECT TO authenticated/);
  assert.match(migration, /ON realtime\.messages AS RESTRICTIVE FOR INSERT TO authenticated/);
  assert.match(migration, /app_private\.is_active_verified_member/);
  assert.match(migration, /app_private\.is_conversation_member/);
  assert.match(migration, /split_part\(\(SELECT realtime\.topic\(\)\),':',1\) IN \('chat','typing'\)/);
  assert.match(migration, /realtime\.topic\(\)/);
  assert.match(migration, /ON realtime\.messages AS RESTRICTIVE FOR SELECT TO anon/);
  assert.match(migration, /ON realtime\.messages AS RESTRICTIVE FOR INSERT TO anon/);
  assert.match(service, /config: \{ \.\.\.config, private: true \}/);
  assert.match(runtimeTest, /protected application topics are always created as private Realtime channels/);
  assert.match(runtimeTest, /online-users/);
});
