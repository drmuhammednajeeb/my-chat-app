#!/usr/bin/env node
// Exercises the real encrypted backup/restore UI against the disposable local Supabase stack.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const PASSWORD = 'Local-Backup-Restore-E2E-2026!';
const PREFIX = 'STABILITY-4.3 E2E ';

async function seedRule(page, userId, name) {
  return page.evaluate(async ({ userId, name }) => {
    const client = eval('supabaseClient');
    const { data, error } = await client.from('user_classification_rules')
      .insert({
        user_id: userId,
        name,
        enabled: true,
        priority: 37,
        conditions: { keyword: 'backup-restore-e2e' },
        action: { category: 'work' }
      })
      .select('id,name,priority,conditions,action')
      .single();
    if (error) throw new Error('Could not seed local backup fixture: ' + error.message);
    return data;
  }, { userId, name });
}

async function seedList(page, userId, conversationId, name) {
  return page.evaluate(async ({ userId, conversationId, name }) => {
    const client = eval('supabaseClient');
    const { data: list, error: listError } = await client.from('chat_lists')
      .insert({ user_id: userId, name, sort_order: 9, folder_type: 'custom', color: '#2468ac' })
      .select('id,name,sort_order,folder_type,color')
      .single();
    if (listError) throw new Error('Could not seed local backup list: ' + listError.message);
    const { data: item, error: itemError } = await client.from('chat_list_items')
      .insert({ user_id: userId, list_id: list.id, conversation_id: conversationId })
      .select('user_id,list_id,conversation_id')
      .single();
    if (itemError) throw new Error('Could not seed local backup list item: ' + itemError.message);
    return { list, item };
  }, { userId, conversationId, name });
}

async function readListItems(page, userId, name) {
  return page.evaluate(async ({ userId, name }) => {
    const client = eval('supabaseClient');
    const { data, error } = await client.from('chat_lists')
      .select('id,name,chat_list_items(user_id,list_id,conversation_id)')
      .eq('user_id', userId)
      .eq('name', name);
    if (error) throw new Error('Could not verify restored list relation: ' + error.message);
    return data || [];
  }, { userId, name });
}

async function readRules(page, userId, name) {
  return page.evaluate(async ({ userId, name }) => {
    const client = eval('supabaseClient');
    const { data, error } = await client.from('user_classification_rules')
      .select('id,user_id,name,priority,conditions,action')
      .eq('user_id', userId)
      .eq('name', name);
    if (error) throw new Error('Could not verify local restored fixture: ' + error.message);
    return data || [];
  }, { userId, name });
}

async function seedAttachment(page, userId, conversationId) {
  const fixture = {
    userId,
    conversationId,
    path: conversationId + '/' + userId + '/backup-restore-' + randomUUID() + '.png',
    bytes: [137,80,78,71,13,10,26,10,0,0,0,0]
  };
  return page.evaluate(async fixture => {
    const client = eval('supabaseClient');
    const bytes = new Uint8Array(fixture.bytes);
    const { error: uploadError } = await client.storage.from('chat-media')
      .upload(fixture.path, new Blob([bytes], { type: 'image/png' }), { upsert: false, contentType: 'image/png' });
    if (uploadError) throw new Error('Could not seed local attachment object: ' + uploadError.message);
    const { data, error } = await client.from('chat_messages').insert({
      conversation_id: fixture.conversationId,
      sender_id: fixture.userId,
      content: 'STABILITY-4.4 attachment fixture',
      attachment_path: fixture.path,
      attachment_type: 'image/png'
    }).select('id').single();
    if (error) {
      await client.storage.from('chat-media').remove([fixture.path]);
      throw new Error('Could not seed local attachment message: ' + error.message);
    }
    return { ...fixture, messageId: data.id };
  }, fixture);
}

async function seedAvatar(page, userId) {
  const fixture = {
    userId,
    path: userId + '/backup-restore-' + randomUUID() + '.png',
    bytes: [137,80,78,71,13,10,26,10,0,0,0,0]
  };
  return page.evaluate(async fixture => {
    const client = eval('supabaseClient');
    const { data: profile, error: profileError } = await client.from('profiles')
      .select('avatar_url').eq('id', fixture.userId).single();
    if (profileError) throw new Error('Could not read avatar profile fixture: ' + profileError.message);
    const bytes = new Uint8Array(fixture.bytes);
    const { error: uploadError } = await client.storage.from('avatars')
      .upload(fixture.path, new Blob([bytes], { type: 'image/png' }), { upsert: false, contentType: 'image/png' });
    if (uploadError) throw new Error('Could not seed local avatar object: ' + uploadError.message);
    const publicUrl = client.storage.from('avatars').getPublicUrl(fixture.path).data.publicUrl;
    const { error: updateError } = await client.from('profiles').update({ avatar_url: publicUrl }).eq('id', fixture.userId);
    if (updateError) {
      await client.storage.from('avatars').remove([fixture.path]);
      throw new Error('Could not link local avatar fixture: ' + updateError.message);
    }
    return { ...fixture, originalAvatarUrl: profile.avatar_url, publicUrl };
  }, fixture);
}

