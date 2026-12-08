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
- The service validates authenticated viewer identity and page bounds before building a query.
- The adapter returns Supabase data/error results without changing authorization semantics.

## Security and correctness boundaries

1. The viewer ID is required for every request and is passed to the query policy, which excludes that viewer from the public directory result.
2. Membership-number lookups retain the `membership_number_verified = true` predicate.
3. The service does not expose Auth, Storage, Realtime, or arbitrary table access.
4. RLS remains enforced by Supabase; this frontend service is not an authorization substitute.
5. Unit tests exercise two distinct viewer IDs, verified membership lookup, empty online results, pagination bounds, and error propagation.

## Explicitly not completed by this slice

- A two-account integration test against disposable local Supabase to prove actual RLS row visibility.
- Extraction of Auth/session operations.
- Messaging, group, notification, Storage, and Realtime service adapters.
- Global enforcement that every application feature must use a domain service.

Those are subsequent waves. Do not report the entire application as Supabase-isolated based on this first service.

## Compatibility and operational safety

- Auth session restoration and Realtime subscription lifecycles were not changed.
- No SQL migrations, RLS policies, schema, production records, project settings, or secrets were changed.
- The service script is loaded after the query policy and before its controller, and is included in the Service Worker shell cache.
- The Service Worker cache version advances to `v91`.
- No deployment is part of this PR.
