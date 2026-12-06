#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [moduleSource,index,worker,browserHarness,browserRunner,restoreMigration] = await Promise.all([
  readFile("modules/backup-restore.js","utf8"),
  readFile("index.html","utf8"),
  readFile("service-worker.js","utf8"),
  readFile("tests/staging/local-supabase/backup-restore-browser-e2e.mjs","utf8"),
  readFile("tests/staging/local-supabase/local-browser-e2e.mjs","utf8"),
  readFile("supabase/migrations/20261203060000_atomic_personal_backup_restore.sql","utf8")
]);

assert.match(moduleSource,/BACKUP_FORMAT='bizmindmakers-chat-backup'/);
assert.match(moduleSource,/BACKUP_KDF_ITERATIONS=310000/);
assert.match(moduleSource,/AES-256-GCM/);
assert.match(moduleSource,/PBKDF2-SHA-256/);
assert.match(moduleSource,/backupEncryptEnvelope/);
assert.match(moduleSource,/backupParseFile/);
assert.match(moduleSource,/backupRestore\(/);
assert.match(moduleSource,/BACKUP_MAX_FILE_BYTES/);
assert.match(moduleSource,/BACKUP_MAX_PLAINTEXT_BYTES/);
assert.match(moduleSource,/RESTORE_COLUMNS/);
assert.match(moduleSource,/backupAssertRestorableTable/);
assert.match(moduleSource,/value\.userId!==user\.id/);
assert.match(moduleSource,/value\.checksum!==expected/);
assert.match(moduleSource,/لا تُحذف أي بيانات حالية/);
assert.match(moduleSource,/conversationArchive/);
assert.match(moduleSource,/BACKUP_SCHEMA_VERSION=4/);
assert.match(moduleSource,/backupPreflightAttachmentIntegrity/);
assert.match(moduleSource,/crypto\.subtle\.digest\('SHA-256',bytes\)/);
assert.match(moduleSource,/فشلت بصمة SHA-256 للمرفق قبل الاستعادة/);
assert.match(moduleSource,/محتوى مختلف؛ أوقفنا الاستعادة دون استبداله/);
assert.ok(moduleSource.indexOf('await backupPreflightAttachmentIntegrity(backup,user,available)') < moduleSource.indexOf('const staged=await backupStageRestoreAttachments(backup,user,available)'), 'Attachment integrity preflight must complete before provisional uploads.');
assert.match(moduleSource,/messages:\[\],pins:\[\]/);
assert.doesNotMatch(moduleSource,/from\(['"]message_reactions['"]\)/);
assert.doesNotMatch(moduleSource,/summary\.archive\.reactions|archive\.reactions/);
assert.match(moduleSource,/!\[1,2,3,4\]\.includes\(value\.schemaVersion\)/);
assert.doesNotMatch(moduleSource,/reaction/i);
assert.match(moduleSource,/backupStageRestoreAttachments/);
assert.match(moduleSource,/backup_restore_atomic/);
assert.match(moduleSource,/upload\(item\.path/);
assert.match(moduleSource,/upsert:false/);
assert.match(moduleSource,/backupVerifyStorageBytes/);
assert.match(moduleSource,/backupCleanupStagedObjects/);
assert.match(moduleSource,/compensate:item\.bucket!==\x27chat-media\x27/);
assert.match(moduleSource,/definiteRollback/);
assert.doesNotMatch(moduleSource,/\.truncate\(/);
assert.doesNotMatch(moduleSource,/localStorage|sessionStorage|refresh_token|access_token/);
assert.match(restoreMigration,/CREATE OR REPLACE FUNCTION public\.backup_restore_atomic/);
assert.match(restoreMigration,/SECURITY INVOKER/);
assert.match(restoreMigration,/auth\.uid\(\)/);
assert.match(restoreMigration,/patch_my_user_settings/);
assert.match(restoreMigration,/ON COMMIT DROP/);
assert.match(restoreMigration,/REVOKE ALL ON FUNCTION public\.backup_restore_atomic/);
assert.match(restoreMigration,/GRANT EXECUTE ON FUNCTION public\.backup_restore_atomic\(jsonb\) TO authenticated/);
assert.doesNotMatch(restoreMigration,/DELETE FROM public\.|TRUNCATE/);
assert.ok(restoreMigration.indexOf("INSERT INTO public.user_classification_rules") < restoreMigration.indexOf("INSERT INTO public.private_conversation_notes"), "Rollback test must fail after an earlier relational write.");

assert.match(browserRunner,/runBackupRestoreBrowserE2E/);
assert.match(browserHarness,/BACKUP_RESTORE_ENCRYPTED_EXPORT=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_DATA_RECOVERY=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_IDEMPOTENCY=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_CROSS_ACCOUNT_ISOLATION=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_TAMPER_REJECTION=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_ATOMIC_ROLLBACK=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_ATTACHMENT_INTEGRITY=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_AVATAR_INTEGRITY=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_STORAGE_COMPENSATION=PASSED/);
assert.match(browserHarness,/tamperedEnvelope\.ciphertext/);
assert.match(browserHarness,/chat_lists/);
assert.match(browserHarness,/chat_list_items/);
assert.match(browserHarness,/dependent list item/);
assert.match(browserHarness,/delete\(\)\.eq\('id', ruleId\)/);
assert.match(browserHarness,/waitForEvent\('download',/);
assert.match(browserHarness,/exportFailurePromise/);
assert.match(browserHarness,/Application backup export failed/);
assert.doesNotMatch(browserHarness,/SERVICE_ROLE_KEY|SUPABASE_ACCESS_TOKEN|SUPABASE_PROJECT_ID/);


const scripts=[...index.matchAll(/<script[^>]*src=["']([^"']+)["']/g)].map(m=>m[1]);
const backupAt=scripts.indexOf("./modules/backup-restore.js");
const membershipAt=scripts.indexOf("./membership.js");
const backupLazyDeclared=/backupRestore:\s*["']\.\/modules\/backup-restore\.js["']/.test(index);
const backupLazyScheduled=index.includes("loadStartupModule('backupRestore')");
const bootFinished=index.indexOf("document.documentElement.classList.remove('auth-booting')");
const optionalScheduler=index.indexOf("scheduleOptionalStartupModules();");
assert.ok(
  (backupAt>membershipAt) || (backupAt===-1 && backupLazyDeclared && backupLazyScheduled && optionalScheduler>bootFinished),
  "backup module must load after the authenticated startup decision or through its idle scheduler"
);
assert.ok(worker.includes('new URL("./modules/backup-restore.js", base).href'));
assert.match(worker,/CACHE_VERSION = "v[0-9]+"/);
console.log("Encrypted backup/restore integration source checks: PASS");