async function assertAvatarRestored(page, fixture) {
  const result = await page.evaluate(async fixture => {
    const client = eval('supabaseClient');
    const { data, error } = await client.storage.from('avatars').download(fixture.path);
    if (error || !data) return { found: false, error: error?.message || 'missing avatar' };
    const bytes = Array.from(new Uint8Array(await data.arrayBuffer()));
    const { data: profile, error: profileError } = await client.from('profiles').select('avatar_url').eq('id', fixture.userId).single();
    if (profileError) throw new Error('Could not verify restored avatar URL: ' + profileError.message);
    return { found: true, bytes, avatarUrl: profile.avatar_url };
  }, fixture);
  assert.equal(result.found, true, 'Restore must recreate the profile avatar object.');
  assert.deepEqual(result.bytes, fixture.bytes, 'Restored avatar bytes must exactly match the encrypted backup.');
  assert.equal(result.avatarUrl, fixture.publicUrl, 'The profile must retain the restored avatar URL.');
  console.log('BACKUP_RESTORE_AVATAR_INTEGRITY=PASSED');
}

async function assertAttachmentRestored(page, fixture) {
  const result = await page.evaluate(async fixture => {
    const client = eval('supabaseClient');
    const { data, error } = await client.storage.from('chat-media').download(fixture.path);
    if (error || !data) return { found: false, error: error?.message || 'missing object' };
    const bytes = Array.from(new Uint8Array(await data.arrayBuffer()));
    return { found: true, bytes };
  }, fixture);
  assert.equal(result.found, true, 'Restore must recreate the deleted attachment object.');
  assert.deepEqual(result.bytes, fixture.bytes, 'Restored attachment bytes must exactly match the encrypted backup.');
  console.log('BACKUP_RESTORE_ATTACHMENT_INTEGRITY=PASSED');
}

async function assertAtomicRollback(page, userId, conversationId) {
  const fixtureId = randomUUID();
  const originalProfile = await page.evaluate(async userId => {
    const client = eval('supabaseClient');
    const { data, error } = await client.from('profiles').select('display_name').eq('id', userId).single();
    if (error) throw new Error('Could not read profile before rollback test: ' + error.message);
    return data.display_name;
  }, userId);
  const outcome = await page.evaluate(async ({ fixtureId, conversationId, userId }) => {
    const client = eval('supabaseClient');
    const { error } = await client.rpc('backup_restore_atomic', {
      p_payload: {
        profile: { display_name: 'ROLLBACK-MUST-NOT-COMMIT-' + fixtureId },
        user_classification_rules: [{
          id: fixtureId, name: 'atomic-rollback-' + fixtureId,
          enabled: true, priority: 11, conditions: {}, action: {},
          created_at: new Date().toISOString(), updated_at: new Date().toISOString()
        }],
        private_conversation_notes: [{
          id: crypto.randomUUID(), conversation_id: conversationId,
          note: 'intentional late SQL failure', order_status: 'invalid-restore-state',
          financial_amount: null, currency: 'SAR', follow_up_at: null,
          responsible_user_id: 'not-a-valid-uuid', created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        }]
      }
    });
    const { data: rules, error: readError } = await client.from('user_classification_rules')
      .select('id').eq('id', fixtureId);
    if (readError) throw new Error('Could not verify rollback fixture: ' + readError.message);
    const { data: profile, error: profileError } = await client.from('profiles')
      .select('display_name').eq('id', userId).single();
    if (profileError) throw new Error('Could not verify profile rollback: ' + profileError.message);
    return { rpcError: error?.message || null, rules: rules || [], displayName: profile.display_name };
  }, { fixtureId, conversationId, userId });
  assert.ok(outcome.rpcError, 'Invalid late-stage row must abort the restore transaction.');
  assert.match(outcome.rpcError, /invalid input syntax for type uuid|not-a-valid-uuid/i, 'The failure must occur while decoding the later notes section, after earlier writes ran.');
  assert.equal(outcome.rules.length, 0, 'A valid earlier rule must roll back after a later SQL failure.');
  assert.equal(outcome.displayName, originalProfile, 'Profile changes must roll back with relational writes.');
  console.log('BACKUP_RESTORE_ATOMIC_ROLLBACK=PASSED');
}

