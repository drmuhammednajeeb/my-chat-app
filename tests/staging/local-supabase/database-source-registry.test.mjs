import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const registryPath = path.join(root, 'supabase/migrations/source-registry.json');
const blobSha = buffer => createHash('sha1').update(`blob ${buffer.length}\0`).update(buffer).digest('hex');

test('production registry reconciles 71 production ledger entries and thirteen unapplied forward candidates', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));
  assert.equal(registry.schemaVersion, 3);
  assert.equal(registry.registryStatus, 'CANONICAL_SOURCE_STREAM_ASSEMBLED_REVIEW_REQUIRED');
  assert.equal(registry.productionDatabase.migrationCount, 71);
  assert.equal(registry.productionMigrations.length, 65);
  assert.equal(registry.sourceSets.productionLedgerMigrations, 65);
  assert.equal(registry.sourceSets.actualProductionLedgerEntries, 71);
  assert.equal(registry.sourceSets.mappedProductionLedgerMigrations, 65);
  assert.equal(registry.sourceSets.canonicalCliMigrationFiles, 85);
  assert.equal(registry.sourceSets.forwardReconciliationMigrations, 19);
  assert.equal(registry.sourceSets.stage3RemediationMigrationCount, 1);
  assert.equal(registry.stage3RemediationMigrations.length, 1);
  const stage3 = registry.stage3RemediationMigrations[0];
  assert.equal(stage3.path, 'supabase/migrations/20261126110000_stage3_acl_reconciliation.sql');
  assert.equal(stage3.status, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
  const stage3Bytes = await readFile(path.join(root, stage3.path));
  assert.equal(blobSha(stage3Bytes), stage3.gitBlobSha, 'Stage 3 remediation blob mismatch');
  assert.equal(registry.forwardMigrations.length, 19);
  assert.equal(registry.alternateVersionProductionEntries.length, 6);
  assert.deepEqual(registry.alternateVersionProductionEntries.map(item => item.productionVersion), ['20261117083059', '20261117103144', '20261207213221', '20261207213227', '20261212021340', '20270101230714']);
  assert.equal(registry.forwardMigrationPolicy.productionLedgerCount, 71);
  assert.equal(registry.forwardMigrationPolicy.mappedProductionSourceCount, 65);
  assert.equal(registry.forwardMigrationPolicy.pendingForwardCount, 13);
  assert.equal(registry.forwardMigrationPolicy.forwardCandidateCount, 19);
  assert.equal(registry.forwardMigrationPolicy.appliedAlternateVersionCount, 6);
  assert.equal(registry.forwardMigrationPolicy.unresolvedHistoricalSourceGaps, 0);
  assert.equal(registry.forwardMigrationPolicy.executionAuthorized, false);
  assert.equal(registry.sourceSets.pendingForwardMigrations, 13);
  assert.equal(registry.safety.currentAudit.productionWriteSqlExecuted, true);
  assert.equal(registry.safety.currentAudit.lastProductionChange.cronJobId, 3);
  assert.equal(registry.sourceSets.archiveSqlFiles, 12);
  assert.equal(registry.sourceSets.duplicatePairs, 0);
  assert.equal(registry.sourceFiles.length, 65);
  assert.equal(registry.sourceSets.testOnlyFixtureCount, 31);
  assert.equal(registry.sourceSets.testOnlyFixturePaths.length, 31);
  assert.ok(registry.sourceSets.testOnlyFixturePaths.includes('tests/staging/local-supabase/fixtures/message-visibility-pins.runtime.test.sql'));
  assert.ok(registry.sourceSets.testOnlyFixturePaths.includes('tests/staging/local-supabase/fixtures/self-chat-membership-rls.runtime.test.sql'));
  assert.ok(registry.sourceSets.testOnlyFixturePaths.includes('tests/staging/local-supabase/fixtures/profile-status-viewers.runtime.test.sql'));
  assert.ok(registry.sourceSets.testOnlyFixturePaths.includes('tests/staging/local-supabase/fixtures/profile-status-audience.runtime.test.sql'));
  assert.ok(registry.sourceSets.testOnlyFixturePaths.includes('tests/staging/local-supabase/fixtures/message-visibility-unlimited-hide.assert.sql'));
  assert.ok(registry.sourceSets.testOnlyFixturePaths.includes('tests/staging/local-supabase/fixtures/message-visibility-unlimited-hide.runtime.test.sql'));
  assert.ok(registry.sourceSets.testOnlyFixturePaths.includes('tests/staging/local-supabase/fixtures/critical-security-paths.runtime.test.sql'));

  const versions = registry.productionMigrations.map(item => item.version);
  assert.equal(new Set(versions).size, 65);
  assert.deepEqual(versions, [...versions].sort());
  const paths = registry.productionMigrations.map(item => item.path);
  assert.equal(new Set(paths).size, 65);
  assert.deepEqual(new Set(registry.sourceFiles.map(item => item.path)), new Set(paths));

  const migrationDirectory = await readdir(path.join(root, 'supabase/migrations'));
  assert.equal(migrationDirectory.filter(name => name.endsWith('.sql')).length, 85);
  for (const migration of registry.productionMigrations) {
    assert.match(migration.version, /^\d{14}$/);
    assert.equal(migration.path, `supabase/migrations/${migration.version}_${migration.name}.sql`);
    const bytes = await readFile(path.join(root, migration.path));
    assert.equal(blobSha(bytes), migration.gitBlobSha, 'canonical blob mismatch: ' + migration.path);
    assert.ok(migration.mappingStatus);
    assert.ok(migration.note);
    for (const source of migration.originalSources) {
      assert.ok(source.originalFileName);
      assert.match(source.sourceGitBlobSha, /^[a-f0-9]{40}$/);
      if (source.archivedPath) {
        const archived = await readFile(path.join(root, source.archivedPath));
        assert.equal(blobSha(archived), source.archiveGitBlobSha);
      }
    }
  }

  const viewerIndexMigration = registry.forwardMigrations.find(item => item.version === '20270102100000');
  assert.equal(viewerIndexMigration?.path, 'supabase/migrations/20270102100000_index_profile_status_views_viewer_id.sql');
  assert.equal(viewerIndexMigration?.productionApplied, false);
  assert.equal(viewerIndexMigration?.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
  assert.equal(viewerIndexMigration?.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
  assert.equal(viewerIndexMigration?.localRuntimeRunId, 53208678209);
  assert.equal(viewerIndexMigration?.localRuntimeCommit, 'ea90d7a6a4ec3fffcf30e40223e4e5eb5ad33791');
  assert.equal(viewerIndexMigration?.localRuntimeSqlFilesExecuted, 114);
  for (const migration of registry.forwardMigrations) {
    assert.match(migration.version, /^\d{14}$/);
    assert.equal(migration.path, `supabase/migrations/${migration.version}_${migration.name}.sql`);
    assert.equal(migration.status, 'FORWARD_RECONCILIATION_NOT_APPLIED');
    assert.equal(migration.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
    if (migration.version === '20261119113000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 44492915229);
      assert.equal(migration.localRuntimeCommit, 'f2b9979075786abd3dbadf6096480c57f38fbeac');
      assert.equal(migration.productionApplied, false);
    } else if (migration.version === '20261119120000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.localRuntimeRunId, 44679419290);
      assert.equal(migration.localRuntimeCommit, '10a60154b25a294412e44249402c51d6422378ec');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261119130000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 44680577210);
      assert.equal(migration.localRuntimeCommit, '70ab8157d11e55fa1453a81d1595088f95dd5361');
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.productionAppliedUnderAlternateVersion, true);
      assert.equal(migration.alternateProductionVersion, '20270101230714');
      assert.equal(migration.alternateVersionReconciliationRequired, false);
      assert.equal(migration.sourceBodyMatch, 'MATCH_AFTER_SINGLE_EXTRA_BLANK_LINE_NORMALIZATION');
      assert.equal(migration.productionStatementGitBlobSha, 'f8e2bbd92de0ac91513016077f0d81aad47b2222');
      assert.equal(migration.canonicalGitBlobSha, migration.gitBlobSha);
      assert.equal(migration.productionStatementChars, 3103);
      assert.equal(migration.canonicalSourceChars, 3105);
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261113060002') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 44054041618);
      assert.equal(migration.localRuntimeCommit, 'a7f9f89de489f43b5ba4e8f9b548109fe68ed2c7');
      assert.equal(migration.productionAppliedUnderAlternateVersion, true);
      assert.equal(migration.alternateProductionVersion, '20261117103144');
      assert.equal(migration.alternateVersionReconciliationRequired, false);
      assert.equal(migration.sourceBodyMatch, 'EXACT_GIT_BLOB_MATCH');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261117130000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 44040777235);
      assert.equal(migration.localRuntimeCommit, 'ee5d57ebea388beb5280e01c0af518b5a36c1ddd');
      assert.equal(migration.productionAppliedUnderAlternateVersion, true);
      assert.equal(migration.alternateProductionVersion, '20261117083059');
      assert.equal(migration.alternateVersionReconciliationRequired, false);
      assert.equal(migration.sourceBodyMatch, 'EXACT_GIT_BLOB_MATCH');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261201120000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 53203709371);
      assert.equal(migration.localRuntimeCommit, 'b2d625ea0da2afc895faeca48419d6e7b51845f7');
      assert.equal(migration.localRuntimeSqlFilesExecuted, 112);
      assert.equal(migration.productionApplied, false);
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261203060000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 47042923622);
      assert.equal(migration.localRuntimeCommit, '5821970fda3cc0c8634ba752d47b8ceaae16bced');
      assert.equal(migration.localRuntimeSqlFilesExecuted, 102);
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261202090000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 46762876207);
      assert.equal(migration.localRuntimeCommit, '068f516633abd656b9c5e04cdb9940c454beee89');
      assert.equal(migration.localRuntimeSqlFilesExecuted, 101);
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261121120000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 44873724263);
      assert.equal(migration.localRuntimeCommit, 'c87c871f4474a9f2bd99d6ce422c8e36cb6d578f');
      assert.equal(migration.productionApplied, false);
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261207090000' || migration.version === '20261207100000' || migration.version === '20261212000000') {
      assert.equal(migration.localRuntimeStatus, 'PENDING_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.productionAppliedUnderAlternateVersion, true);
      assert.match(migration.alternateProductionVersion, /^\d{14}$/);
      assert.equal(migration.alternateVersionReconciliationRequired, false);
      assert.ok(['EXACT_GIT_BLOB_MATCH', 'MATCH_AFTER_SINGLE_TRAILING_LF_NORMALIZATION'].includes(migration.sourceBodyMatch));
      assert.equal(migration.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20270101180000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 53203709371);
      assert.equal(migration.localRuntimeCommit, '27ca032d2db7b5711d1053aeee566a8c531922e3');
      assert.equal(migration.localRuntimeJobId, 164756472043);
      assert.equal(migration.localRuntimeSqlFilesExecuted, 112);
      assert.equal(migration.productionApplied, false);
      assert.match(migration.localRuntimeEvidence, /Chromium browser E2E/);
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20261219090000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 53203709371);
      assert.equal(migration.localRuntimeCommit, 'b2d625ea0da2afc895faeca48419d6e7b51845f7');
      assert.equal(migration.localRuntimeSqlFilesExecuted, 112);
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
      assert.deepEqual(migration.blockedBy, []);
    } else if (migration.version === '20270102100000') {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.equal(migration.localRuntimeRunId, 53208678209);
      assert.equal(migration.localRuntimeCommit, 'ea90d7a6a4ec3fffcf30e40223e4e5eb5ad33791');
      assert.equal(migration.localRuntimeSqlFilesExecuted, 114);
      assert.equal(migration.productionApplied, false);
      assert.equal(migration.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
      assert.deepEqual(migration.blockedBy, []);
    } else {
      assert.equal(migration.localRuntimeStatus, 'PASSED_DISPOSABLE_LOCAL_SUPABASE');
      assert.ok(Number.isInteger(migration.localRuntimeRunId) && migration.localRuntimeRunId > 0);
      if (['20261112160000', '20261112160001', '20261112160002', '20261112160003'].includes(migration.version)) assert.deepEqual(migration.blockedBy, []);
      else assert.deepEqual(migration.blockedBy, ['DAG-016']);
    }
    const bytes = await readFile(path.join(root, migration.path));
    assert.equal(blobSha(bytes), migration.gitBlobSha, 'forward migration blob mismatch: ' + migration.path);
    assert.equal(registry.productionMigrations.some(item => item.version === migration.version), false);
  }

  for (const alias of registry.alternateVersionProductionEntries) {
    assert.match(alias.productionVersion, /^\d{14}$/);
    assert.match(alias.canonicalVersion, /^\d{14}$/);
    assert.ok(alias.name && alias.note);
    assert.ok(['APPLIED_EXACT_BODY_MATCH_ALTERNATE_VERSION', 'APPLIED_BODY_MATCH_AFTER_TRAILING_LF_NORMALIZATION', 'APPLIED_BODY_MATCH_AFTER_EXTRA_BLANK_LINE_NORMALIZATION'].includes(alias.status));
    assert.ok(['EXACT_GIT_BLOB_MATCH', 'MATCH_AFTER_SINGLE_TRAILING_LF_NORMALIZATION', 'MATCH_AFTER_SINGLE_EXTRA_BLANK_LINE_NORMALIZATION'].includes(alias.sourceBodyMatch));
    assert.equal(alias.productionStatementCount, 1);
    if (alias.sourceBodyMatch === 'EXACT_GIT_BLOB_MATCH') assert.equal(alias.productionStatementGitBlobSha, alias.canonicalGitBlobSha);
    const migration = registry.forwardMigrations.find(item => item.version === alias.canonicalVersion);
    assert.ok(migration, 'alternate ledger entry must have a canonical source');
    assert.equal(migration.name, alias.name);
    assert.equal(migration.alternateProductionVersion, alias.productionVersion);
    const bytes = await readFile(path.join(root, alias.canonicalSourcePath));
    assert.equal(blobSha(bytes), migration.gitBlobSha, 'alternate version source blob mismatch: ' + alias.canonicalSourcePath);
  }

  for (const source of registry.sourceFiles) {
    assert.ok(source.path.startsWith('supabase/migrations/'));
    assert.equal(source.executionPolicy, 'REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED');
  }
  for (const fixture of registry.sourceSets.testOnlyFixturePaths) {
    assert.ok(fixture.startsWith('tests/staging/local-supabase/fixtures/'));
    await readFile(path.join(root, fixture));
  }
  assert.equal(JSON.stringify(registry).includes('database/changes'), false);
  assert.deepEqual(registry.unresolvedProductionEntries, []);
  assert.ok(registry.reviewRequiredProductionEntries.length > 0);
  assert.equal(registry.safety.executionAuthorized, false);
  assert.equal(registry.safety.productionChangesAllowed, false);
  assert.equal(registry.safety.pr139Merged, true);
  assert.deepEqual(registry.safety.currentAudit, {
    capturedAt: '2027-01-02',
    mainHead: '533449533def3453cd9736ca8aeb0cc5d25cd270',
    productionLedgerReadOnly: false,
    productionReadOnlyQueriesExecuted: true,
    productionWriteSqlExecuted: true,
    productionSchemaChanged: true,
    productionDataChanged: true,
    productionLedgerStatementEntries: 71,
    productionLedgerStatementEntriesWithoutBody: 0,
    recoveredAlternateVersionSources: 6,
    exactGitBlobMatches: 4,
    trailingLfNormalizedMatches: 1,
    unresolvedHistoricalSourceGaps: 0,
    extraBlankLineNormalizedMatches: 1,
    lastProductionChange: {
      migrationVersion: '20270101230714',
      canonicalMigrationVersion: '20261119130000',
      operation: 'Updated the cleanup scheduler function to use a 10-second pg_net timeout and rescheduled the existing five-minute worker.',
      cronJobId: 3,
      previousCronJobId: 2,
      schedule: '*/5 * * * *',
      timeoutMilliseconds: 10000,
      productionQueuePendingRequests: 0,
      preChangeResponseCount: 72,
      preChangeSuccessfulResponses: 36,
      preChangeTimedOutOrErrorResponses: 36,
      note: 'Response rows were retained. Post-change HTTP response verification remains pending.'
    }
  });
  assert.equal(registry.safety.localReplayEnabled, true);
  assert.equal(registry.safety.mainModified, false);
  assert.equal(registry.safety.productionModified, true);
  assert.equal(registry.safety.sqlExecuted, true);
  assert.equal(registry.safety.pr139Merged, true);
  for (const id of ['DAG-014', 'DAG-015', 'DAG-016', 'DAG-017', 'DAG-018', 'DAG-019']) {
    assert.ok(registry.knownReplayBlockers.some(item => item.id === id));
  }
});

