# STABILITY-4.1 — Engineering Baseline

**Snapshot date:** 2026-12-03  
**Repository:** `drmuhammednajeeb/my-chat-app`  
**Reviewed branch:** `main`  
**Reviewed commit:** `0f9687f47f307dafa9c09f0ceee4d70a5302f739`  
**Scope:** Source inventory, module dependency contracts, documentation and hosting/release evidence.  
**Change policy:** This baseline is documentation-only. It does not modify runtime code, database schema, RLS, Storage, Auth settings, hosting settings, or production data.

## 1. Executive assessment

The CSS-3 extraction is present on `main`. The application remains a static Arabic-first single-page frontend using classic scripts and a shared runtime state. The most material remaining architectural risk is the large inline application controller and the number of extracted modules that still rely on ambient browser/application globals.

The current repository identifies GitHub Pages as the canonical production target and the checked-in runtime configuration declares `pages-production`. The Pages artifact workflow currently prepares a review-only artifact; it does not deploy it. The repository's live Pages source mode, protected Environment configuration, and live Supabase Auth URL settings cannot be proven from repository files alone and remain owner-side verification items.

No Vercel build, deployment, status, or validation is part of this baseline or the STABILITY-4.1 acceptance path.

## 2. Reproducible source measurements

Measurements below were generated from the Git tree and current `index.html` at the reviewed commit. Character counts are Unicode string lengths; byte counts are Git blob sizes.

| Measure | Current value |
|---|---:|
| `index.html` lines | 2,599 |
| `index.html` characters | 258,149 |
| `index.html` blob bytes | 274,107 |
| Inline script blocks | 4 |
| Total inline script characters | 223,822 |
| Largest inline script | 220,576 characters |
| External script references | 36 |
| Static HTML IDs | 220 |
| Duplicate static IDs | 0 |
| Inline HTML event-handler attributes | 0 |
| Inline `<style>` blocks | 0 |
| CSS files in repository | 22 |
| CSS blob bytes (all 22 files) | 130,890 |
| Extracted JavaScript modules under `modules/` | 33 |
| Extracted module JavaScript blob bytes | 277,719 |

The 36 external script references comprise the 33 extracted module scripts, `deployment-config.js`, the Supabase JS UMD CDN script, and `membership.js`.

### Largest extracted JavaScript modules

| Module | Bytes |
|---|---:|
| `modules/backup-restore.js` | 51,208 |
| `modules/conversation-workspace.js` | 19,627 |
| `modules/message-reactions.js` | 18,992 |
| `modules/voice-recorder.js` | 17,469 |
| `modules/status-workspace.js` | 16,179 |
| `modules/notifications-controller.js` | 15,702 |
| `modules/message-loader.js` | 15,600 |
| `modules/conversation-navigation-controller.js` | 14,976 |

These are file-size indicators, not standalone quality or risk scores. The 220,576-character inline script remains the largest decomposition target; size alone does not justify extracting a high-coupling feature.

## 3. Module dependency contracts

The checked-in contract registry and architecture-safety inventory agree on **33 extracted JavaScript modules**.

| Contract measure | Current value |
|---|---:|
| Modules in dependency registry | 33 |
| Modules using explicit injected dependencies (`dependencyMode: injected`) | 17 |
| Modules retaining legacy ambient/global contracts | 16 |
| Unique declared load-order values | 33 |
| Modules in architecture-safety inventory | 33 |
| Modules with documented implicit-global coupling | 6 |

The six documented implicit-global modules are:

- `diagnostics-controller.js`
- `backup-restore.js`
- `profile-status-and-conversation-images.js`
- `status-workspace.js`
- `notifications-controller.js`
- `conversation-workspace.js`

The contract test verifies that the registry covers every module exactly once, each module has a unique load order, the `index.html` script order matches the registry, and extracted modules do not silently add unmanaged ES-module import/export edges.

**Interpretation:** a registry entry is a declared compatibility contract, not proof that all dependencies are architecturally isolated. Six modules explicitly retain ambient coupling, and other modules may still depend on shared callbacks/state through their declared interfaces.

## 4. Runtime and startup contract

The current page uses classic scripts; do not convert the existing chain wholesale to ES modules or introduce a bundler as part of this baseline update.

Verified source-order requirements:

1. `deployment-config.js` loads before the Supabase JS client.
2. `modules/runtime-config.js` is loaded before the main inline application controller.
3. Extracted modules load in the order recorded in `docs/module-dependency-contracts.json`.
4. `membership.js` remains in the existing post-core position.
5. Runtime configuration is validated against an explicit target and host allowlist before client initialization.

The browser configuration is a public publishable/anon key by design. No service-role key or administrative credential may enter browser code or generated artifacts.

## 5. PWA and static asset contract

