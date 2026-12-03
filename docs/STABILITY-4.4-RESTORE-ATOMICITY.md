# STABILITY-4.4 — Restore atomicity and attachment integrity

## Implemented in this branch

- Backup schema v4 records a SHA-256 digest for each exported binary attachment.
- The parser validates the digest field shape for schema v4 while retaining compatibility with backup schema v1–v3.
- Restore performs a full eligible-attachment preflight before the first database write:
  - decoded byte length must equal the manifest size;
  - SHA-256 must match the manifest;
  - if the destination object already exists, its bytes are downloaded and compared by size and SHA-256;
  - a conflicting existing object causes a fail-closed abort; it is never overwritten.
- Source integration checks assert that preflight precedes database writes.

## Atomicity boundary — explicit non-claim

This branch does **not** yet claim fully atomic restore. The current application writes multiple relational tables through separate PostgREST requests, while Storage uploads are separate operations. A browser-side sequence cannot turn those requests into one PostgreSQL transaction.

True database atomicity requires one narrowly scoped authenticated PostgreSQL RPC that validates the caller and applies the complete prepared relational restore payload in a single transaction. Storage still needs a two-phase/compensating protocol: upload and verify staged objects first, execute the DB RPC, then clean staged objects on DB failure; cleanup failures must be surfaced as incomplete compensation. The reverse ordering risks committed DB references to missing objects.

No production database, hosted Storage, migrations, or credentials were changed by this branch. The SQL RPC must be implemented and replay-tested only against disposable local Supabase before this phase can be called complete. Existing v1–v3 backups remain readable; their binary content is verified against the decoded backup bytes and existing destination objects, but cannot be checked against a historical per-object manifest digest because those versions did not store one.
