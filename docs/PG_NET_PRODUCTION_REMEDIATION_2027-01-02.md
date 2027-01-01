# pg_net production remediation and upgrade plan — 2027-01-02

## Current production state

- Project database: PostgreSQL 17.11.0.018.
- Extension: `pg_net 0.20.4`, registered in `public`, `extrelocatable = false`.
- Worker: active pg_cron job 3, owner `postgres`, every five minutes.
- Worker request timeout: explicitly set to 10,000 ms after the production remediation recorded in `supabase/migrations/source-registry.json`.
- Queue: zero pending requests at the migration and immediate post-change checks.
- Response cache: 72 rows existed before reconfiguration (36 HTTP 200, 36 timeout/error); none were deleted by the timeout remediation.
- pg_net worker username: `postgres`.
- Current available extension version: 0.20.4. Version 1.0.0 is not yet available in this project's extension catalog.

## Timeout remediation already applied

The canonical migration `20261119130000_increase_message_cleanup_http_timeout.sql` was applied under Supabase ledger version `20270101230714`. The stored statement differs from the canonical source only by one extra blank line in the canonical file; no SQL token or executable statement differs. The source registry records this as an alternate-version match.

The owner-only scheduler function was called after the migration. It replaced cron job 2 with job 3, retained the five-minute schedule, and added `timeout_milliseconds := 10000`. Immediate catalog verification passed. Keep the post-change response check open until at least one new worker request completes successfully under the 10-second timeout.

## Why the extension itself is not relocated yet

Supabase's current pg_net guide states that the extension is non-relocatable. `ALTER EXTENSION pg_net SET SCHEMA extensions` cannot move it. The supported path is:

1. Verify the request queue is empty and inspect all active consumers (cron jobs, triggers, functions, Database Webhooks).
2. Decide whether the short-lived `net._http_response` cache needs preservation. Supabase documents a six-hour default retention; dropping pg_net removes both the queue and response table.
3. In an approved maintenance window, create the target schema if needed, drop pg_net, then recreate it with `CREATE EXTENSION pg_net WITH SCHEMA extensions`.
4. Verify the extension namespace is `extensions`, the `net` API schema and functions are present, the worker's grants remain valid, and job 3 still executes successfully.
5. Re-run Security Advisors and confirm the `extension_in_public` finding is cleared.

No extension drop/recreate, queue deletion, response-cache deletion, or schema relocation has been performed.

## Version 1.0.0 gate

Supabase's 2026-11-30 changelog says pg_net 1.0.0 removes PUBLIC access from the net schema/tables/sequences and adds RLS to its tables. The platform image rollout is planned for the week of 2027-01-25. The production catalog currently exposes only 0.20.4, so do not force an extension update before the platform version is available.

The active cron worker runs as `postgres`; Supabase's notice says postgres-run cron jobs and triggers are not affected by the new role-specific grants. The application has no discovered direct pg_net calls from client-facing functions; the scheduled cleanup worker is the verified consumer.

After the platform rollout:
- Recheck `pg_available_extensions` and `pg_extension`.
- Upgrade/recreate only when the target version is actually available.
- If any custom role is later found to call pg_net directly, grant only the minimum schema/table/sequence privileges to that role as documented by Supabase; do not grant broad PUBLIC access.

## Security interpretation

Supabase documents that the `net` schema is not exposed through the default Data API schema set and that `anon` and `authenticated` are NOLOGIN roles. The project's actual exposed-schema setting was not available through the connected database interface during this review, so this remains a configuration verification item rather than a proven exposure. Do not claim the grants alone demonstrate a client-side data leak.

References:
- https://supabase.com/docs/guides/database/extensions/pg_net
- https://supabase.com/changelog/pg-net-1-0-0-stops-granting-public
- https://supabase.com/kb/troubleshooting/revoking-access-to-pg_net-objects-has-no-effect-0bbc16
