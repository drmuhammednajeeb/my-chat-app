# Phase 2 — index.html architecture boundary review

## Scope and safety
- Base: `main`, source snapshot `a9c97439b36c450da1fd042f88fd66bccf825e12`.
- Isolated branch and PR; no merge, production deployment, or production database changes.
- Incremental mapping, a low-risk pure utility extraction, and repeatable guardrails precede larger feature extraction.

## Before
- Entry file: 2,981 lines, 310,090 characters.
- Main inline application script: 256,352 characters / 2,672 lines.
- 233 function declarations/function-like definitions detected by text scan (not AST).
- 11 existing JS feature modules.
- Implicit shared dependencies: `state`, `supabaseClient`, DOM lookup, and direct global calls.
- Classic scripts share global scope; no ES-module import graph in this entry path, so global coupling is the primary boundary risk.

## Responsibility/dependency map
| Boundary | Existing owner | Coupling / notes |
|---|---|---|
| Runtime/deployment | `deployment-config.js`, `modules/runtime-config.js` | Must remain ahead of client/bootstrap |
| Shell/auth/session | Core inline script; `auth-light.js`, `auth-error-messages.js` | Shared state, membership, startup orchestration |
| Messages lifecycle | `message-loader.js`, core rendering/send/edit/realtime | Active-conversation lifecycle and shared state; high risk |
| Reactions | `message-reactions.js` | Existing module boundary |
| Voice/audio | `voice-recorder.js`, `audio-player.js` | DOM/media lifecycle |
| Profile/status/images | `profile-status-and-conversation-images.js`, `status-workspace.js` | Shared state/service coupling |
| Backup/restore | `backup-restore.js` | Large, sensitive module with state/client/toast globals |
| Updater | `app-updater.js` | Existing updater boundary |
| Membership | `membership.js` | External script; further boundary analysis needed |
| Conversation workspace | Core inline script | Notes, documents, labels, classification rules |
| Admin/team/group | Core inline script | Global state/client and DOM event wiring |

## Extraction executed
- Moved the pure password-strength calculation into `modules/password-strength.js`.
- Extracted signup display-name normalization and validation into `modules/signup-name-validation.js`, preserving the two-to-three-part Arabic/Latin validation contract and Unicode NFC/whitespace normalization.
- UI wrapper delegates through `window.BizmindPasswordStrength.calculate()`.
- Module exposes a frozen facade, with no imports/exports and classic-script compatibility.
- Loaded before the inline core script; focused tests cover empty, short, medium, strong and very-strong cases.
- This is an incremental proof, not a claim that the core script has been modularized.

## Guardrails
- `scripts/audit-index-architecture.mjs`: repeatable source contract audit.
- `tests/index-architecture.test.mjs`: extraction and ordering tests.
- Dedicated CI workflow.
- Main inline-script ceiling 260,000 characters is temporary and should be reduced as later extractions proceed.

## Rules for future extraction
1. Runtime config must precede client initialization.
2. Modules expose narrow facades; avoid adding undocumented globals.
3. Shared mutable state stays core-owned until a deliberate facade is designed.
4. Feature modules should not bind against partially constructed DOM.
5. Async callbacks must fence session/conversation changes.
6. Extract one responsibility at a time with behavior contracts.
7. No wholesale rewrite or backend/schema changes in this phase.

## Phase 2 score — after Wave 3 (200)
| Dimension | Before | After | Evidence |
|---|---:|---:|---|
| Responsibility/dependency mapping | 15/50 | 40/50 | Observed boundary inventory |
| Module/API boundary design | 15/50 | 45/50 | Narrow pure-utility facades |
| Actual decomposition | 15/50 | 40/50 | Three responsibilities incrementally extracted; inline core remains large |
| Repeatable guardrails/tests | 15/50 | 45/50 | Audit, focused tests, dependency inventory, precache and CI |
| **Total** | **60/200** | **170/200** | Partial phase; more extraction required |

Score is an evidence-weighted engineering rubric, not a reliability metric. Phase 2 is not closed.


## Wave 3 extraction
- Extracted the database query/filtering portion of active-conversation search into `modules/conversation-search.js`; UI rendering and message-jump behavior remain core-owned.
- Narrow API: `searchConversationMessages({client, conversationId, query, clearedBefore, hiddenIds, isCurrent})`; preserves the conversation scope, substring match, cleared-history boundary, chronological ordering, 30-result limit, hidden-message filtering and stale-request fence.
- Loaded before the inline core and precached in service-worker cache v52.
- Added isolated tests for API shape, invalid input, query contract, hidden-message filtering, stale fencing, errors and script load ordering.
- Wave 3 score: 170/200 (rubric assessment, not reliability measurement). Before Phase 2 60/200; Wave 2 160/200.


