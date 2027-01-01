import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { buildObjectInventory } from './build-database-object-inventory.mjs';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const dagPath = path.join(root, 'tests/staging/local-supabase/reviewed-dependency-dag.json');

test('reviewed dependency graph references existing source files and known nodes', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const inventory = await buildObjectInventory();
  assert.equal(dag.status, 'BLOCKED');
  assert.equal(dag.executionAuthorized, false);
  assert.equal(dag.safety.sqlExecutionEnabled, false);
  const ids = new Set([...dag.platformNodes, ...dag.nodes].map(node => node.id));
  for (const node of dag.nodes) {
    for (const dependency of node.requires ?? []) {
      if (dependency.startsWith('UNRESOLVED:')) continue;
      assert.ok(dag.explicitEdges.some(edge => edge[0] === dependency && edge[1] === node.id), 'missing direct dependency edge: ' + dependency + ' -> ' + node.id);
    }
  }
  for (const group of inventory.duplicateGroups) {
    assert.ok(dag.duplicateProvenance.some(item => item.sha256 === group.sha256 && group.paths.includes(item.canonicalTestSource) && group.paths.includes(item.duplicate)), 'duplicate provenance mismatch: ' + group.paths.join(' / '));
  }
  for (const edge of dag.explicitEdges) {
    assert.equal(ids.has(edge[0]), true, 'unknown dependency source: ' + edge[0]);
    assert.equal(ids.has(edge[1]), true, 'unknown dependency target: ' + edge[1]);
  }
  for (const node of dag.nodes) {
    for (const source of node.source ?? []) {
      await access(path.join(root, source));
    }
    for (const dependency of node.requires ?? []) {
      if (dependency.startsWith('UNRESOLVED:')) continue;
      assert.equal(ids.has(dependency), true, 'unknown required node: ' + dependency);
    }
  }
});

test('professional message controls run after public-channel schema and reaction index prerequisites', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const pins = dag.nodes.find(node => node.id === 'chat.pins');
  assert.ok(pins.requires.includes('chat.channels-public'));
  assert.ok(pins.requires.includes('chat.reactions'));
  assert.ok(dag.explicitEdges.some(([from, to]) => from === 'chat.channels-public' && to === 'chat.pins'));
  assert.ok(dag.explicitEdges.some(([from, to]) => from === 'chat.reactions' && to === 'chat.pins'));
});

test('reviewed dependency graph is acyclic and preserves the direct-RPC runtime blocker', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const nodes = [...dag.platformNodes, ...dag.nodes].map(node => node.id);
  const indegree = new Map(nodes.map(id => [id, 0]));
  const outgoing = new Map(nodes.map(id => [id, []]));
  for (const [from, to] of dag.explicitEdges) {
    outgoing.get(from).push(to);
    indegree.set(to, indegree.get(to) + 1);
  }
  const queue = nodes.filter(id => indegree.get(id) === 0);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift(); visited++;
    for (const next of outgoing.get(id)) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  assert.equal(visited, nodes.length, 'dependency graph contains a cycle');
  assert.ok(dag.blockers.some(item => item.id === 'DAG-002' && item.severity === 'RESOLVED_FOR_LOCAL_REPLAY'));
  assert.ok(dag.blockers.some(item => item.id === 'DAG-014' && item.severity === 'PRODUCTION_DEPLOYMENT_PENDING' && item.status === 'LOCAL_RUNTIME_PASSED_FORWARD_MIGRATION_NOT_APPLIED_TO_PRODUCTION'));
  assert.ok(dag.blockers.some(item => item.id === 'DAG-015' && item.severity === 'PRODUCTION_DEPLOYMENT_PENDING' && item.status === 'LOCAL_RUNTIME_PASSED_FORWARD_MIGRATION_NOT_APPLIED_TO_PRODUCTION'));
  for (const id of ['DAG-014', 'DAG-015']) {
    const blocker = dag.blockers.find(item => item.id === id);
    assert.ok(blocker.evidence?.includes('tests/staging/local-supabase/fixtures/direct-conversation-eligibility-runtime.test.sql'));
    assert.ok(blocker.evidence?.includes('tests/staging/local-supabase/direct-conversation-concurrency.mjs'));
  }
  assert.ok(dag.nodes.some(node => node.id === 'chat.direct-conversation-rpc' && node.provides.includes('app_private.get_or_create_direct_conversation_impl(uuid)') && node.blockedBy.includes('DAG-015')));
  assert.ok(dag.nodes.some(node => node.id === 'chat.hardening' && node.requires.includes('chat.direct-conversation-rpc') && node.blockedBy.includes('DAG-014') && node.blockedBy.includes('DAG-015')));
});

test('test-only fixtures are present and canonical SQL remains outside the fixture tree', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const patchManifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/synthetic-fixture-patches.json'), 'utf8'));
  const requiredFixtures = [
    'legacy-messages-compat.sql',
    '20261107152733_fix_official_membership_invite_duplicate_validation.sql',
    'synthetic-auth-admin-before-membership.sql',
    'synthetic-admin-profile-after-membership.sql',
    'assert-synthetic-admin-active.sql',
    'chat-media-upload-path-hardening.sql',
    'direct-conversation-rpc.sql',
    'direct-conversation-rpc-eligibility-guard.sql',
    'synthetic-direct-chat-auth-before-membership.sql',
    'synthetic-direct-chat-profiles-after-membership.sql',
    'direct-conversation-eligibility-runtime.test.sql',
    'forward-direct-conversation-eligibility.assert.sql',
    'forward-hardening-postconditions.assert.sql',
    'local-platform-prerequisites.assert.sql',
    'local-platform-postconditions.assert.sql',
    'message-auto-cleanup.assert.sql'
  ];
  for (const name of requiredFixtures) await access(path.join(root, 'tests/staging/local-supabase/fixtures', name));
  for (const fixture of patchManifest.fixtures) await access(path.join(root, fixture.path));
  assert.equal(patchManifest.fixtures[0].path, 'tests/staging/local-supabase/fixtures/local-platform-prerequisites.assert.sql');
  assert.ok(patchManifest.fixtures.findIndex(item => item.path === 'tests/staging/local-supabase/fixtures/local-platform-postconditions.assert.sql') > patchManifest.fixtures.findIndex(item => item.path === 'tests/staging/local-supabase/fixtures/direct-conversation-eligibility-runtime.test.sql'));
  assert.ok(dag.nodes.find(node => node.id === 'legacy.messages').testSource.some(source => source.startsWith('tests/staging/local-supabase/fixtures/')));
  assert.ok(dag.nodes.find(node => node.id === 'membership.syntax-fix').testSource.includes('supabase/migrations/20261107152733_fix_official_membership_invite_duplicate_validation.sql'));
  assert.equal(dag.nodes.find(node => node.id === 'team.admin').source.length, 0);
  assert.ok(dag.nodes.find(node => node.id === 'test-fixture.admin-seed').testSource.includes('tests/staging/local-supabase/fixtures/seed-synthetic-team-admin.sql'));
  assert.ok(dag.nodes.find(node => node.id === 'test-fixture.direct-chat-auth-seed').source.some(source => source.includes('synthetic-direct-chat-auth-before-membership.sql')));
  assert.ok(dag.nodes.find(node => node.id === 'test-fixture.direct-chat-profiles').source.some(source => source.includes('synthetic-direct-chat-profiles-after-membership.sql')));
  assert.ok(dag.nodes.find(node => node.id === 'test-fixture.direct-chat-runtime').source.some(source => source.includes('direct-conversation-eligibility-runtime.test.sql')));
  assert.ok(dag.nodes.find(node => node.id === 'test-fixture.direct-chat-concurrency').source.some(source => source.includes('direct-conversation-concurrency.mjs')));
  assert.ok(dag.nodes.find(node => node.id === 'membership.official').testSource.some(source => source.includes('20261107152550_official_forever_membership_numbers_manual_verification.sql')));
  const mediaPolicy = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/chat-media-upload-path-hardening.sql'), 'utf8');
  assert.match(mediaPolicy, /storage\.foldername\(name\)\)\[2\]\s*=\s*\(select auth\.uid\(\)\)/i);
  assert.equal(patchManifest.execution.enabled, false);
  assert.equal(patchManifest.execution.productionAllowed, false);
  assert.equal(patchManifest.execution.cloudAllowed, false);
});
test('all pre-membership policy sources are ordered before the dynamic membership rewrite', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const inventory = await buildObjectInventory();
  const duplicatePaths = new Set(dag.duplicateProvenance.map(item => item.duplicate));
  const nodesBySource = new Map();
  for (const node of dag.nodes) for (const source of node.source ?? []) nodesBySource.set(source, node.id);
  const edges = new Map(dag.nodes.map(node => [node.id, []]));
  for (const [from, to] of dag.explicitEdges) if (edges.has(from)) edges.get(from).push(to);
  function reaches(start, target, seen = new Set()) {
    if (start === target) return true;
    if (seen.has(start)) return false;
    seen.add(start);
    return (edges.get(start) ?? []).some(next => reaches(next, target, seen));
  }
  const preMembershipPolicyFiles = inventory.files.filter(file =>
    file.policyDetails.length > 0 && file.sourceTimestamp && Number(file.sourceTimestamp) <= 20261107144109
  );
  for (const file of preMembershipPolicyFiles) {
    if (duplicatePaths.has(file.path)) continue;
    const nodeId = nodesBySource.get(file.path);
    assert.ok(nodeId, 'policy source missing from DAG: ' + file.path);
    assert.ok(reaches(nodeId, 'membership.base'), 'policy source is not ordered before membership rewrite: ' + file.path);
  }
});


