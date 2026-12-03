import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

test('Storage RLS runtime probe is restricted to the disposable local API', async () => {
  const source = await readFile(path.join(root, 'tests/staging/local-supabase/local-storage-rls-runtime.mjs'), 'utf8');
  for (const token of [
    'LOCAL_SUPABASE_URL',
    'LOCAL_SUPABASE_ANON_KEY',
    'LOCAL_SUPABASE_DB_URL',
    'localDatabaseProbe',
    'STORAGE_POLICY_PROBE',
    'STORAGE_POLICY_SET',
    'STORAGE_JWT_PROBE',
    'STORAGE_DIRECT_INSERT_PROBE',
    'INSERT INTO storage.objects(bucket_id, name, owner_id, metadata)',
    'verify direct conversation membership',
    'app_private.is_conversation_member',
    'LOCAL_SYNTHETIC_AUTH_USERS_JSON',
    "endpoint.protocol !== 'http:'",
    "endpoint.port !== expectedApiPort", "LOCAL_SUPABASE_EXPECTED_API_PORT",
    "'127.0.0.1'",
    "'localhost'",
    "'::1'",
    'direct-a@bizmindmakers.test',
    'direct-b@bizmindmakers.test',
    '/auth/v1/token?grant_type=password',
    '/storage/v1/object/sign/',
    'conversation-documents',
    'chat-media',
    'avatars',
    'STORAGE_RLS_RUNTIME=PASSED'
  ]) assert.ok(source.includes(token), 'missing Storage runtime safeguard/check: ' + token);
  assert.match(source, /refusing non-local API target/i);
  assert.doesNotMatch(source, /LOCAL_SUPABASE_SERVICE_ROLE_KEY|supabase\.co|SUPABASE_URL\s*=/i);

  const replay = await readFile(path.join(root, 'tests/staging/local-supabase/local-supabase-replay-runtime.mjs'), 'utf8');
  for (const token of [
    'LOCAL_SUPABASE_SERVICE_ROLE_KEY',
    '/auth/v1/admin/users',
    "method: 'POST'",
    'test-fixture.direct-chat-auth-seed',
    'LOCAL_SYNTHETIC_AUTH_PASSWORD'
  ]) assert.ok(replay.includes(token), 'missing GoTrue fixture provisioning safeguard: ' + token);
  assert.doesNotMatch(replay, /method: 'PUT'/);
});

test('secure message deletion detaches media and blocks subsequent signed reads for other members', async () => {
  const source = await readFile(path.join(root, 'tests/staging/local-supabase/local-storage-rls-runtime.mjs'), 'utf8');
  for (const token of [
    'secure-delete attachment message',
    'other conversation member signed read before secure deletion',
    'author secure-delete RPC',
    'other conversation member signed read after secure deletion',
    'attachment_path !== null',
    'message_cleanup_queue',
    'STORAGE_SECURE_DELETE_ATTACHMENT_PROBE=PASSED'
  ]) assert.ok(source.includes(token), 'missing secure-delete Storage runtime assertion: ' + token);
});

test('chat-media member-read probe creates a live message reference before signing', async () => {
  const source = await readFile(path.join(root, 'tests/staging/local-supabase/local-storage-rls-runtime.mjs'), 'utf8');
  const uploadAt = source.indexOf("await upload('chat-media', chatPath");
  const insertAt = source.indexOf("'insert chat-media read-policy message'", uploadAt);
  const signAt = source.indexOf("'conversation member signed read of chat media with live message reference'", insertAt);
  assert.ok(uploadAt >= 0 && insertAt > uploadAt && signAt > insertAt,
    'chat-media must be uploaded, referenced by a persisted live message, then signed');
  assert.ok(source.includes('chatMediaMessage.attachment_path !== chatPath'),
    'chat-media message reference must be verified before the signed-read assertion');
});

test('chat-media fixture removes its database reference before deleting the temporary object', async () => {
  const source = await readFile(path.join(root, 'tests/staging/local-supabase/local-storage-rls-runtime.mjs'), 'utf8');
  assert.match(source, /let chatMediaMessageId = null/);
  assert.match(source, /chatMediaMessageId = chatMediaMessage\.id/);
  const cleanupAt = source.indexOf('async function cleanup()');
  const secureDetachAt = source.indexOf("rest('rpc/delete_message_secure'", cleanupAt);
  const objectCleanupAt = source.indexOf('for (const item of uploaded.reverse())', cleanupAt);
  assert.ok(cleanupAt >= 0 && secureDetachAt > cleanupAt && objectCleanupAt > secureDetachAt,
    'detach the probe message with the authorized secure-delete RPC before deleting its Storage object');
});

test('Storage runtime probe checks uploader ownership, private/shared reads, upsert, and cleanup', async () => {
  const source = await readFile(path.join(root, 'tests/staging/local-supabase/local-storage-rls-runtime.mjs'), 'utf8');
  for (const token of [
    'cross-user chat-media uploader-folder spoof',
    'other member signed read of private document',
    'shared conversation member signed read',
    'document remains after non-owner delete attempt',
    'cross-user avatar overwrite',
    'public avatar delivery',
    'owner delete ',
    'finally',
    'cleanup()'
  ]) assert.ok(source.toLowerCase().includes(token.toLowerCase()), 'missing Storage behavior check: ' + token);
});
