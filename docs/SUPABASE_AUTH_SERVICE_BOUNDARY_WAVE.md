# Supabase Auth Service Boundary — Wave 2

**Status:** Browser Auth wiring is implemented on the stacked branch for PR #294. Automated unit and static integration contracts are included; full browser sign-in/sign-up and session lifecycle execution remains a required validation gate before the PR can be considered complete.

## Delivered

- `services/auth-service.js` provides a narrow, frozen adapter over seven Supabase Auth operations: session retrieval, sign-up, password sign-in, sign-out, password reset, signup-verification resend, and Auth state subscription.
- Both `index.html` and `index.template.html` load the adapter after the Supabase SDK and compose it immediately after client creation.
- All direct `supabaseClient.auth.*` calls in both browser entry documents now use the service.
- Initial persisted-session restoration still starts immediately after client/service construction, before the remaining application setup.
- The message-send session check also uses the service.
- Service Worker cache advances to v92 and precaches the new adapter.
- Contract tests verify service exposure, forwarding, browser script order, no direct Auth SDK bypasses, retained membership checks, and retained auth lifecycle handlers.

## Compatibility and security boundaries

- Existing signup metadata, redirect URL construction, timeout handling, email-verification gate, membership-state RPC and verified membership checks are unchanged.
- Local logout continues to use `signOut({ scope: 'local' })`.
- Existing `TOKEN_REFRESHED` and `SIGNED_OUT` handling remains in place; channel cleanup, message polling shutdown, and UI reset behavior are not redesigned in this slice.
- This adapter is an encapsulation boundary, not an authorization layer. Supabase Auth authenticates users; database RLS authorizes data access.
- No SQL, migrations, RLS policies, hosted users, production data, session persistence settings, redirect URLs, or production deployment were changed.
- Non-Auth Supabase data access remains outside this slice.

## Validation gates

- Unit tests cover the factory dependency contract, exact public API, client non-disclosure, method forwarding, callback forwarding, and Supabase result preservation.
- Static integration tests cover both entry documents, script ordering, immediate session restoration, all seven Auth routes, membership gate preservation, auth-state event wiring, and offline precache.
- Before completion, browser/runtime regression must exercise session restoration, login, invited signup, verification resend, password reset, local logout, `SIGNED_OUT`, and `TOKEN_REFRESHED` against a disposable non-production Supabase environment.
