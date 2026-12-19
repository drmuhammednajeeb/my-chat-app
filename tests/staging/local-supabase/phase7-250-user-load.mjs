#!/usr/bin/env node
// Phase 7: 250 authenticated members, 250 live Realtime subscriptions,
// four synchronized 250-writer waves (1,000 group messages), and fan-out checks.
// This runner is fail-closed to the disposable loopback Supabase stack only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const BASE_URL = process.env.LOCAL_SUPABASE_URL;
const ANON_KEY = process.env.LOCAL_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY;
const DB_URL = process.env.LOCAL_SUPABASE_DB_URL;
const API_PORT = process.env.LOCAL_SUPABASE_EXPECTED_API_PORT || '54321';
const DB_PORT = process.env.LOCAL_SUPABASE_EXPECTED_DB_PORT || '54322';
const RUN_ID = process.env.GITHUB_RUN_ID || String(Date.now());
const USER_COUNT = 250;
const WAVES = 4;
const MESSAGES_PER_WAVE = USER_COUNT;
const TOTAL_MESSAGES = WAVES * MESSAGES_PER_WAVE;
const PREFIX = 'PHASE7-250-' + RUN_ID + '-' + randomUUID() + '-';
const PASSWORD = 'Phase7-' + randomUUID() + '-Aa9!';
const ids = [];
const clients = [];
const channels = [];
const bootstrapAdminId = process.env.LOCAL_PHASE7_BOOTSTRAP_ADMIN_ID || '';
let conversationId = randomUUID();

function localUrl(raw, port, label) {
  let url;
  try { url = new URL(raw); } catch { throw new Error(label + ' is missing or invalid.'); }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  assert.equal(url.protocol, 'http:', label + ' must use HTTP loopback.');
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(host), label + ' must target loopback only.');
  assert.equal(url.port, port, label + ' port does not match the disposable stack.');
  assert.equal(url.pathname, '/', label + ' must not contain a path.');
  assert.equal(url.username, '');
  assert.equal(url.password, '');
  assert.equal(url.search, '');
  assert.equal(url.hash, '');
  return url;
}
const api = localUrl(BASE_URL, API_PORT, 'LOCAL_SUPABASE_URL');
let db;
try { db = new URL(DB_URL); } catch { throw new Error('LOCAL_SUPABASE_DB_URL is missing or invalid.'); }
assert.ok(['postgres:', 'postgresql:'].includes(db.protocol));
assert.ok(['127.0.0.1', 'localhost', '::1'].includes(db.hostname.replace(/^\[|\]$/g, '').toLowerCase()));
assert.equal(db.port, DB_PORT);
assert.equal(db.username, 'postgres');
assert.equal(db.pathname, '/postgres');
assert.equal(db.search, '');
assert.equal(db.hash, '');
assert.ok(ANON_KEY && SERVICE_KEY, 'Local anon and service keys are required.');
assert.equal(process.env.ALLOW_DISPOSABLE_LOCAL_REPLAY, '1', 'Disposable replay authorization is required.');
for (const forbidden of ['SUPABASE_ACCESS_TOKEN', 'SUPABASE_DB_PASSWORD', 'SUPABASE_PROJECT_ID']) {
  assert.equal(process.env[forbidden], undefined, 'Cloud-linked credential is forbidden: ' + forbidden);
}

async function request(path, { method = 'GET', token = SERVICE_KEY, apiKey = SERVICE_KEY, body, prefer } = {}) {
  const response = await fetch(new URL(path, api.origin), {
    method,
    headers: {
      apikey: apiKey,
      Authorization: 'Bearer ' + token,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(prefer ? { Prefer: prefer } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(45000)
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) throw new Error(method + ' ' + path + ' failed with HTTP ' + response.status + ': ' + String(text).slice(0, 400));
  return data;
}

function psql(sql) {
  const result = spawnSync('psql', ['--no-psqlrc', '--no-align', '--tuples-only', '--set=ON_ERROR_STOP=1', DB_URL], {
    input: sql, encoding: 'utf8', env: { PATH: process.env.PATH || '', PGCONNECT_TIMEOUT: '5' }, timeout: 30000
  });
  if (result.error || result.status !== 0) {
    throw new Error('Disposable local SQL fixture failed: ' + (result.stderr || result.error?.message || 'unknown error'));
  }
  return result.stdout.trim();
}

async function mapLimit(items, limit, worker) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      await worker(items[index], index);
    }
  });
  await Promise.all(workers);
}