test('every repository SQL source is mapped once or explicitly excluded as an identical duplicate', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const inventory = await buildObjectInventory();
  const mapped = new Set(dag.nodes.flatMap(node => node.source ?? []));
  const duplicateCopies = new Set(dag.duplicateProvenance.map(item => item.duplicate));
  for (const file of inventory.files) {
    assert.ok(mapped.has(file.path) || duplicateCopies.has(file.path), 'unmapped SQL source: ' + file.path);
  }
  for (const item of dag.duplicateProvenance) {
    assert.ok(mapped.has(item.canonicalTestSource), 'canonical duplicate source is not selected: ' + item.canonicalTestSource);
    assert.equal(mapped.has(item.duplicate), false, 'duplicate source must not be replayed: ' + item.duplicate);
  }
});


test('replay manifest is design-only, topologically aligned, and fail-closed', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const manifestPath = path.join(root, 'tests/staging/local-supabase/replay-manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.mode, 'DESIGN_ONLY');
  assert.equal(manifest.status, 'BLOCKED');
  assert.equal(manifest.execution.enabled, false);
  assert.deepEqual(manifest.execution.files, []);
  assert.equal(manifest.execution.sqlExecuted, false);
  assert.equal(manifest.execution.cloudAllowed, false);
  assert.equal(manifest.execution.productionAllowed, false);
  assert.equal(manifest.sourceCoverage.testOnlySqlFixtures, manifest.sourceCoverage.testOnlySqlFixturePaths.length);
  assert.equal(new Set(manifest.sourceCoverage.testOnlySqlFixturePaths).size, manifest.sourceCoverage.testOnlySqlFixturePaths.length);
  for (const fixture of manifest.sourceCoverage.testOnlySqlFixturePaths) {
    assert.ok(fixture.startsWith('tests/staging/local-supabase/fixtures/'));
    assert.ok(fixture.endsWith('.sql'));
    await access(path.join(root, fixture));
  }
  assert.equal(manifest.sourceCoverage.testOnlySqlFixtures, 31);
  for (const fixture of [
    'tests/staging/local-supabase/fixtures/direct-conversation-rpc-eligibility-guard.sql',
    'tests/staging/local-supabase/fixtures/direct-conversation-eligibility-runtime.test.sql',
    'tests/staging/local-supabase/fixtures/synthetic-direct-chat-auth-before-membership.sql',
    'tests/staging/local-supabase/fixtures/synthetic-direct-chat-profiles-after-membership.sql',
    'tests/staging/local-supabase/fixtures/message-visibility-pins.runtime.test.sql',
    'tests/staging/local-supabase/fixtures/message-visibility-unlimited-hide.assert.sql',
    'tests/staging/local-supabase/fixtures/message-visibility-unlimited-hide.runtime.test.sql'
  ]) assert.ok(manifest.sourceCoverage.testOnlySqlFixturePaths.includes(fixture), 'SQL fixture missing from replay coverage: ' + fixture);
  assert.equal(manifest.blockers.find(item => item.id === 'DAG-002')?.severity, 'RESOLVED_FOR_LOCAL_REPLAY');
  for (const fixture of [
    'tests/staging/local-supabase/fixtures/local-platform-prerequisites.assert.sql',
    'tests/staging/local-supabase/fixtures/local-platform-postconditions.assert.sql'
  ]) assert.ok(manifest.sourceCoverage.testOnlySqlFixturePaths.includes(fixture));
  for (const id of ['DAG-007', 'DAG-008', 'DAG-010']) {
    assert.ok(dag.blockers.find(item => item.id === id)?.evidence?.some(path => path.includes('local-platform-')));
  }
  for (const id of ['DAG-014', 'DAG-015']) {
    assert.equal(dag.blockers.find(item => item.id === id)?.severity, 'PRODUCTION_DEPLOYMENT_PENDING');
    assert.equal(manifest.blockers.find(item => item.id === id)?.severity, 'PRODUCTION_DEPLOYMENT_PENDING');
  }
  const allNodes = [...dag.platformNodes, ...dag.nodes];
  const ids = allNodes.map(node => node.id);
  const indegree = new Map(ids.map(id => [id, 0]));
  const outgoing = new Map(ids.map(id => [id, []]));
  for (const [from, to] of dag.explicitEdges) { outgoing.get(from).push(to); indegree.set(to, indegree.get(to) + 1); }
  const queue = ids.filter(id => indegree.get(id) === 0);
  const expectedOrder = [];
  while (queue.length) { const id = queue.shift(); expectedOrder.push(id); for (const next of outgoing.get(id)) { indegree.set(next, indegree.get(next) - 1); if (indegree.get(next) === 0) queue.push(next); } }
  assert.equal(expectedOrder.length, ids.length);
  assert.deepEqual(manifest.candidateNodeOrder.map(node => node.nodeId), expectedOrder.filter(id => !id.startsWith('platform.')));
  const duplicateCopies = new Set(dag.duplicateProvenance.map(item => item.duplicate));
  const patchManifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/synthetic-fixture-patches.json'), 'utf8'));
  const patchedCanonicalSources = new Set(patchManifest.patches.map(item => item.sourcePath));
  const selected = manifest.candidateNodeOrder.flatMap(node => node.testSources);
  for (const fixture of manifest.sourceCoverage.testOnlySqlFixturePaths) {
    assert.ok(selected.includes(fixture), 'test-only SQL fixture is not in candidate replay order: ' + fixture);
  }
  const inventory = await buildObjectInventory();
  assert.equal(manifest.sourceCoverage.sqlFiles, inventory.files.length);
  assert.equal(manifest.sourceCoverage.mappedSources, inventory.files.length - duplicateCopies.size);
  assert.equal(manifest.sourceCoverage.mappedSourcesReplacedByFixtures, patchManifest.patches.length);
  assert.equal(patchManifest.patches.length, 2);
  assert.equal(manifest.sourceCoverage.candidateMappedSources, manifest.sourceCoverage.mappedSources - patchManifest.patches.length);
  assert.equal(manifest.sourceCoverage.candidateTestOnlySqlFixtures, manifest.sourceCoverage.testOnlySqlFixtures);
  assert.equal(manifest.sourceCoverage.candidateSqlFiles, manifest.sourceCoverage.candidateMappedSources + manifest.sourceCoverage.candidateTestOnlySqlFixtures);
  assert.equal(new Set(selected.filter(source => source.endsWith('.sql'))).size, manifest.sourceCoverage.candidateSqlFiles);
  for (const source of selected) await access(path.join(root, source));
  for (const file of inventory.files) {
    if (duplicateCopies.has(file.path) || patchedCanonicalSources.has(file.path)) continue;
    assert.ok(selected.includes(file.path), 'candidate replay source missing: ' + file.path);
  }
  for (const duplicate of duplicateCopies) assert.equal(selected.includes(duplicate), false);
  const canonicalSourceCounts = new Map();
  for (const node of dag.nodes) for (const source of node.source ?? []) if (source.startsWith('supabase/migrations/')) canonicalSourceCounts.set(source, (canonicalSourceCounts.get(source) ?? 0) + 1);
  assert.equal(canonicalSourceCounts.size, 85);
  assert.ok([...canonicalSourceCounts.values()].every(count => count === 1));
  assert.ok(manifest.candidateNodeOrder.some(node => node.nodeId === 'chat.hardening' && node.blockedBy.includes('DAG-014')));
  const cleanupClaimFence = dag.nodes.find(node => node.id === 'security.message-cleanup-claim-fencing-forward');
  assert.deepEqual(cleanupClaimFence?.source, ['supabase/migrations/20261201120000_message_cleanup_claim_fencing_and_orphan_path_lock.sql']);
  assert.equal(cleanupClaimFence?.status, 'FORWARD_RECONCILIATION_LOCAL_RUNTIME_PASSED_NOT_APPLIED_TO_PRODUCTION');
  assert.ok(cleanupClaimFence?.requires.includes('chat.auto-cleanup-100h'));
  assert.ok(cleanupClaimFence?.requires.includes('security.message-cleanup-http-timeout-forward'));
  const cleanupClaimFenceIndex = manifest.candidateNodeOrder.findIndex(node => node.nodeId === 'security.message-cleanup-claim-fencing-forward');
  const cleanupRuntimeFixtureIndex = manifest.candidateNodeOrder.findIndex(node => node.nodeId === 'test-fixture.message-auto-cleanup');
  assert.ok(cleanupClaimFenceIndex > manifest.candidateNodeOrder.findIndex(node => node.nodeId === 'security.message-cleanup-http-timeout-forward'));
  assert.ok(cleanupRuntimeFixtureIndex > cleanupClaimFenceIndex);

});


