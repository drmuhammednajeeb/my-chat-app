# PR #379 production readiness — 2027-01-02

## Current decision

PR #379 (`20270101180000_harden_critical_security_paths.sql`) is merged into `main` and passed the reviewed disposable-local Supabase replay. It is **not applied to production** and must not be applied until the missing privileged-RPC prerequisite chain is deployed and the Realtime project setting is verified.

## Production facts checked read-only

- `app_private.is_active_member()` exists.
- `app_private.lock_active_member()` does not exist.
- `app_private.transfer_group_ownership_impl(uuid,uuid)` exists.
- The required production tables/schemas exist: `profile_statuses`, `profile_status_audience`, `profile_status_views`, `private_reply_contexts`, and `realtime.messages`.
- `20261112160002`, `20261112160003`, `20261119113000`, and `20270101180000` are absent from the production migration ledger.
- The profile-status audience source is already applied under alternate production ledger version `20261207213227`; message visibility/pins/secure-delete is applied as `20261125230604`; conversation workspaces is applied as `20261107134334`. Do not replay these applied dependencies.

## Scoped DAG-016 decision

The platform-managed `supabase_admin` default ACL residual remains external and cannot be changed by `postgres`. However, the current production catalog has zero public relations/functions owned by `supabase_admin`. Migration `20261112160002_revoke_unsafe_public_default_privileges.sql` does not alter managed-role defaults; it only changes `postgres`-owned defaults and includes a fail-closed guard that aborts if a public relation/function owned by `supabase_admin` appears.

Therefore DAG-016 remains tracked as an external platform hygiene item, but it is not a blocker for the two scoped migrations below. Re-run the ownership guard immediately before production execution.

## Required production sequence

Apply one migration at a time, verify its postconditions, and record its actual Supabase ledger version:

1. `20261112160002_revoke_unsafe_public_default_privileges.sql` — postgres-owned default ACL and least-privilege baseline.
2. `20261112160003_enforce_active_membership_rls.sql` — restrictive active-membership policies on public tables and Storage.
3. `20261119113000_harden_privileged_rpc_active_membership.sql` — creates `app_private.lock_active_member()` and hardens channel/group privileged RPCs.
4. `20270101180000_harden_critical_security_paths.sql` — PR #379: private profile-status implementations, invoker wrappers, server-derived expiry, quoted-content consistency, and private Realtime topic authorization.

The first three migrations passed disposable-local runtime fixtures; the full 114-source replay including PR #379 passed. Production application is still a separate approval gate. Do not use an unreviewed bulk `db push` because the ledger contains alternate-version mappings and other pending forward candidates.

## Final gate before step 4

The connected Supabase tools do not expose the project's Realtime `Allow public access` dashboard setting. Verify in the Supabase Dashboard that public access to Realtime channels is disabled before applying PR #379. The production `realtime.messages` table currently has RLS enabled and zero policies, so the migration must create the private-channel authorization policies before the application relies on them.

After applying step 4:
- Confirm the five existing authenticated SECURITY DEFINER advisor findings are gone.
- Confirm `realtime.messages` has the expected policies.
- Verify private channel join/subscribe for an active member and denial for inactive/unauthenticated users.
- Verify profile-status creation, audience candidate lookup, viewer tracking and secure deletion under two distinct accounts.
- Re-run Supabase Security Advisors and retain the exact post-migration ledger version.

## Current independent findings

- pg_net timeout remediation is applied under ledger version `20270101230714`; active cleanup cron job 3 now has a 10-second timeout.
- pg_net relocation/version 1.0.0 is a separate maintenance-window task; do not block PR #379 on the 1.0.0 release if the current timeout fix is stable.
- Leaked-password protection remains a separate Supabase Auth setting warning.
