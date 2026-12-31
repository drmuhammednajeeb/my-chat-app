import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCloudSupabaseHost, isCloudSupabaseUrl, isProductionSupabaseUrl } from './supabase-network-boundary.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = file => readFile(path.join(root, file), 'utf8');

test('application test endpoint override is loopback-only and preserves production runtime config', async () => {
  const app = await read('index.html');
  assert.match(app, /const __localSupabaseTestConfig=window\.__BIZMIND_LOCAL_SUPABASE_TEST_CONFIG__\|\|null/);
  assert.match(app, /location\.protocol!=='http:'/);
  assert.match(app, /isLoopbackHost\(pageHost\)/);
  assert.match(app, /localApi\.port!==expectedPort/);
  assert.match(app, /window\.BizmindRuntimeConfig\.isPublicAnonKey/);
  assert.match(app, /__deploymentConfig=window\.BizmindRuntimeConfig\.resolve/);
  assert.match(app, /p\.new\?\.conversation_id!==id\|\|state\.active\?\.id!==id/);
  assert.match(app, /diagnosticsController\.recordRealtimeReceived\(p\.new\?\.conversation_id\|\|null\)/);
  assert.match(app, /diagnosticsController\.recordRealtimeApplied\([^;]*,id,'INSERT'\)/);
});

test('full browser E2E requires local-only endpoints and two synthetic authenticated users', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  for (const token of [
    'api.port !== expectedApiPort',
    "api.protocol !== 'http:'",
    "'127.0.0.1'",
    "'localhost'",
    "'::1'",
    'LOCAL_SYNTHETIC_AUTH_PASSWORD',
    'LOCAL_SYNTHETIC_AUTH_USERS_JSON',
    '/auth/v1/token?grant_type=password',
    '/rest/v1/rpc/get_or_create_direct_conversation',
    "page.locator('#authSubmit').click()",
    "page.locator('#messageInput').fill(message)",
    "page.locator('#sendBtn').click()",
    "textContent?.trim() === 'متصل'",
    "      null,",
    "      { timeout: 30000 }",
    "status, 'SUBSCRIBED'",
    "lastEvent, 'INSERT'",
    'REALTIME_PUBLICATION_CHAT_MESSAGES=true',
    'pg_publication_tables',
    '__BIZMIND_E2E_REALTIME_OBSERVER__',
    'lastRealtimeConversationId',
    'lastRealtimeReceivedConversationId',
    'appReceivedConversation',
    'application channel itself must receive the foreign conversation INSERT',
    'receivedMessage.count(), 1',
    'BROWSER_E2E_PAGINATED_HISTORY_RECOVERY=PASSED',
    'BROWSER_E2E_ORIGINAL_MESSAGE_DURABILITY=PASSED',
    'originalPersistedRows.length, 1',
    'reloadedLatestMessage.count(), 1',
    "['direct_a', 'direct_b']",
    'prove cross-conversation event isolation',
    'Realtime Isolation E2E',
    'randomUUID()',
    'provisionSecondConversation',
    'public.conversation_members',
    'BROWSER_E2E_STEP=prove cross-conversation event isolation for a user in two conversations',
    'Foreign conversation isolation',
    'foreignMessageVisible',
    'unfiltered authenticated Realtime diagnostic observer',
    "observer?.event?.conversationId, conversation",
    'BROWSER_E2E_CROSS_SESSION_DELIVERY=PASSED',
    'BROWSER_E2E_MESSAGE_PERSISTENCE=PASSED',
    'BROWSER_E2E_PRODUCTION_REQUESTS=0',
    'BROWSER_E2E_CLOUD_SUPABASE_REQUESTS=0',
    "serviceWorkers: 'block'",
    'context.routeWebSocket',
    'cloudSupabaseRequests'
  ]) assert.ok(runner.includes(token), 'missing browser E2E requirement: ' + token);
  assert.match(runner, /Refusing non-local E2E API target/);
  assert.match(runner, /productionRequests/);
  assert.match(runner, /pageErrors/);
  assert.doesNotMatch(runner, /SUPABASE_SERVICE_ROLE_KEY/);
});