test('direct conversation RPC recovery instructions are read-only', async () => {
  const doc = await readFile(path.join(root, 'docs/RECOVER_DIRECT_CONVERSATION_RPC.md'), 'utf8');
  assert.match(doc, /pg_get_functiondef/);
  assert.match(doc, /get_or_create_direct_conversation_impl/);
  assert.match(doc, /read-only/i);
  assert.doesNotMatch(doc, /^\s*(insert|update|delete|create|alter|drop)\s+/im);
});

test('forward RLS postconditions run after migrations without duplicate SQL selection', async () => {
  const dag = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/reviewed-dependency-dag.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const selectedSql = manifest.candidateNodeOrder.flatMap(node => (node.testSources ?? []).filter(source => source.endsWith('.sql')));
  assert.equal(selectedSql.length, new Set(selectedSql).size);
  const migrationIndex = manifest.candidateNodeOrder.findIndex(node => node.nodeId === 'security.active-membership-rls-forward');
  const assertionIndex = manifest.candidateNodeOrder.findIndex(node => node.nodeId === 'test-fixture.forward-hardening-postconditions');
  assert.ok(migrationIndex >= 0 && assertionIndex > migrationIndex);
  assert.ok(dag.nodes.find(node => node.id === 'test-fixture.forward-hardening-postconditions').requires.includes('security.active-membership-rls-forward'));
});

test('legacy messages compatibility fixture matches the production schema baseline without copying rows', async () => {
  const sql = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/legacy-messages-compat.sql'), 'utf8');
  const lower = sql.toLowerCase();
  for (const expected of [
    'id bigint generated by default as identity primary key',
    'sender text not null',
    'receiver text',
    'content text',
    'image_url text',
    'created_at timestamp with time zone default now()',
    'alter table public.messages enable row level security;',
    'grant all on table public.messages to service_role;',
    'grant select, update, usage on sequence public.messages_id_seq to anon, authenticated, service_role;'
  ]) assert.ok(lower.includes(expected), 'legacy messages fixture missing: ' + expected);
  assert.ok(!lower.includes('insert into public.messages'), 'fixture must never copy production rows');
});
test('forward direct-conversation hardening is followed by runtime and concurrency probes', async () => {
  const runner = await readFile(path.join(root, 'tests/staging/local-supabase/local-supabase-replay-runtime.mjs'), 'utf8');
  assert.match(runner, /security\.direct-conversation-eligibility-forward/);
  assert.match(runner, /post-forward-eligibility-runtime/);
  assert.match(runner, /post-forward-concurrency/);
});

test('forward default-privilege migration leaves Supabase-managed role defaults untouched and fails closed on owned objects', async () => {
  const sql = await readFile(path.join(root, 'supabase/migrations/20261112160002_revoke_unsafe_public_default_privileges.sql'), 'utf8');
  assert.doesNotMatch(sql, /alter default privileges for role supabase_admin/i);
  assert.match(sql, /supabase_admin owns public-schema objects/);
  assert.match(sql, /from pg_proc p[\s\S]*?r\.rolname = 'supabase_admin'/i);
  assert.match(sql, /alter default privileges for role postgres/i);
});

test('local pg_cron runtime probe is loopback-only and cleans up its unique job', async () => {
  const runner = await readFile(path.join(root, 'tests/staging/local-supabase/local-pg-cron-runtime.mjs'), 'utf8');
  for (const fragment of [
    'LOCAL_SUPABASE_DB_URL',
    "url.port !== expectedDbPort", "LOCAL_SUPABASE_EXPECTED_DB_PORT",
    "url.username !== 'postgres'",
    "cron.schedule('",
    'cron.job_run_details',
    "result.startsWith('succeeded|')",
    'cron.unschedule(',
    'SELECT jobid::text FROM cron.job WHERE jobname=',
    'DELETE FROM cron.job_run_details',
    'Date.now() + 90000',
    'PGCONNECT_TIMEOUT',
    'PGOPTIONS'
  ]) assert.ok(runner.includes(fragment), 'missing local pg_cron probe safeguard: ' + fragment);
  assert.match(runner, /Refusing non-local database target/);
  assert.doesNotMatch(runner, /supabase\.co|SUPABASE_SERVICE_ROLE_KEY|service_role key/i);
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const node = dag.nodes.find(item => item.id === 'test-fixture.local-pg-cron-runtime');
  assert.ok(node);
  assert.equal(node.status, 'TEST_ONLY_LOCAL_PG_CRON_EXECUTION_PROBE_PASSED');
  assert.deepEqual(node.blockedBy, []);
  assert.ok(node.requires.includes('test-fixture.local-platform-postflight'));
  assert.ok(dag.blockers.find(item => item.id === 'DAG-008').evidence.includes('tests/staging/local-supabase/local-pg-cron-runtime.mjs'));
  assert.equal(dag.executionAuthorized, false);
});
test('local platform preflight and postflight are read-only, ordered, and fail closed', async () => {
  const [preflight, postflight] = await Promise.all([
    readFile(path.join(root, 'tests/staging/local-supabase/fixtures/local-platform-prerequisites.assert.sql'), 'utf8'),
    readFile(path.join(root, 'tests/staging/local-supabase/fixtures/local-platform-postconditions.assert.sql'), 'utf8')
  ]);
  for (const sql of [preflight, postflight]) {
    assert.match(sql, /TEST ONLY/i);
    assert.doesNotMatch(sql, /^\s*(insert|update|delete|create|alter|drop|truncate|grant|revoke)\b/im);
  }
  assert.match(preflight, /auth\.users/);
  assert.match(preflight, /storage\.objects/);
  assert.match(preflight, /supabase_realtime/);
  assert.match(preflight, /extensions\.digest/);
  assert.match(preflight, /pg_available_extensions WHERE name = 'pg_cron'/);
  assert.match(postflight, /cron\.job/);
  assert.match(postflight, /purge-expired-chat-messages/);
  assert.match(postflight, /scheduler execution still requires a separate runtime check/i);
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const preNode = dag.nodes.find(node => node.id === 'test-fixture.local-platform-preflight');
  const postNode = dag.nodes.find(node => node.id === 'test-fixture.local-platform-postflight');
  assert.ok(preNode && postNode);
  assert.ok(dag.nodes.find(node => node.id === 'core.base').requires.includes(preNode.id));
  assert.ok(postNode.requires.includes('chat.workspaces'));
  assert.ok(postNode.requires.includes('chat.expiry-purge'));
  assert.ok(postNode.requires.includes(preNode.id));
  assert.equal(dag.executionAuthorized, false);
  assert.equal(dag.safety.sqlExecutionEnabled, false);
});


test('least-privilege overlay is a final, locally validated, loopback-only SQL fixture', async () => {
  const overlay = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/rls-least-privilege-overlay.test-only.sql'), 'utf8');
  const assertion = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/rls-least-privilege.assert.sql'), 'utf8');
  assert.match(overlay, /TEST-ONLY/i);
  assert.match(overlay, /app\.test_only_local_replay/i);
  const runner = await readFile(path.join(root, 'tests/staging/local-supabase/local-rls-least-privilege-runtime.mjs'), 'utf8');
  assert.match(runner, /url\.port !== expectedDbPort/);
  assert.ok(runner.includes('LOCAL_SUPABASE_EXPECTED_DB_PORT'));
  assert.match(runner, /refusing non-local database target/i);
  assert.match(overlay, /REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM public, anon/i);
  assert.match(overlay, /ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public/i);
  assert.match(assertion, /relrowsecurity/);
  assert.match(assertion, /is_active_member/);
  assert.match(assertion, /pg_default_acl/);
  const node = JSON.parse(await readFile(dagPath, 'utf8')).nodes.find(item => item.id === 'security.least-privilege-overlay');
  assert.ok(node);
  assert.equal(node.status, 'TEST_ONLY_PRIVILEGE_BASELINE_OVERLAY_RUNTIME_PASSED');
  assert.ok(node.requires.includes('membership.final-format'));
  assert.ok(node.blockedBy.includes('DAG-016'));
  assert.equal(JSON.parse(await readFile(dagPath, 'utf8')).executionAuthorized, false);
});