async function restoreFile(page, filePath, { expectedStatus, apply = true, passphrase = PASSWORD, expectFailure = false } = {}) {
  if (!(await page.locator('#backupRestoreModal').isVisible().catch(() => false))) {
    await page.locator('#backupRestoreOpenBtn').click();
  }
  await page.locator('#backupRestoreModal').waitFor({ state: 'visible' });
  await page.locator('#backupRestoreFile').setInputFiles(filePath);
  await page.locator('#backupImportPassword').fill(passphrase);
  await page.locator('#backupValidateFile').click();
  await page.waitForFunction(
    () => {
      const status = document.getElementById('backupRestoreStatus')?.textContent || '';
      return status.includes('تم فك التشفير') || status.includes('مرتبطة بحساب آخر') || status.includes('تعذر فك تشفير') || status.includes('فشل التحقق');
    },
    null,
    { timeout: 30000 }
  );
  const status = await page.locator('#backupRestoreStatus').textContent();
  if (expectedStatus) assert.ok(status.includes(expectedStatus), 'Unexpected backup validation status: ' + status);
  if (apply) {
    assert.equal(await page.locator('#backupRestoreApply').isEnabled(), true, 'Validated backup must enable restore.');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#backupRestoreApply').click();
    if (expectFailure) {
      await page.waitForFunction(
        () => document.getElementById('backupRestoreStatus')?.dataset.state === 'error',
        null,
        { timeout: 45000 }
      );
    } else {
      await page.waitForFunction(
        () => (document.getElementById('backupRestoreStatus')?.textContent || '').includes('اكتملت الاستعادة'),
        null,
        { timeout: 45000 }
      );
    }
  }
  return status;
}

