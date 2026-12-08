# Wave A — Dependency & Load Graph Audit

- Audited branch: `engineering/lazy-loading-module-isolation-20261208`
- Base: `main` at `f757be6e8c370edc465b079deccdb3b674f8e4b1`
- Audit date: 2026-12-08
- Scope: source-only architecture and runtime loading inventory. No runtime behavior changed.

## 1. Repository and branch integrity

- The working branch is one commit ahead of `main`, zero commits behind.
- The only pre-existing branch change is `docs/WAVE_LAZY_LOADING_MODULE_ISOLATION_PLAN.md`.
- `main` remains unchanged.
- The latest main commit is `f757be6e8c370edc465b079deccdb3b674f8e4b1`.
- The six inspected GitHub Actions runs attached to that commit (Message lifecycle regression, Chat regression tests, Module dependency contracts, Architecture safety tests, PWA cache lifecycle, and a second Message lifecycle regression run) completed successfully.
- No production database, Storage, secrets, deployment settings, or hosted runtime were accessed or changed.

## 2. Verified loading baseline

Measured from `index.template.html` on the audited branch:

| Measure | Observed |
|---|---:|
| Extracted JavaScript modules | 40 |
| Dependency-contract entries | 40 |
| Injected dependency modules | 22 |
| Legacy ambient/global modules | 18 |
| External script tags | 43 |
| Inline script blocks | 4 |
| Inline script characters | 201,864 |
| HTML source lines | 2,267 |
| Script tags using `defer` | 3 |
| Script tags using `async` | 0 |
| Modules represented in Service Worker precache | 40 / 40 |
| Service Worker cache version | `v90` |

The 43 external scripts consist of 40 extracted modules, the deployment configuration script, the Supabase UMD client, and `membership.js`. All 40 modules are currently referenced by the HTML source; three use `defer` and the remaining module scripts are classic parser-blocking scripts. There is no existing generic dynamic module loader in the inspected HTML.

The current module registry and HTML script order match exactly: every registered module is referenced once, no module script is unregistered, and no registered module is missing. This is a useful existing guardrail, but it validates static ordering—not runtime readiness, asynchronous initialization, or concurrent load deduplication.

## 3. Current module inventory

The 40 registry entries are:

1. `message-loader.js`
2. `message-timeline-renderer.js`
3. `message-bubble-structure.js`
4. `message-text-sticker-renderer.js`
5. `message-reactions.js`
6. `voice-recorder.js`
7. `audio-player.js`
8. `app-updater.js`
9. `auth-error-messages.js`
10. `auth-light.js`
11. `runtime-config.js`
12. `password-strength.js`
13. `signup-name-validation.js`
14. `conversation-search.js`
15. `performance-analytics.js`
16. `diagnostics-controller.js`
17. `notifications-controller.js`
18. `message-render-preparation.js`
19. `message-lifecycle.js`
20. `user-settings-theme-controller.js`
21. `conversation-workspace.js`
22. `conversation-navigation-controller.js`
23. `conversation-image-policy.js`
24. `profile-status-and-conversation-images.js`
25. `status-workspace.js`
26. `backup-restore.js`
27. `conversation-composer-view.js`
28. `message-media-presentation.js`
29. `message-options-presentation.js`
30. `message-gesture-presentation.js`
31. `message-status-presentation.js`
32. `message-pin-presentation.js`
33. `custom-lists-view.js`
34. `custom-lists-controller.js`
35. `older-message-loader.js`
36. `user-directory-query-policy.js`
37. `user-directory-data-controller.js`
38. `user-directory-view-controller.js`
39. `conversation-organization-controller.js`
40. `conversation-lifecycle-controller.js`

## 4. Dependency and risk findings

### 4.1 Boot-critical / keep eager until proven otherwise

- `deployment-config.js` and `modules/runtime-config.js`: runtime environment validation must precede Supabase initialization.
- Supabase UMD client and the immediate persisted-session restoration path: authentication startup depends on their exact ordering.
- `auth-light.js`, `auth-error-messages.js`, password-strength and signup-name validation: authentication and registration paths must remain available before user interaction.
- `membership.js` and membership validation: access gating is not a presentation-only concern.
- `conversation-workspace.js`, conversation navigation/lifecycle, message loading/lifecycle, notifications and Realtime-related startup: these are tied to core workspace readiness and shared state.
- `voice-recorder.js`, `audio-player.js`, message media and reactions: defer only after all construction, cleanup, rendering and event call sites are converted to explicit awaitable boundaries.

### 4.2 High-coupling / do not defer by script-tag removal

The registry shows broad ambient dependencies on `state`, `supabaseClient`, `toast`, DOM access, and core callbacks. Eighteen modules still declare legacy ambient/global contracts. Several explicit cross-module edges are visible in the registry, including:

- `custom-lists-controller.js` → `custom-lists-view.js`
- `user-directory-data-controller.js` → `user-directory-query-policy.js`
- `older-message-loader.js` → message reactions, pins and timeline/render callbacks
- `conversation-lifecycle-controller.js` → open/close lifecycle callbacks and shared state