test('chat composer media allowlists are checked against the archived proposal, not represented as applied production SQL', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const mediaPresentation = await readFile(path.join(root, 'modules/message-media-presentation.js'), 'utf8');
  const migration = await readFile(path.join(root, 'database/archive/unapplied/20261110100000_chat_media_and_reaction_capabilities.sql'), 'utf8');
  const reactionSchema = await readFile(path.join(root, 'supabase/migrations/20261106125643_message_reactions_and_realtime.sql'), 'utf8');
  const reactionModule = await readFile(path.join(root, 'modules/message-reactions.js'), 'utf8');
  for (const mime of [
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]) {
    assert.ok(html.includes(mime), 'chat file picker is missing ' + mime);
    assert.ok(migration.includes(mime), 'Storage allow-list is missing ' + mime);
  }
  const archiveManifest = JSON.parse(await readFile(path.join(root, 'database/archive/manifest.json'), 'utf8'));
  assert.ok(archiveManifest.sqlFiles.some(file => file.path === 'database/archive/unapplied/20261110100000_chat_media_and_reaction_capabilities.sql' && file.classification === 'unapplied-proposal'));
  assert.ok(html.includes('modules/message-reactions.js'));
  assert.ok(html.includes('modules/message-reactions.css'));
  assert.match(reactionModule, /type: "like"/);
  assert.match(reactionModule, /type: "heart"/);
  assert.ok(reactionSchema.includes("'like'"));
  assert.ok(reactionSchema.includes("'heart'"));
  assert.doesNotMatch(reactionModule, /type: "(wow|pray|fire|celebrate)"/);
  for (const mime of [
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv'
  ]) {
    assert.ok(html.includes(mime), 'workspace document picker is missing ' + mime);
    assert.ok(migration.includes(mime), 'conversation-documents allow-list is missing ' + mime);
  }
  assert.ok(mediaPresentation.includes('attachmentType.startsWith("video/")'));
});


test('nineteen forward migrations remain outside the production ledger with explicit runtime status', async () => {
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  assert.equal(registry.productionMigrations.length, 65);
  assert.equal(registry.forwardMigrations.length, 19);
  const expected = new Map([
    ['20261112160000_harden_direct_conversation_eligibility.sql', []],
    ['20261112160001_harden_chat_media_upload_ownership.sql', []],
    ['20261112160002_revoke_unsafe_public_default_privileges.sql', ['DAG-016']],
    ['20261112160003_enforce_active_membership_rls.sql', ['DAG-016']],
    ['20261113060002_fix_conversation_image_extension_validation.sql', []],
    ['20261117130000_message_auto_cleanup_100h_storage.sql', []],
    ['20261119113000_harden_privileged_rpc_active_membership.sql', []],
    ['20261119120000_fix_conversation_avatar_public_channel_read.sql', []],
    ['20261119130000_increase_message_cleanup_http_timeout.sql', []],
    ['20261121120000_enforce_signup_display_name_server_side.sql', []],
    ['20261201120000_message_cleanup_claim_fencing_and_orphan_path_lock.sql', []],
    ['20261202090000_harden_self_chat_creation_under_membership_rls.sql', []],
    ['20261203060000_atomic_personal_backup_restore.sql', []],
    ['20261207090000_profile_status_viewers_secure_tracking.sql', []],
    ['20261207100000_profile_status_audience_privacy.sql', []],
    ['20261212000000_unlimited_per_user_message_hiding.sql', []],
    ['20261219090000_sticker_notification_preview.sql', []],
    ['20270102100000_index_profile_status_views_viewer_id.sql', []],
  ]);
  for (const [name, blockers] of expected) {
    const path = 'supabase/migrations/' + name;
    const node = dag.nodes.find(item => item.source?.includes(path));
    assert.ok(node, 'forward migration missing from DAG: ' + name);
    assert.deepEqual(node.blockedBy, blockers);
    const forward = registry.forwardMigrations.find(item => item.path === path);
    assert.equal(forward?.status, 'FORWARD_RECONCILIATION_NOT_APPLIED');
    if (name.startsWith('20261219090000_')) {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 53203709371);
      assert.equal(forward?.localRuntimeCommit, 'b2d625ea0da2afc895faeca48419d6e7b51845f7');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 112);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name.startsWith('20261119113000_')) {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44492915229);
      assert.equal(forward?.localRuntimeCommit, 'f2b9979075786abd3dbadf6096480c57f38fbeac');
      assert.equal(forward?.productionApplied, false);
    } else if (name.startsWith('20261119130000_')) {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44680577210);
      assert.equal(forward?.localRuntimeCommit, '70ab8157d11e55fa1453a81d1595088f95dd5361');
      assert.equal(forward?.productionApplied, false);
    } else if (name.startsWith('20261119120000_')) {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44679419290);
      assert.equal(forward?.localRuntimeCommit, '10a60154b25a294412e44249402c51d6422378ec');
      assert.equal(forward?.productionApplied, false);
    } else if (name.startsWith('20261113060002_')) {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44054041618);
      assert.equal(forward?.localRuntimeCommit, 'a7f9f89de489f43b5ba4e8f9b548109fe68ed2c7');
    } else if (name.startsWith('20261117130000_')) {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44040777235);
      assert.equal(forward?.localRuntimeCommit, 'ee5d57ebea388beb5280e01c0af518b5a36c1ddd');
    } else if (name === '20261203060000_atomic_personal_backup_restore.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 47042923622);
      assert.equal(forward?.localRuntimeCommit, '5821970fda3cc0c8634ba752d47b8ceaae16bced');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 102);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261202090000_harden_self_chat_creation_under_membership_rls.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 46762876207);
      assert.equal(forward?.localRuntimeCommit, '068f516633abd656b9c5e04cdb9940c454beee89');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 101);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261207090000_profile_status_viewers_secure_tracking.sql' || name === '20261207100000_profile_status_audience_privacy.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PENDING_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261201120000_message_cleanup_claim_fencing_and_orphan_path_lock.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 53203709371);
      assert.equal(forward?.localRuntimeCommit, 'b2d625ea0da2afc895faeca48419d6e7b51845f7');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 112);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261121120000_enforce_signup_display_name_server_side.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44873724263);
      assert.equal(forward?.localRuntimeCommit, 'c87c871f4474a9f2bd99d6ce422c8e36cb6d578f');
      assert.equal(forward?.productionApplied, false);
    } else if (name === '20261219090000_sticker_notification_preview.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 53203709371);
      assert.equal(forward?.localRuntimeCommit, 'b2d625ea0da2afc895faeca48419d6e7b51845f7');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 112);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261212000000_unlimited_per_user_message_hiding.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PENDING_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20270102100000_index_profile_status_views_viewer_id.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 53208678209);
      assert.equal(forward?.localRuntimeCommit, 'ea90d7a6a4ec3fffcf30e40223e4e5eb5ad33791');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 114);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.ok(Number.isInteger(forward?.localRuntimeRunId) && forward.localRuntimeRunId > 0);
    }
  }
  assert.equal(dag.safety.forwardMigrationExecutionAuthorized, false);
});


test('post-forward runtime assertions are ordered after their matching security migrations', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const direct = dag.nodes.find(item => item.id === 'test-fixture.forward-direct-conversation-eligibility');
  const hardening = dag.nodes.find(item => item.id === 'test-fixture.forward-hardening-postconditions');
  assert.ok(direct && hardening);
  assert.ok(direct.requires.includes('security.direct-conversation-eligibility-forward'));
  assert.ok(hardening.requires.includes('security.active-membership-rls-forward'));
  assert.ok(hardening.requires.includes('security.conversation-image-extension-forward'));
  assert.ok(hardening.requires.includes('security.least-privilege-overlay'));
  const signupGuard = dag.nodes.find(node => node.id === 'membership.signup-name-validation-forward');
  const signupAssertions = dag.nodes.find(node => node.id === 'test-fixture.signup-name-guard');
  assert.ok(signupGuard && signupAssertions);
  assert.ok(signupAssertions.requires.includes(signupGuard.id));
  assert.ok(signupAssertions.requires.includes('test-fixture.admin-auth-seed'));
  assert.ok(dag.explicitEdges.some(([from, to]) => from === 'test-fixture.admin-auth-seed' && to === signupAssertions.id));
  assert.ok(dag.nodes.some(node => node.id === 'performance.profile-status-viewer-fk-index' && node.source.includes('supabase/migrations/20270102100000_index_profile_status_views_viewer_id.sql')));
  assert.ok(dag.nodes.some(node => node.id === 'test-fixture.profile-status-viewer-fk-index' && node.source.includes('tests/staging/local-supabase/fixtures/profile-status-viewer-fk-index.assert.sql')));
  assert.ok(dag.nodes.some(node => node.id === 'chat.auto-cleanup-100h' && node.source.includes('supabase/migrations/20261117130000_message_auto_cleanup_100h_storage.sql')));
  assert.ok(dag.nodes.some(node => node.id === 'test-fixture.message-auto-cleanup' && node.source.includes('tests/staging/local-supabase/fixtures/message-auto-cleanup.assert.sql')));
  assert.ok(dag.explicitEdges.some(([from, to]) => from === direct.id && to === 'test-fixture.direct-chat-concurrency'));
  for (const path of [
    'tests/staging/local-supabase/fixtures/forward-direct-conversation-eligibility.assert.sql',
    'tests/staging/local-supabase/fixtures/forward-hardening-postconditions.assert.sql',
    'tests/staging/local-supabase/fixtures/message-auto-cleanup.assert.sql'
  ]) assert.ok(manifest.sourceCoverage.testOnlySqlFixturePaths.includes(path));
  assert.equal(manifest.sourceCoverage.executedTestOnlySqlFixtures, 31);
  assert.equal(manifest.sourceCoverage.executedSqlFiles, 114);
  assert.equal(manifest.sourceCoverage.candidateSqlFiles, 114);
  assert.ok(dag.nodes.some(node => node.id === 'chat.auto-cleanup-100h' && node.source.includes('supabase/migrations/20261117130000_message_auto_cleanup_100h_storage.sql')));
  assert.ok(dag.nodes.some(node => node.id === 'test-fixture.message-auto-cleanup' && node.source.includes('tests/staging/local-supabase/fixtures/message-auto-cleanup.assert.sql')));
  assert.ok(dag.nodes.find(node => node.id === 'chat.auto-cleanup-100h').testSource.includes('tests/staging/local-supabase/message-auto-cleanup-storage-runtime.mjs'));
});


