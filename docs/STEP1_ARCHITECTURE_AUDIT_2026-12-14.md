# Step 1 — Source Architecture Audit (2026-12-14)

## Status and scope

This report records a source-derived architecture audit of the repository baseline and the first isolated hardening slice. It is not a runtime certification and does not claim that the remaining core has been fully decomposed.

- Repository: `drmuhammednajeeb/my-chat-app`
- Baseline branch: `main`
- Baseline commit: `d66e4609a9361f38c725638553357a6de9620c06`
- Working branch: `engineering/step1-architecture-hardening-20261214`
- Audit date: 2026-12-14
- Production database, GitHub Pages settings, Vercel settings, and production data were not modified.

## 1. Source inventory

The recursive Git tree at the baseline contains 429 tracked blobs (453 tree entries including directories).

| Area | Verified count |
|---|---:|
| JavaScript modules under `modules/` | 44 |
| JavaScript bytes under `modules/` | 353,724 |
| CSS files under `modules/` | 20 |
| JavaScript services under `services/` | 4 |
| HTML partials under `partials/` | 10 |
| Entries under `tests/` | 155 |
| Automated `*.test.mjs/js` files | 98 |
| Supabase migration SQL files | 82 |
| GitHub Actions workflow files | 15 |
| Architecture/documentation files under `docs/` | 52 |

The test count distinguishes all tracked test-tree entries from executable test files; fixtures, manifests, and support files are included in the former.

## 2. HTML entry and core concentration

The current assembled `index.html` measures:

- 2,576 lines and 251,879 characters.
- Five non-empty inline script blocks.
- 213,211 characters across those inline blocks.
- The largest inline application block is 209,599 characters.
- That largest block contains 213 named function declarations in a source-text scan.
- 224 static IDs were found, with no duplicate IDs.
- No inline HTML event-handler attributes were found in script-tag attributes.
- The HTML-local stylesheet/script assets inspected are all represented in the Service Worker shell precache.
- Service Worker cache version is `v101`.

The largest inline block accounts for approximately 83.2% of the assembled HTML and 98.3% of all inline JavaScript. This is the primary remaining frontend architecture concentration. It is a maintainability and change-coupling risk; it is not, by itself, proof of a user-visible defect.

`index.template.html` is the source template and `partials/` supplies extracted HTML fragments. The assembled `index.html` is not expected to be byte-identical to the template because the partial markers are replaced during assembly. The assembly and partial-boundary tests remain the acceptance mechanism.

## 3. Module boundary and dependency findings

The dependency registry contains 44 unique module paths. The source comparison confirms:

- 42 modules are eager classic-script references in the assembled HTML.
- `conversation-search.js` is intentionally loaded on demand.
- `app-updater.js` is intentionally loaded during idle time.
- The eager script sequence matches the registry's `loadOrder`.
- The 44 registered module paths match the current module inventory.
- 28 modules declare `dependencyMode: injected`.
- 16 modules do not yet declare the injected dependency mode and retain legacy/classic-script contracts.

The registry's explicit direct `moduleDependencies` graph has no detected cycle. This result is limited to the provider edges declared in the registry. It does not prove that callback-mediated dependencies through the inline core are acyclic or lifecycle-safe.

The architecture-safety inventory separately tracks six modules with legacy/global boundary notes. This inventory is not equivalent to the 16-module legacy contract count: some classic-script modules are self-contained or expose a compatibility namespace, while others read shared application state or services.

### Shared ownership risks

The application still has high-fan-out shared dependencies:

- `state` is a mutable cross-feature state container.
- `supabaseClient` is a shared data/auth/storage boundary.
- `$`, `toast`, and core rendering/navigation callbacks remain compatibility surfaces.
- Some modules depend on the inline core's lexical functions and lifecycle, not only on direct module facades.

The highest-risk remaining legacy boundaries are the conversation workspace, status workspace, profile-status/media lifecycle, and backup/restore flow. These must not be mechanically wrapped or moved without first mapping every reader/writer, async generation guard, listener, timer, subscription, persistence action, and authorization boundary.

