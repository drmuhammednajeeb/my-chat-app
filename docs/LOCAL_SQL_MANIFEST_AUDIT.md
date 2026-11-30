# Local SQL manifest audit

## Canonical discovery

Only `supabase/migrations/` is the executable Supabase CLI migration stream.

Current inventory (2026-11-30):

- **76** canonical CLI migration SQL files.
- **67** production migration-ledger versions.
- **65** production versions mapped to canonical source files.
- **2** production-applied versions remain explicit source-recovery gaps:
  - `20261117083059_message_auto_cleanup_100h_storage`
  - `20261117103144_fix_conversation_image_extension_validation`
- **10** forward-reconciliation migrations and **1** isolated Stage 3 remediation migration are separate from the 67 production-ledger versions.
- `database/archive/` contains **12** SQL files for provenance, pending forward reconciliation, and unapplied proposals. Archived SQL is never part of CLI discovery/replay.
- Duplicate active SQL pairs: **0**.
- Test-only SQL fixtures: **24**, explicitly inventoried and kept separate from production migrations.

The production migration ledger stores version/name metadata, not the original SQL bodies. A catalog-reconstructed or semantically equivalent source must never be described as byte-identical to the original applied SQL unless the original blob is independently recovered and verified.

## Source-recovery review — 2026-11-30

### 1. `20261117083059_message_auto_cleanup_100h_storage`

Status: **OPEN — ORIGINAL SOURCE NOT RECOVERED**.

- The exact canonical file was not found at the recovery branch head or in the inspected #148 merge/PR references.
- Production catalog inspection confirms that the cleanup queue, its constraints/indexes, worker functions, cron job, and Vault secret names are deployed.
- `20261117130000_message_auto_cleanup_100h_storage.sql` is a later forward-reconciliation source. Its presence and semantic overlap do not establish the historical 083059 body or its original object boundaries.
- Do not rename, copy, or relabel the 17130000 file as 083059. Do not synthesize a historical migration until the full production object definitions, ACLs, triggers, indexes, cron command, Vault integration, and dependencies have been compared and the reconstruction is explicitly labeled.

### 2. `20261117103144_fix_conversation_image_extension_validation`

Status: **OPEN — ORIGINAL SOURCE NOT RECOVERED**.

- The exact canonical file was not found at the recovery branch head or in the inspected PR references.
- Read-only production catalog inspection confirms the current validator accepts ordinary `.jpg`, `.png`, and `.webp` suffixes case-insensitively and rejects an invalid suffix. This is evidence of current deployed behavior, not proof of the original 103144 SQL body.
- `20261113060002_fix_conversation_image_extension_validation.sql` is a later forward-reconciliation source and remains marked `productionApplied: false`. It is not a substitute for the historical source and does not prove byte identity.
- Do not add a duplicate production fix. Keep the historical provenance gap open until the original source is recovered or a separately reviewed reconstruction is prepared from complete catalog evidence.

## Audit invariants

- Every mapped production-ledger version has one canonical filename and one recorded Git blob.
- The two unresolved applied versions remain explicit gaps; no inferred SQL body is counted as an original source.
- No duplicate active SQL copies remain.
- The archive is excluded from migration execution and replay ordering.
- Test-only SQL fixtures are explicitly inventoried and remain separate from production migrations.
- Pending forward migrations retain `REVIEW_REQUIRED_NOT_EXECUTION_AUTHORIZED`; local validation does not authorize production execution.
- A current production catalog match proves deployed object state only; it does not prove historical migration provenance or byte-for-byte equivalence.

## Current gate

This branch is a source-recovery and audit-documentation workspace. The 2 historical source gaps remain unresolved, so canonical historical source recovery is **not complete**.

No migration has been applied to production. No production schema, data, ACL, cron job, Vault secret, or Storage object has been modified. No changes have been made to `main`, and no PR has been merged.

A disposable-local replay may validate a candidate source stream only after the candidate files, source registry, dependency DAG, and replay manifest are reconciled. A passing local replay is not production execution authorization.


## Production catalog concordance — 2026-11-30

A read-only inspection of production PostgreSQL 17.11 was completed for both missing migration versions. The full evidence and limitations are recorded in `docs/MIGRATION_SOURCE_RECOVERY_20261130.md`.

- `20261117083059`: 16/16 function bodies from the later `20261117130000` candidate match the installed production `pg_proc.prosrc` bodies after whitespace normalization. The queue's ten columns, six constraints, four indexes, RLS state, three triggers, official-channel flag, notification cascade, reply-to SET NULL contract, pg_net/Vault extensions, active five-minute cron job, Vault secret metadata, and active Edge Function were inspected. The Vault token creation timestamp is corroborating chronology only.
- `20261117103144`: 3/3 function bodies from the later `20261113060002` candidate match production after whitespace normalization. The live image trigger, literal-dot regex behavior, SECURITY INVOKER public RPC, private SECURITY DEFINER helper, empty search_path, and execute ACLs were inspected.
- **Neither historical SQL body was recovered byte-for-byte.** Both remain explicitly unresolved. The later files are semantic reconstruction baselines only and must not be relabeled as the original migrations.
- Production inspection did not read any Vault secret values and made no database changes.
- This branch has not yet received a fresh disposable-local replay; earlier runtime evidence is not certification of this commit.