test('conversation image RPC exposes an invoker wrapper and keeps the definer implementation private', async () => {
  const migration = await readFile(path.join(root, 'supabase/migrations/20261113060002_fix_conversation_image_extension_validation.sql'), 'utf8');
  assert.match(migration, /create or replace function app_private\.set_conversation_image_impl\([\s\S]*?security definer[\s\S]*?set search_path = ''/i);
  assert.match(migration, /create or replace function public\.set_conversation_image\([\s\S]*?security invoker[\s\S]*?select app_private\.set_conversation_image_impl/i);
  assert.match(migration, /revoke all on function app_private\.set_conversation_image_impl\(uuid,text\)[\s\S]*?from public, anon, authenticated, service_role/i);
  assert.match(migration, /grant execute on function app_private\.set_conversation_image_impl\(uuid,text\)[\s\S]*?to authenticated/i);
  assert.match(migration, /revoke all on function public\.set_conversation_image\(uuid,text\) from public, anon, service_role/i);
  assert.match(migration, /grant execute on function public\.set_conversation_image\(uuid,text\) to authenticated/i);
  const fixture = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/forward-hardening-postconditions.assert.sql'), 'utf8');
  assert.match(fixture, /v_rpc_is_definer is distinct from false/i);
  assert.match(fixture, /v_impl_is_definer is distinct from true/i);
  assert.match(fixture, /has_function_privilege\('anon','app_private\.set_conversation_image_impl/i);
  assert.match(fixture, /has_function_privilege\('service_role','app_private\.set_conversation_image_impl/i);
  assert.match(fixture, /has_function_privilege\('service_role','public\.set_conversation_image/i);
});

test('direct conversation RPC recovery instructions are read-only', async () => {
  const doc = await readFile(path.join(root, 'docs/RECOVER_DIRECT_CONVERSATION_RPC.md'), 'utf8');
  assert.match(doc, /pg_get_functiondef/);
  assert.match(doc, /get_or_create_direct_conversation_impl/);
  assert.match(doc, /read-only/i);
  assert.doesNotMatch(doc, /^\s*(insert|update|delete|create|alter|drop)\s+/im);
});

test('forward RLS postconditions run after migrations without duplicate SQL selection', async () => {
  const dag = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/reviewed-dependency-dag.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const selectedSql = manifest.candidateNodeOrder.flatMap(node => (node.testSources ?? []).filter(source => source.endsWith('.sql')));
  assert.equal(selectedSql.length, new Set(selectedSql).size);
  const migrationIndex = manifest.candidateNodeOrder.findIndex(node => node.nodeId === 'security.active-membership-rls-forward');
  const assertionIndex = manifest.candidateNodeOrder.findIndex(node => node.nodeId === 'test-fixture.forward-hardening-postconditions');
  assert.ok(migrationIndex >= 0 && assertionIndex > migrationIndex);
  assert.ok(dag.nodes.find(node => node.id === 'test-fixture.forward-hardening-postconditions').requires.includes('security.active-membership-rls-forward'));
});

test('legacy messages compatibility fixture matches the production schema baseline without copying rows', async () => {
  const sql = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/legacy-messages-compat.sql'), 'utf8');
  const lower = sql.toLowerCase();
  for (const expected of [
    'id bigint generated by default as identity primary key',
    'sender text not null',
    'receiver text',
    'content text',
    'image_url text',
    'created_at timestamp with time zone default now()',
    'alter table public.messages enable row level security;',
    'grant all on table public.messages to service_role;',
    'grant select, update, usage on sequence public.messages_id_seq to anon, authenticated, service_role;'
  ]) assert.ok(lower.includes(expected), 'legacy messages fixture missing: ' + expected);
  assert.ok(!lower.includes('insert into public.messages'), 'fixture must never copy production rows');
});
test('forward direct-conversation hardening is followed by runtime and concurrency probes', async () => {
  const runner = await readFile(path.join(root, 'tests/staging/local-supabase/local-supabase-replay-runtime.mjs'), 'utf8');
  assert.match(runner, /security\.direct-conversation-eligibility-forward/);
  assert.match(runner, /post-forward-eligibility-runtime/);
  assert.match(runner, /post-forward-concurrency/);
});

test('forward default-privilege migration leaves Supabase-managed role defaults untouched and fails closed on owned objects', async () => {
  const sql = await readFile(path.join(root, 'supabase/migrations/20261112160002_revoke_unsafe_public_default_privileges.sql'), 'utf8');
  assert.doesNotMatch(sql, /alter default privileges for role supabase_admin/i);
  assert.match(sql, /supabase_admin owns public-schema objects/);
  assert.match(sql, /from pg_proc p[\s\S]*?r\.rolname = 'supabase_admin'/i);
  assert.match(sql, /alter default privileges for role postgres/i);
});

test('local pg_cron runtime probe is loopback-only and cleans up its unique job', async () => {
  const runner = await readFile(path.join(root, 'tests/staging/local-supabase/local-pg-cron-runtime.mjs'), 'utf8');
  for (const fragment of [
    'LOCAL_SUPABASE_DB_URL',
    "url.port !== expectedDbPort", "LOCAL_SUPABASE_EXPECTED_DB_PORT",
    "url.username !== 'postgres'",
    "cron.schedule('",
    'cron.job_run_details',
    "result.startsWith('succeeded|')",
    'cron.unschedule(',
    'SELECT jobid::text FROM cron.job WHERE jobname=',
    'DELETE FROM cron.job_run_details',
    'Date.now() + 90000',
    'PGCONNECT_TIMEOUT',
    'PGOPTIONS'
  ]) assert.ok(runner.includes(fragment), 'missing local pg_cron probe safeguard: ' + fragment);
  assert.match(runner, /Refusing non-local database target/);
  assert.doesNotMatch(runner, /supabase\.co|SUPABASE_SERVICE_ROLE_KEY|service_role key/i);
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const node = dag.nodes.find(item => item.id === 'test-fixture.local-pg-cron-runtime');
  assert.ok(node);
  assert.equal(node.status, 'TEST_ONLY_LOCAL_PG_CRON_EXECUTION_PROBE_PASSED');
  assert.deepEqual(node.blockedBy, []);
  assert.ok(node.requires.includes('test-fixture.local-platform-postflight'));
  assert.ok(dag.blockers.find(item => item.id === 'DAG-008').evidence.includes('tests/staging/local-supabase/local-pg-cron-runtime.mjs'));
  assert.equal(dag.executionAuthorized, false);
});
test('local platform preflight and postflight are read-only, ordered, and fail closed', async () => {
  const [preflight, postflight] = await Promise.all([
    readFile(path.join(root, 'tests/staging/local-supabase/fixtures/local-platform-prerequisites.assert.sql'), 'utf8'),
    readFile(path.join(root, 'tests/staging/local-supabase/fixtures/local-platform-postconditions.assert.sql'), 'utf8')
  ]);
  for (const sql of [preflight, postflight]) {
    assert.match(sql, /TEST ONLY/i);
    assert.doesNotMatch(sql, /^\s*(insert|update|delete|create|alter|drop|truncate|grant|revoke)\b/im);
  }
  assert.match(preflight, /auth\.users/);
  assert.match(preflight, /storage\.objects/);
  assert.match(preflight, /supabase_realtime/);
  assert.match(preflight, /extensions\.digest/);
  assert.match(preflight, /pg_available_extensions WHERE name = 'pg_cron'/);
  assert.match(postflight, /cron\.job/);
  assert.match(postflight, /purge-expired-chat-messages/);
  assert.match(postflight, /scheduler execution still requires a separate runtime check/i);
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const preNode = dag.nodes.find(node => node.id === 'test-fixture.local-platform-preflight');
  const postNode = dag.nodes.find(node => node.id === 'test-fixture.local-platform-postflight');
  assert.ok(preNode && postNode);
  assert.ok(dag.nodes.find(node => node.id === 'core.base').requires.includes(preNode.id));
  assert.ok(postNode.requires.includes('chat.workspaces'));
  assert.ok(postNode.requires.includes('chat.expiry-purge'));
  assert.ok(postNode.requires.includes(preNode.id));
  assert.equal(dag.executionAuthorized, false);
  assert.equal(dag.safety.sqlExecutionEnabled, false);
});


test('least-privilege overlay is a final, locally validated, loopback-only SQL fixture', async () => {
  const overlay = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/rls-least-privilege-overlay.test-only.sql'), 'utf8');
  const assertion = await readFile(path.join(root, 'tests/staging/local-supabase/fixtures/rls-least-privilege.assert.sql'), 'utf8');
  assert.match(overlay, /TEST-ONLY/i);
  assert.match(overlay, /app\.test_only_local_replay/i);
  const runner = await readFile(path.join(root, 'tests/staging/local-supabase/local-rls-least-privilege-runtime.mjs'), 'utf8');
  assert.match(runner, /url\.port !== expectedDbPort/);
  assert.ok(runner.includes('LOCAL_SUPABASE_EXPECTED_DB_PORT'));
  assert.match(runner, /refusing non-local database target/i);
  assert.match(overlay, /REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM public, anon/i);
  assert.match(overlay, /ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public/i);
  assert.match(assertion, /relrowsecurity/);
  assert.match(assertion, /is_active_member/);
  assert.match(assertion, /pg_default_acl/);
  const node = JSON.parse(await readFile(dagPath, 'utf8')).nodes.find(item => item.id === 'security.least-privilege-overlay');
  assert.ok(node);
  assert.equal(node.status, 'TEST_ONLY_PRIVILEGE_BASELINE_OVERLAY_RUNTIME_PASSED');
  assert.ok(node.requires.includes('membership.final-format'));
  assert.ok(node.blockedBy.includes('DAG-016'));
  assert.equal(JSON.parse(await readFile(dagPath, 'utf8')).executionAuthorized, false);
});


test('chat composer media allowlists are checked against the archived proposal, not represented as applied production SQL', async () => {
  const html = await readFile(path.join(root, 'index.html'), 'utf8');
  const mediaPresentation = await readFile(path.join(root, 'modules/message-media-presentation.js'), 'utf8');
  const migration = await readFile(path.join(root, 'database/archive/unapplied/20261110100000_chat_media_and_reaction_capabilities.sql'), 'utf8');
  const reactionSchema = await readFile(path.join(root, 'supabase/migrations/20261106125643_message_reactions_and_realtime.sql'), 'utf8');
  const reactionModule = await readFile(path.join(root, 'modules/message-reactions.js'), 'utf8');
  for (const mime of [
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ]) {
    assert.ok(html.includes(mime), 'chat file picker is missing ' + mime);
    assert.ok(migration.includes(mime), 'Storage allow-list is missing ' + mime);
  }
  const archiveManifest = JSON.parse(await readFile(path.join(root, 'database/archive/manifest.json'), 'utf8'));
  assert.ok(archiveManifest.sqlFiles.some(file => file.path === 'database/archive/unapplied/20261110100000_chat_media_and_reaction_capabilities.sql' && file.classification === 'unapplied-proposal'));
  assert.ok(html.includes('modules/message-reactions.js'));
  assert.ok(html.includes('modules/message-reactions.css'));
  assert.match(reactionModule, /type: "like"/);
  assert.match(reactionModule, /type: "heart"/);
  assert.ok(reactionSchema.includes("'like'"));
  assert.ok(reactionSchema.includes("'heart'"));
  assert.doesNotMatch(reactionModule, /type: "(wow|pray|fire|celebrate)"/);
  for (const mime of [
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'text/plain',
    'text/csv'
  ]) {
    assert.ok(html.includes(mime), 'workspace document picker is missing ' + mime);
    assert.ok(migration.includes(mime), 'conversation-documents allow-list is missing ' + mime);
  }
  assert.ok(mediaPresentation.includes('attachmentType.startsWith("video/")'));
});


test('nineteen forward migrations remain outside the production ledger and record explicit runtime status', async () => {
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  assert.equal(registry.productionMigrations.length, 65);
  assert.equal(registry.forwardMigrations.length, 19);
  const expected = new Map([
    ['20261112160000_harden_direct_conversation_eligibility.sql', []],
    ['20261112160001_harden_chat_media_upload_ownership.sql', []],
    ['20261112160002_revoke_unsafe_public_default_privileges.sql', ['DAG-016']],
    ['20261112160003_enforce_active_membership_rls.sql', ['DAG-016']],
    ['20261113060002_fix_conversation_image_extension_validation.sql', []],
    ['20261117130000_message_auto_cleanup_100h_storage.sql', []],
    ['20261119113000_harden_privileged_rpc_active_membership.sql', []],
    ['20261119120000_fix_conversation_avatar_public_channel_read.sql', []],
    ['20261119130000_increase_message_cleanup_http_timeout.sql', []],
    ['20261121120000_enforce_signup_display_name_server_side.sql', []],
    ['20261201120000_message_cleanup_claim_fencing_and_orphan_path_lock.sql', []],
    ['20261202090000_harden_self_chat_creation_under_membership_rls.sql', []],
    ['20261203060000_atomic_personal_backup_restore.sql', []],
    ['20261207090000_profile_status_viewers_secure_tracking.sql', []],
    ['20261207100000_profile_status_audience_privacy.sql', []],
    ['20261212000000_unlimited_per_user_message_hiding.sql', []],
    ['20261219090000_sticker_notification_preview.sql', []],
  ]);
  for (const [name, blockers] of expected) {
    const path = 'supabase/migrations/' + name;
    const node = dag.nodes.find(item => item.source?.includes(path));
    assert.ok(node, 'forward migration missing from DAG: ' + name);
    assert.deepEqual(node.blockedBy, blockers);
    const forward = registry.forwardMigrations.find(item => item.path === path);
    assert.equal(forward?.status, 'FORWARD_RECONCILIATION_NOT_APPLIED');
    if (name === '20261119113000_harden_privileged_rpc_active_membership.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44492915229);
      assert.equal(forward?.localRuntimeCommit, 'f2b9979075786abd3dbadf6096480c57f38fbeac');
      assert.equal(forward?.productionApplied, false);
    } else if (name === '20261119130000_increase_message_cleanup_http_timeout.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44680577210);
      assert.equal(forward?.localRuntimeCommit, '70ab8157d11e55fa1453a81d1595088f95dd5361');
      assert.equal(forward?.productionApplied, false);
    } else if (name === '20261119120000_fix_conversation_avatar_public_channel_read.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44679419290);
      assert.equal(forward?.localRuntimeCommit, '10a60154b25a294412e44249402c51d6422378ec');
      assert.equal(forward?.productionApplied, false);
    } else if (name === '20261113060002_fix_conversation_image_extension_validation.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44054041618);
      assert.equal(forward?.localRuntimeCommit, 'a7f9f89de489f43b5ba4e8f9b548109fe68ed2c7');
    } else if (name === '20261117130000_message_auto_cleanup_100h_storage.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44040777235);
      assert.equal(forward?.localRuntimeCommit, 'ee5d57ebea388beb5280e01c0af518b5a36c1ddd');
    } else if (name === '20261203060000_atomic_personal_backup_restore.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 47042923622);
      assert.equal(forward?.localRuntimeCommit, '5821970fda3cc0c8634ba752d47b8ceaae16bced');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 102);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261207090000_profile_status_viewers_secure_tracking.sql' || name === '20261207100000_profile_status_audience_privacy.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PENDING_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261201120000_message_cleanup_claim_fencing_and_orphan_path_lock.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 53203709371);
      assert.equal(forward?.localRuntimeCommit, 'b2d625ea0da2afc895faeca48419d6e7b51845f7');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 112);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261121120000_enforce_signup_display_name_server_side.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 44873724263);
      assert.equal(forward?.localRuntimeCommit, 'c87c871f4474a9f2bd99d6ce422c8e36cb6d578f');
      assert.equal(forward?.productionApplied, false);
    } else if (name === '20261219090000_sticker_notification_preview.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 53203709371);
      assert.equal(forward?.localRuntimeCommit, 'b2d625ea0da2afc895faeca48419d6e7b51845f7');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 112);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20261212000000_unlimited_per_user_message_hiding.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PENDING_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else if (name === '20270102100000_index_profile_status_views_viewer_id.sql') {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(forward?.localRuntimeRunId, 53208678209);
      assert.equal(forward?.localRuntimeCommit, 'ea90d7a6a4ec3fffcf30e40223e4e5eb5ad33791');
      assert.equal(forward?.localRuntimeSqlFilesExecuted, 114);
      assert.equal(forward?.productionApplied, false);
      assert.equal(forward?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    } else {
      assert.equal(forward?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.ok(Number.isInteger(forward?.localRuntimeRunId) && forward.localRuntimeRunId > 0);
    }
  }
  assert.equal(dag.safety.forwardMigrationExecutionAuthorized, false);
});


test('post-forward runtime assertions are ordered after their matching security migrations', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const direct = dag.nodes.find(item => item.id === 'test-fixture.forward-direct-conversation-eligibility');
  const hardening = dag.nodes.find(item => item.id === 'test-fixture.forward-hardening-postconditions');
  assert.ok(direct && hardening);
  assert.ok(direct.requires.includes('security.direct-conversation-eligibility-forward'));
  assert.ok(hardening.requires.includes('security.active-membership-rls-forward'));
  assert.ok(hardening.requires.includes('security.conversation-image-extension-forward'));
  assert.ok(hardening.requires.includes('security.least-privilege-overlay'));
  assert.ok(dag.explicitEdges.some(([from, to]) => from === direct.id && to === 'test-fixture.direct-chat-concurrency'));
  for (const path of [
    'tests/staging/local-supabase/fixtures/forward-direct-conversation-eligibility.assert.sql',
    'tests/staging/local-supabase/fixtures/forward-hardening-postconditions.assert.sql',
    'tests/staging/local-supabase/fixtures/message-auto-cleanup.assert.sql'
  ]) assert.ok(manifest.sourceCoverage.testOnlySqlFixturePaths.includes(path));
  assert.equal(manifest.sourceCoverage.executedTestOnlySqlFixtures, 31);
  assert.equal(manifest.sourceCoverage.executedSqlFiles, 114);
  assert.equal(manifest.sourceCoverage.candidateSqlFiles, 114);
});

test('direct-conversation stress executes once after the forward eligibility migration', async () => {
  const runner = await readFile(path.join(root, 'tests/staging/local-supabase/local-supabase-replay-runtime.mjs'), 'utf8');
  assert.match(runner, /postForwardConcurrencyExecuted/);
  assert.ok(runner.includes("node.nodeId === 'test-fixture.direct-chat-concurrency' && !postForwardConcurrencyExecuted"));
  assert.match(runner, /post-forward-concurrency/);
});


test('message visibility, conversation pins and secure deletion are applied and tracked in production', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const node = dag.nodes.find(item => item.id === 'chat.message-visibility-pins-and-delete');
  assert.ok(node);
  assert.equal(node.status, 'PRODUCTION_APPLIED_RUNTIME_PASSED');
  assert.deepEqual(node.blockedBy ?? [], []);
  assert.match(node.note, /locks active profile\/Auth rows and the conversation-membership row/);
  assert.ok(node.provides.includes('public.user_hidden_messages'));
  assert.ok(node.provides.includes('public.user_conversation_pins'));
  assert.ok(node.provides.includes('public.delete_message_secure(uuid)'));
  const applied = registry.productionMigrations.find(item => item.version === '20261125230604');
  assert.equal(applied?.name, 'message_visibility_pins_and_secure_delete');
  assert.equal(applied?.path, node.source[0]);
  const indexNode = dag.nodes.find(item => item.id === 'chat.message-visibility-foreign-key-indexes');
  assert.equal(indexNode?.status, 'PRODUCTION_APPLIED_RUNTIME_PASSED');
  assert.ok(indexNode?.requires.includes(node.id));
  const blocker = dag.blockers.find(item => item.id === 'DAG-020');
  assert.equal(blocker?.status, 'PRODUCTION_APPLIED_RUNTIME_PASSED');
  assert.ok(blocker.evidence.includes(node.source[0]));
});

test('latest visible conversation previews are production-applied and caller-RLS scoped', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const node = dag.nodes.find(item => item.id === 'chat.latest-visible-conversation-previews');
  assert.ok(node);
  assert.equal(node.status, 'PRODUCTION_APPLIED_RUNTIME_PASSED');
  assert.deepEqual(node.blockedBy ?? [], []);
  assert.equal(node.source[0], 'supabase/migrations/20261125232617_latest_visible_conversation_previews.sql');
  const applied = registry.productionMigrations.find(item => item.version === '20261125232617');
  assert.equal(applied?.name, 'latest_visible_conversation_previews');
  assert.equal(applied?.path, node.source[0]);
  assert.equal(applied?.mappingStatus, 'APPLIED_VIA_SUPABASE_MCP');
  assert.equal(dag.runtimeEvidence.sqlFilesExecuted, 114);
});


test('production migration ledger and disposable replay evidence remain internally consistent', async () => {
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  assert.equal(registry.productionDatabase.migrationCount, 71);
  assert.equal(registry.productionMigrations.length, 65);
  assert.equal(registry.unresolvedProductionEntries.length, 0);
  assert.equal(registry.productionDatabase.migrationCount, registry.productionMigrations.length + registry.alternateVersionProductionEntries.length + registry.unresolvedProductionEntries.length);
  assert.equal(registry.sourceSets.productionLedgerMigrations, registry.productionMigrations.length);
  assert.equal(registry.sourceSets.canonicalCliMigrationFiles, registry.productionMigrations.length + registry.forwardMigrations.length + registry.stage3RemediationMigrations.length);
  assert.ok(registry.rules.some(rule => rule.includes('65 exact-version production mappings')));
  assert.equal(registry.forwardMigrations.length, 19);
  assert.equal(registry.forwardMigrationPolicy.productionLedgerCount, 71);
  assert.equal(registry.forwardMigrationPolicy.mappedProductionSourceCount, 65);
  assert.equal(registry.forwardMigrationPolicy.pendingForwardCount, 13);
  assert.equal(registry.forwardMigrationPolicy.appliedAlternateVersionCount, 6);
  assert.equal(dag.safety.forwardReconciliationMigrations, 19);
  assert.equal(dag.safety.forwardMigrationExecutionAuthorized, false);
  assert.equal(dag.runtimeEvidence.workflowRunId, 53208678209);
  assert.equal(dag.runtimeEvidence.commit, 'ea90d7a6a4ec3fffcf30e40223e4e5eb5ad33791');
  assert.equal(dag.runtimeEvidence.sqlFilesExecuted, 114);
  assert.equal(manifest.validationEvidence.runtime.workflowRunId, dag.runtimeEvidence.workflowRunId);
  assert.equal(manifest.validationEvidence.runtime.commit, dag.runtimeEvidence.commit);
  assert.equal(manifest.validationEvidence.runtime.completedAt, dag.runtimeEvidence.completedAt);
  assert.equal(manifest.validationEvidence.runtime.sqlFilesExecuted, dag.runtimeEvidence.sqlFilesExecuted);
  assert.equal(manifest.sourceCoverage.executedSqlFiles, 114);
  assert.equal(manifest.sourceCoverage.candidateSqlFiles, 114);
  assert.equal(dag.nodes.find(node => node.id === 'chat.message-visibility-foreign-key-indexes')?.status, 'PRODUCTION_APPLIED_RUNTIME_PASSED');
  const runtimeEvidenceText = JSON.stringify(dag.runtimeEvidence.checks) + JSON.stringify(manifest.validationEvidence.runtime.checks);
  assert.deepEqual(dag.runtimeEvidence.checks, manifest.validationEvidence.runtime.checks);
  assert.equal(runtimeEvidenceText.includes('94 reviewed SQL'), false);
});


test('self-chat RLS repair is sequenced after active-membership policy and conversation preview prerequisites', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const repair = dag.nodes.find(node => node.id === 'security.self-chat-rls-repair');
  const runtime = dag.nodes.find(node => node.id === 'test-fixture.self-chat-runtime');
  assert.ok(repair && runtime);
  assert.ok(repair.requires.includes('security.active-membership-rls-forward'));
  assert.ok(repair.requires.includes('chat.latest-visible-conversation-previews'));
  assert.ok(repair.requires.includes('test-fixture.direct-chat-runtime'));
  assert.ok(runtime.requires.includes(repair.id));
  assert.equal(repair.status, 'LOCAL_RUNTIME_PASSED_FORWARD_MIGRATION_NOT_APPLIED_TO_PRODUCTION');
  assert.equal(runtime.status, 'TEST_ONLY_POSTGRESQL_RUNTIME_ASSERTIONS_PASSED_DISPOSABLE_LOCAL_SUPABASE');
  assert.equal(dag.blockers.find(item => item.id === 'DAG-021')?.status, 'LOCAL_RUNTIME_PASSED_FORWARD_MIGRATION_NOT_APPLIED_TO_PRODUCTION');
  assert.equal(manifest.sourceCoverage.executedTestOnlySqlFixtures, 31);
  assert.equal(manifest.sourceCoverage.executedSqlFiles, 114);
  const order = manifest.candidateNodeOrder.map(node => node.nodeId);
  assert.ok(order.indexOf(repair.id) > order.indexOf('security.active-membership-rls-forward'));
  assert.ok(order.indexOf(repair.id) > order.indexOf('chat.latest-visible-conversation-previews'));
  assert.ok(order.indexOf(runtime.id) > order.indexOf(repair.id));
  assert.equal(manifest.execution.productionAllowed, false);
});


test('profile status viewer tracking is sequenced after the status schema and remains owner-private', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const migration = 'supabase/migrations/20261207090000_profile_status_viewers_secure_tracking.sql';
  const fixture = 'tests/staging/local-supabase/fixtures/profile-status-viewers.runtime.test.sql';
  const node = dag.nodes.find(item => item.id === 'security.profile-status-viewers-forward');
  const runtime = dag.nodes.find(item => item.id === 'test-fixture.profile-status-viewers-runtime');
  const forward = registry.forwardMigrations.find(item => item.path === migration);
  assert.ok(node && runtime && forward);
  assert.ok(node.requires.includes('chat.profile-status-combined-content-media'));
  assert.ok(node.requires.includes('membership.final-format'));
  assert.ok(node.requires.includes('security.backup-restore-atomic-rpc'));
  assert.ok(runtime.requires.includes(node.id));
  assert.ok(runtime.requires.includes('test-fixture.direct-chat-runtime'));
  assert.equal(forward.productionApplied, false);
  assert.equal(forward.localRuntimeStatus, 'PENDING_DISPOSABLE_LOCAL_SUPABASE');
  const order = manifest.candidateNodeOrder.map(item => item.nodeId);
  assert.ok(order.indexOf(node.id) > order.indexOf('security.backup-restore-atomic-rpc'));
  assert.ok(order.indexOf(runtime.id) > order.indexOf(node.id));
  const unlimitedHide = dag.nodes.find(node => node.id === 'chat.message-visibility-unlimited-hide');
  assert.ok(unlimitedHide.requires.includes('chat.message-visibility-pins-and-delete'));
  assert.ok(unlimitedHide.requires.includes('chat.latest-visible-conversation-previews'));
  assert.ok(unlimitedHide.testSource.includes('tests/staging/local-supabase/fixtures/message-visibility-unlimited-hide.runtime.test.sql'));
  assert.ok(manifest.sourceCoverage.testOnlySqlFixturePaths.includes(fixture));
  assert.equal(manifest.execution.productionAllowed, false);
});


test('profile status audience privacy is sequenced after view tracking and covers row plus media isolation', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const migration = 'supabase/migrations/20261207100000_profile_status_audience_privacy.sql';
  const fixture = 'tests/staging/local-supabase/fixtures/profile-status-audience.runtime.test.sql';
  const node = dag.nodes.find(item => item.id === 'security.profile-status-audience-forward');
  const runtime = dag.nodes.find(item => item.id === 'test-fixture.profile-status-audience-runtime');
  const forward = registry.forwardMigrations.find(item => item.path === migration);
  assert.ok(node && runtime && forward);
  assert.ok(node.requires.includes('security.profile-status-viewers-forward'));
  assert.ok(node.requires.includes('chat.profile-status-combined-content-media'));
  assert.ok(node.requires.includes('membership.final-format'));
  assert.ok(runtime.requires.includes(node.id));
  assert.ok(runtime.requires.includes('test-fixture.profile-status-viewers-runtime'));
  assert.equal(forward.productionApplied, false);
  assert.equal(forward.localRuntimeStatus, 'PENDING_DISPOSABLE_LOCAL_SUPABASE');
  const order = manifest.candidateNodeOrder.map(item => item.nodeId);
  assert.ok(order.indexOf(node.id) > order.indexOf('security.profile-status-viewers-forward'));
  assert.ok(order.indexOf(runtime.id) > order.indexOf(node.id));
  assert.ok(manifest.sourceCoverage.testOnlySqlFixturePaths.includes(fixture));
  assert.equal(manifest.sourceCoverage.candidateSqlFiles, 114);
  assert.equal(manifest.execution.productionAllowed, false);
});