## 4. Documentation and guardrail defects found

1. `README.md` described 33 modules and 2,599 HTML lines. Those counts no longer matched the current baseline.
2. `docs/ARCHITECTURE_DEPENDENCY_MAP.md` contains earlier wave branch/commit measurements and should be treated as historical context, not the current source inventory.
3. `scripts/audit-index-architecture.mjs` allowed the main inline script to grow to 260,000 characters, despite the current measured size being 209,599. That ceiling was too permissive to act as a useful regression guard.
4. The direct dependency graph test is useful, but it does not model every callback-mediated edge or provide a complete AST call graph.

## 5. Changes made on the isolated branch

- Updated `README.md` with current HTML/module counts and the current legacy/injected split.
- Added a historical-snapshot notice to `docs/ARCHITECTURE_DEPENDENCY_MAP.md` and linked the current audit.
- Tightened the main inline application script ceiling from 260,000 to 215,000 characters.
- Added a regression test that deliberately exceeds the 215,000-character ceiling and verifies that the audit fails.
- No application runtime behavior, HTML structure, module loading, Service Worker policy, database schema, RLS, Storage, RPC, or production data was changed in this slice.

## 6. Required implementation work still inside Step 1

The source audit and regression guard are the first accepted slice, not the end of architectural decomposition. The following work remains necessary before Step 1 can be called fully complete:

1. Build a complete call/dependency map for the 209,599-character inline core, distinguishing declarations, reads, writes, callback edges, and event/lifecycle ownership.
2. Define explicit ownership boundaries for identity/session, conversation lifecycle, message lifecycle, Realtime, media, notifications, and workspace state before changing the shared `state` object.
3. Migrate one bounded legacy module at a time to injected dependencies, starting with a low/medium-risk module whose call sites and disposal behavior are fully covered.
4. Preserve compatibility facades while moving ownership; do not combine extraction with feature behavior, database, permission, or visual changes.
5. Add/retain regression tests for module initialization order, missing dependency behavior, duplicate initialization, listener cleanup, stale async completion, sign-out, and account switching.
6. Keep the full inline core below the 215,000-character ceiling, then lower the ceiling only after a measured extraction reduces the actual source size.
7. Run the focused architecture tests and the complete CI suite on the exact new branch head. Browser and authenticated multi-user behavior must remain explicitly unverified until their respective E2E gates execute.

## 7. Acceptance status

**Source inventory and first guardrail slice: completed.**  
**Runtime decomposition and state-ownership reduction: still in progress.**  
**CI acceptance for the previously verified branch head: passed (14/14).** A subsequent isolated conversation read-state ownership slice is now under validation; the Step 1 source-audit/guardrail scope remains distinct from completion of full runtime decomposition.

No score increase should be attributed to an unexecuted test suite or to file-count changes alone. The architecture score should rise materially only after the core's coupling is reduced and the new boundaries pass regression and lifecycle tests.

## 8. Bounded state-ownership extraction — Diagnostics domain

A first low-risk state-ownership slice is implemented on the working branch:

- `BizmindDiagnosticsController.createState()` now creates a fresh diagnostics-domain object with the existing field schema.
- The Core state keeps `state.diagnostics` as an intentional compatibility alias to that owned object, so existing Core writers keep their exact paths and behavior.
- The diagnostics controller now requires and uses an explicit `diagnosticsState` injection rather than reaching through the broad application state object.
- The dependency registry records `deps.diagnosticsState`; the safety inventory no longer classifies the controller's factory export namespace as an application-state global.
- Regression tests cover fresh independent state instances, alias identity, explicit injection, and missing-injection rejection.

This slice does not yet claim exclusive write ownership: Core still writes through the compatibility alias. Moving those writers behind domain methods is a later, separately tested stage. No message, auth, persistence, Realtime, or database state was moved.
