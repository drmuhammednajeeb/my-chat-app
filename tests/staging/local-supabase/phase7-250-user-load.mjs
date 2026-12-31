#!/usr/bin/env node
// Phase 7: 250 authenticated synthetic accounts; 200 group members and 50 non-members.
// Four 250-writer waves (1,000 group messages), bounded to 25 in-flight HTTP writes, and 200-way fan-out checks.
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
const GROUP_MEMBER_COUNT = 200;
const NON_MEMBER_COUNT = USER_COUNT - GROUP_MEMBER_COUNT;
const WAVES = 4;
const MESSAGES_PER_WAVE = 250;
const TOTAL_MESSAGES = WAVES * MESSAGES_PER_WAVE;
const MAX_WRITE_ATTEMPTS = 5;
const RETRYABLE_WRITE_SOCKET_CODES = new Set([
  'UND_ERR_SOCKET', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'
]);
let transportRetryCount = 0;
const PREFIX = 'PHASE7-250-' + RUN_ID + '-' + randomUUID() + '-';
const PASSWORD = 'Phase7-' + randomUUID() + '-Aa9!';
const ids = [];
const clients = [];
// Shared with writeMessage(), which executes outside the provisioning try block.
let tokens = [];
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

async function writeMessage({ memberIndex, messageId, content }) {
  for (let attempt = 1; attempt <= MAX_WRITE_ATTEMPTS; attempt += 1) {
    try {
      // The message UUID is stable across attempts. PostgREST ignores a repeated
      // primary-key insert, so a socket close after commit cannot create a duplicate.
      await request('/rest/v1/chat_messages?on_conflict=id', {
        method: 'POST',
        token: tokens[memberIndex],
        apiKey: ANON_KEY,
        body: {
          id: messageId,
          conversation_id: conversationId,
          sender_id: ids[memberIndex],
          content
        },
        prefer: 'resolution=ignore-duplicates,return=minimal'
      });
      return;
    } catch (error) {
      const code = error?.cause?.code;
      if (!RETRYABLE_WRITE_SOCKET_CODES.has(code) || attempt === MAX_WRITE_ATTEMPTS) {
        throw error;
      }
      transportRetryCount += 1;
      const exponentialDelay = Math.min(4000, 250 * (2 ** (attempt - 1)));
      const jitteredDelay = Math.round(exponentialDelay * (0.75 + Math.random() * 0.5));
      await new Promise(resolve => setTimeout(resolve, jitteredDelay));
    }
  }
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
  // Delete invitations before touching phase-owned identities (RESTRICT FK).
  // bootstrapAdminId is a pre-existing replay fixture reused as invitation creator;
  // it is not owned by this phase and must never be deleted or counted as residue.
  // Explicitly remove memberships while every phase-owned Auth user still exists:
  // the membership audit trigger writes target_user_id and must not run as part
  // of an auth.users cascade after the referenced identity has disappeared.
  let databaseCleanupSucceeded = false;
  try {
    psql('DELETE FROM app_private.member_invitations WHERE email LIKE ' +
      quote('phase7-' + RUN_ID + '-%') + ';');
    const syntheticIds = [...new Set(ids.filter(Boolean))];
    assert.ok(!syntheticIds.includes(bootstrapAdminId), 'The reused bootstrap identity must remain outside Phase 7 ownership.');
    const idPredicate = syntheticIds.length
      ? 'user_id IN (' + syntheticIds.map(id => quote(id) + '::uuid').join(',') + ')'
      : 'false';
    const eventPredicate = syntheticIds.length
      ? '(actor_id IN (' + syntheticIds.map(id => quote(id) + '::uuid').join(',') +
        ') OR target_user_id IN (' + syntheticIds.map(id => quote(id) + '::uuid').join(',') + '))'
      : 'false';
    psql(
      'BEGIN;' +
      'DELETE FROM public.conversation_members WHERE conversation_id=' + quote(conversationId) +
        '::uuid OR ' + idPredicate + ';' +
      'DELETE FROM public.conversation_member_events WHERE conversation_id=' + quote(conversationId) +
        '::uuid OR ' + eventPredicate + ';' +
      'DELETE FROM public.conversations WHERE id=' + quote(conversationId) + '::uuid;' +
      'COMMIT;'
    );
    databaseCleanupSucceeded = true;
  } catch (error) {
    failures.push('Synthetic relational cleanup (memberships/events/group): ' + error.message);
  }
  // Never delete Auth identities if membership rows could remain and invoke
  // the audit trigger from an auth.users ON DELETE CASCADE.
  if (databaseCleanupSucceeded) {
    await mapLimit([...new Set(ids.filter(Boolean))], 10, async id => {
      try {
        await request('/auth/v1/admin/users/' + id, { method: 'DELETE' });
      } catch (error) {
        failures.push('Auth identity ' + id + ' cleanup: ' + error.message);
      }
    });
  } else {
    failures.push('Auth identity deletion skipped because relational cleanup did not complete safely.');
  }
  // Verify cleanup against the disposable database and Auth API before reporting success.
  try {
    const idList = [...new Set(ids.filter(Boolean))]
      .map(id => quote(id) + '::uuid').join(',');
    const remainingInvitations = Number(psql(
      'SELECT count(*) FROM app_private.member_invitations WHERE email LIKE ' + quote('phase7-' + RUN_ID + '-%') + ';'
    ));
    const remainingGroup = Number(psql(
      'SELECT count(*) FROM public.conversations WHERE id = ' + quote(conversationId) + '::uuid;'
    ));
    const remainingAuth = idList ? Number(psql(
      'SELECT count(*) FROM auth.users WHERE id IN (' + idList + ');'
    )) : 0;
    const preservedBootstrap = Number(psql(
      'SELECT count(*) FROM auth.users u JOIN public.profiles p ON p.id=u.id WHERE u.id=' +
      quote(bootstrapAdminId) + '::uuid;'
    ));
    if (remainingInvitations || remainingGroup || remainingAuth || preservedBootstrap !== 1) {
      failures.push('Cleanup audit found residuals: invitations=' + remainingInvitations +
        ', group=' + remainingGroup + ', phase_auth_users=' + remainingAuth +
        ', preserved_bootstrap=' + preservedBootstrap);
    } else {
      console.log('PHASE7_BOOTSTRAP_ADMIN_PRESERVED=1');
    }
  } catch (error) {
    failures.push('Cleanup audit failed: ' + error.message);
  }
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

  console.log('PHASE7_STAGE=authenticate-250-synthetic-accounts');
  tokens = new Array(USER_COUNT);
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
  console.log('PHASE7_AUTHENTICATED_ACCOUNTS=' + tokens.length);
  console.log('PHASE7_GROUP_MEMBER_TARGET=' + GROUP_MEMBER_COUNT);
  console.log('PHASE7_NON_MEMBER_TARGET=' + NON_MEMBER_COUNT);

  console.log('PHASE7_STAGE=create-one-200-member-group');
  const groupMemberIds = ids.slice(0, GROUP_MEMBER_COUNT);
  const nonMemberIds = ids.slice(GROUP_MEMBER_COUNT);
  assert.equal(groupMemberIds.length, GROUP_MEMBER_COUNT);
  assert.equal(nonMemberIds.length, NON_MEMBER_COUNT);
  const membershipValues = groupMemberIds.map((id, index) =>
    '(' + quote(conversationId) + '::uuid,' + quote(id) + '::uuid,' + quote(index === 0 ? 'owner' : 'member') + ')'
  ).join(',');
  psql(
    'INSERT INTO public.conversations (id,type,title,created_by) VALUES (' +
    quote(conversationId) + "::uuid,'group'," + quote('Phase 7 200-member load ' + RUN_ID) + ',' + quote(ids[0]) + '::uuid);' +
    'INSERT INTO public.conversation_members (conversation_id,user_id,role) VALUES ' + membershipValues + ';' +
    'DO $$ BEGIN IF (SELECT count(*) FROM public.conversation_members WHERE conversation_id=' +
    quote(conversationId) + '::uuid) <> ' + GROUP_MEMBER_COUNT + ' THEN RAISE EXCEPTION \'phase7 group membership mismatch\'; END IF; END $$;'
  );
  console.log('PHASE7_GROUP_MEMBERS=' + GROUP_MEMBER_COUNT);
  console.log('PHASE7_NON_MEMBERS=' + NON_MEMBER_COUNT);

  console.log('PHASE7_STAGE=establish-200-authenticated-realtime-subscriptions');
  const receivedCallbacks = new Uint32Array(GROUP_MEMBER_COUNT);
  const receivedContents = Array.from({ length: GROUP_MEMBER_COUNT }, () => new Set());
  const receivedMessageIds = Array.from({ length: GROUP_MEMBER_COUNT }, () => new Set());
  const firstEventAt = new Float64Array(GROUP_MEMBER_COUNT);
  const lastEventAt = new Float64Array(GROUP_MEMBER_COUNT);
  const subscriptionStatusEvents = Array.from({ length: GROUP_MEMBER_COUNT }, () => []);
  const expectedContents = new Set();
  const expectedMessageIds = new Set();

  // Audit every completed/aborted write wave before moving on. A failed HTTP
  // response can have an unknown commit outcome, so stable IDs are reconciled
  // against Postgres independently of the transport result.
  async function auditPersistence(stage) {
    const rows = await request(
      '/rest/v1/chat_messages?select=id,content&conversation_id=eq.' + conversationId +
      '&content=like.' + encodeURIComponent(PREFIX + '%') + '&limit=1100',
      { token: SERVICE_KEY, apiKey: SERVICE_KEY }
    );
    const rowIds = new Set(rows.map(row => String(row.id)));
    const rowContents = new Set(rows.map(row => String(row.content)));
    const missingIds = [...expectedMessageIds].filter(id => !rowIds.has(id));
    const unexpectedIds = [...rowIds].filter(id => !expectedMessageIds.has(id));
    const missingContents = [...expectedContents].filter(value => !rowContents.has(value));
    const unexpectedContents = [...rowContents].filter(value => !expectedContents.has(value));
    const prefix = 'PHASE7_DB_AUDIT_' + stage;
    console.log(prefix + '_EXPECTED=' + expectedMessageIds.size);
    console.log(prefix + '_ROWS=' + rows.length);
    console.log(prefix + '_UNIQUE_IDS=' + rowIds.size);
    console.log(prefix + '_UNIQUE_CONTENTS=' + rowContents.size);
    console.log(prefix + '_MISSING_IDS=' + missingIds.length);
    console.log(prefix + '_UNEXPECTED_IDS=' + unexpectedIds.length);
    console.log(prefix + '_MISSING_CONTENTS=' + missingContents.length);
    console.log(prefix + '_UNEXPECTED_CONTENTS=' + unexpectedContents.length);
    return { rows: rows.length, uniqueIds: rowIds.size, uniqueContents: rowContents.size,
      missingIds, unexpectedIds, missingContents, unexpectedContents };
  }
  const ready = new Uint8Array(GROUP_MEMBER_COUNT);
  await mapLimit(records.slice(0, GROUP_MEMBER_COUNT), 25, async record => {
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
          const receivedAt = Date.now();
          if (!firstEventAt[record.index]) firstEventAt[record.index] = receivedAt;
          lastEventAt[record.index] = receivedAt;
          receivedContents[record.index].add(String(payload.new.content));
          receivedMessageIds[record.index].add(String(payload.new.id));
        }
      });
    channels.push({ client, channel, index: record.index });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Realtime subscription timeout for synthetic member ' + record.index)), 60000);
      channel.subscribe((status, error) => {
        subscriptionStatusEvents[record.index].push({
          status: String(status),
          at: Date.now(),
          error: error?.message ? String(error.message).slice(0, 160) : ''
        });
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
  assert.equal(ready.reduce((sum, value) => sum + value, 0), GROUP_MEMBER_COUNT);
  console.log('PHASE7_REALTIME_SUBSCRIPTIONS_READY=' + ready.reduce((sum, value) => sum + value, 0));

  console.log('PHASE7_STAGE=send-1000-group-messages-in-four-250-writer-waves-from-200-members');
  const waveLatencies = [];
  for (let wave = 0; wave < WAVES; wave += 1) {
    const started = Date.now();
    // Keep 250 independent writer tasks in each wave, but cap simultaneous
    // HTTP requests so the disposable Kong/PostgREST stack is not overwhelmed.
    const outcomes = new Array(MESSAGES_PER_WAVE);
    await mapLimit(Array.from({ length: MESSAGES_PER_WAVE }, (_, index) => index), 25, async messageIndex => {
      const memberIndex = messageIndex % GROUP_MEMBER_COUNT;
      const content = PREFIX + 'W' + wave + '-M' + messageIndex + '-U' + memberIndex;
      const messageId = randomUUID();
      expectedContents.add(content);
      expectedMessageIds.add(messageId);
      try {
        await writeMessage({ memberIndex, messageId, content });
        outcomes[messageIndex] = { status: 'fulfilled' };
      } catch (reason) {
        outcomes[messageIndex] = { status: 'rejected', reason };
      }
    });
    const failed = outcomes.filter(item => item?.status === 'rejected');
    let waveAudit = null;
    try {
      waveAudit = await auditPersistence('WAVE_' + (wave + 1));
    } catch (auditError) {
      console.error('PHASE7_DB_AUDIT_WAVE_' + (wave + 1) + '_UNAVAILABLE=' +
        String(auditError?.message || auditError).slice(0, 300));
    }
    if (!failed.length && waveAudit) {
      assert.equal(waveAudit.rows, expectedMessageIds.size,
        'Every completed write wave must be independently visible in Postgres.');
      assert.equal(waveAudit.uniqueIds, expectedMessageIds.size,
        'Every completed write wave must persist unique message IDs.');
      assert.equal(waveAudit.missingIds.length, 0);
      assert.equal(waveAudit.unexpectedIds.length, 0);
      assert.equal(waveAudit.missingContents.length, 0);
      assert.equal(waveAudit.unexpectedContents.length, 0);
    }
    if (failed.length) {
      const details = failed.slice(0, 5).map((item, index) => {
        const reason = item.reason;
        const cause = reason?.cause;
        return 'failure ' + (index + 1) + ': ' + String(reason?.message || reason) +
          (cause ? ' [cause=' + String(cause.code || cause.name || 'Error') + ': ' + String(cause.message || cause) + ']' : '');
      }).join(' | ');
      throw new Error('Wave ' + (wave + 1) + ' had ' + failed.length +
        ' failed writers (25 in-flight cap); ' + details);
    }
    waveLatencies.push(Date.now() - started);
    console.log('PHASE7_WRITE_WAVE_' + (wave + 1) + '_250=PASSED');
  }

  console.log('PHASE7_WRITE_TRANSPORT_RETRIES=' + transportRetryCount);

  // Persistence is audited before fan-out so a Realtime failure cannot hide
  // whether Postgres committed the complete write set. Use only this disposable
  // project's service key; the later member-token read still validates RLS.
  console.log('PHASE7_STAGE=independent-database-persistence-audit');
  const persistedAuditRows = await request(
    '/rest/v1/chat_messages?select=id,content&conversation_id=eq.' + conversationId +
    '&content=like.' + encodeURIComponent(PREFIX + '%') + '&limit=1100',
    { token: SERVICE_KEY, apiKey: SERVICE_KEY }
  );
  const persistedAuditIds = new Set(persistedAuditRows.map(row => String(row.id)));
  const persistedAuditContents = new Set(persistedAuditRows.map(row => String(row.content)));
  const missingPersistedIds = [...expectedMessageIds].filter(id => !persistedAuditIds.has(id));
  const unexpectedPersistedIds = [...persistedAuditIds].filter(id => !expectedMessageIds.has(id));
  const missingPersistedContents = [...expectedContents].filter(value => !persistedAuditContents.has(value));
  const unexpectedPersistedContents = [...persistedAuditContents].filter(value => !expectedContents.has(value));
  console.log('PHASE7_DB_PERSISTED_ROWS=' + persistedAuditRows.length);
  console.log('PHASE7_DB_UNIQUE_IDS=' + persistedAuditIds.size);
  console.log('PHASE7_DB_UNIQUE_CONTENTS=' + persistedAuditContents.size);
  console.log('PHASE7_DB_MISSING_IDS=' + missingPersistedIds.length);
  console.log('PHASE7_DB_UNEXPECTED_IDS=' + unexpectedPersistedIds.length);
  console.log('PHASE7_DB_MISSING_CONTENTS=' + missingPersistedContents.length);
  console.log('PHASE7_DB_UNEXPECTED_CONTENTS=' + unexpectedPersistedContents.length);
  assert.equal(persistedAuditRows.length, TOTAL_MESSAGES,
    'Database persistence audit must observe all 1,000 writes before Realtime fan-out is evaluated.');
  assert.equal(persistedAuditIds.size, TOTAL_MESSAGES, 'Database persistence must contain 1,000 unique IDs.');
  assert.equal(persistedAuditContents.size, TOTAL_MESSAGES, 'Database persistence must contain 1,000 unique contents.');
  assert.deepEqual(missingPersistedIds, [], 'Database persistence is missing expected message IDs.');
  assert.deepEqual(unexpectedPersistedIds, [], 'Database persistence contains unexpected message IDs.');
  assert.deepEqual(missingPersistedContents, [], 'Database persistence is missing expected message contents.');
  assert.deepEqual(unexpectedPersistedContents, [], 'Database persistence contains unexpected message contents.');
  console.log('PHASE7_DB_PERSISTENCE_1000=PASSED');

  console.log('PHASE7_STAGE=verify-200-way-realtime-fanout');
  const deadline = Date.now() + 180000;
  const hasIncompleteMember = () => receivedCallbacks.some((count, index) =>
    count < TOTAL_MESSAGES || receivedContents[index].size < TOTAL_MESSAGES ||
    receivedMessageIds[index].size < TOTAL_MESSAGES);
  while (Date.now() < deadline && hasIncompleteMember()) {
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const subscriptionStatusSummary = new Map();
  for (const events of subscriptionStatusEvents) {
    for (const event of events) subscriptionStatusSummary.set(event.status, (subscriptionStatusSummary.get(event.status) || 0) + 1);
  }
  console.log('PHASE7_REALTIME_STATUS_SUMMARY=' + JSON.stringify(Object.fromEntries(subscriptionStatusSummary)));
  console.log('PHASE7_REALTIME_LISTENER_DIAGNOSTICS=' + JSON.stringify(
    subscriptionStatusEvents.map((events, index) => ({
      member: index,
      statuses: events.map(event => event.status),
      callbacks: receivedCallbacks[index],
      uniqueIds: receivedMessageIds[index].size,
      firstEventAt: firstEventAt[index] || null,
      lastEventAt: lastEventAt[index] || null
    }))
  ));
  assert.equal(expectedContents.size, TOTAL_MESSAGES, 'The expected content set must contain 1,000 unique messages.');
  assert.equal(expectedMessageIds.size, TOTAL_MESSAGES, 'The expected message ID set must contain 1,000 unique IDs.');
  const mismatches = [];
  for (let index = 0; index < GROUP_MEMBER_COUNT; index += 1) {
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
  const nonMemberResults = await Promise.all(nonMemberIds.map(async (id, offset) => {
    const accountIndex = GROUP_MEMBER_COUNT + offset;
    const response = await fetch(new URL('/rest/v1/chat_messages?select=id&conversation_id=eq.' + conversationId, api.origin), {
      headers: { apikey: ANON_KEY, Authorization: 'Bearer ' + tokens[accountIndex] }
    });
    if (!response.ok) throw new Error('Non-member ' + accountIndex + ' history query failed with HTTP ' + response.status);
    const visibleRows = await response.json();
    return { accountIndex, visibleRows: visibleRows.length };
  }));
  assert.equal(nonMemberResults.length, NON_MEMBER_COUNT);
  assert.equal(nonMemberResults.reduce((sum, item) => sum + item.visibleRows, 0), 0,
    'All 50 non-members must be denied access to group history by RLS.');
  const outsiderInsert = await fetch(new URL('/rest/v1/chat_messages', api.origin), {
    method: 'POST',
    headers: { apikey: ANON_KEY, Authorization: 'Bearer ' + tokens[GROUP_MEMBER_COUNT], 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ id: randomUUID(), conversation_id: conversationId, sender_id: ids[GROUP_MEMBER_COUNT], content: PREFIX + 'NON_MEMBER_INSERT_MUST_FAIL' })
  });
  assert.ok(outsiderInsert.status === 401 || outsiderInsert.status === 403,
    'A non-member must not insert into group history; HTTP ' + outsiderInsert.status);
  console.log('PHASE7_MESSAGE_PERSISTENCE_1000=PASSED');
  console.log('PHASE7_RLS_NON_MEMBER_ISOLATION=PASSED');
  console.log('PHASE7_RLS_NON_MEMBER_COUNT=' + NON_MEMBER_COUNT);
  console.log('PHASE7_RLS_NON_MEMBER_INSERT_DENIED=PASSED');

  console.log('PHASE7_STAGE=realtime-unsubscribe-and-client-resource-cleanup');
  assert.equal(channels.length, GROUP_MEMBER_COUNT);
  assert.equal(clients.reduce((sum, client) => sum + client.getChannels().length, 0), GROUP_MEMBER_COUNT);
  console.log('PHASE7_CLIENT_CHANNEL_COUNT=' + GROUP_MEMBER_COUNT);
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
  const formatError = (error, depth = 0) => {
    const indent = '  '.repeat(depth);
    if (!(error instanceof Error)) return indent + String(error);
    let output = indent + error.name + ': ' + error.message + (error.stack ? '\n' + indent + error.stack : '');
    if (error.cause) output += '\n' + indent + 'Caused by:\n' + formatError(error.cause, depth + 1);
    if (error instanceof AggregateError || Array.isArray(error.errors)) {
      for (const [index, nested] of [...error.errors].entries()) {
        output += '\n' + indent + 'Aggregate member ' + (index + 1) + ':\n' + formatError(nested, depth + 1);
      }
    }
    return output;
  };
  console.error(formatError(testError));
  process.exitCode = 1;
}