test('critical security paths are included in the reviewed local replay graph', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const migration = 'supabase/migrations/20270101180000_harden_critical_security_paths.sql';
  const fixture = 'tests/staging/local-supabase/fixtures/critical-security-paths.runtime.test.sql';
  const security = dag.nodes.find(node => node.id === 'security.critical-paths-9-10-11-13-forward');
  const runtime = dag.nodes.find(node => node.id === 'test-fixture.critical-security-paths-runtime');
  assert.ok(security && runtime);
  assert.ok(security.source.includes(migration));
  assert.equal(security.status, 'FORWARD_RECONCILIATION_LOCAL_RUNTIME_PASSED_NOT_APPLIED_TO_PRODUCTION');
  assert.ok(security.requires.includes('security.profile-status-audience-forward'));
  assert.ok(security.requires.includes('security.privileged-rpc-active-membership-forward'));
  assert.ok(security.requires.includes('chat.message-visibility-pins-and-delete'));
  assert.ok(security.requires.includes('chat.workspaces'));
  assert.ok(runtime.requires.includes(security.id));
  assert.ok(runtime.source.includes(fixture));
  assert.ok(manifest.sourceCoverage.testOnlySqlFixturePaths.includes(fixture));
  assert.ok(manifest.candidateNodeOrder.findIndex(item => item.nodeId === runtime.id) > manifest.candidateNodeOrder.findIndex(item => item.nodeId === security.id));
  assert.equal(manifest.execution.productionAllowed, false);
});