test('every canonical migration closes every explicit transaction block', async () => {
  const directory = path.join(root, 'supabase/migrations');
  const files = (await readdir(directory)).filter(name => name.endsWith('.sql'));
  assert.equal(files.length, 85);
  for (const name of files) {
    const source = await readFile(path.join(directory, name), 'utf8');
    const begins = (source.match(/^\s*BEGIN\s*;\s*$/gim) ?? []).length;
    const commits = (source.match(/^\s*COMMIT\s*;\s*$/gim) ?? []).length;
    const rollbacks = (source.match(/^\s*ROLLBACK\s*;\s*$/gim) ?? []).length;
    assert.equal(begins, commits + rollbacks, 'unclosed explicit transaction in ' + name);
  }
});

test('private-channel deny policy is created once by its own production version', async () => {
  const [base, deny] = await Promise.all([
    readFile(path.join(root, 'supabase/migrations/20261106132655_private_channels_with_secure_invites.sql'), 'utf8'),
    readFile(path.join(root, 'supabase/migrations/20261106132740_deny_direct_channel_invite_table_access.sql'), 'utf8')
  ]);
  assert.doesNotMatch(base, /No direct access to channel invites|REVOKE ALL ON TABLE app_private\\.channel_invites/i);
  assert.match(deny, /DROP POLICY IF EXISTS "No direct access to channel invites"/i);
  assert.match(deny, /CREATE POLICY "No direct access to channel invites"/i);
  assert.ok(deny.includes('REVOKE ALL ON TABLE app_private.channel_invites FROM PUBLIC, anon, authenticated;'));
});

