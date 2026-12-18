# My Chat App — Architecture Consolidation Master Audit

**Audit date:** 2026-12-18  
**Repository:** `drmuhammednajeeb/my-chat-app`  
**Scope:** PRs #326–#340  
**Integration candidate:** PR #340 — Architecture consolidation: isolate state, Realtime and message lifecycle  
**Status:** Consolidated candidate; PR #340 is the sole integration candidate targeting `main`. Superseded predecessor PRs are closed without merge. Latest exact-head CI passed 14/14 on `df4a8e6a1815bca83d6e02b8d775620abe402ef0` on 2026-12-18, including disposable Supabase replay and successful teardown. This evidence applies only to that exact SHA.

## 1. Executive decision

The PR chain is being consolidated into one integration candidate instead of merging dependent PRs into `main` one at a time. This avoids exposing intermediate states in which later PRs are required to restore source/template consistency or privacy fences.

Only PR #340 is intended to merge to `main`, using squash merge after all applicable checks pass on its exact head SHA and the release side effect is explicitly authorized. PR #326 and PRs #331–#339 have been closed as superseded; none of them was merged. PRs #327–#330 were already closed without merge.

No deployment, production database operation, schema migration, RLS change, RPC change, or Storage change is part of this audit or integration.

## 2. PR disposition

| PR range | Disposition | Reason |
|---|---|---|
| #326 | Closed, not merged | Older, high-commit-count branch; its four later state-snapshot improvements were ported into the clean baseline and consolidated candidate. |
| #327–#330 | Already closed, not merged | Earlier draft chain replaced by the clean baseline. |
| #331–#334 | Closed, not merged; included in #340 | Architecture baseline and Realtime extraction chain. |
| #335–#337 | Closed, not merged; included in #340 | State ownership inventory and message lifecycle/race hardening. |
| #338–#339 | Closed, not merged; included in #340 | Clear-before visibility boundary and hide-for-me timeline/pin filtering. |
| #340 | Sole integration candidate | Includes the complete chain plus consolidation fixes and exact-head validation. |

The four files where the current #326 tree had improvements not present in the original #331 snapshot were reconciled into the consolidated baseline:
- `modules/group-settings-state.js`
- `modules/team-state-controller.js`
- `tests/group-settings-state.test.mjs`
- `tests/team-state-controller.test.mjs`

This retains immutable snapshots at the Team and Group Settings ownership boundaries without carrying the old branch's noisy commit history into the integration decision.

## 3. Architecture baseline

The current registry and inventory describe 56 extracted JavaScript modules. The dependency registry distinguishes injected contracts from legacy runtime-global contracts. The existing ownership audit is a static inventory, not a complete runtime ownership proof.

The earlier Core State scan reported:
- 65 initialized top-level keys.
- 68 direct `state.field` references in the scanned source.
- 54 overlapping names.
- 14 reference-only names.
- 11 initializer-only names.

These figures are a baseline for continued work; they do not prove every indirect read, write, alias, closure, Map/Set mutation, or DOM side effect has been captured.

Remaining shared-state domains include the message timeline and paging metadata, reply-parent caches, Custom Lists compatibility state, and some Composer mirrors. These must be handled through explicit owner contracts rather than another broad rewrite.

## 4. Realtime consolidation

The integration candidate includes:
- Conversation Realtime lifecycle ownership.
- Conversation event registration extraction.
- Personal-chat event registration extraction.
- Existing session and conversation identity fences.

The extraction keeps the application’s existing Realtime event behavior while moving registration/lifecycle boundaries out of the large inline Core script. It does not claim that every Realtime callback has been fully isolated from Core State.

## 5. Message lifecycle and privacy boundaries

The consolidated chain includes request/session/timeline fences for:
- Initial message loading and older-page pagination.
- Realtime inserts and newer revisions arriving during history-window rebuilds.
- Clear-before invalidation of stale in-flight work.
- Hard-delete tombstones and rollback filtering.
- Hide-for-me removal from timeline, pin hydration, and reply-parent caches.
- Private-reply source visibility checks, failing closed when hidden-message readiness is unknown.

### Jump-to-message extraction

The asynchronous history-window rebuild now belongs to `BizmindMessageLoader.jumpToMessage` in `modules/message-loader.js`. The Core entry point is a compatibility facade that injects the timeline store, renderer, metadata loaders, and visibility/tombstone predicates.

