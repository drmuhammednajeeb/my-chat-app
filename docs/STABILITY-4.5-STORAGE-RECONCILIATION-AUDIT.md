# STABILITY-4.5 — Storage Reconciliation Source Audit

**Review date:** 2026-12-03  
**Repository:** `drmuhammednajeeb/my-chat-app`  
**Reviewed ref:** `main`  
**Reviewed commit:** `bc349af5add87eea9e352e69667a93bac031dd92`  
**Review branch:** `engineering/stability-4-5-storage-reconciliation-20261203`

## 1. Review boundary

This is a source-level review of the backup/restore path, Storage bucket references, database references, current cleanup queue, Edge Function worker, migration registry, and disposable-local test harness. It is not a production Storage inventory and does not prove that any particular object is currently orphaned.

No application code, SQL migration, production database, hosted Storage object, Vault secret, cron job, Edge Function deployment, or hosted setting was changed during this review.

## 1A. Implementation status after the source audit

The audit above records the pre-change `main` baseline at `bc349af5`. The following implementation has since been authored on the isolated review branch only; it has not been merged, deployed, or applied to a hosted database.

| Deliverable | Current branch state |
|---|---|
| Private restore journal | Added `app_private.backup_restore_sessions` and `app_private.backup_restore_objects` |
| Authenticated lifecycle RPCs | Added prepare, touch, finish, and upload-conflict retention |
| Worker control plane | Added service-role-only claim/complete RPCs with expiring claim tokens |
| Path fencing | Added advisory-lock coordination for profile avatar references, document references, and Storage writes |
| Provenance | Uploads carry restore/session/object IDs and expected SHA-256 in Storage user metadata |
| Reconciliation worker | Added `supabase/functions/backup-restore-reconcile`; it downloads and verifies exact bytes before Storage API removal |
| Backup client | `modules/backup-restore.js` now journals eligible missing avatars/documents before upload and closes the journal around the atomic RPC result |
| Retry/crash handling | Stale sessions with no Storage object can be safely retired on a later retry; stale upload markers are fenced |
| Existing message cleanup | Unchanged; `chat-media` remains under the existing 100-hour worker |
| Scheduler | Owner-only explicit configuration function added; it is not called by the migration and uses a dedicated Vault project-URL secret |
| Production | No migration applied, no Vault secret written, no cron job scheduled, no Edge Function deployed, and no hosted Storage/database touched |

The implementation remains **runtime-validation pending**. The disposable-local SQL replay, Storage API lifecycle tests, path-race tests, crash-after-delete recovery, browser regression, and GitHub Actions must all pass on the final PR head before the phase can be accepted.

## 2. Storage bucket inventory and ownership map

The existing Storage audit records six buckets:

| Bucket | Visibility | Current application reference / owner | Included in personal backup restore |
|---|---|---|---|
| `avatars` | Public | `profiles.avatar_url`; user path is `<user-id>/avatar` | Yes |
| `chat-media` | Private | `chat_messages.attachment_path`; path is conversation/user scoped | Yes |
| `conversation-documents` | Private | `conversation_documents.storage_path`; path is conversation/user scoped | Yes |
| `conversation-avatars` | Private | `conversations.image_path`; group/channel image workflow | No |
| `profile-status-media` | Private | `profile_statuses.image_path`; expiring status media | No |
| `channel-avatars` | Private | Legacy compatibility reference; no active upload path found in the reviewed application modules | No binary restore path |

The bucket visibility, size limits, and existing Storage policy findings are documented in `docs/STORAGE_BUCKET_RLS_AUDIT_2026-11-19.md`. This phase does not change bucket configuration or retention policy.

### Backup format scope

`modules/backup-restore.js` exports binary objects from:
- `chat-media`, deduplicated from non-deleted message attachment references;
- `conversation-documents`, from document metadata rows;
- `avatars`, from the current user's public profile-avatar URL.

The backup validator also recognizes `channel-avatars` as a historical bucket identifier, but the current staging/restore implementation does not restore that bucket. Shared conversation avatars and profile-status media are not included in the personal backup attachment collection. STABILITY-4.5 must not silently broaden this scope.

## 3. Per-object lifecycle

### A. Profile avatars — `avatars`

1. The profile uploader writes to `<user-id>/avatar` with `upsert: true`.
2. It then updates `profiles.avatar_url` with the public URL and a cache-busting query parameter.
3. Backup export parses the public URL back to a bucket-relative path and exports the bytes and SHA-256 digest.
4. Restore verifies the path belongs to the authenticated user, uploads only when the object is missing, verifies downloaded bytes, and then passes the new avatar URL to `backup_restore_atomic`.
5. A definitive relational failure currently attempts client-side compensating deletion. An ambiguous RPC result intentionally preserves the uploaded object.

