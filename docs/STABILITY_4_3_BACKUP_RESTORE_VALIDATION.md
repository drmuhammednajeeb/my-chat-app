# STABILITY-4.3 — Backup and Restore Integrity Validation

## Baseline and isolation

- Base commit: `d3d15d8fe822f117bce06bcb23161458dd5d12a5` (STABILITY-4.2 merge).
- Work branch: `engineering/stability-4-3-backup-restore-20261203`.
- All runtime verification runs inside the existing disposable local Supabase workflow.
- The workflow creates a temporary Supabase project with loopback-only API and PostgreSQL endpoints, replays the reviewed local migration plan, provisions synthetic Auth users, and destroys the stack in an `always()` cleanup step.
- The backup browser harness uses the authenticated local application client. It contains no service-role key, hosted project reference, cloud token, or production endpoint.
- No production database, Auth, Storage, RLS, migration history, account, or user data is accessed or changed.

## Existing backup format and restore contract

The existing application module `modules/backup-restore.js` exports a versioned encrypted JSON envelope using AES-256-GCM, PBKDF2-SHA-256 (310,000 iterations), and a SHA-256 payload checksum. The current format version is 3.

The export contains account-scoped personal tables, a profile snapshot, a read-only conversation archive, and eligible owned attachment binaries within configured size limits.

Restore is intentionally merge-only. It does not delete or truncate existing records. It restores supported profile fields and account-owned personal settings, labels, classifications, notes, starred-message references, custom lists/list items, and eligible account-owned storage objects. Rows are rebound to the authenticated account and conversation-dependent rows are restricted to conversations the account can still access.

The conversation archive is not replayed into live tables: conversations, messages, memberships, pins, and other shared conversation history remain archive-only. Notifications are exported for reference but are not reinserted. Shared channel assets are not copied as personal files. These are current product boundaries, not proof that those records have been restored.

## Test fixture integrity

The disposable Storage RLS probe now invokes the authorized secure-delete RPC to detach its synthetic `chat_messages` reference before removing the corresponding `chat-media` object. This prevents a later backup export from encountering a dangling attachment path left behind by an earlier test. The cleanup is confined to synthetic records in the temporary local stack.

## Real browser restore test

The local browser E2E harness now exercises the actual encrypted backup/restore interface against the disposable local Supabase runtime:

1. Seed synthetic personal classification data and a custom list with a dependent conversation-list item for account A; seed a separate record for account B.
2. Create and download an encrypted backup through the application UI.
3. Attempt to restore account A's file while authenticated as account B; verify the owner mismatch is rejected and neither account's data is changed.
4. Delete the backed-up account A records from the disposable database.
5. Create an unrelated post-backup row to verify merge-only behavior.
6. Restore the downloaded file through the real UI and verify the deleted record values/identity and the custom-list relationship are recreated.
7. Verify unrelated existing data and account B's data remain unchanged.
8. Restore the same file again and verify the operation is idempotent and does not duplicate records.
9. Remove the temporary downloaded backup artifact in the test runner's temporary directory.

The runtime emits explicit markers:
- `BACKUP_RESTORE_ENCRYPTED_EXPORT=PASSED`
- `BACKUP_RESTORE_DATA_RECOVERY=PASSED`
- `BACKUP_RESTORE_IDEMPOTENCY=PASSED`
- `BACKUP_RESTORE_CROSS_ACCOUNT_ISOLATION=PASSED`
- `BACKUP_RESTORE_RESULT=PASSED`

These markers are accepted only when the browser flow and its database assertions complete successfully.

## Known limitations requiring separate engineering decisions

- Restore is a sequence of authenticated API writes, not one database transaction. A mid-restore failure can leave earlier sections restored; the UI already warns that partial progress may have occurred. This phase validates recoverability and repeatability but does not claim atomic rollback.
- Export reads multiple tables and storage objects over separate requests; it does not obtain a single database snapshot across the entire export. Concurrent writes during export can therefore produce a temporally mixed backup.
- Shared conversations/messages and notifications are archive-only as described above. Restoring them would require a separate, explicitly designed conflict, membership, ownership, and authorization policy; this phase does not silently reinsert shared data.
- The new browser scenario verifies actual row and relationship restoration. It does not claim exhaustive binary attachment recovery or disaster recovery of the full hosted project.

## Acceptance boundary

STABILITY-4.3 is not considered validated until GitHub Actions completes the disposable local Supabase replay and the full browser restore scenario successfully, with the markers above and the existing zero-cloud/zero-production-request assertions. No merge or production operation is implied by this document.