The existing registry is not yet a complete static call graph: many callback dependencies are named, but evaluation-time reads, method-time reads, side effects and actual call sites are not distinguished. Those require source-level tracing before selecting a lazy boundary.

### 4.3 Source-traced candidates and side effects

- `conversation-search.js` is the first approved lazy-loading experiment candidate. Its module is a small IIFE that only publishes a frozen `BizmindConversationSearch` facade; the database query runs only when `searchConversationMessages()` is called. The sole core call site is `searchActiveConversation()` (around template line 832), reached from the chat-search input handler (around line 1523), after the user opens the chat-search panel (around line 1516). The function is already async and awaits the query, so the call site can await a readiness loader before invoking the facade. The existing stale-request guard and user-visible error state must remain intact. Keep this module in the Service Worker precache for offline search behavior.
- `app-updater.js` is not a safe first candidate: core invokes `window.BizmindAppUpdater?.start()` during boot (around template line 220). The module owns Service Worker registration, update discovery, waiting-worker activation, focus/visibility checks and a five-minute timer. Moving it requires an explicit lifecycle decision and a tested delay bound, not just idle scheduling.
- `backup-restore.js` is not a safe first candidate: evaluation registers a `DOMContentLoaded` listener (or installs immediately if the event has already fired), and that installer inserts the Backup & Restore button into the profile area. Loading it after `DOMContentLoaded` without an explicit exported installer would miss the event. Its implementation also owns encryption, data export/restore and Storage integrity workflows. A future lazy boundary must explicitly invoke an idempotent installer after readiness.
- `performance-analytics.js` has evaluation-time effects: it reads localStorage to hydrate samples and registers a `pagehide` persistence listener. It is used for boot metrics and must not be deferred without separating the lightweight recorder from optional diagnostics.
- `diagnostics-controller.js` exposes a factory, but the core constructs and calls `init()` during boot (around template line 301); it attaches global error/rejection and composer event listeners. Deferral changes diagnostic coverage and must be treated separately.
- `audio-player.js` is boot-coupled: core calls `BizmindAudioPlayer.create()` during initialization (around line 199), then uses the instance for conversation switching, sign-out cleanup and audio-message rendering. It must remain eager until all these call sites share an awaitable facade.
- Presentation-only helpers may be low-risk in isolation, but many are invoked from message rendering and must not be deferred independently of their callers.

**Wave B first-boundary decision:** use `conversation-search.js` only. No other module is approved for the first lazy-loading experiment.

## 5. Existing proposal overlap

PR #280 is open and its description proposes:
- delaying `app-updater.js` and `backup-restore.js` until browser idle;
- loading `conversation-search.js` on demand;
- startup/session-path changes and Service Worker/cache updates.

Those behaviors are not present in the audited branch's current `index.template.html`: the three modules remain statically referenced. I also inspected the current `engineering/startup-session-fast-path-20261208` branch, which is the matching startup branch surfaced in the repository: it still statically references all three modules and contains no `requestIdleCallback`, script-loader, or dynamic-import boundary in the inspected HTML. That branch is 3 commits ahead and 1 behind current `main`, so it is not a clean base for copying changes. The PR description is therefore not sufficient evidence that the advertised lazy-loading changes exist in its current source. Before implementation, the exact PR head SHA/diff and its checks must be reviewed; do not duplicate or cherry-pick from it based on the description alone.

## 6. PWA/cache contract

The current Service Worker is `v90` and its install precache contains all 40 extracted module paths. This gives offline coverage today, but also means lazy-loading a module does not automatically reduce the install-time download set. The implementation must make an explicit decision between retaining full precache for offline readiness and a deliberate runtime-cache strategy. It must never cache authenticated API responses, messages, Realtime payloads, or private user data.

Any future change to module paths or cache behavior must update the Service Worker contract and its tests. The current all-module precache coverage must not regress accidentally.

## 7. Documentation drift detected

The README and older architecture-map snapshot still describe 33 modules and 33 dependency entries, while the current source registry contains 40. The older architecture snapshot also records Service Worker v74, while the current source is v90. These are historical counts, not current measurements. The architecture map should be refreshed as part of this wave's documentation closure so future decisions do not rely on stale inventory figures.

## 8. Required next work before Wave B implementation

1. Implement a narrow local-module loader with URL/path allowlisting, one in-flight Promise per path, facade readiness validation, deterministic rejection and an explicit retry policy.
2. Add focused loader tests for concurrent calls, duplicate requests, success ordering, missing script, load error, invalid path, failed-load retry and false-ready prevention.
3. Convert only the `conversation-search.js` call site to await readiness; preserve stale-request checks, existing result rendering and error handling.
4. Keep all 40 modules in the current Service Worker precache during this first experiment; no cache-policy reduction is justified yet.
5. Compare the exact PR #280 head SHA and its checks before borrowing any code. The currently inspected startup branch is divergent from main and still has static references, so do not copy from it without a fresh exact diff review.
6. Keep authentication, membership, Supabase initialization, message/realtime lifecycle, updater, backup/restore, diagnostics and media ownership unchanged during the first experiment.