**Reference authority:** the current `profiles.avatar_url` value. A cleanup worker must parse the bucket-relative path rather than compare the full cache-busted URL naively.

### B. Message attachments — `chat-media`

1. The message uploader writes a new object under `<conversation-id>/<user-id>/...` with `upsert: false`.
2. The message row stores the path in `chat_messages.attachment_path`.
3. Backup export includes only objects referenced by non-deleted messages in conversations where the account is a member.
4. Restore verifies message ownership and an existing message reference before uploading a missing object.
5. The current restore code deliberately does not compensate-delete a newly restored `chat-media` object on RPC failure, because the pre-existing message row still references that path.

**Existing recovery authority:** the message cleanup queue already handles unreferenced `chat-media` objects after the existing 100-hour threshold. It excludes objects referenced by messages, uses a path-level lock/fencing protocol, and deletes through the Storage API. This behavior must remain unchanged.

**Decision:** do not put `chat-media` into the new backup-restore orphan journal. It is not an unreferenced provisional object in the restore case; it repairs a path already referenced by a message. If that message is later removed and the object becomes orphaned, the existing message cleanup system remains responsible for it.

### C. Conversation documents — `conversation-documents`

1. Upload path is `<conversation-id>/<user-id>/<uuid>-<sanitized-name>`.
2. The authoritative database reference is `conversation_documents.storage_path`, with `owner_id` and `conversation_id`.
3. Normal upload creates the Storage object first and inserts metadata second; a failed metadata insert attempts immediate object removal.
4. Restore validates owner, conversation membership, path, and matching archived document metadata; it uploads the missing object before the atomic relational RPC inserts the metadata row.
5. A crash after successful upload but before the RPC result can leave an object without a metadata row.

**Reference authority:** `conversation_documents.storage_path`. The cleanup worker must not infer ownership from the path alone; it must also require a matching restore journal entry and Storage user-metadata provenance marker.

### D. Excluded buckets

- `conversation-avatars` is managed by the conversation image workflow and `set_conversation_image`; its database reference is `conversations.image_path`. It is outside personal backup restore.
- `profile-status-media` is managed by `profile_statuses.image_path` and status expiry; it is outside personal backup restore.
- `channel-avatars` is retained as a legacy compatibility bucket in validation, but no current binary restore path was found. No object or bucket cleanup is authorized by this phase.

## 4. Existing cleanup infrastructure

The repository already contains a separate message-retention subsystem:

- `app_private.message_cleanup_queue` supports message and `chat-media` orphan work.
- The enqueue function uses the existing 100-hour policy and excludes referenced message paths.
- The claim/complete/release path uses claim tokens, leases, and path-level locking in the forward cleanup migration.
- `supabase/functions/message-auto-cleanup/worker-core.mjs` deletes through `storage.from('chat-media').remove(...)`, checkpoints the Storage deletion, and then completes relational cleanup.
- `supabase/functions/message-auto-cleanup/index.ts` authenticates its internal invocation using the secret-key mode and `verify_message_cleanup_token`.
- The existing worker does not cover unreferenced `avatars` or `conversation-documents` created during backup restore.

A separate restore journal is therefore justified for the two relevant buckets. It must not broaden or modify the message retention policy.

## 5. Confirmed crash window

The pre-change `main` implementation staged missing Storage objects before calling `backup_restore_atomic`. PostgreSQL changes are atomic, but Storage is a separate service. The isolated STABILITY-4.5 branch now adds the durable journal described in section 1A.

The current behavior is intentionally conservative:
- definitive SQLSTATE/PostgREST failure: client attempts compensating removal of newly uploaded unreferenced avatar/document objects;
- ambiguous RPC outcome or process/network interruption: uploaded objects are preserved to avoid deleting assets after a commit that may have succeeded;
- message media referenced by an existing message is preserved even after a definitive relational failure.

Consequently, the pre-change baseline could leave an unreferenced avatar or conversation-document object without a durable server-side record of the restore attempt. The branch implementation adds that record and a reconciliation worker; its behavior is not accepted until the pending runtime tests pass.

## 6. Design constraints for STABILITY-4.5

The implementation phase should satisfy all of the following:

