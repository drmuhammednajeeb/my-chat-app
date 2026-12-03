# Backup Restore Reconciliation Edge Function

This worker removes only backup-created, unreferenced objects from the `avatars` and `conversation-documents` buckets.

## Authentication

- Deploy with JWT verification disabled; the function uses Supabase secret-key mode.
- The caller must provide the project's default `sb_secret_...` key in the `apikey` header.
- The function also verifies the existing Vault-backed `message_cleanup_token` through `verify_message_cleanup_token`.
- Never expose either credential to the browser or commit it to source.

## Activation order

This repository change does not deploy or schedule the worker.

After separate production approval only:

1. Confirm the existing message-cleanup Vault secrets are provisioned.
2. Deploy this Edge Function with `supabase functions deploy backup-restore-reconcile --no-verify-jwt`.
3. Apply the reviewed forward migration through the separately approved migration process.
4. As the database owner, explicitly schedule it with:
   `select app_private.configure_backup_restore_reconciliation('https://<project-ref>.supabase.co');`

The scheduler is not invoked by the migration. It writes a dedicated `backup_restore_reconciliation_project_url` Vault secret so the existing message-cleanup scheduler is not redirected, and reuses only the existing backend key and invocation token. The job runs every ten minutes.

## Safety contract

- The browser writes a durable journal before uploading an eligible missing avatar or conversation document.
- Uploads include a restore ID, object ID, and expected SHA-256 in Storage custom user metadata.
- The worker claims only stale/closed restore objects using a lease and unique claim token.
- The database path lock serializes cleanup claims against profile avatar references, document metadata references, and Storage writes.
- A referenced object is retained. Missing objects are checkpointed as complete.
- The worker downloads and verifies byte length and SHA-256 before calling the Storage API to remove an object.
- Missing/mismatched provenance or content is quarantined, never deleted.
- Failed Storage operations remain retryable. A worker crash after Storage deletion is recovered by a later pass that observes the missing object.
- `chat-media` remains under the existing 100-hour message cleanup worker. This worker never touches it.
- No SQL DELETE is issued against `storage.objects`.

## Local validation

The disposable-local runtime test must use loopback Supabase only. It proves journal authorization, metadata provenance, unreferenced cleanup, reference retention, digest quarantine, retry fencing, and crash-after-delete recovery.