async function cleanup() {
  const failures = [];
  for (const { client, channel, index } of channels) {
    try {
      const status = await client.removeChannel(channel);
      if (status !== 'ok') failures.push('Realtime channel ' + index + ' cleanup returned ' + status);
    } catch (error) {
      failures.push('Realtime channel ' + index + ': ' + error.message);
    }
  }
  for (const [index, client] of clients.entries()) {
    try {
      const result = await client.auth.signOut({ scope: 'local' });
      if (result?.error) failures.push('Auth sign-out client ' + index + ': ' + result.error.message);
    } catch (error) {
      failures.push('Auth sign-out client ' + index + ': ' + error.message);
    }
  }
  // The invitation creator is protected by member_invitations.created_by (RESTRICT).
  // Remove this run's invitations before deleting the group or any Auth identities.
  try {
    psql('DELETE FROM app_private.member_invitations WHERE email LIKE ' +
      quote('phase7-' + RUN_ID + '-%') + ';');
  } catch (error) {
    failures.push('Synthetic invitation cleanup: ' + error.message);
  }
  if (conversationId) {
    try {
      psql('DELETE FROM public.conversations WHERE id = ' + quote(conversationId) + '::uuid;');
    } catch (error) {
      failures.push('Synthetic group cleanup: ' + error.message);
    }
  }
  await mapLimit([...new Set([...ids.filter(Boolean), ...(bootstrapAdminId ? [bootstrapAdminId] : [])])], 10, async id => {
    try {
      await request('/auth/v1/admin/users/' + id, { method: 'DELETE' });
    } catch (error) {
      failures.push('Auth identity ' + id + ' cleanup: ' + error.message);
    }
  });
  if (failures.length) {
    const error = new Error('Phase 7 cleanup failed (' + failures.length + '): ' + failures.join(' | '));
    console.error('PHASE7_CLEANUP_RESULT=FAILED');
    throw error;
  }
  console.log('PHASE7_CLEANUP_RESULT=PASSED');
}
function quote(value) { return "'" + String(value).replace(/'/g, "''") + "'"; }

let testError = null;
try {
  console.log('PHASE7_STAGE=provision-250-synthetic-auth-members');
  const records = Array.from({ length: USER_COUNT }, (_, index) => ({
    index,
    email: 'phase7-' + RUN_ID + '-' + String(index + 1).padStart(3, '0') + '@bizmindmakers.test'
  }));
  const givenNames = ['Adam', 'Ali', 'Amir', 'Bilal', 'David', 'Elias', 'Faris', 'Hassan', 'Ibrahim', 'Imran', 'Jamal', 'Karim', 'Khalid', 'Liam', 'Musa', 'Nabil', 'Omar', 'Rami', 'Samir', 'Tariq', 'Yusuf', 'Zayd', 'Aaron', 'Daniel', 'Rayan'];
  const familyNames = ['Hassan', 'Khan', 'Malik', 'Nasser', 'Rahman', 'Salem', 'Farouk', 'Mansour', 'Yasin', 'Hamdan'];

  // Reuse the already-provisioned synthetic direct-chat identity from the
  // disposable replay. This avoids changing Auth trigger state or table ownership.
  assert.match(bootstrapAdminId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    'A pre-existing disposable synthetic Auth identity is required as invitation creator.');
  const bootstrapCheck = await request('/rest/v1/profiles?select=id,membership_status&id=eq.' + bootstrapAdminId, {
    token: SERVICE_KEY, apiKey: SERVICE_KEY
  });
  assert.equal(bootstrapCheck.length, 1, 'The reused invitation creator must have a profile.');
  assert.equal(bootstrapCheck[0].membership_status, 'active', 'The reused invitation creator must be active.');
  console.log('PHASE7_SYNTHETIC_INVITATION_CREATOR=REUSED');
  console.log('PHASE7_AUTH_INVITATION_GUARD=UNCHANGED');

  // Seed one-time invitations directly in the isolated fixture DB. The normal
  // before-insert Auth trigger remains enabled and consumes each invitation.
  const invitationValues = records.map(record => {
    const number = '971' + String(910000000 + record.index);
    return '(' + quote(record.email) + ',' + quote(number) + ',' + quote(bootstrapAdminId) + '::uuid)';
  }).join(',');
  psql(
    'INSERT INTO app_private.member_invitations(email,membership_number,created_by) VALUES ' +
    invitationValues + ';'
  );
  const invitationRows = JSON.parse(psql(
    "SELECT COALESCE(json_agg(json_build_object(" +
    "'email', email, 'membershipNumber', membership_number, 'inviteCode', invite_code::text) " +
    "ORDER BY email), '[]'::json)::text FROM app_private.member_invitations WHERE email LIKE " +
    quote('phase7-' + RUN_ID + '-%') + ';'
  ));
  assert.equal(invitationRows.length, USER_COUNT, 'All synthetic invitations must be seeded.');
  const invitationByEmail = new Map(invitationRows.map(row => [
    row.email,
    { membershipNumber: row.membershipNumber, inviteCode: row.inviteCode }
  ]));

  await mapLimit(records, 10, async record => {
    const displayName = givenNames[record.index % givenNames.length] + ' ' + familyNames[Math.floor(record.index / givenNames.length) % familyNames.length];
    const invitation = invitationByEmail.get(record.email);
    assert.ok(invitation?.membershipNumber && invitation?.inviteCode, 'Synthetic member invitation must exist.');
    const user = await request('/auth/v1/admin/users', {
      method: 'POST',
      body: {
        email: record.email,
        password: PASSWORD,
        email_confirm: true,
        app_metadata: { provider: 'email', providers: ['email'], membership_number: invitation.membershipNumber, membership_number_verified: true },
        user_metadata: {
          username: 'phase7_' + RUN_ID + '_' + record.index,
          display_name: displayName,
          membership_number: invitation.membershipNumber,
          membership_invite_code: invitation.inviteCode
        }
      }
    });
    assert.match(user?.id || '', /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    ids[record.index] = user.id;
  });
  const acceptedInvites = psql(
    'SELECT count(*) FROM app_private.member_invitations WHERE email LIKE ' +
    quote('phase7-' + RUN_ID + '-%') + " AND status='accepted';"
  );
  assert.equal(Number(acceptedInvites), USER_COUNT, 'The production invitation guard must consume all 250 fixture invitations.');
  console.log('PHASE7_INVITATION_GUARD_ACCEPTED=250');
  assert.equal(ids.length, USER_COUNT);
  assert.equal(new Set(ids).size, USER_COUNT);
  console.log('PHASE7_AUTH_USERS_CREATED=' + ids.length);

  console.log('PHASE7_STAGE=authenticate-250-members');
  const tokens = new Array(USER_COUNT);
  await mapLimit(records, 25, async record => {
    const session = await request('/auth/v1/token?grant_type=password', {
      method: 'POST',
      token: ANON_KEY, apiKey: ANON_KEY,
      body: { email: record.email, password: PASSWORD }
    });
    assert.ok(session?.access_token, 'Synthetic member authentication must return a JWT.');
    tokens[record.index] = session.access_token;
  });
  assert.equal(tokens.filter(Boolean).length, USER_COUNT);
  console.log('PHASE7_AUTHENTICATED_MEMBERS=' + tokens.length);

  console.log('PHASE7_STAGE=create-one-250-member-group');
  const membershipValues = ids.map((id, index) =>
    '(' + quote(conversationId) + '::uuid,' + quote(id) + '::uuid,' + quote(index === 0 ? 'owner' : 'member') + ')'
  ).join(',');
  psql(
    'INSERT INTO public.conversations (id,type,title,created_by) VALUES (' +
    quote(conversationId) + "::uuid,'group'," + quote('Phase 7 250-member load ' + RUN_ID) + ',' + quote(ids[0]) + '::uuid);' +
    'INSERT INTO public.conversation_members (conversation_id,user_id,role) VALUES ' + membershipValues + ';' +
    'DO $$ BEGIN IF (SELECT count(*) FROM public.conversation_members WHERE conversation_id=' +
    quote(conversationId) + '::uuid) <> 250 THEN RAISE EXCEPTION \'phase7 group membership mismatch\'; END IF; END $$;'
  );
  console.log('PHASE7_GROUP_MEMBERS=250');

  console.log('PHASE7_STAGE=establish-250-authenticated-realtime-subscriptions');
  const receivedCallbacks = new Uint32Array(USER_COUNT);
  const receivedContents = Array.from({ length: USER_COUNT }, () => new Set());
  const receivedMessageIds = Array.from({ length: USER_COUNT }, () => new Set());
  const expectedContents = new Set();
  const expectedMessageIds = new Set();
  const ready = new Uint8Array(USER_COUNT);
  await mapLimit(records, 25, async record => {
    const client = createClient(api.origin, ANON_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      realtime: { params: { eventsPerSecond: 1000 } },
      global: { headers: { Authorization: 'Bearer ' + tokens[record.index] } }
    });
    clients.push(client);
    client.realtime.setAuth(tokens[record.index]);
    const channel = client.channel('phase7-load-' + RUN_ID + '-' + record.index)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'chat_messages',
        filter: 'conversation_id=eq.' + conversationId
      }, payload => {
        if (String(payload.new?.content || '').startsWith(PREFIX)) {
          receivedCallbacks[record.index] += 1;
          receivedContents[record.index].add(String(payload.new.content));
          receivedMessageIds[record.index].add(String(payload.new.id));
        }
      });
    channels.push({ client, channel, index: record.index });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Realtime subscription timeout for synthetic member ' + record.index)), 60000);
      channel.subscribe(status => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout);
          ready[record.index] = 1;
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          clearTimeout(timeout);
          reject(new Error('Realtime subscription failed for member ' + record.index + ': ' + status));
        }
      });
    });
  });
  assert.equal(ready.reduce((sum, value) => sum + value, 0), USER_COUNT);
  console.log('PHASE7_REALTIME_SUBSCRIPTIONS_READY=' + ready.reduce((sum, value) => sum + value, 0));

  console.log('PHASE7_STAGE=send-1000-group-messages-in-four-250-writer-waves');
  const waveLatencies = [];
  for (let wave = 0; wave < WAVES; wave += 1) {
    const started = Date.now();
    const outcomes = await Promise.allSettled(records.map(async record => {
      const content = PREFIX + 'W' + wave + '-U' + record.index;
      const messageId = randomUUID();
      expectedContents.add(content);
      expectedMessageIds.add(messageId);
      const result = await request('/rest/v1/chat_messages', {
        method: 'POST',
        token: tokens[record.index], apiKey: ANON_KEY,
        body: { id: messageId, conversation_id: conversationId, sender_id: ids[record.index], content },
        prefer: 'return=minimal'
      });
      return result;
    }));
    const failed = outcomes.filter(item => item.status === 'rejected');
    if (failed.length) throw new Error('Wave ' + (wave + 1) + ' had ' + failed.length + ' failed writers: ' + String(failed[0].reason));
    waveLatencies.push(Date.now() - started);
    console.log('PHASE7_WRITE_WAVE_' + (wave + 1) + '_250=PASSED');
  }

  console.log('PHASE7_STAGE=verify-250-way-realtime-fanout');
  const deadline = Date.now() + 180000;
  const hasIncompleteMember = () => receivedCallbacks.some((count, index) =>
    count < TOTAL_MESSAGES || receivedContents[index].size < TOTAL_MESSAGES ||
    receivedMessageIds[index].size < TOTAL_MESSAGES);
  while (Date.now() < deadline && hasIncompleteMember()) {
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.equal(expectedContents.size, TOTAL_MESSAGES, 'The expected content set must contain 1,000 unique messages.');
  assert.equal(expectedMessageIds.size, TOTAL_MESSAGES, 'The expected message ID set must contain 1,000 unique IDs.');
  const mismatches = [];
  for (let index = 0; index < USER_COUNT; index += 1) {
    const contents = receivedContents[index];
    const messageIds = receivedMessageIds[index];
    const missingContents = [...expectedContents].filter(value => !contents.has(value));
    const unexpectedContents = [...contents].filter(value => !expectedContents.has(value));
    const missingIds = [...expectedMessageIds].filter(value => !messageIds.has(value));
    const unexpectedIds = [...messageIds].filter(value => !expectedMessageIds.has(value));
    if (receivedCallbacks[index] !== TOTAL_MESSAGES || missingContents.length || unexpectedContents.length ||
      missingIds.length || unexpectedIds.length || contents.size !== TOTAL_MESSAGES || messageIds.size !== TOTAL_MESSAGES) {
      mismatches.push({
        member: index,
        callbacks: receivedCallbacks[index],
        uniqueContents: contents.size,
        uniqueMessageIds: messageIds.size,
        missingContents: missingContents.length,
        unexpectedContents: unexpectedContents.length,
        missingIds: missingIds.length,
        unexpectedIds: unexpectedIds.length
      });
    }
  }
  assert.deepEqual(mismatches, [],
    'Every member must receive exactly the same 1,000 unique message IDs and contents, with no duplicate callbacks.');
  console.log('PHASE7_REALTIME_FANOUT_EVENTS=' + receivedCallbacks.reduce((sum, value) => sum + value, 0));
  console.log('PHASE7_REALTIME_FANOUT_PER_MEMBER=1000');
  console.log('PHASE7_REALTIME_UNIQUE_CONTENTS_PER_MEMBER=1000');
  console.log('PHASE7_REALTIME_UNIQUE_MESSAGE_IDS_PER_MEMBER=1000');
  console.log('PHASE7_REALTIME_DUPLICATE_OR_MISSING_DELIVERIES=0');

  console.log('PHASE7_STAGE=verify-persisted-message-integrity-and-member-rls');
  const rows = await request('/rest/v1/chat_messages?select=id,content,sender_id&conversation_id=eq.' + conversationId + '&content=like.' + encodeURIComponent(PREFIX + '%') + '&limit=1100', {
    token: tokens[0], apiKey: ANON_KEY
  });
  assert.equal(rows.length, TOTAL_MESSAGES);
  assert.equal(new Set(rows.map(row => row.id)).size, TOTAL_MESSAGES);
  assert.equal(new Set(rows.map(row => row.content)).size, TOTAL_MESSAGES);
  const outsiderEmail = 'phase7-outsider-' + RUN_ID + '@bizmindmakers.test';
  const outsiderNumber = '971919999999';
  psql('INSERT INTO app_private.member_invitations(email,membership_number,created_by) VALUES (' +
    quote(outsiderEmail) + ',' + quote(outsiderNumber) + ',' + quote(bootstrapAdminId) + '::uuid);');
  const outsiderInvite = psql(
    'SELECT invite_code::text FROM app_private.member_invitations WHERE email=' +
    quote(outsiderEmail) + ';'
  ).trim();
  const outsider = await request('/auth/v1/admin/users', { method: 'POST', body: {
    email: outsiderEmail,
    password: PASSWORD,
    email_confirm: true,
    app_metadata: { provider: 'email', providers: ['email'], membership_number: outsiderNumber, membership_number_verified: true },
    user_metadata: { username: 'phase7_outsider_' + RUN_ID, display_name: 'Omar Nasser', membership_number: outsiderNumber, membership_invite_code: outsiderInvite }
  }});
  ids.push(outsider.id);
  const outsiderSession = await request('/auth/v1/token?grant_type=password', {
    method: 'POST', token: ANON_KEY, apiKey: ANON_KEY,
    body: { email: outsiderEmail, password: PASSWORD }
  });
  const outsiderResponse = await fetch(new URL('/rest/v1/chat_messages?select=id&conversation_id=eq.' + conversationId, api.origin), {
    headers: { apikey: ANON_KEY, Authorization: 'Bearer ' + outsiderSession.access_token }
  });
  const outsiderDenied = outsiderResponse.status === 401 || outsiderResponse.status === 403 ||
    (outsiderResponse.ok && (await outsiderResponse.json()).length === 0);
  assert.equal(outsiderDenied, true, 'A non-member must not read the 250-member group history.');
  console.log('PHASE7_MESSAGE_PERSISTENCE_1000=PASSED');
  console.log('PHASE7_RLS_NON_MEMBER_ISOLATION=PASSED');

  console.log('PHASE7_STAGE=realtime-unsubscribe-and-client-resource-cleanup');
  assert.equal(channels.length, USER_COUNT);
  assert.equal(clients.reduce((sum, client) => sum + client.getChannels().length, 0), USER_COUNT);
  console.log('PHASE7_CLIENT_CHANNEL_COUNT=' + USER_COUNT);
  console.log('PHASE7_WAVE_LATENCIES_MS=' + JSON.stringify(waveLatencies));
  console.log('PHASE7_RESULT=PASSED');
} catch (error) {
  testError = error;
} finally {
  try {
    await cleanup();
  } catch (cleanupError) {
    if (testError) {
      testError = new AggregateError([testError, cleanupError], 'Phase 7 failed and cleanup was incomplete.');
    } else {
      testError = cleanupError;
    }
  }
}
if (testError) {
  console.error('PHASE7_RESULT=FAILED');
  console.error(testError?.stack || testError);
  process.exitCode = 1;
}