test('pg_net timeout production application and post-change monitoring gate are recorded', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'tests/staging/local-supabase/replay-manifest.json'), 'utf8'));
  const node = dag.nodes.find(item => item.id === 'security.message-cleanup-http-timeout-forward');
  const blocker = dag.blockers.find(item => item.id === 'DAG-019');
  const migration = manifest.forwardReconciliationMigrations.find(item => item.path === 'supabase/migrations/20261119130000_increase_message_cleanup_http_timeout.sql');
  assert.equal(node.status, 'PRODUCTION_APPLIED_TIMEOUT_RECONFIGURED_MONITORING_PENDING');
  assert.equal(node.productionEvidence.productionVersion, '20270101230714');
  assert.equal(node.productionEvidence.cronJobId, 3);
  assert.equal(node.productionEvidence.timeoutMilliseconds, 10000);
  assert.equal(blocker.status, 'PRODUCTION_TIMEOUT_RECONFIGURED_POST_CHANGE_MONITORING_PENDING');
  assert.equal(migration.productionVersion, '20270101230714');
  assert.equal(migration.productionCronJobId, 3);
  assert.equal(migration.productionTimeoutMilliseconds, 10000);
  assert.equal(migration.postChangeVerification, 'PENDING');
});


test('pg_net production follow-up preserves the response cache and defers extension relocation', async () => {
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const runbook = await readFile(path.join(root, 'docs/PG_NET_PRODUCTION_REMEDIATION_2027-01-02.md'), 'utf8');
  const migration = registry.forwardMigrations.find(item => item.version === '20261119130000');
  assert.equal(migration.productionAppliedUnderAlternateVersion, true);
  assert.equal(migration.alternateProductionVersion, '20270101230714');
  assert.equal(migration.sourceBodyMatch, 'MATCH_AFTER_SINGLE_EXTRA_BLANK_LINE_NORMALIZATION');
  assert.match(runbook, /CREATE EXTENSION pg_net WITH SCHEMA extensions/);
  assert.match(runbook, /0\.20\.4/);
  assert.match(runbook, /2027-01-25/);
  assert.match(runbook, /No extension drop\/recreate/);
});


test('DAG-016 platform residual does not block guarded postgres-owned privilege and RLS migrations', async () => {
  const dag = JSON.parse(await readFile(dagPath, 'utf8'));
  const registry = JSON.parse(await readFile(path.join(root, 'supabase/migrations/source-registry.json'), 'utf8'));
  const blocker = dag.blockers.find(item => item.id === 'DAG-016');
  assert.equal(blocker.status, 'EXTERNAL_PLATFORM_RESIDUAL_REMAINS_SCOPED_MIGRATIONS_CLEARED');
  for (const version of ['20261112160002', '20261112160003']) {
    const migration = registry.forwardMigrations.find(item => item.version === version);
    assert.deepEqual(migration.blockedBy, []);
    assert.match(migration.scopedDAG016Clearance, /zero public relations or functions/i);
  }
  assert.equal(dag.nodes.find(item => item.id === 'security.public-default-privileges-forward').blockedBy.length, 0);
  assert.equal(dag.nodes.find(item => item.id === 'security.active-membership-rls-forward').blockedBy.length, 0);
});
