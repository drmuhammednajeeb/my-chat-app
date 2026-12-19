# Phase 8 — Comprehensive Hardening and Reliability

**Status:** Active engineering workstream  
**Branch:** `engineering/phase8-comprehensive-hardening-20261219`  
**Base:** `main` at `033e49b625bcd92f69dde1cb2dad8adfc0b80432`  
**Safety boundary:** No direct changes to `main`, production deployments, hosted Supabase projects, production data, or paid infrastructure.

## Objectives

Raise the application's reliability, security, observability, and scale-readiness through evidence-led changes. Preserve current product behavior and database contracts unless a measured defect requires a narrowly scoped change.

## Phase gates

1. **Baseline and containment**
   - Preserve the baseline SHA and current PR state.
   - Keep all load tests on disposable loopback Supabase only.
   - Keep synthetic identities and test data isolated; require cleanup audits.
2. **Realtime root-cause diagnosis**
   - Separate database persistence from realtime event delivery and test instrumentation.
   - Capture the local Supabase service versions, generated runtime configuration, service logs, and database publication state.
   - Reproduce with controlled message rates and subscription counts before changing Realtime settings or transport.
3. **Reliable message delivery**
   - Review persistence-first behavior, idempotency, reconnect recovery, cursor-based history reconciliation, deduplication, bounded retries, and delivery acknowledgements.
   - Introduce an outbox or alternate transport only if the diagnosis demonstrates a concrete need and the migration/operational cost is justified.
4. **Database and authorization hardening**
   - Review query plans and indexes for message history, conversation membership, notifications, and unread state.
   - Verify RLS policies, grants, foreign keys, uniqueness, and transaction boundaries with regression tests.
5. **Client and realtime lifecycle**
   - Audit subscription ownership, duplicate-channel prevention, teardown, reconnect, stale-session behavior, pagination, and bounded DOM/memory.
   - Verify desktop and mobile recovery flows.
6. **Security and operational controls**
   - Audit environment separation, secret handling, backup/restore, cleanup, dependency pinning, CI permissions, and deployment boundaries.
   - Add actionable diagnostics without exposing tokens or personal data.
7. **Progressive capacity validation**
   - Gate load increases on prior success: 200 members / 1,000 messages, then 250, 500, 1,000 and higher only when the measured environment supports it.
   - Record throughput, P50/P95/P99 latency, persistence ratio, realtime delivery ratio, reconnect recovery, resource use, and cleanup status.
8. **Release review**
   - Require green CI, reviewed diffs, no unresolved security findings, and explicit acceptance before any merge.
   - No automatic merge or production rollout.

## Phase 7 evidence reviewed on 2026-12-19