## Wave 4 — Performance analytics extraction
- Extracted local privacy-safe telemetry storage, sample recording and persistence, percentile calculation, summary aggregation (resource/network data), and long-task observer setup into `modules/performance-analytics.js`.
- `index.html` retains a compatibility facade (`recordPerf`, `persistPerfSamples`, `performancePercentile`, `performanceSummary`) so existing call sites remain unchanged.
- Module receives a diagnostics callback rather than owning the diagnostics UI.
- Added standalone tests for API/load ordering, percentile edge cases, bounded samples, persistence, summary, pagehide and precache contract.
- Registered module dependency/inventory; service-worker shell cache bumped to v53.
- Wave 4 completion is pending CI execution and code review. Preliminary score: 180/200 rubric estimate, contingent on tests passing; no merge or production deployment.


## Wave 6 — Older-message pagination boundary (2026-12-02)
- Extracted the older-history pagination lifecycle into `modules/older-message-loader.js`; `index.html` now exposes a narrow compatibility facade and injects the existing state, Supabase client, renderer, metadata loaders, reaction API, rollback and timeline reconciliation callbacks.
- Preserved the stable compound cursor (`created_at` + `id`), cleared-history boundary, reply-parent enrichment, request/conversation fencing, in-flight history registration, rollback ownership, chronological merge, bounded page size (50), timeline reconciliation and scroll-anchor restoration.
- Registered the injected dependency contract and module inventory; added the module to the service-worker shell cache and advanced the cache version from v65 to v66.
- Added focused module API/precondition/pagination tests and moved lifecycle regression tests to exercise the extracted module rather than the removed inline implementation.
- Applied directly to the current `main` snapshot on an isolated branch; PR #200 was used as a behavioral reference only because it is based on an older stacked branch. No merge, deployment, or database changes.


## Wave 7 — Message render data preparation (2026-12-03)
- Created `modules/message-render-preparation.js` as a DOM-free, injected boundary for deriving the message day and sender label, resolving private-reply context, loading/caching reply-parent metadata, and obtaining one-hour attachment signed URLs.
- `renderMessageInternal` delegates preparation before creating message DOM. It retains message row/bubble construction, safe DOM presentation, audio player lifecycle and signed-URL refresh, menus/actions, reactions, pin/gesture rendering, timeline commit, unread-state updates, diagnostics, and the existing conversation/request fence.
- The module checks the active-request fence after each asynchronous reply-parent or Storage operation; reply-parent reads remain best-effort, while signed-URL failures preserve the existing visible fallback.
- Added focused tests for in-memory reply resolution, scoped reply-parent reads, cache ownership, private-reply data, Storage URL expiry/error handling, stale-request cancellation, and module/contract/precache wiring.
- Registered the module at script load order 31, updated the architecture inventory and dependency contract, included the test in CI, and advanced the Service Worker shell cache from v66 to v67.
- Development remains isolated on `engineering/wave7-message-render-preparation-20261203`; no merge, deployment, or database changes.


## Current status after CSS-3 and STABILITY-4.1 baseline (2026-12-03)

The historical counts above describe the Phase 2 snapshot and must not be read as current measurements. The current `main` snapshot is `0f9687f47f307dafa9c09f0ceee4d70a5302f739`.

Current measured values:
- `index.html`: 2,599 lines / 258,149 Unicode characters / 274,107 blob bytes.
- Main inline application script: 220,576 characters; four inline script blocks total 223,822 characters.
- Extracted JavaScript modules: 33; module dependency registry: 33 entries.
- Injected dependency contracts: 17; legacy ambient/global contracts: 16.
- Explicitly inventoried implicit-global modules: six.
- Current Service Worker cache version: `v74`.
- Static IDs: 220, no duplicates; no inline HTML event-handler attributes; no inline style blocks.

CSS-3 is complete on `main`; the original monolithic `app.css` has been split into the ordered module files. This phase-2 document remains a historical record of the JavaScript decomposition waves and does not supersede the current measurements in [STABILITY-4.1 Engineering Baseline](STABILITY_4_1_ENGINEERING_BASELINE_2026-12-03.md).

The next JavaScript decomposition must be driven by dependency ownership and regression coverage, not file size alone. Do not extract authentication, message lifecycle, Realtime, or media in the same change as any feature modification.
