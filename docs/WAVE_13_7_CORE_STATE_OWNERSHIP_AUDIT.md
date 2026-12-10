# Wave 13.7 — Core State Ownership & Legacy Facade Reduction

**Repository:** drmuhammednajeeb/my-chat-app  
**Baseline main commit:** `2e3742508d3c1e4d6a3b7074911f5919400ef4bc`  
**Working branch:** `engineering/wave-13-7-diagnostics-injection-20261210`  
**Audit mode:** source and contract inspection; no production runtime or database access.

## 1. Objective

Reduce ambient browser/application dependencies without changing feature behavior. State ownership must be explicit before any state object is split or moved. Extraction must remain incremental and must not combine architecture work with feature, authorization, persistence, database, or UI changes.

## 2. Six-module inventory

The Wave 13.6 inventory named six modules with legacy ambient/global coupling. Inspection of the current source shows that these modules do not share one risk profile:

| Module | Observed boundary | Risk / disposition |
|---|---|---|
| `diagnostics-controller.js` | Already exposes `create({state, document, window, $, performanceSummary})`; two browser APIs still used the wrapper's ambient `global` reference. | Low. Selected as the first bounded cleanup. |
| `notifications-controller.js` | Has a dependency factory for state, Supabase, Realtime and callbacks, but still permits `root.document` as a fallback and exports through the classic-script namespace. | Medium. Separate follow-up; retain Realtime ownership and test the required injected document before changing it. |
| `backup-restore.js` | Directly reads application state, Supabase and toast; owns backup/restore flows, validation, encryption and persistence calls. | High. Defer until restore side effects and per-user data ownership are mapped. |
| `profile-status-and-conversation-images.js` | Direct state/Supabase/DOM coupling; owns signed image URLs, Storage and auth-driven Realtime lifecycle. | High. Defer until auth and channel lifecycle contracts are explicit. |
| `status-workspace.js` | Direct state/Supabase/DOM coupling; owns media, status loading, timers, Realtime and wraps `window.enterApp`. | High. Defer until lifecycle ownership and entry-point compatibility are tested. |
| `conversation-workspace.js` | Uses shared lexical state, Supabase, toast, DOM and numerous Core callbacks; owns conversation workspace persistence and rendering. | High. Defer until its complete call graph and state mutations are mapped. |

The inventory is a compatibility register, not proof that every listed global is an un-injected read. The dependency registry and module source must be read together.

## 3. Selected bounded change — Diagnostics

### Before

- The factory already received `state`, `document`, `window`, `$` and `performanceSummary`.
- Hit-test style inspection called `global.getComputedStyle`.
- Mutation observation instantiated `global.MutationObserver`.
- The module dependency registry described the module as ambient rather than injected.

### Change on this branch

- Use the injected `window.getComputedStyle` and `window.MutationObserver`.
- Mark the module contract as `dependencyMode: injected` and declare all five injected dependencies.
- Retain `window.BizmindDiagnosticsController` as the existing classic-script factory export; this is an intentional compatibility namespace, not an implicit application-state dependency.
- Add a dependency-contract regression test that prevents reintroduction of the two ambient browser API accesses.
- Refine the safety inventory: Diagnostics retains only its factory export namespace as a global boundary. Notifications is recorded separately with its current `root.document` fallback and export namespace.

### Compatibility guarantees

- No change to diagnostics output shape, event categories, retention caps, DOM IDs or initialization order.
- No message body, typed key value or authentication secret is added to diagnostics capture.
- No new listeners, timers, network calls or persistence behavior.
- No changes to `index.html`, `index.template.html`, HTML partials, Service Worker cache, Supabase, Auth, Storage, RLS, RPC, Realtime ownership or production data.

## 4. State ownership guardrails

Do not split the shared `state` object mechanically. Before moving any state domain, record:

1. The authoritative owner and initialization point.
2. Every reader and writer, including inline Core call sites.
3. Async generation/version guards and stale-result behavior.
4. Subscription, timer, event-listener and disposal ownership.
5. Persistence and authorization boundaries.
6. The compatibility facade and rollback path.

Authentication, message persistence, conversation lifecycle and Realtime remain excluded from the first extraction slice.

## 5. Validation gates

The branch must pass, at minimum:

- `tests/diagnostics-controller.test.mjs`
- `tests/module-dependency-contracts.test.mjs`
- `tests/architecture-safety-contract.test.mjs`
- The full `node --test tests/*.test.mjs` regression workflow.
- HTML template/partial assembly and source-contract checks if subsequent changes touch either entry document or assembly inputs.

CI evidence is pending at the time this report was written. Do not treat a successful source edit or PR creation as acceptance.

## 6. Acceptance status

**Wave 13.7 is in progress.** This branch contains a narrow Diagnostics dependency-injection cleanup and its contract updates. The remaining five boundaries are not claimed to be migrated. No production deployment or database operation is part of this wave.