PR [#365](https://github.com/drmuhammednajeeb/my-chat-app/pull/365) is open and unmerged. Its head is `0b14e6f07331f4c9e75d7ef684976998f38dcf14`; its base is `main`. The current main SHA remains `033e49b625bcd92f69dde1cb2dad8adfc0b80432`.

GitHub Actions run `50480324257`, job `155760768109` (Disposable local Supabase runtime verification), failed during the Phase 7 fan-out assertion. The logs show:

- 250 synthetic accounts authenticated.
- 200 group memberships created and 50 non-members retained.
- 200 authenticated Realtime subscriptions reached `SUBSCRIBED`.
- All four 250-write waves passed; the client recorded 44 transport retries.
- Every one of the 200 listeners reported 109 callbacks and 109 unique message IDs/contents, with 891 expected items missing and no unexpected IDs.
- The harness waited up to 180 seconds for fan-out completion before failing.
- Cleanup completed and the bootstrap fixture identity was preserved.

### What is and is not proven

**Proven:** the current disposable CI run did not meet the 1,000-event per-member Realtime fan-out contract. The identical 109-event result across all 200 listeners is consistent with a shared stream/service limit or interruption, but does not identify which one.

**Not yet proven:** whether all 1,000 messages were persisted; the runner currently performs its REST persistence assertion only after the Realtime assertion, so that check was skipped when fan-out failed. The run therefore cannot be used to claim database message loss.

**Not yet identified:** the precise Realtime service failure/limit, generated Supabase runtime settings, and service-side logs. The workflow creates a temporary Supabase project with `supabase init` and does not currently preserve a Realtime service log/configuration snapshot in the job output.

## Immediate diagnostic actions

1. Modify the disposable test harness so it audits persisted rows immediately after the four successful write waves, before asserting Realtime fan-out. Report expected IDs, persisted IDs, duplicate IDs, and missing rows independently.
2. Add bounded diagnostics for each listener: subscription status, first/last event time, callback count, last received ID, and disconnect/error status. Never log access tokens.
3. Preserve the temporary Supabase CLI version, service image versions, generated Realtime settings, publication membership, and Realtime container logs when the disposable run fails.
4. Re-run a matrix with one listener and low message rate, then increasing listener counts and controlled write rates. Compare persisted rows with delivered IDs at each step.
5. Only after the matrix isolates the cause, implement the smallest targeted correction and rerun the full Phase 7 contract.

## Non-negotiable safeguards

- Do not merge PR #365 while its Phase 7 acceptance test is failing.
- Do not modify `main` directly.
- Do not connect the load harness to hosted/production Supabase or use production credentials.
- Do not change production migrations, RLS, Realtime configuration, Vercel settings, or paid resource tiers as part of diagnosis.
- Do not weaken or remove the 1,000-message / 200-member acceptance contract merely to obtain a green CI result.
- Every code change must be reviewed against the baseline and validated in disposable local CI before a PR can be considered mergeable.

## Additional Realtime capacity evidence (public Supabase documentation)

The repository's CI creates a fresh local stack with Supabase CLI 3.0.0 and excludes Studio, Edge Runtime, Logflare, Vector, Supavisor, and Postgres Meta. It does not check in a `supabase/config.toml`; the workflow generates one with `supabase init`, so the effective Realtime tenant configuration is not currently pinned or reported by the repository.

Current Supabase self-hosting documentation lists `TENANT_MAX_EVENTS_PER_SECOND` with a default of 100 for newly created tenants. Supabase's Realtime settings documentation explains that an event delivered to multiple subscribers contributes per recipient to event volume. The Postgres Changes scaling documentation also states that every change is authorized per subscriber and processed on a single thread to preserve ordering.

This is a credible explanation for the Phase 7 pattern: 1,000 inserts produce 200,000 intended deliveries, and all 200 listeners stop at the same 109-event point. It is **not yet a proven root cause** because the actual Realtime image version, tenant row values, enforcement behavior, and channel close/rejoin statuses were not captured in the failed CI job. The local self-host defaults may also differ from current upstream documentation.

References:
- Supabase Realtime self-hosted environment variables: https://github.com/supabase/realtime/blob/main/ENVS.md
- Supabase Realtime Postgres Changes scaling: https://supabase.com/docs/guides/realtime/postgres-changes
- Supabase Realtime self-hosting configuration: https://supabase.com/docs/guides/self-hosting/realtime/config

### Diagnostic implication

Do not simply raise the event ceiling to 200,000 or increase compute. First read the effective tenant `max_events_per_second`, `max_concurrent_users`, `max_channels_per_client`, and `max_joins_per_second` values from the disposable tenant, capture the Realtime image digest/version, and record system close/rejoin reasons. Then run a one-member baseline and a 200-member controlled-rate matrix. Compare measured delivered events/sec with the effective tenant cap and confirm whether channels are being closed or whether the replication stream itself is stalling.


## Phase 8 CI findings — 2026-12-19

The Phase 8 CI run completed successfully for the disposable local Supabase runtime and source-contract regression workflows. The browser E2E reported message persistence, cross-session delivery, pagination recovery, a 1,000-message browser soak, stable Realtime subscription count, and bounded post-GC heap growth. It also reported zero production and cloud-Supabase requests.

The captured Realtime service log contains the explicit error `MessagePerSecondRateLimitReached: Too many postgres changes messages per second`. This proves that the disposable Realtime service reached its Postgres Changes message-rate limiter during the browser E2E run. The log timestamp places the error during the browser chaos sequence. It does **not**, by itself, prove that this is the cause of the earlier 200-listener / 1,000-message Phase 7 failure because that Phase 7 harness was not actually invoked by the replay runner in this CI run.

A wiring defect was found during review: `phase7-250-user-load.mjs` and its independent persistence audit had been added to the branch, but `local-supabase-replay-runtime.mjs` did not call it. Consequently, this run produced no `PHASE7_DB_PERSISTENCE_1000`, `PHASE7_REALTIME_STATUS_SUMMARY`, or per-listener diagnostics. The replay runner is being corrected to invoke the Phase 7 harness after the browser E2E in the same disposable local stack, reusing only the pre-provisioned synthetic `direct_a` identity as invitation creator. The Phase 7 harness creates and cleans up its own 250 synthetic identities.

**Current conclusion:** Realtime rate limiting is an observed failure mode under browser load; the exact root cause and persistence-versus-fan-out outcome of the 250-account Phase 7 test remain unverified until the newly wired Phase 7 replay completes. Do not raise tenant limits or change transport settings before that evidence is available.


## Phase 8 runner dependency correction — 2026-12-19

The first execution after wiring Phase 7 into the disposable replay reached the Phase 7 process and failed immediately during Node ESM module resolution: `ERR_MODULE_NOT_FOUND: Cannot find package '@supabase/supabase-js'`. The browser E2E had already completed successfully, including its local persistence and cross-session checks; the Phase 7 process did not proceed to provisioning, writes, persistence audit, or fan-out.

Root cause: the disposable workflow installed only Playwright, while the Phase 7 harness imports `createClient` from `@supabase/supabase-js`. The workflow now installs the SDK explicitly at `2.49.1`, matching the version pinned by the app's browser CDN reference, alongside Playwright. A source-contract assertion now verifies both the harness import and the pinned CI install command. This is test-environment dependency wiring only; it does not change application runtime code or Supabase configuration.

**Next required evidence:** rerun the disposable runtime and require the independent Phase 7 persistence marker before interpreting Realtime fan-out results. No claim about the 250-account test outcome is made from the dependency failure.

## Phase 8 write-path resilience and service diagnostics — 2026-12-19

The next isolated CI attempt exposed two transient UND_ERR_SOCKET failures in Phase 7 write wave 2 after wave 1 completed. The harness cleanup completed and preserved the pre-existing bootstrap identity. Because the failing run stopped before the original all-waves persistence audit, that run did not establish the committed-row count.

The Phase 8 branch now:
- Uses up to five retries for explicitly classified transient socket/timeout errors, with bounded exponential backoff and jitter. Message UUIDs remain stable across attempts and inserts continue using ON CONFLICT DO NOTHING semantics to reconcile unknown HTTP outcomes without duplicate rows.
- Audits the disposable database after every write wave, including a wave with failed writers. The audit reports expected rows, persisted rows, unique IDs/contents, and missing/unexpected IDs/contents. A completed wave must reconcile exactly; for a failed wave, the partial audit is diagnostic and does not falsely classify unknown outcomes as data loss.
- Captures status, restart count, exit code, OOM-killed state, image, and bounded logs for the disposable Supabase Realtime, Kong, PostgREST, Postgres, Auth, and Storage containers before teardown. It does not dump container environments except for the existing allowlisted non-secret Realtime limits.

The observed Realtime MessagePerSecondRateLimitReached remains a correlated signal, not a proven cause of the HTTP socket failures. No tenant limit or hosted configuration is changed. The next CI run must establish per-wave persistence evidence and inspect service-level diagnostics before any capacity or transport decision.

## Realtime fan-out capacity isolation — 2026-12-19

The latest disposable runtime run established that the database write path is healthy: all four waves reconciled to 1,000 persisted rows with 1,000 unique IDs and contents and zero missing/unexpected rows. All 200 subscriptions reached SUBSCRIBED, but every listener received exactly 118 of the 1,000 changes (882 missing per listener). The Realtime logs emitted MessagePerSecondRateLimitReached repeatedly during this interval. The Realtime, Postgres, PostgREST, Kong, Auth, and Storage containers remained running with zero restarts and no OOM kill.

To distinguish functional fan-out correctness from the default tenant throttle without weakening the browser chaos coverage, the replay runner now applies a bounded 5,000 events/second limit only to the disposable local _realtime.tenants row after browser E2E and immediately before Phase 7. It verifies exactly one realtime-dev tenant row was updated, restarts only the disposable Realtime container to clear cached tenant settings, and reads the persisted limit back before starting the 250-user/200-listener test. Browser chaos therefore continues to exercise the default local limit. No hosted tenant, production setting, or production data is touched.

The 5,000 events/second test-only budget is bounded and sized for the 200,000 deliveries in this functional fan-out test. It is not a proposed production setting. The fan-out acceptance still requires all 200 listeners to receive all 1,000 unique IDs and contents. A separate explicit default-limit/backpressure test remains a distinct acceptance item; the observed default-limit logs are diagnostic evidence, not a completed dedicated backpressure test.
