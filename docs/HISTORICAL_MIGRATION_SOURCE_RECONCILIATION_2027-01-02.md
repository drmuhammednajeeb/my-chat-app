# Historical migration source reconciliation — 2027-01-02

## Scope and safety

This review reconciles the production migration ledger with repository provenance. It is a read-only production audit plus repository-source changes on branch `audit/migration-history-reconciliation-20270102`.

- Base `main`: `bb8c3824e5e02a9a53d999f9d47f227bdcb31295`.
- Production project: `lvkeohpuucuklagvwpnq`.
- Production ledger read: 70 entries.
- No production write SQL was executed; no schema, data, ACL, Auth, Storage, Realtime, or project settings were changed.
- No migration was applied, reverted, repaired, or replayed against production.

## Ledger arithmetic

The live ledger contains 70 entries. The registry previously represented only 65 mapped canonical sources in fields named `productionLedgerMigrations` and `productionLedgerCount`, even though the other five entries were represented separately as three alternate versions and two unresolved historical entries.

The corrected inventory makes the distinction explicit:

- 70 actual production ledger entries.
- 65 mapped canonical source files.
- 3 name-matched alternate-version entries.
- 2 historical source-recovery gaps.
- 18 forward migrations still not applied to production.
- 1 Stage 3 ACL remediation migration separately gated.

The source registry's top-level execution flags were inconsistent with the release policy. They are now fail-closed: `executionAuthorized=false` and `productionChangesAllowed=false`. PR #139 is recorded as merged, consistent with GitHub's merge record.

## Gap A — 20261117083059 / message_auto_cleanup_100h_storage

### Evidence recovered

- Production ledger records version `20261117083059`, name `message_auto_cleanup_100h_storage`.
- Merged PR #148 contains the canonical cleanup implementation at `supabase/migrations/20261117130000_message_auto_cleanup_100h_storage.sql`.
- Source blob: `48367150d850cede08414b89fe9f35328fea1125`.
- PR #148 merge commit: `25812648d255c45c600a3f4674b184a597837c62`.
- Read-only production catalog inspection confirms the cleanup queue, RLS, queue constraints, indexes, worker functions and service-role RPC wrappers are present.

### Remaining limitation

The production ledger version (`08:30:59`) does not match the canonical source filename version (`13:00:00`). Later migration `20261119130000_increase_message_cleanup_http_timeout.sql` also changes worker configuration. The recovered PR source is therefore a strong provenance candidate, but the exact SQL body originally applied under `20261117083059` is not proven byte-identical.

**Disposition:** source candidate recovered; retain the ledger entry as unresolved until the original SQL export, Git bundle, or a reliable application record proves the body/version mapping. Do not create a new executable migration for this already-applied ledger version.

## Gap B — 20261117103144 / fix_conversation_image_extension_validation

### Evidence recovered

- Production ledger records version `20261117103144`, name `fix_conversation_image_extension_validation`.
- Merged PR #149 contains a later forward candidate at `supabase/migrations/20261113060002_fix_conversation_image_extension_validation.sql`.
- Source blob: `aef5523972214dab0e4c8a90d12c252b7c586373`.
- PR #149 merge commit: `d07232c719d3cf8913b52faf5399f4ade7cab289`.

### Catalog parity result

A read-only production probe found `standard_conforming_strings=on` and verified that the single-backslash literal-dot regex matches `sample.jpg`, while the double-backslash expression does not.

Both installed production functions — `app_private.validate_conversation_image_path()` and `app_private.set_conversation_image_impl(uuid,text)` — still contain the double-backslash expression. The production catalog therefore does not match the later forward candidate's corrected regex.

**Disposition:** parity failed. The production ledger name must not be treated as proof that the correction is present. Keep the original ledger entry unresolved and keep `20261113060002` marked as a forward migration not applied to production. This is a production defect finding, not authorization to repair production.

## Next evidence required

The repository does not contain the original body for either historical ledger version. The project conversation records a local Git mirror and all-refs bundle under:

- `D:\BizmindMakers\RestoreTest_20261117\Git\my-chat-app-restored.git`
- `D:\BizmindMakers\RestoreTest_20261117\Git\my-chat-app-all-refs.bundle`

Those local paths are not accessible to this repository audit. To finish exact source recovery, inspect the bundle for the original migration files and commit/tree history, then compare their Git blob hashes to the recovered PR candidates. If the source is absent there too, preserve an explicit catalog-reconstruction record rather than inventing an original migration body.

## Acceptance gate

This phase is not complete while either historical entry lacks defensible source provenance and catalog parity. The PR may merge only the corrected inventory, fail-closed safety metadata, and evidence documentation. It must not alter production or mark either unresolved entry as a proven historical source.

## Test coverage

The registry test asserts the live 70-entry ledger count separately from the 65 mapped canonical source count, verifies the three alternate versions and two unresolved entries, and fails if the top-level execution flags become permissive. The disposable runtime and SQL audit workflows remain required PR gates.

The registry's `repository.workingHead` field records the commit that introduced this reconciliation snapshot (`49151d551cd2de9be3458a82bdec2dabec0fad4b`); subsequent test-only and documentation commits do not change that provenance anchor.
