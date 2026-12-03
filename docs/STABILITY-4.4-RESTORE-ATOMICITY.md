# STABILITY-4.4 — Atomic relational restore and attachment integrity

## Implemented on this branch

- Backup schema v4 records a SHA-256 digest for each exported binary attachment. Import continues to accept schema v1–v3.
- Restore validates the backup checksum, attachment byte length, v4 SHA-256 digest, ownership/path scope, and any pre-existing destination object's bytes before writing.
- All approved relational restore operations now execute through one authenticated `public.backup_restore_atomic(jsonb)` RPC. It is `SECURITY INVOKER`, uses `auth.uid()`, and retains the existing table grants and RLS policies. Profile fields, account settings, personal preferences, labels, classifications, notes, stars, lists, list items, and document metadata are applied within one PostgreSQL transaction.
- Restore remains merge-only. It does not delete or truncate current rows. Conversation-scoped records are restored only when the authenticated user is still a member of the destination conversation. Label/list child references are remapped to existing same-name destination objects.
- Eligible missing Storage objects are provisionally uploaded with `upsert:false` before the relational RPC, then downloaded and checked against their expected size and SHA-256. Existing identical objects are preserved; conflicting objects are rejected. If the RPC returns a definitive SQLSTATE/PostgREST failure, newly uploaded unreferenced assets (such as avatars and documents) are removed, and cleanup failures are surfaced. A `chat-media` object that restores a path already referenced by an existing message is intentionally retained on failure: it is not an orphan, and deleting a live message attachment would violate the Storage ownership/reference boundary. If the RPC transport outcome is ambiguous (for example, the connection drops before the response), the client preserves provisional objects rather than risk deleting assets after a database commit that may already have succeeded.
- The disposable browser E2E now forces a late database constraint failure and verifies that an earlier rule insert and profile change both roll back. It also removes a synthetic chat-media object after export, restores through the real UI, and compares the restored bytes exactly.

## Transaction boundary and remaining distributed-systems limitation

PostgreSQL relational writes are atomic: the RPC commits all included database changes or rolls them all back. Storage is a separate service and cannot join the PostgreSQL transaction. The client therefore uses pre-commit provisional uploads and compensating deletion for handled RPC/upload failures.

This is not a distributed ACID transaction. A browser/process crash or network loss after an object upload but before the RPC response can leave a provisional object behind; a later reconciliation/sweeper would be needed to guarantee crash-window cleanup. The implementation does not claim that cross-service crash window is eliminated. Existing objects are never overwritten, and failed compensation is explicitly reported.

## Migration and production safety

- The SQL migration is part of this isolated PR branch and is registered as a pending forward migration.
- It is intended for disposable local Supabase replay and runtime tests only.
- No production database, hosted Storage, migration ledger, credentials, or hosted settings were changed.
- The migration is not authorized for production execution by this PR or by local test evidence.

## Compatibility

Existing v1–v3 backups remain readable. Those versions do not contain historical per-object SHA-256 values, so the importer verifies their decoded byte length and compares existing destination objects against the decoded backup bytes; it cannot compare against a digest that was never recorded.