test('archive manifest is provenance-only and excluded from Supabase CLI discovery', async () => {
  const [registry, archive] = await Promise.all([
    readFile(registryPath, 'utf8').then(JSON.parse),
    readFile(path.join(root, 'database/archive/manifest.json'), 'utf8').then(JSON.parse)
  ]);
  assert.equal(archive.executionPolicy, 'ARCHIVE_ONLY_NEVER_EXECUTE');
  assert.equal(archive.sqlFiles.length, 12);
  assert.equal(registry.archiveFiles.length, 12);
  assert.deepEqual(new Set(registry.archiveFiles.map(item => item.path)), new Set(archive.sqlFiles.map(item => item.path)));
  for (const file of registry.archiveFiles) {
    assert.ok(file.path.startsWith('database/archive/'));
    assert.equal(file.executionPolicy, 'ARCHIVE_ONLY_NEVER_EXECUTE');
    const bytes = await readFile(path.join(root, file.path));
    assert.equal(blobSha(bytes), file.gitBlobSha, 'archive blob mismatch: ' + file.path);
  }
  assert.equal(registry.safety.executionAuthorized, false);
  assert.equal(registry.safety.productionChangesAllowed, false);
});




test('public conversation-image SECURITY DEFINER RPC is intentional and enforces actor, membership, manager, and path checks', async () => {
  const sql = await readFile(path.join(root, 'supabase/migrations/20261112091557_profile_status_and_conversation_images.sql'), 'utf8');
  const start = sql.toLowerCase().indexOf('create or replace function public.set_conversation_image(');
  assert.ok(start >= 0, 'public.set_conversation_image source is missing');
  const end = sql.indexOf('\n$$;', start);
  assert.ok(end > start, 'public.set_conversation_image body terminator is missing');
  const functionSql = sql.slice(start, end + '\n$$;'.length);
  assert.match(functionSql, /security definer/i);
  assert.match(functionSql, /set search_path\s*(?:to|=)\s*''/i);
  assert.match(functionSql, /actor uuid := \(select auth\.uid\(\)\)/i);
  assert.match(functionSql, /app_private\.is_active_member\(\)/i);
  assert.match(functionSql, /app_private\.can_manage_conversation\(p_conversation_id\)/i);
  assert.match(functionSql, /expected_prefix := p_conversation_id::text \|\| '\/' \|\| actor::text \|\| '\/'/i);
  assert.match(functionSql, /bucket_id = 'conversation-avatars'/i);
  assert.match(sql, /revoke all on function public\.set_conversation_image\(uuid,text\) from public, anon/i);
  assert.match(sql, /grant execute on function public\.set_conversation_image\(uuid,text\) to authenticated/i);
});


