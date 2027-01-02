# JavaScript Architecture — Wave 1 Baseline and Execution Contract

**Date:** 2027-01-02  
**Repository:** `drmuhammednajeeb/my-chat-app`  
**Base branch:** `main`  
**Exact baseline SHA:** `533449533def3453cd9736ca8aeb0cc5d25cd270`  
**Scope:** JavaScript architecture only. No feature, SQL, RLS, RPC, Storage, or production changes.

## 1. Verified baseline

Measurements were taken from the Git tree and source files at the exact baseline SHA.

| Measure | Baseline |
|---|---:|
| Tracked JavaScript files (`.js`, `.mjs`, `.cjs`) | 224 |
| Files under `modules/` | 60 |
| Registered module contracts | 60 |
| Script tags in `index.html` | 75 |
| External script references in `index.html` | 68 |
| Non-empty inline scripts | 7 |
| Main inline application script | 214,875 characters / 2,388 lines |
| Main inline interim ceiling | 215,000 characters |
| Remaining ceiling headroom | 125 characters |

The repository already has a meaningful modular foundation. It has a module dependency registry, load-order contract tests, AST-based shared-state inventory, index architecture audit, and dedicated CI workflows. This work must extend those controls rather than create a parallel architecture system.

## 2. Largest existing JavaScript modules

These files are not automatically decomposition targets. Their size is a review signal; ownership, dependencies, side effects, and test coverage determine the safe boundary.

| Module | Bytes | Initial disposition |
|---|---:|---|
| `modules/backup-restore.js` | 49,933 | High risk: defer until restore side effects and data ownership are mapped |
| `modules/message-loader.js` | 35,010 | High risk: preserve timeline ordering, session fences, paging and realtime reconciliation |
| `modules/conversation-workspace.js` | 26,493 | High risk: map state writes and persistence before extraction |
| `modules/status-workspace.js` | 25,957 | High risk: preserve timers, media and Realtime lifecycle |
| `modules/conversation-navigation-controller.js` | 21,441 | Medium/high risk: preserve navigation and active-conversation lifecycle |

## 3. Architecture decisions

1. Keep the current classic-script runtime contract during this wave. Do not introduce ESM, a bundler, or a framework migration as a side effect of decomposition.
2. Treat `index.template.html` plus partials and the assembly pipeline as source inputs; treat `index.html` as the generated/runtime artifact. Every change must preserve their consistency.
3. Keep `docs/module-dependency-contracts.json` as the single module registry. Every module must have one explicit contract, unique load order, declared dependencies, and a valid acyclic provider graph.
4. Prefer dependency injection and narrow frozen facades. Avoid new ambient reads of `window`, `document`, `state`, `supabaseClient`, or other application globals inside extracted modules.
5. Preserve compatibility wrappers only where callers still require them; record each wrapper and its removal condition.
6. Do not move mutable state until an AST-backed reader/writer inventory identifies its owner and every external consumer.
7. Do not combine a refactor with behavior changes, database work, authorization changes, or UI redesign.

## 4. Execution sequence

### Wave 1A — Baseline and contract integrity
- Re-run the existing index architecture audit and module dependency contract suite on this exact base.
- Confirm generated `index.html` matches the template/partials assembly output.
- Generate a fresh AST state-ownership report and retain it as a CI artifact.
- Record module script order, direct provider edges, dynamic/lazy loading, and compatibility globals.
- Establish before/after budgets for inline-core size, ambient dependency count, and module contract coverage.

### Wave 1B — Core inline extraction
- Select one bounded responsibility from the 214,875-character inline application script.
- Require a complete caller/callee map and explicit state read/write list before moving it.
- Extract to one module with an injected factory and frozen facade.
- Update template and generated HTML through the existing assembly process, the module registry, and focused tests in the same change.
- Reduce inline-core size by the exact extracted source length; do not merely wrap the same code in another global.

### Wave 1C — Large-module decomposition
- Decompose `message-loader.js`, `conversation-workspace.js`, `status-workspace.js`, and `backup-restore.js` only after their side effects and state ownership are fully mapped.
- Split by lifecycle or domain responsibility, not arbitrary line counts.
- Keep each extraction independently testable and independently revertible.

### Wave 1D — Boundary hardening
- Replace remaining ambient dependencies with injected contracts where safe.
- Remove obsolete compatibility wrappers only after repository-wide call-site proof.
- Enforce acyclic module dependencies, unique ownership, load-order consistency, and no unregistered module files.
- Add focused race, stale-session, cleanup/disposal, and failure-path tests for asynchronous modules.

## 5. Mandatory acceptance gates

A JavaScript wave is not accepted unless all applicable checks pass on its exact head SHA:

- Existing architecture audit.
- Module dependency registry and load-order tests.
- AST state-ownership tests and a review of the generated report.
- Focused module unit tests.
- Build/HTML assembly consistency checks.
- Chromium browser regression for authentication, keyboard input, conversation navigation, message send/edit/delete, attachments, Realtime, notifications, and mobile layout where affected.
- No new console errors, unhandled rejections, duplicate event handlers, leaked subscriptions, or stale async writes.
- No increase in main inline-script size.
- No direct commit to `main`; merge only after exact-head CI is green and the diff has been reviewed.

## 6. Explicit non-goals

- No wholesale rewrite.
- No mass renaming or file splitting solely to reduce file size.
- No production database changes.
- No migration, RPC, RLS, Storage, or deployment changes.
- No merge based on stale CI or a different commit SHA.

## 7. Wave 1 status

This document records the verified baseline and the engineering contract. It does not claim that JavaScript has already been decomposed or that runtime tests have passed. The next code change must be a narrowly scoped extraction selected from the fresh dependency and state-ownership evidence.

## 8. Implemented extraction — password reset cooldown

**Module:** `modules/password-reset-cooldown.js`  
**Focused tests:** `tests/password-reset-cooldown.test.mjs`

The password-reset cooldown was extracted from the inline Core script into a factory with explicit injected dependencies:
- storage adapter;
- clock;
- interval scheduler and cancellation;
- email, button and countdown-label accessors.

The controller privately owns its timer and exposes a frozen facade for reading expiry, updating the view, starting the cooldown, stopping the timer and disposal. Storage failures retain the established behavior: reads fail open; writes return the existing Arabic user-facing error. The timer is disposed when the countdown expires.

The module is registered at load order 61, loaded after Core, and initialized immediately after its script. This deliberately preserves the established ordering of the existing 60 modules and ensures Core's compatibility wrappers are present before the injected controller is composed. The brief pre-composition calls safely no-op; the post-module bootstrap immediately performs the initial cooldown update before user interaction.

Synchronized artifacts:
- `index.template.html` and generated `index.html`;
- `docs/module-dependency-contracts.json`;
- `docs/architecture-safety-module-inventory.json`;
- Service Worker shell cache revision `v124` and explicit offline precache entry;
- focused module test included in the module dependency CI workflow.

Measured after extraction:
- main inline script: **213,976 characters / 2,380 lines**;
- reduction from baseline: **1,466 characters / 20 lines**;
- extracted module directory: **61 JavaScript files**.

This is a bounded first extraction, not completion of the JavaScript architecture program. Browser-level authentication and reset-flow regression remains a required acceptance gate.


## 9. Implemented extraction — password reset request orchestration

**Module:** `modules/password-reset-request.js`  
**Focused tests:** `tests/password-reset-request.test.mjs`

The request orchestration is separated from the inline Core script. The module owns email validation, active-cooldown short-circuiting, pending UI transition, the `authService.resetPasswordForEmail` call, timeout delegation, success messaging, cooldown start, and failure-state restoration. Auth service, cooldown operations, timeout wrapper, redirect resolver and UI effects are injected; the module performs no direct global or DOM lookup.

The existing Core function remains a narrow compatibility wrapper, and the existing button listener remains unchanged. The controller is composed only after both password-reset modules have loaded. The Service Worker shell cache advances to `v125` and precaches the new controller.

No auth provider, redirect target, timeout duration, Arabic user-facing copy, or cooldown policy is changed.

Measured after the second extraction: the main inline Core script was **212,403 characters / 2,352 lines**. The extracted module directory contained 62 JavaScript modules.


## 10. Implemented extraction — authentication mode orchestration

**Module:** `modules/auth-mode-controller.js`  
**Focused tests:** `tests/auth-mode-controller.test.mjs`

The login/signup mode transition is now owned by a small dependency-injected controller. It updates the auth mode state, resets the authentication status indicator, switches the existing login/signup UI labels and visibility, refreshes password-strength presentation, clears stale auth and verification notices, and refreshes the password-reset cooldown. The Core function remains a compatibility wrapper and the existing click handlers are unchanged.

The module receives its state setter, auth-light state setter, element resolver and UI refresh callbacks as explicit dependencies. It does not read global state or query the DOM directly. The module is registered at load order 63, included in the generated and template HTML, and added to the Service Worker shell precache under cache revision `v126`.

Measured current main inline Core script: **211,749 characters / 2,356 lines**. Compared with the original baseline of 214,875 characters / 2,388 lines, this is a cumulative reduction of **3,126 characters / 32 lines**. The extracted module directory now contains **63 JavaScript modules**.

The auth-mode extraction preserves the existing Arabic copy, signup invitation messaging, autocomplete values, password-strength refresh, reset visibility and cooldown refresh behavior. No auth policy, provider, database or production configuration is changed.
