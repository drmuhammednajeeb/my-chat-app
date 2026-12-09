# Supabase Service Boundary — Wave 1

**Status:** Incremental implementation in PR #293  
**Baseline:** `main` at `3a473fd146929583b32ad7f118d01eba7a77d1cf`

## Scope delivered

The first vertical slice isolates user-directory profile queries.

- `services/user-directory-service.js` is the sole directory query adapter.
- Its public API is intentionally limited to `searchDirectoryPage(options)`.
- The raw Supabase client is captured privately by the adapter and is not returned.
- `modules/user-directory-data-controller.js` receives `directoryService`; it no longer receives or invokes `supabaseClient`.
- The existing query policy remains responsible for directory filtering, verified membership-number matching, and online filtering.
- The service requires a non-empty viewer ID supplied by the current application session and validates page bounds; this input check does not authenticate the caller.
- The adapter returns Supabase data/error results without changing authorization semantics.

## Security and correctness boundaries

1. The viewer ID is required for every request and is passed to the query policy, which excludes that viewer from the public directory result.
2. Membership-number lookups retain the `membership_number_verified = true` predicate.
3. The service does not expose Auth, Storage, Realtime, or arbitrary table access.
4. RLS remains enforced by Supabase; this frontend service is not an authorization substitute.
5. The existing `profiles` SELECT policy intentionally makes directory profiles discoverable to authenticated users; the restrictive active-membership policy remains the database gate. The service query excludes the current viewer from its directory results.
6. Unit tests exercise two distinct viewer IDs, verified membership lookup, empty online results, pagination bounds, and error propagation.
7. The disposable local-Supabase RLS runtime now exercises two synthetic Auth accounts under the `authenticated` database role: each can discover the other's directory profile, and each directory query excludes its own profile. The same rollback-only fixture verifies cross-account denial for private chat-list data.

## Explicitly not completed by this slice

- Extraction of Auth/session operations.
- Messaging, group, notification, Storage, and Realtime service adapters.
- Global enforcement that every application feature must use a domain service.

Those are subsequent waves. The directory slice now has a two-account database runtime check, but this does not establish app-wide Supabase isolation. The synthetic test uses Auth-provisioned identities and PostgreSQL JWT subject claims in the disposable local stack; it does not alter hosted users or data.

## Compatibility and operational safety

- Auth session restoration and Realtime subscription lifecycles were not changed.
- No SQL migrations, RLS policies, schema, production records, project settings, or secrets were changed.
- The service script is loaded after the query policy and before its controller, and is included in the Service Worker shell cache.
- The Service Worker cache version advances to `v91`.
- No deployment is part of this PR.