- Current Service Worker cache version: **`v74`**.
- The shell precache includes the extracted CSS and JavaScript assets required by the HTML shell.
- `deployment-config.js` is deliberately **network-only** with `cache: no-store`; it is not precached.
- The Service Worker is intended to cache the application shell and approved static assets only.
- Supabase API, Auth, Realtime, messages, uploads and user-specific/private data must not enter Cache Storage.
- Any future shell asset addition/removal must update the precache contract and increment the cache version when the cached shell changes.

## 6. Hosting and release evidence

### Repository facts

- Canonical production target documented by the repository: **GitHub Pages**.
- Public application URL documented by the repository: `https://drmuhammednajeeb.github.io/my-chat-app/`.
- Checked-in `deployment-config.js` declares target `pages-production` and pins the expected production Supabase host.
- `.github/workflows/pages-production-artifact.yml` exists.
- That workflow runs contract tests on relevant pull requests and, when manually dispatched from `main` with explicit confirmation and the `production-pages` Environment, builds and uploads a **review-only candidate artifact**.
- The workflow has no Pages deployment step and does not grant `pages: write` or `id-token: write`.
- `scripts/build-pages.mjs` builds to `dist/pages-static`; artifact creation is not publication.

### Not verifiable from this repository snapshot

The Git repository does not establish the current values of:

- GitHub Settings → Pages source mode and active deployment configuration;
- existence, reviewers, and branch restrictions of the `production-pages` Environment;
- configured Environment variable/secret values;
- Supabase Dashboard → Authentication → Site URL and Redirect URLs;
- which commit is currently being served at the public URL.

Do not infer these settings from workflow files or the checked-in configuration. They require owner-side dashboard verification. No setting change is authorized by STABILITY-4.1.

### Operational exclusion

Vercel is outside this project's current operational workflow. Do not use Vercel status, deployments, previews, quotas, or dashboard configuration as a gate for source review, CI acceptance, or the next engineering phase. Existing dormant compatibility files/targets are not authorization to deploy or to change hosting configuration.

## 7. Verification coverage and limits

The repository contains automated source-contract, architecture, module dependency, message lifecycle, browser regression, PWA cache, runtime configuration, and isolated local-Supabase test assets.

Important distinctions:

- A passing source or fake-backend browser regression is not authenticated hosted Supabase E2E.
- A staging preflight that validates configuration without network calls is not a backend test.
- Prepared local SQL/runtime scripts are not evidence that those scripts have executed.
- A successful GitHub Pages artifact build is not evidence of publication or a live production smoke test.
- Static source inspection does not prove actual Auth, RLS, Storage, or Realtime behavior against a hosted project.

The current hosted real-Supabase E2E gate remains **blocked/not executed** until a separate isolated non-production Supabase project and a reviewed full-app test runner exist. Production Supabase must never be used for destructive or synthetic test data.

## 8. Remaining architectural risks

1. The main inline application script is still 220,576 characters.
2. Six modules explicitly retain documented ambient/global dependencies.
3. `backup-restore.js` is the largest extracted module (51,208 bytes) and deserves a separate security/data-integrity review before internal refactoring.
4. The app continues to rely on classic-script order and compatibility facades.
5. A complete AST-backed call graph and ownership map for shared mutable state are not yet established.
6. Authenticated multi-user hosted E2E remains unproven.
7. Actual Pages source mode and live Auth redirect configuration remain owner-side verification items.

## 9. STABILITY-4.1 acceptance checklist

- [x] Re-anchor the baseline to the current `main` commit after PR #254.
- [x] Recalculate `index.html`, CSS and extracted-module measurements.
- [x] Reconcile the module dependency registry and architecture-safety inventory.
- [x] Record current Service Worker version and static asset policy.
- [x] Inspect the Pages artifact workflow and distinguish artifact preparation from deployment.
- [x] Remove stale statements that claim the Pages workflow is absent or that README still designates Vercel as canonical.
- [x] State owner-side deployment/Auth settings that cannot be verified from Git.
- [x] Record Vercel as excluded from operational acceptance.
- [ ] Obtain owner confirmation of GitHub Pages source mode and protected Environment settings.
- [ ] Obtain owner confirmation of Supabase Auth Site URL/Redirect URLs.
- [ ] Keep hosted Supabase E2E blocked until an isolated backend and reviewed runner are available.

## 10. Next engineering decision

After this documentation-only baseline is reviewed and merged, the recommended next phase is **STABILITY-4.2 — isolated authenticated E2E readiness**, beginning with a no-cost/non-production environment feasibility check and test-runner design. Do not start extracting more high-coupling runtime code until the baseline has been accepted and the test boundary is explicit.

This document does not authorize production deployment, hosting-setting changes, Supabase changes, migrations, RLS/Storage changes, or direct edits to `main`.
