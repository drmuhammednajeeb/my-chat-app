import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('self-chat SECURITY DEFINER RPC is narrowly scoped to an authenticated active member', async () => {
  const migration = await readFile(path.join(root,
    'supabase/migrations/20261202090000_harden_self_chat_creation_under_membership_rls.sql'), 'utf8');
  assert.match(migration, /SECURITY DEFINER/);
  assert.match(migration, /SET search_path = ''/);
  assert.match(migration, /\(SELECT auth\.uid\(\)\)/);
  assert.match(migration, /membership_status = 'active'/);
  assert.match(migration, /membership_number_verified IS TRUE/);
  assert.ok(migration.includes("membership_number ~ '^971[0-9]{9}$'"));
  assert.match(migration, /email_confirmed_at IS NOT NULL/);
  assert.match(migration, /FOR SHARE OF p, u/);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.ensure_self_chat\(\) FROM PUBLIC, anon, authenticated/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.ensure_self_chat\(\) TO authenticated/);
  assert.doesNotMatch(migration, /user_metadata|raw_user_meta_data/i);
});

test('self-chat runtime fixture covers idempotency, ownership, denials and ACL in rollback', async () => {
  const sql = await readFile(path.join(root,
    'tests/staging/local-supabase/fixtures/self-chat-membership-rls.runtime.test.sql'), 'utf8');
  assert.match(sql, /^\s*(?:--[^\n]*\n\s*)*BEGIN;/);
  assert.match(sql.trimEnd(), /ROLLBACK;$/);
  for (const contract of [
    'public.ensure_self_chat()', 'Self-chat creation must be idempotent',
    'Self-chat row must belong only to the authenticated caller', 'suspended member',
    'unverified membership', 'unconfirmed email',
    'Self-chat accepted an unauthenticated caller', 'aclexplode', 'prosecdef'
  ]) assert.ok(sql.includes(contract), 'missing self-chat RLS assertion: ' + contract);
  assert.doesNotMatch(sql, /supabase\.co|service_role|DROP TRIGGER|DISABLE TRIGGER/i);
});