test('two-user group settings acceptance covers owner UI, member Realtime and RLS denial', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  for (const token of [
    'provision a two-user group with an owner and ordinary member',
    "VALUES (:'conversation_id'::uuid, 'group',",
    ":'owner_id'::uuid, 'owner'",
    ":'member_id'::uuid, 'member'",
    'public.conversation_group_settings',
    'SELECT count(*) FROM public.conversation_group_settings',
    "provisionGroupSettings.stdout.trim(), '1'",
    'owner enables admin-only group messaging through the real UI',
    'ordinary member receives group settings over authenticated Realtime',
    'BROWSER_E2E_GROUP_SETTINGS_REALTIME=PASSED',
    'BROWSER_E2E_GROUP_MEMBER_COMPOSER_LOCK=PASSED',
    'ordinary member attempts a direct unauthorized settings update',
    "method: 'PATCH'",
    "Authorization: 'Bearer ' + tokenB",
    'RLS must reject or affect zero rows',
    'BROWSER_E2E_GROUP_SETTINGS_RLS_DENIAL=PASSED',
    'ownerVerifiedSettings[0].updated_by, users.direct_a'
  ]) assert.ok(runner.includes(token), 'missing group settings acceptance assertion: ' + token);
  assert.match(runner, /async function openGroupChat\(page, conversationId, title\)\s*\{[\s\S]*?page\.locator\('#groupsTab'\)[\s\S]*?await groupsTab\.click\(\)/,
    'The group acceptance test must navigate to the dedicated Groups section before locating a group.');
  assert.match(runner, /await page\.waitForFunction\([\s\S]*?eval\('state\.groupSettings'\) !== null[\s\S]*?!document\.querySelector\('#messageInput'\)\.disabled/,
    'The group acceptance test must wait for persisted settings and composer readiness before asserting send permissions.');
  assert.match(runner, /accountA\.page\.locator\('#chatHeaderMenuBtn'\)\.click\(\);\s*await accountA\.page\.locator\('#groupInfoBtn'\)\.click\(\)/,
    'The owner must open the conversation actions menu before selecting group information.');
  assert.match(runner, /accountB\.page\.locator\('#chatHeaderMenuBtn'\)\.click\(\);\s*await accountB\.page\.locator\('#groupInfoBtn'\)\.click\(\)/,
    'The member must open the conversation actions menu before selecting group information.');
  assert.match(runner, /async function openDirectChat\(page, otherName\)\s*\{[\s\S]*?page\.locator\('#chatsTab'\)[\s\S]*?await chatsTab\.click\(\)/,
    'The group acceptance test must return to the Chats section before locating a direct conversation.');
  assert.match(runner, /async function openDirectChat\(page, otherName\)\s*\{[\s\S]*?page\.locator\('#groupManagementModal\.open'\)[\s\S]*?page\.locator\('#groupManagementClose'\)\.click\(\)[\s\S]*?page\.locator\('#groupManagementModal'\)\.waitFor\(\{\s*state:\s*'hidden'/,
    'The browser test must close and await the group-management dialog before navigating to Chats.');
  assert.doesNotMatch(runner, /INSERT INTO public\.conversation_group_settings/i,
    'The conversation creation trigger owns default group settings row creation.');
  assert.doesNotMatch(runner, /THEN 1 ELSE 1\/0 END/i,
    'Avoid planner-foldable division-by-zero expressions in fixture assertions.');
  assert.match(runner, /openGroupChat\(accountA\.page, groupSettingsConversation, groupSettingsTitle\)/);
  assert.match(runner, /openGroupChat\(accountB\.page, groupSettingsConversation, groupSettingsTitle\)/);
});

test('real browser E2E validates the desktop three-pane shell and mobile bottom navigation', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  for (const token of [
    'assertApplicationShellLayout',
    'BROWSER_E2E_APPLICATION_SHELL_DESKTOP=PASSED',
    'BROWSER_E2E_APPLICATION_SHELL_MOBILE=PASSED',
    "viewport: { width: 390, height: 844 }",
    "railDirection, 'column'",
    "railDirection, 'row'",
    'headerVisible',
    'navigationControlsInsideRail',
    'accountControlsInsideHeader',
    'identity header height must be 78px',
    'identity header height must be 70px',
    'listDoesNotOwnNavigation',
    'rail.width - 76',
    'sidebar.width - 340',
    'chatPaddingBottom >= 64'
  ]) assert.ok(runner.includes(token), 'missing Application Shell browser assertion: ' + token);
});

test('backup restore browser E2E performs real local export, delete, restore, isolation and idempotency', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  const harness = await read('tests/staging/local-supabase/backup-restore-browser-e2e.mjs');
  assert.match(runner, /runBackupRestoreBrowserE2E/);
  assert.match(runner, /BROWSER_E2E_STEP=exercise encrypted backup and real restore/);
  for (const token of [
    'BACKUP_RESTORE_ENCRYPTED_EXPORT=PASSED',
    'BACKUP_RESTORE_DATA_RECOVERY=PASSED',
    'BACKUP_RESTORE_IDEMPOTENCY=PASSED',
    'BACKUP_RESTORE_CROSS_ACCOUNT_ISOLATION=PASSED',
    'BACKUP_RESTORE_TAMPER_REJECTION=PASSED',
    'BACKUP_RESTORE_ATOMIC_ROLLBACK=PASSED',
    'BACKUP_RESTORE_ATTACHMENT_INTEGRITY=PASSED',
    'BACKUP_RESTORE_AVATAR_INTEGRITY=PASSED',
    'BACKUP_RESTORE_STORAGE_COMPENSATION=PASSED',
    'BACKUP_RESTORE_RESULT=PASSED'
  ]) assert.ok(harness.includes(token), 'missing backup/restore runtime assertion: ' + token);
  for (const token of [
    "waitForEvent('download',",
    'exportFailurePromise',
    'Application backup export failed:',
    'Promise.race',
    'backupCreateBtn',
    'backupValidateFile',
    'backupRestoreApply',
    'user_classification_rules',
    'delete().eq(\'id\', ruleId)',
    'originalA.id',
    'preserve unrelated existing rows',
    'repeat restore',
    'tampered encrypted payload',
    'tamperedEnvelope.ciphertext',
    'writeFile(tamperedPath',
    'chat_lists',
    'chat_list_items',
    'seedList',
    'seedAttachment',
    'seedAvatar',
    'assertAvatarRestored',
    'assertAttachmentRestored',
    'backup_restore_atomic',
    'invalid-restore-state',
    'chat-media',
    'delete_message_secure',
    'p_message_id',
    'readListItems',
    'dependent list item',
    'originalList.list.id',
    'مرتبطة بحساب آخر',
    'account B unchanged',
    'mkdtemp',
    'rm(tempDir'
  ]) assert.ok(harness.includes(token), 'missing real restore test step: ' + token);
  assert.doesNotMatch(harness, /SERVICE_ROLE_KEY|SUPABASE_ACCESS_TOKEN|SUPABASE_PROJECT_ID/);
});

test('message-send chaos E2E injects pre-commit, ambiguous-commit and storage failures', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  const harness = await read('tests/staging/local-supabase/message-send-chaos-browser-e2e.mjs');
  assert.match(runner, /runMessageSendChaosE2E/);
  assert.match(runner, /BROWSER_E2E_STEP=inject message send, ambiguous commit and storage upload failures/);
  for (const token of [
    'MESSAGE_SEND_PRECOMMIT_FAILURE_RETRY=PASSED',
    'MESSAGE_SEND_AMBIGUOUS_COMMIT_NO_DUPLICATE=PASSED',
    'MESSAGE_ATTACHMENT_UPLOAD_FAILURE_RETRY=PASSED',
    'Injected pre-commit network failure',
    'Injected response loss after database commit',
    'Injected storage outage',
    'pendingId',
    'stable idempotency key',
    'exactly one message',
    'state.attachment',
    'attachment_path'
  ]) assert.ok(harness.includes(token), 'missing send chaos assertion: ' + token);
  assert.match(harness, /route\.fetch\(\)/);
  assert.match(harness, /page\.route\('\*\*\/storage\/v1\/object\/chat-media\/\*\*'/);
});

test('cloud Supabase HTTP and Realtime destinations are classified for pre-network blocking', () => {
  assert.equal(isCloudSupabaseHost('lvkeohpuucuklagvwpnq.supabase.co'), true);
  assert.equal(isCloudSupabaseHost('another-project.supabase.co'), true);
  assert.equal(isCloudSupabaseHost('another-project.supabase.in'), true);
  assert.equal(isCloudSupabaseHost('supabase.com'), true);
  assert.equal(isCloudSupabaseUrl('https://lvkeohpuucuklagvwpnq.supabase.co/auth/v1'), true);
  assert.equal(isCloudSupabaseUrl('wss://another-project.supabase.co/realtime/v1/websocket'), true);
  assert.equal(isCloudSupabaseUrl('http://127.0.0.1:54321/auth/v1'), false);
  assert.equal(isCloudSupabaseUrl('http://localhost:54321/rest/v1'), false);
  assert.equal(isCloudSupabaseUrl('https://cdn.jsdelivr.net/npm/@supabase/supabase-js'), false);
  assert.equal(isProductionSupabaseUrl('https://lvkeohpuucuklagvwpnq.supabase.co'), true);
  assert.equal(isProductionSupabaseUrl('https://another-project.supabase.co'), false);
});

test('readiness workflow is local-only, secret-free and runs on main pull requests', async () => {
  const workflow = await read('.github/workflows/staging-e2e-readiness.yml');
  assert.match(workflow, /pull_request:[\s\S]*branches:\s*\n\s*- main/);
  assert.match(workflow, /local-supabase\/\*\.test\.mjs/);
  assert.match(workflow, /contents:\s*read/);
  assert.doesNotMatch(workflow, /secrets\./);
  assert.doesNotMatch(workflow, /SUPABASE_SERVICE_ROLE_KEY|STAGING_SUPABASE_URL/);
});

test('disposable replay invokes browser E2E before destroying local Supabase', async () => {
  const replay = await read('tests/staging/local-supabase/local-supabase-replay-runtime.mjs');
  assert.ok(replay.includes("local-browser-e2e.mjs"));
  assert.ok(replay.indexOf("local-browser-e2e.mjs") > replay.indexOf("message-auto-cleanup-storage-runtime.mjs"));
  assert.ok(replay.indexOf("local-browser-e2e.mjs") < replay.indexOf("phase7-250-user-load.mjs"));
  assert.ok(replay.indexOf("phase7-250-user-load.mjs") < replay.indexOf("const patchManifest"));
  assert.match(replay, /LOCAL_PHASE7_BOOTSTRAP_ADMIN_ID: syntheticAuthIds\.direct_a/);
  assert.match(replay, /LOCAL_SUPABASE_SERVICE_ROLE_KEY: process\.env\.LOCAL_SUPABASE_SERVICE_ROLE_KEY/);
  const workflow = await read('.github/workflows/disposable-local-supabase-runtime.yml');
  assert.match(workflow, /playwright@1\.56\.1/);
  assert.match(workflow, /playwright install chromium/);
});


test('phase 3 browser chaos covers concurrent delivery, persistence, reload recovery and bounded timeline', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  const harness = await read('tests/staging/local-supabase/concurrency-recovery-chaos-browser-e2e.mjs');
  assert.match(runner, /runConcurrencyRecoveryChaosE2E/);
  assert.match(runner, /BROWSER_E2E_STEP=run phase 3 concurrency and reload recovery stress suite/);
  for (const token of [
    'Array.from({ length: 40 }',
    'Promise.all(messages.map',
    'MESSAGE_CONCURRENCY_40_UNIQUE=PASSED',
    'MESSAGE_CONCURRENCY_PERSISTENCE=PASSED',
    'MESSAGE_CONCURRENCY_RELOAD_RECOVERY=PASSED',
    'MESSAGE_TIMELINE_BOUNDED_DOM=PASSED',
    'new Set(nodes.map(node => node.dataset.messageId)',
    'renderedMessageNodes <= 100'
  ]) assert.ok(harness.includes(token), 'missing phase 3 stress assertion: ' + token);
});


test('phase 4 browser process restart restores auth, realtime and persisted concurrent history', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  const harness = await read('tests/staging/local-supabase/browser-restart-recovery-chaos-e2e.mjs');
  assert.match(runner, /runBrowserRestartRecoveryE2E/);
  assert.match(runner, /browser\.close\(\)/);
  assert.match(runner, /storageState\(\)/);
  assert.match(runner, /storageState: accountBStorageState/);
  for (const token of [
    'BROWSER_PROCESS_RESTART_SESSION_RECOVERY=PASSED',
    'BROWSER_PROCESS_RESTART_REALTIME_RESUBSCRIBE=PASSED',
    'BROWSER_PROCESS_RESTART_MESSAGE_PERSISTENCE=PASSED',
    'BROWSER_PROCESS_RESTART_LATEST_WINDOW_RENDER=PASSED',
    'realtimeStatus',
    'persistedCount, 40',
    'latestWindowCount, 50',
    'latestWindowRenderedCount, 50',
    'newest 50 rows'
  ]) assert.ok(harness.includes(token), 'missing phase 4 restart recovery assertion: ' + token);
});


test('phase 5 Realtime network partitions recover messages without duplicate channels or delivery', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  const harness = await read('tests/staging/local-supabase/realtime-network-partition-chaos-e2e.mjs');
  assert.match(runner, /runRealtimeNetworkPartitionChaosE2E/);
  assert.match(runner, /BROWSER_E2E_STEP=reattach Realtime diagnostic observers after phase 3 page reload/);
  const phase3Index = runner.indexOf('BROWSER_E2E_STEP=run phase 3 concurrency and reload recovery stress suite');
  const reattachIndex = runner.indexOf('BROWSER_E2E_STEP=reattach Realtime diagnostic observers after phase 3 page reload');
  const phase5Index = runner.indexOf('BROWSER_E2E_STEP=run phase 5 Realtime network partition and reconnect recovery chaos suite');
  assert.ok(phase3Index >= 0 && phase3Index < reattachIndex && reattachIndex < phase5Index,
    'Realtime diagnostic observers must be reattached after phase 3 reload and before phase 5 starts.');
  assert.match(runner, /__BIZMIND_E2E_REALTIME_CHANNEL__ = client\.channel\('e2e-observer-'/);
  assert.match(runner, /__BIZMIND_E2E_FILTERED_CHANNEL__ = client\.channel\('e2e-filtered-observer-'/);
  for (const token of [
    'setOffline(true)',
    'setOffline(false)',
    'REALTIME_NETWORK_PARTITION_DETECTION=PASSED',
    'REALTIME_NETWORK_RECONNECT=PASSED',
    'REALTIME_MESSAGE_GAP_RECOVERY=PASSED',
    'REALTIME_NO_DUPLICATE_DELIVERY=PASSED',
    'REALTIME_SUBSCRIPTION_COUNT_STABLE=PASSED',
    'observerEventCount, 1',
    'client.getChannels()',
    'persisted.length, 1'
  ]) assert.ok(harness.includes(token), 'missing phase 5 resilience assertion: ' + token);
});


test('phase 6 performs a one-thousand-message browser soak with post-GC heap and Realtime leak guards', async () => {
  const runner = await read('tests/staging/local-supabase/local-browser-e2e.mjs');
  const harness = await read('tests/staging/local-supabase/soak-memory-leak-browser-e2e.mjs');
  assert.match(runner, /runSoakMemoryLeakBrowserE2E/);
  assert.match(runner, /BROWSER_E2E_STEP=run phase 6 one-thousand-message soak and heap leak detection/);
  assert.match(runner, /args: \['--js-flags=--expose-gc'\]/);
  const phase5Index = runner.indexOf('BROWSER_E2E_STEP=run phase 5 Realtime network partition and reconnect recovery chaos suite');
  const phase6Index = runner.indexOf('BROWSER_E2E_STEP=run phase 6 one-thousand-message soak and heap leak detection');
  const restartIndex = runner.indexOf('BROWSER_E2E_STEP=verify session and message recovery after a full browser process restart');
  assert.ok(phase5Index >= 0 && phase5Index < phase6Index && phase6Index < restartIndex,
    'Phase 6 must run after network recovery and before browser process restart verification.');
  for (const token of [
    'batches = 10',
    'messagesPerBatch = 100',
    'JSHeapUsedSize',
    'Performance.getMetrics',
    'window.gc?.()',
    'SOAK_MESSAGE_VOLUME=',
    'SOAK_POST_GC_HEAP_GROWTH_BYTES=',
    'SOAK_POST_GC_HEAP_BUDGET_BYTES=',
    'SOAK_REALTIME_SUBSCRIPTION_STABILITY=PASSED',
    'client.getChannels()',
    'new Set(finalState.renderedIds).size',
    '192 * 1024 * 1024',
    'apiCall(\'/rest/v1/chat_messages\'',
    'sender_id: senderId',
    'conversation_id: conversationId'
  ]) assert.ok(harness.includes(token), 'missing phase 6 soak assertion: ' + token);
  assert.doesNotMatch(harness, /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_ACCESS_TOKEN|SUPABASE_PROJECT_ID/);
});


test('phase 8 separates database persistence from Realtime fan-out and captures disposable service diagnostics', async () => {
  const runner = await read('tests/staging/local-supabase/phase7-250-user-load.mjs');
  const workflow = await read('.github/workflows/disposable-local-supabase-runtime.yml');
  assert.match(runner, /from '@supabase\/supabase-js'/, 'Phase 7 load harness requires the Supabase JS client.');
  assert.match(workflow, /npm install --no-save --no-package-lock playwright@1\.56\.1 @supabase\/supabase-js@2\.49\.1/, 'Disposable runtime must install the exact Supabase JS SDK version required by the Phase 7 harness.');
  const writes = runner.indexOf("console.log('PHASE7_WRITE_TRANSPORT_RETRIES='");
  const persistence = runner.indexOf("console.log('PHASE7_STAGE=independent-database-persistence-audit')");
  const fanout = runner.indexOf("console.log('PHASE7_STAGE=verify-200-way-realtime-fanout')");
  const rls = runner.indexOf("console.log('PHASE7_STAGE=verify-persisted-message-integrity-and-member-rls')");
  assert.ok(writes >= 0 && writes < persistence && persistence < fanout && fanout < rls,
    'Database persistence must be independently audited after writes and before Realtime fan-out and member-RLS checks.');
  for (const token of [
    'PHASE7_DB_PERSISTED_ROWS=',
    'PHASE7_DB_UNIQUE_IDS=',
    'PHASE7_DB_MISSING_IDS=',
    'PHASE7_DB_UNEXPECTED_IDS=',
    'PHASE7_DB_PERSISTENCE_1000=PASSED',
    'async function auditPersistence(stage)',
    'PHASE7_DB_AUDIT_WAVE_',
    'const MAX_WRITE_ATTEMPTS = 5;',
    'const exponentialDelay = Math.min(4000, 250 * (2 ** (attempt - 1)));',
    'subscriptionStatusEvents',
    'PHASE7_REALTIME_STATUS_SUMMARY=',
    'PHASE7_REALTIME_LISTENER_DIAGNOSTICS=',
    'firstEventAt:',
    'lastEventAt:',
    "{ token: SERVICE_KEY, apiKey: SERVICE_KEY }"
  ]) assert.ok(runner.includes(token), 'missing independent persistence diagnostic: ' + token);
  const replay = await read('tests/staging/local-supabase/local-supabase-replay-runtime.mjs');
  const browserE2E = replay.indexOf("'browser-auth-chat-realtime-e2e'");
  const localLimit = replay.indexOf('configureDisposableRealtimeCapacity();');
  const phase7Run = replay.indexOf("'phase7-250-user-realtime-load-and-persistence-audit'");
  assert.ok(browserE2E >= 0 && browserE2E < localLimit && localLimit < phase7Run,
    'The elevated event budget must be applied only after browser chaos and immediately before Phase 7 fan-out.');
  for (const token of [
    "SET ROLE supabase_admin",
    "UPDATE _realtime.tenants",
    "max_events_per_second = 5000",
    "WHERE external_id = 'realtime-dev'",
    "docker", "supabase_realtime_", "PHASE8_DISPOSABLE_REALTIME_TENANT_LIMIT=5000",
    "PHASE8_DISPOSABLE_REALTIME_CACHE_RESET=PASSED"
  ]) assert.ok(replay.includes(token), 'missing disposable Realtime capacity guard: ' + token);
  const capture = workflow.indexOf('name: Capture sanitized disposable Realtime diagnostics');
  const stop = workflow.indexOf('name: Stop and destroy the disposable Supabase stack');
  assert.ok(capture >= 0 && stop > capture, 'Realtime diagnostics must be captured before the disposable stack is destroyed.');
  const captureBlock = workflow.slice(capture, stop);
  assert.match(captureBlock, /if: always\(\)/);
  for (const token of [
    'supabase --version',
    'supabase status',
    'docker inspect',
    'PHASE8_CONTAINER_STATE_BEGIN',
    'PHASE8_REALTIME_LIMIT_ENV_BEGIN',
    'TENANT_MAX_EVENTS_PER_SECOND',
    'docker logs --tail 250',
    'PHASE8_CONTAINER_STATE_BEGIN',
    'PHASE8_CONTAINER_LOGS_BEGIN',
    'docker ps -a --filter'
  ]) assert.ok(captureBlock.includes(token), 'missing Realtime diagnostic capture: ' + token);
  assert.doesNotMatch(captureBlock, /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_ACCESS_TOKEN|LOCAL_SUPABASE_SERVICE_ROLE_KEY/);
});
