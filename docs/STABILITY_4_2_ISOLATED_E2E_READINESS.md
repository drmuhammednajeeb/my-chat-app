# STABILITY-4.2 — Isolated authenticated E2E readiness

## Objective

Provide a repeatable browser-to-Supabase authentication and chat test path that cannot target the production Supabase project or another hosted Supabase project.

## Existing full runtime path retained

The full disposable runtime remains in `.github/workflows/disposable-local-supabase-runtime.yml`:

- GitHub Actions creates a temporary Supabase project under the runner temporary directory.
- The workflow starts that project locally, with loopback API and PostgreSQL endpoints and dynamically selected ports.
- The replay runner rejects cloud-linked credentials and verifies the local API/database targets before executing its reviewed disposable replay.
- Synthetic identities are provisioned only inside the temporary local stack.
- Playwright exercises the real sign-in UI with two synthetic accounts, direct conversation setup, message send/receive, authenticated Realtime delivery, cross-conversation isolation, and persisted history after reload.
- An `always()` cleanup step stops the temporary Supabase stack.

This workflow does not receive production Supabase credentials or use production data. Supabase CLI v3 defaults database commands to the local stack unless `--remote` is supplied; the workflow uses local `supabase start` and does not pass a remote target.

## STABILITY-4.2 hardening

1. The browser context blocks Service Workers so Playwright network interception cannot be bypassed by a service worker.
2. HTTP requests to hosted Supabase domains (`*.supabase.co`, `*.supabase.in`, and `supabase.com`) are aborted before reaching the network stack.
3. WebSocket/RealtIme connections to hosted Supabase domains are intercepted before a server connection is opened.
4. Any attempted hosted Supabase destination is recorded and fails the E2E run, even though it was blocked.
5. The readiness workflow now runs on pull requests targeting `main`, has read-only repository permissions, and no longer injects cloud staging credentials.
6. Static safety tests cover production host, other hosted Supabase projects, HTTPS and WSS, and allowed loopback endpoints.

## Test coverage

- Actual UI authentication for two synthetic accounts.
- Direct-conversation RPC against local Supabase.
- Real composer send and cross-session message delivery.
- Authenticated Realtime subscription and INSERT event.
- Conversation-filtered Realtime delivery.
- Cross-conversation event isolation.
- Durable message history after browser reload.
- Zero attempted hosted Supabase requests.

## Explicit boundaries

- No production Auth, database, RLS, Storage, Realtime, or user data is accessed or changed.
- No hosted staging credentials are required for this local E2E path.
- No production migrations are edited or executed against a hosted project.
- The readiness workflow runs static and unit safety contracts only. The separate disposable runtime workflow performs the full local replay and browser E2E on pull requests.
- The full runtime has not been executed by this documentation/code change itself; its result must be taken from the PR's GitHub Actions run.

## Supabase CLI compatibility note

The runtime workflow pins Supabase CLI 3.0.0. CLI v3 uses the local stack as the default database target; hosted operations require an explicit remote target and confirmation. Keep this workflow free of `--remote`, project refs, access tokens, and hosted database URLs.
