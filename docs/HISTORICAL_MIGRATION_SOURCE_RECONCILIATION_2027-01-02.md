# Historical migration source reconciliation — 2027-01-02

## Scope and safety

This review reconciles the live Supabase migration ledger with repository source files. Production access was read-only; all repository changes are on `audit/migration-history-reconciliation-20270102`.

- Base `main`: `bb8c3824e5e02a9a53d999f9d47f227bdcb31295`.
- Production project: `lvkeohpuucuklagvwpnq`.
- Live migration ledger: 70 entries.
- No production write SQL, migration apply, rollback, schema change, data change, ACL change, Auth setting change, Storage change, Realtime change, or project-setting change was performed.
- Top-level registry execution flags are fail-closed: `executionAuthorized=false`, `productionChangesAllowed=false`.

## Important ledger discovery

The production ledger table `supabase_migrations.schema_migrations` stores `statements` and `rollback` columns in addition to version/name metadata.

Read-only inventory confirmed:

- 70 ledger rows.
- 70 rows with a non-empty `statements` array.
- 0 rows without a stored statement body.
- One statement per ledger row.
- 251,212 total SQL characters in the stored statement bodies.

This allows source recovery from the production ledger without reconstructing SQL from the current catalog.

## Reconciliation result

The 70 ledger entries now reconcile as:

- 65 canonical source mappings with exact production version identifiers.
- 5 canonical source mappings applied under alternate production ledger versions.
- 0 unresolved entries among the two historical source-recovery gaps.
- 18 forward migration source files remain in the canonical stream; 5 are already applied under alternate production versions, leaving 13 not applied.
- 1 Stage 3 ACL remediation migration remains separately gated.

### Five alternate-version body comparisons

The SQL body stored in `statements[1]` was extracted read-only and compared using the Git blob SHA-1 calculation against the canonical source file:

| Production version | Canonical source version | Result |
|---|---|---|
| `20261117083059` | `20261117130000` | Exact Git blob match |
| `20261117103144` | `20261113060002` | Exact Git blob match |
| `20261207213221` | `20261207090000` | Exact Git blob match |
| `20261207213227` | `20261207100000` | Exact Git blob match |
| `20261212021340` | `20261212000000` | Match after removing one terminal LF only |

The final comparison differs only by a trailing newline; no SQL token, statement, or executable content differs.

### Conversation-image migration catalog confirmation

The image migration's production statement body matches its canonical Git source exactly. A read-only query of `pg_proc.prosrc` confirmed that both installed functions contain one backslash in the literal-dot regex. With `standard_conforming_strings=on`, the single-backslash expression matches `sample.jpg`; the double-backslash probe does not.

The previous apparent double-backslash finding came from JSON escaping in the tool display, not from the installed function source. The registry now records `PARITY_CONFIRMED`; no production defect or repair is claimed.

## Forward migration handling

The five canonical forward migration files remain in the repository and remain marked as not applied under their exact canonical version identifiers. Their production application is now represented explicitly through `productionAppliedUnderAlternateVersion`, with the matching production version and source-body comparison recorded.

**Do not replay these five canonical files against production.** They are already represented in the production ledger under the alternate versions above. The remaining 13 forward candidates remain unauthorized and require their own independent review and explicit approval before any production execution.

## Other historical source classifications

This PR closes the two explicit historical source-recovery gaps and verifies all five alternate-version mappings. It does not silently upgrade the other `reviewRequiredProductionEntries` that are already labeled as catalog reconstructions, compound-source splits, folded no-op versions, or other historical provenance cases. Those classifications remain visible and separate.

## Tests and acceptance

- Source registry tests assert 70 ledger entries, 65 exact-version mappings, five alternate-version mappings, zero unresolved gaps, and 13 not-applied forward candidates.
- The tests assert all five alternate mappings and their exact or trailing-LF-normalized SQL body comparison.
- Existing SQL audit and disposable-local runtime checks remain mandatory.
- Production remains untouched; no migration is authorized by this PR.

The one normalized body comparison records both byte lengths (production statement 1,027 characters; canonical source 1,028 characters) and confirms the only difference is the canonical file's final LF.

The automated registry checks also verify each alternate entry's production/canonical source mapping, stored statement count, Git blob comparison type, and the absence of unresolved ledger entries.