export async function runBackupRestoreBrowserE2E({ accountA, accountB, userA, userB, conversationId }) {
  const nameA = PREFIX + 'account-a-' + randomUUID();
  const nameB = PREFIX + 'account-b-' + randomUUID();
  const sentinelName = PREFIX + 'preserved-existing-' + randomUUID();
  const listName = 'B43-list-' + randomUUID().slice(0, 8);
  const originalA = await seedRule(accountA.page, userA, nameA);
  let attachmentFixture = null;
  let avatarFixture = null;
  const originalList = await seedList(accountA.page, userA, conversationId, listName);
  await seedRule(accountB.page, userB, nameB);

  const tempDir = await mkdtemp(path.join(tmpdir(), 'bizmindmakers-backup-restore-'));
  try {
    attachmentFixture = await seedAttachment(accountA.page, userA, conversationId);
    avatarFixture = await seedAvatar(accountA.page, userA);
    console.log('BACKUP_RESTORE_E2E_STEP=create an encrypted backup through the real application UI');
    await accountA.page.locator('#backupRestoreOpenBtn').waitFor({ state: 'visible', timeout: 15000 });
    await accountA.page.locator('#backupRestoreOpenBtn').click();
    await accountA.page.locator('#backupExportPassword').fill(PASSWORD);
    await accountA.page.locator('#backupExportPasswordConfirm').fill(PASSWORD);
    const downloadPromise = accountA.page.waitForEvent('download', { timeout: 90000 })
      .then(download => ({ download }));
    const exportFailurePromise = accountA.page.waitForFunction(
      () => {
        const status = document.getElementById('backupRestoreStatus');
        return status?.dataset.state === 'error' ? status.textContent : false;
      },
      null,
      { timeout: 90000 }
    ).then(error => ({ error }));
    await accountA.page.locator('#backupCreateBtn').click();
    const exportOutcome = await Promise.race([downloadPromise, exportFailurePromise]);
    if (exportOutcome.error) throw new Error('Application backup export failed: ' + exportOutcome.error);
    const download = exportOutcome.download;
    const backupPath = path.join(tempDir, 'account-a-backup.json');
    await download.saveAs(backupPath);
    await accountA.page.waitForFunction(
      () => (document.getElementById('backupRestoreStatus')?.textContent || '').includes('اكتمل إنشاء النسخة المشفّرة'),
      null,
      { timeout: 30000 }
    );
    console.log('BACKUP_RESTORE_ENCRYPTED_EXPORT=PASSED');

    console.log('BACKUP_RESTORE_E2E_STEP=remove the source object and verify restore recreates its exact bytes');
    const removedAttachment = await accountA.page.evaluate(async path => {
      const client = eval('supabaseClient');
      const { error } = await client.storage.from('chat-media').remove([path]);
      if (error) throw new Error('Could not remove local attachment restore fixture: ' + error.message);
      return true;
    }, attachmentFixture.path);
    assert.equal(removedAttachment, true);
    const removedAvatar = await accountA.page.evaluate(async path => {
      const client = eval('supabaseClient');
      const { error } = await client.storage.from('avatars').remove([path]);
      if (error) throw new Error('Could not remove local avatar restore fixture: ' + error.message);
      return true;
    }, avatarFixture.path);
    assert.equal(removedAvatar, true);

    console.log('BACKUP_RESTORE_E2E_STEP=reject cross-account restore before any database write');
    const foreignStatus = await restoreFile(accountB.page, backupPath, { expectedStatus: 'مرتبطة بحساب آخر', apply: false });
    assert.ok(foreignStatus.includes('مرتبطة بحساب آخر'));
    assert.equal((await readRules(accountB.page, userB, nameB)).length, 1, 'Foreign restore must leave account B unchanged.');
    assert.equal((await readRules(accountB.page, userB, nameA)).length, 0, 'Account A data must not leak into account B.');
    await accountB.page.locator('#backupRestoreClose').click();

    console.log('BACKUP_RESTORE_E2E_STEP=force the restore RPC to fail and verify provisional attachment cleanup');
    const restoreRpcPattern = '**/rest/v1/rpc/backup_restore_atomic';
    const failRestoreRpc = async route => {
      if (route.request().method() !== 'POST') return route.continue();
      return route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'P0001', message: 'Synthetic forced restore RPC failure', details: null, hint: null })
      });
    };
    await accountA.page.route(restoreRpcPattern, failRestoreRpc);
    const failedRestoreStatus = await restoreFile(accountA.page, backupPath, {
      expectedStatus: 'تم فك التشفير',
      expectFailure: true
    });
    assert.ok(failedRestoreStatus.includes('تم فك التشفير'));
    await accountA.page.unroute(restoreRpcPattern, failRestoreRpc);
    const avatarAfterFailure = await accountA.page.evaluate(async path => {
      const client = eval('supabaseClient');
      const parts = path.split('/');
      const fileName = parts.pop();
      const { data, error } = await client.storage.from('avatars').list(parts.join('/'), { search: fileName });
      if (error) throw new Error('Could not inspect avatar compensation result: ' + error.message);
      return (data || []).some(item => item.name === fileName);
    }, avatarFixture.path);
    assert.equal(avatarAfterFailure, true, 'A failed restore must retain an avatar while the existing profile row still references its path.');
    const referencedMediaAfterFailure = await accountA.page.evaluate(async ({ path, messageId }) => {
      const client = eval('supabaseClient');
      const { data: message, error: messageError } = await client.from('chat_messages').select('id,attachment_path').eq('id', messageId).single();
      if (messageError) throw new Error('Could not verify pre-existing media reference: ' + messageError.message);
      const parts = path.split('/');
      const fileName = parts.pop();
      const { data, error } = await client.storage.from('chat-media').list(parts.join('/'), { search: fileName });
      if (error) throw new Error('Could not inspect referenced media after rollback: ' + error.message);
      return message.attachment_path === path && (data || []).some(item => item.name === fileName);
    }, { path: attachmentFixture.path, messageId: attachmentFixture.messageId });
    assert.equal(referencedMediaAfterFailure, true, 'Media restored for an already-existing message must remain attached, not be deleted as an orphan.');
    console.log('BACKUP_RESTORE_STORAGE_REFERENCE_RETENTION=PASSED');

    console.log('BACKUP_RESTORE_E2E_STEP=force a late SQL conversion failure and prove transaction rollback');
    await assertAtomicRollback(accountA.page, userA, conversationId);

    console.log('BACKUP_RESTORE_E2E_STEP=delete a backed-up row and prove real restore recreates it');
    const deletion = await accountA.page.evaluate(async ({ ruleId, listId }) => {
      const client = eval('supabaseClient');
      const { error: ruleError } = await client.from('user_classification_rules').delete().eq('id', ruleId);
      if (ruleError) throw new Error('Could not remove local restore fixture: ' + ruleError.message);
      const { error: listError } = await client.from('chat_lists').delete().eq('id', listId);
      if (listError) throw new Error('Could not remove local restore list fixture: ' + listError.message);
      return true;
    }, { ruleId: originalA.id, listId: originalList.list.id });
    assert.equal(deletion, true);
    assert.equal((await readRules(accountA.page, userA, nameA)).length, 0, 'Restore precondition: backed-up row must be absent.');
    assert.equal((await readListItems(accountA.page, userA, listName)).length, 0, 'Restore precondition: backed-up list and relation must be absent.');
    await seedRule(accountA.page, userA, sentinelName);

    await restoreFile(accountA.page, backupPath, { expectedStatus: 'تم فك التشفير' });
    const restored = await readRules(accountA.page, userA, nameA);
    assert.equal(restored.length, 1, 'The deleted row must be recreated by the actual restore flow.');
    assert.equal(restored[0].id, originalA.id, 'Restore must preserve the original row identity.');
    assert.equal(restored[0].priority, originalA.priority);
    assert.deepEqual(restored[0].conditions, originalA.conditions);
    assert.deepEqual(restored[0].action, originalA.action);
    assert.equal((await readRules(accountA.page, userA, sentinelName)).length, 1, 'Merge-only restore must preserve unrelated existing rows.');
    const restoredList = await readListItems(accountA.page, userA, listName);
    assert.equal(restoredList.length, 1, 'Restore must recreate the backed-up list.');
    assert.equal(restoredList[0].chat_list_items.length, 1, 'Restore must recreate the dependent list item.');
    assert.equal(restoredList[0].chat_list_items[0].conversation_id, conversationId, 'Restored relation must point to the original accessible conversation.');
    console.log('BACKUP_RESTORE_DATA_RECOVERY=PASSED');
    await assertAttachmentRestored(accountA.page, attachmentFixture);
    await assertAvatarRestored(accountA.page, avatarFixture);

    console.log('BACKUP_RESTORE_E2E_STEP=reject a tampered encrypted payload without changing restored data');
    const tamperedEnvelope = JSON.parse(await readFile(backupPath, 'utf8'));
    tamperedEnvelope.ciphertext = (tamperedEnvelope.ciphertext[0] === 'A' ? 'B' : 'A') + tamperedEnvelope.ciphertext.slice(1);
    const tamperedPath = path.join(tempDir, 'tampered-backup.json');
    await writeFile(tamperedPath, JSON.stringify(tamperedEnvelope), 'utf8');
    const tamperStatus = await restoreFile(accountA.page, tamperedPath, { expectedStatus: 'تعذر فك تشفير النسخة', apply: false });
    assert.ok(tamperStatus.includes('تعذر فك تشفير النسخة'));
    assert.equal((await readRules(accountA.page, userA, nameA)).length, 1, 'A tampered file must not alter restored database rows.');
    assert.equal((await readListItems(accountA.page, userA, listName))[0].chat_list_items.length, 1, 'A tampered file must not alter restored relationships.');
    console.log('BACKUP_RESTORE_TAMPER_REJECTION=PASSED');

    console.log('BACKUP_RESTORE_E2E_STEP=repeat restore and verify idempotency');
    await restoreFile(accountA.page, backupPath, { expectedStatus: 'تم فك التشفير' });
    assert.equal((await readRules(accountA.page, userA, nameA)).length, 1, 'Repeated restore must not duplicate the row.');
    assert.equal((await readRules(accountA.page, userA, sentinelName)).length, 1, 'Repeated restore must preserve existing rows.');
    assert.equal((await readListItems(accountA.page, userA, listName))[0].chat_list_items.length, 1, 'Repeated restore must not duplicate dependent list items.');
    assert.equal((await readRules(accountB.page, userB, nameB)).length, 1, 'Restore must not mutate another account.');
    console.log('BACKUP_RESTORE_IDEMPOTENCY=PASSED');
    console.log('BACKUP_RESTORE_CROSS_ACCOUNT_ISOLATION=PASSED');
    console.log('BACKUP_RESTORE_TAMPER_REJECTION=PASSED');
    console.log('BACKUP_RESTORE_RESULT=PASSED');
  } finally {
    if (attachmentFixture) {
      await accountA.page.evaluate(async fixture => {
        const client = eval('supabaseClient');
        const { error: detachError } = await client.rpc('delete_message_secure', { p_message_id: fixture.messageId });
        if (detachError) throw new Error('Could not detach synthetic media reference: ' + detachError.message);
        await client.storage.from('chat-media').remove([fixture.path]);
      }, attachmentFixture).catch(() => {});
    }
    if (avatarFixture) {
      await accountA.page.evaluate(async fixture => {
        const client = eval('supabaseClient');
        await client.storage.from('avatars').remove([fixture.path]);
        await client.from('profiles').update({ avatar_url: fixture.originalAvatarUrl }).eq('id', fixture.userId);
      }, avatarFixture).catch(() => {});
    }
    await rm(tempDir, { recursive: true, force: true });
    await accountA.page.locator('#backupRestoreClose').click().catch(() => {});
    await accountB.page.locator('#backupRestoreClose').click().catch(() => {});
  }
}