The loader:
- Rejects requests when hidden-message readiness is not confirmed.
- Rechecks account and conversation identity after asynchronous boundaries.
- Preserves realtime inserts and newer revisions.
- Excludes hidden and hard-deleted rows from the rebuilt window.
- Uses the timeline store as the only mutation boundary for the active message collection.

Focused tests cover the visible-row fast path, fail-closed readiness, and reconciliation of realtime, hidden, and hard-deleted rows.

## 6. Source-of-truth and build consistency

`index.template.html` is the source used by `scripts/assemble-html.mjs`. The main inline application script in `index.html` and `index.template.html` has been checked for exact content equality.

The clear-before and hide-for-me behavior was synchronized into the template rather than being left only in the generated HTML.

The main inline application script is currently **214,245 characters**, below the existing **215,000-character** architecture ceiling. Jump-to-message window rebuilding was extracted to `modules/message-loader.js` to preserve this guardrail rather than raising the ceiling.

Because the extracted module is precached, the service-worker shell cache was advanced to **v114**, and cache-version contract tests were updated accordingly.

## 7. Verification and acceptance gate

The earlier exact-head runs exposed real failures, which were not waived:
- Browser fixture did not declare hidden-message readiness after the fail-closed guard was tightened.
- Core State ownership test found a direct message-collection assignment in the clear-before invalidation path.
- A rollback test detected a needless array identity change when no hard-deleted rows existed.
- Tests still assumed jump-to-message logic lived inline in the HTML.
- Several cache-contract tests still expected the previous service-worker version.

The candidate was corrected by:
- Setting the browser fixture to an explicitly ready state.
- Routing clear-before through `MessageTimelineStore.clear()`.
- Preserving the original message-array identity when rollback has no tombstones to filter.
- Moving jump-to-message implementation into `MessageLoader` and updating tests to exercise the module contract.
- Updating all discovered service-worker version assertions to v114.

**Previous exact-head verification — 2026-12-18:** GitHub Actions returned 14/14 applicable workflows with `success` on `4b975c8acce810ed5edce330f32b31433c621e86`, including disposable local Supabase replay and successful teardown. This evidence applied only to that exact head and is superseded by the follow-up hardening below.

## 8. Follow-up hardening — jump-to-message optional metadata

- Source review found that `jumpToMessage` committed the new timeline and cleared the reply-parent cache before awaiting the optional parent-row lookup. A failed lookup could therefore return failure with the in-memory timeline changed while the old DOM remained visible.
- Moved the timeline/cache commit until after the parent lookup settles and the user/conversation/hidden-message guards are rechecked.
- Parent lookup and pin/private-reply/reaction hydration are treated as optional metadata, consistent with the initial message loader: failures are logged and do not block rendering authoritative message rows.
- Added a regression test that forces the reply-parent query to fail and asserts that the operation completes with matching timeline/DOM state, no stale parent cache, and no error toast.
- Updated the precached shell version to **v114** and its lifecycle contract assertion.
- Exact-head CI was rerun on `df4a8e6a1815bca83d6e02b8d775620abe402ef0`: all 14/14 applicable workflows completed successfully.
- The disposable local Supabase workflow completed both replay and mandatory stack teardown; all job post-steps also completed successfully.
## 9. Merge and release controls

1. Do not merge PRs #326 or #331–#339 individually.
2. Do not merge #340 while any applicable exact-head check is queued, running, skipped unexpectedly, or failing.
3. Once all required checks pass and mergeability is confirmed, mark #340 ready for review. This has been done.
4. PRs #326 and #331–#339 have already been closed as superseded; they remain unmerged.
5. Squash-merge #340 to `main` only after explicit approval of the Vercel production release side effect. The production project currently has `BIZMIND_VERCEL_STANDBY_APPROVED=true`.
6. Verify the resulting `main` commit and post-merge checks if release is authorized. Do not manually initiate a deployment or production database action.

**Acceptance status:** Technical CI acceptance passed 14/14 on exact HEAD `df4a8e6a1815bca83d6e02b8d775620abe402ef0`. The current PR is mergeable and open. Human review and explicit release authorization remain required before merge.
