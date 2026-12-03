#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const [moduleSource,index,worker,browserHarness,browserRunner] = await Promise.all([
  readFile("modules/backup-restore.js","utf8"),
  readFile("index.html","utf8"),
  readFile("service-worker.js","utf8"),
  readFile("tests/staging/local-supabase/backup-restore-browser-e2e.mjs","utf8"),
  readFile("tests/staging/local-supabase/local-browser-e2e.mjs","utf8")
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
assert.match(moduleSource,/crypto\\.subtle\\.digest\\('SHA-256',bytes\\)/);
assert.match(moduleSource,/فشلت بصمة SHA-256 للمرفق قبل الاستعادة/);
assert.match(moduleSource,/محتوى مختلف؛ أوقفنا الاستعادة دون استبداله/);
assert.ok(moduleSource.indexOf('await backupPreflightAttachmentIntegrity(backup,user,available)') < moduleSource.indexOf("supabaseClient.from('profiles').update(profilePatch)"), 'Attachment integrity preflight must run before the first profile write.');
assert.match(moduleSource,/messages:\[\],pins:\[\]/);
assert.doesNotMatch(moduleSource,/from\(['"]message_reactions['"]\)/);
assert.doesNotMatch(moduleSource,/summary\.archive\.reactions|archive\.reactions/);
assert.match(moduleSource,/!\[1,2,3\]\.includes\(value\.schemaVersion\)/);
assert.doesNotMatch(moduleSource,/reaction/i);
assert.match(moduleSource,/backupRestoreAttachments/);
assert.doesNotMatch(moduleSource,/\.truncate\(/);
assert.doesNotMatch(moduleSource,/localStorage|sessionStorage|refresh_token|access_token/);

assert.match(browserRunner,/runBackupRestoreBrowserE2E/);
assert.match(browserHarness,/BACKUP_RESTORE_ENCRYPTED_EXPORT=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_DATA_RECOVERY=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_IDEMPOTENCY=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_CROSS_ACCOUNT_ISOLATION=PASSED/);
assert.match(browserHarness,/BACKUP_RESTORE_TAMPER_REJECTION=PASSED/);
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
assert.ok(backupAt>membershipAt,"backup module must load after membership/application shell scripts");
assert.ok(worker.includes('new URL("./modules/backup-restore.js", base).href'));
assert.match(worker,/CACHE_VERSION = "v[0-9]+"/);
console.log("Encrypted backup/restore integration source checks: PASS");
