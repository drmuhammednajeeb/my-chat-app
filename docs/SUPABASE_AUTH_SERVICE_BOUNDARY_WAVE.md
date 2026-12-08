# Supabase Auth Service Boundary — Wave 2

**Status:** Adapter factory and isolated contract tests are implemented in this first increment, stacked on PR #293. Browser composition/wiring is deliberately deferred to the next increment so it can be changed with focused startup and auth-flow regression coverage.

## Scope

- Introduce `services/auth-service.js` as a narrow adapter over the Supabase Auth SDK.
- Expose only the seven Auth operations currently used by the application: session retrieval, sign-up, password sign-in, sign-out, password reset, signup-verification resend, and Auth state subscription.
- Keep the underlying Supabase client/Auth object private to the adapter.
- Preserve Supabase result objects, callback semantics, and local sign-out scope.
- Keep application UI, membership eligibility checks, profile provisioning, timeout policy, and navigation in the existing application layer.

## Security and compatibility boundaries

- This adapter is an encapsulation boundary, not an authorization layer.
- Supabase Auth remains responsible for authentication; database RLS remains responsible for data authorization.
- This wave does not change SQL, migrations, RLS, hosted users, production data, session persistence settings, redirect URLs, or Realtime lifecycle.
- Non-Auth Supabase access remains unchanged and is explicitly outside this slice.
- The adapter must not expose arbitrary Auth SDK access or the raw client.

## Validation

- Unit tests validate the injected factory contract, exact public API, client non-disclosure, method forwarding, and result preservation.
- Integration/regression tests must preserve startup session restoration, signup/login, local logout, password reset, verification resend, and SIGNED_OUT/TOKEN_REFRESHED handling before this wave can be considered complete.