## 9. Audit conclusion

Wave A has established the current source baseline and verified the static registry/script-order/Service Worker relationships. The source is not ready for a bulk lazy-loading conversion: 18 modules retain ambient contracts, the registry does not yet model evaluation-time versus invocation-time dependencies, and the current PWA precache downloads every module.

**Wave A status: all 40 module files, their registry contracts, script ordering, source-visible facade references, key core callback edges and evaluation-time side effects have been reviewed. The direct facade graph contains no detected cycle; callback-mediated dependencies remain a separate runtime contract and must be tested. PR #280 was inspected and rejected as a direct merge/cherry-pick source because its matching branch is 51 commits ahead and 91 behind current main, and its loader lacks readiness validation and timeout coverage. The only approved first boundary is on-demand `conversation-search.js`. No runtime code was changed in Wave A.**


## 10. PR #280 source reconciliation (required before implementation)

PR #280 (`Performance: accelerate startup and restore persisted sessions earlier`) is open and its actual unified diff was inspected. It proposes three lazy boundaries (`app-updater.js`, `backup-restore.js`, `conversation-search.js`), a shared dynamic script loader, a Service Worker v89 cache-first path for same-origin scripts, and the earlier session-restoration optimization.

### Findings from the actual diff

1. The dynamic loader uses a fixed name-to-path allowlist and deduplicates concurrent requests by module name. On a script network error it deletes the cached Promise, allowing a later retry.
2. The loader resolves on the script `load` event without checking that the expected facade exists or exposes the expected API. A script that loads but throws before publishing its facade can be treated as ready, and the caller then fails later with a less actionable TypeError.
3. There is no timeout or cancellation policy for a script request that neither loads nor emits an error.
4. The tests added by PR #280 are predominantly source-text assertions. They do not exercise concurrent load deduplication, runtime script load failure, a missing facade, retry after a failed attempt, or readiness races in a browser-like runtime.
5. The backup idle scheduling is compatible with its DOMContentLoaded installer only because the scheduler runs after the auth boot path completes. The loader must still verify the installer has executed; script load completion alone does not prove the backup button was installed.
6. The updater's deferred start preserves an explicit call to `BizmindAppUpdater.start()` after its script loads, but it needs runtime coverage for offline boot, update discovery, waiting-worker behavior and the fallback timer.
7. The Service Worker change retains the deployment-config no-store branch before the generic same-origin script cache path, and the PR updates cache version v88 to v89. This policy change must not be copied blindly: the current main has advanced to v90 and the first experiment does not require changing the generic script caching strategy.

### Branch/base reconciliation

The branch whose source matches the PR #280 diff is `perf/startup-auth-fast-path-20261206`. Comparing it with current `main` shows it is **51 commits ahead and 91 commits behind**, with a merge base far behind the current main baseline. It is not a safe merge base and must not be merged as-is or used as a direct cherry-pick source.

The session-restoration portion overlaps work already merged into current `main` in commit `f757be6e8c370edc465b079deccdb3b674f8e4b1`. Do not reapply that portion. The lazy-loading portions are still absent from current main and would need a narrow, fresh implementation against the current mainline after PR #280's stale branch is reconciled.

The available PR metadata did not expose a reliable head SHA/check-run set for PR #280 in this audit. Therefore no claim is made that PR #280's current CI is green. It remains open, unmerged and unapproved by this audit.

### Disposition

- Do not merge PR #280.
- Do not cherry-pick its full branch.
- Preserve its useful design intent as reference only.
- Port only the first boundary (`conversation-search.js`) into a fresh implementation branch based on the current main after the loader's runtime tests are designed.
- Leave updater, backup/restore, service-worker cache policy and session restoration untouched in that first implementation.

 
## 11. Wave B loader and first Wave C boundary implementation

The isolated branch now contains a narrow loader and the first on-demand boundary:
- `lazy-module-loader.js` exposes only a fixed-name allowlisted loader, not arbitrary script injection.
- Concurrent requests for `conversationSearch` share one Promise.
- The loader validates the expected `BizmindConversationSearch.searchConversationMessages` facade after script load.
- The default timeout is 8 seconds; one retry is allowed. Failed script elements and pending entries are cleared.
- The core search caller awaits loader readiness; search behavior and stale-request protection remain in `conversation-search.js`.
- The eager search script reference was removed from both the HTML template and assembled entry file.
- The search asset remains in the Service Worker precache; the loader asset was added and cache revision advanced to v91.

Dedicated VM tests cover unknown names, concurrent deduplication, false-ready load, network failure/retry, timeout/retry, and an already-ready facade. The existing conversation-search entry contract test was updated to assert lazy rather than eager loading.

**Validation limitation:** these changes have not yet been accepted by CI in this record. Do not treat the implementation as validated or report a performance gain until the exact branch head's workflows pass and the assembled HTML contract is verified.