test('all six alternate production ledger versions recover and match canonical SQL bodies', async () => {
  const registry = JSON.parse(await readFile(registryPath, 'utf8'));
  assert.equal(registry.unresolvedProductionEntries.length, 0);
  assert.equal(registry.alternateVersionProductionEntries.length, 6);
  const byVersion = new Map(registry.alternateVersionProductionEntries.map(item => [item.productionVersion, item]));
  for (const version of ['20261117083059', '20261117103144', '20261207213221', '20261207213227']) {
    const item = byVersion.get(version);
    assert.ok(item);
    assert.equal(item.sourceBodyMatch, 'EXACT_GIT_BLOB_MATCH');
    assert.equal(item.productionStatementGitBlobSha, item.canonicalGitBlobSha);
    assert.equal(item.productionStatementCount, 1);
  }
  const blankLineNormalized = byVersion.get('20270101230714');
  assert.equal(blankLineNormalized.sourceBodyMatch, 'MATCH_AFTER_SINGLE_EXTRA_BLANK_LINE_NORMALIZATION');
  assert.equal(blankLineNormalized.productionStatementCount, 1);
  assert.equal(blankLineNormalized.productionStatementChars, 3103);
  assert.equal(blankLineNormalized.canonicalSourceChars, 3105);
  const normalized = byVersion.get('20261212021340');
  assert.equal(normalized.sourceBodyMatch, 'MATCH_AFTER_SINGLE_TRAILING_LF_NORMALIZATION');
  assert.equal(normalized.productionStatementCount, 1);
  assert.equal(normalized.productionStatementChars, 1027);
  assert.equal(normalized.canonicalSourceChars, 1028);
  const image = byVersion.get('20261117103144');
  assert.equal(image.catalogEvidence.status, 'PARITY_CONFIRMED');
  assert.equal(image.catalogEvidence.installedFunctionSourceBackslashCount, 1);
  const aliases = new Map(registry.forwardMigrations.map(item => [item.version, item]));
  for (const [canonical, production] of [
    ['20261117130000', '20261117083059'],
    ['20261113060002', '20261117103144'],
    ['20261207090000', '20261207213221'],
    ['20261207100000', '20261207213227'],
    ['20261212000000', '20261212021340'],
    ['20261119130000', '20270101230714']
  ]) {
    const item = aliases.get(canonical);
    assert.equal(item.productionAppliedUnderAlternateVersion, true);
    assert.equal(item.alternateProductionVersion, production);
    assert.equal(item.alternateVersionReconciliationRequired, false);
  }
});