1. **Durable intent before upload:** create a private, account-scoped restore journal and object rows before uploading any eligible missing `avatars` or `conversation-documents` object.
2. **Storage provenance:** upload with custom Storage user metadata containing the restore ID, object ID, and expected SHA-256. Supabase Storage JS upload options support custom metadata; the runtime test must prove that the marker is persisted and can be read by the worker's trusted database path.
3. **Reference-aware cleanup:** retain an object whenever `profiles.avatar_url` or `conversation_documents.storage_path` references it. Never delete based only on age or path prefix.
4. **Atomic path fencing:** coordinate the cleanup claim with profile-avatar updates, document metadata writes, and Storage object writes using a shared bucket/path advisory lock and a durable `deleting` state. A new reference or upload must not race past a cleanup claim.
5. **Lease and claim fencing:** use expiring worker leases and unique claim tokens. A stale worker must not complete or release a newer worker's claim.
6. **Content verification:** before deletion, require the expected restore marker and verify byte length plus SHA-256 through the Storage API. Unknown or mismatched provenance is quarantined, never deleted.
7. **Crash recovery:** if Storage removal succeeds but the worker crashes before the journal checkpoint, a later pass must recognize the missing object and finish the journal idempotently.
8. **Retry safety:** failed Storage API operations return to a retryable state without losing the journal or releasing another worker's claim.
9. **Narrow scope:** the new journal handles only `avatars` and `conversation-documents`. `chat-media` remains under the existing 100-hour message cleanup queue. The other buckets remain untouched.
10. **No direct Storage catalog deletion:** all object removals use the Storage API; never issue SQL DELETE against `storage.objects`.
11. **Operational isolation:** the worker is server-side only, reuses the existing Vault-backed internal authentication pattern where appropriate, and is exercised only against loopback disposable Supabase in CI.
12. **No production activation:** the migration remains a forward-only pending source. No production migration, Vault, cron, Edge Function, Storage, or hosted setting is changed by this PR.

## 7. Required failure and concurrency tests

The implementation is not complete until disposable-local tests prove:

- crash after upload completion but before the browser receives/records the upload result;
- definitive relational rollback followed by cleanup;
- ambiguous RPC response after a committed transaction — referenced assets are retained;
- unreferenced avatar/document object with matching journal marker — removed through Storage API;
- profile avatar or document reference committed before cleanup claim — retained;
- concurrent reference write versus cleanup claim — exactly one side wins the path lock; no referenced object is deleted;
- a new Storage upload versus cleanup claim — no upload can be silently deleted by an older claim;
- wrong restore ID, object ID, digest, byte length, or missing metadata — quarantined, not deleted;
- Storage API failure and retry;
- worker crash after Storage deletion but before journal completion;
- duplicate/concurrent worker invocations and stale claim-token rejection;
- cross-account journal access and RPC denial;
- no cleanup of `chat-media`, `conversation-avatars`, `profile-status-media`, or `channel-avatars`.

## 8. Implementation plan and completion state

1. Add the source audit and design record — **complete**.
2. Add the private journal, authenticated lifecycle RPCs, service-role-only claim/complete RPCs, and path-fencing triggers — **implemented on the branch; runtime pending**.
3. Update `modules/backup-restore.js` to register eligible objects before upload, attach provenance metadata, and close the journal around the atomic restore result — **implemented on the branch; browser validation pending**.
4. Add a dedicated server-side reconciliation worker and documented activation order — **implemented on the branch; deployment and scheduling intentionally not performed**.
5. Add SQL contract tests, worker unit tests, disposable-local Storage runtime tests, and browser crash-window E2E coverage — **authored; execution pending**.
6. Register the forward migration in the canonical migration source registry, replay manifest, and reviewed dependency DAG; update regression expectations — **complete on the branch**.
7. Run the disposable local Supabase replay and all affected GitHub Actions. Review the exact final head SHA before opening a non-draft PR — **pending**.

## 9. Known coordination note

At the time of this review, PR #244 is an open draft concerning mixed-batch retry behavior in the existing message cleanup worker. STABILITY-4.5 will use a separate restore reconciliation function and dedicated journal so it does not depend on, overwrite, or silently absorb that unrelated PR. Rebase/merge coordination must be revisited if PR #244 changes the target branch before STABILITY-4.5 is submitted.

## 10. Review conclusion

The source review and branch implementation confirm that the correct target is **crash recovery for unreferenced restore-created profile avatars and conversation documents**, not a generic sweep of all Storage buckets. Existing message media already has a distinct ownership/reference-aware cleanup lifecycle and remains outside this new journal.

The source implementation is now present on the isolated branch, but STABILITY-4.5 is not complete until the final disposable-local SQL replay, Storage API runtime, concurrency/path-fencing, crash-recovery, and browser checks pass on the exact PR head. Production migration execution, Vault setup, cron scheduling, Edge Function deployment, and hosted Storage changes remain unauthorized.
