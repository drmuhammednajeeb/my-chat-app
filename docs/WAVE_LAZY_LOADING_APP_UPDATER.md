# Wave — Defer App Updater Through the Shared Lazy Loader

- Base: `83839e0e40774b248d43c4adea00f7c4a1657b7c` (main after PR #290)
- Branch: `engineering/wave-next-module-isolation-20261208`
- Scope: move only `modules/app-updater.js` from eager script loading to a bounded idle-time load.
- Exclusions: no auth/session behavior changes, no backup/restore changes, no Service Worker policy or cache-version changes, no Supabase/schema/RLS changes, no production deployment.

## Why this module

The app updater already exposes a narrow `start()` facade and owns Service Worker registration, update discovery, and the user-approved activation flow. Its start call is explicit in the application core. The shared loader can therefore validate the facade before invoking it.

This is a conservative optimization: the script is requested at the first idle opportunity, with a 2.5-second idle deadline. Browsers without `requestIdleCallback` use a zero-delay task. The existing updater logic and user confirmation for `SKIP_WAITING` remain unchanged.

## Implementation

- Added `appUpdater` to the loader's fixed allowlist; arbitrary script URLs remain impossible.
- Removed the eager `app-updater.js` script tag from both HTML source files.
- Replaced the direct global call with a shared-loader request, then invoked `start()` only after the expected facade is ready.
- Kept `app-updater.js` and its CSS in the Service Worker precache so offline update discovery remains available after the idle request.
- Marked the module as `loadingMode: idle` in the dependency registry.
- Added tests for allowlist/facade readiness, absence of eager loading, idle scheduling, and retained offline precache.

## Invariants

1. Runtime config, Supabase client, persisted session restoration, authentication, and membership gates are untouched.
2. The updater's version comparison, Service Worker registration, and explicit user approval for activation are untouched.
3. Failed loading is logged; it does not block authentication or chat entry.
4. No Service Worker cache revision change is needed because the updater remains in the existing precache.
5. `index.template.html` and the assembled `index.html` receive the same targeted script/call-site change.

## Validation required before merge

- Loader and app-updater unit tests.
- Module dependency contract and architecture audit.
- HTML assembly consistency and Pages artifact checks.
- PWA cache lifecycle and offline precache checks.
- Local Supabase/browser E2E, auth/session, chat, and message lifecycle regression workflows.

No merge or deployment is authorized by this document.
