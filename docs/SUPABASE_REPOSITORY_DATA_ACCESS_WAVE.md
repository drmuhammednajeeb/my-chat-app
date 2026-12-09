# Wave — Supabase Repository & Data Access Isolation

**Status:** First vertical slice implemented on `engineering/wave-data-access-message-repository-20261209`, pending CI and review.  
**Base:** `main` at `9dea45dc72ab14a58c2c390f17a3f08e94330c83`.

## Objective
Move application features away from constructing Supabase PostgREST queries directly. Domain services own query construction and expose narrow operations. Supabase RLS remains the authorization boundary; repositories do not replace server-side authorization.

## Delivered in this slice: chat-message repository
- Added `services/chat-message-repository.js` as a frozen, narrow adapter.
- Added operations for latest message pages, older-page cursor pagination, reply-parent lookup, per-user hidden-message records, secure deletion RPC, and message reactions.
- Injected the repository at the application composition root and routed message loading, older-history loading, message lifecycle persistence, and reaction persistence through it.
- Preserved existing table filters, sort order, page bounds, cutoff behavior, INSERT/DELETE-only reaction writes, and secure deletion RPC.
- Added focused repository contract tests.
- Rotated the PWA shell cache to `v93` and precached the repository adapter.

## Security invariants
1. Every user-hidden-message read/write requires explicit `userId` and `conversationId`.
2. Reaction reads/writes require conversation, message and user identifiers where applicable.
3. Message deletion delegates to the existing `delete_message_secure` RPC; no client-side privileged delete was introduced.
4. No service-role key, migration, RLS policy, hosted data, or production setting is changed.
5. Supabase RLS remains authoritative. The repository is a code-organization and query-contract boundary, not an authorization mechanism.

## Not yet complete
This PR is deliberately a first vertical slice, not app-wide Supabase isolation. Remaining direct data access includes profile/bootstrap, conversation listing and membership, message send/edit, group administration, notifications, settings, backup/restore, storage, and other domain queries. Realtime channel ownership is also a separate boundary.

## Next slices
1. Conversation and membership repositories.
2. Message send/edit and receipt repositories.
3. Profile, settings, notifications, group and workspace repositories.
4. Storage adapter.
5. Realtime service boundary.
6. Architecture enforcement: prevent new direct Supabase access outside approved adapters and test the allowed import/ownership map.

## Validation gates
- Repository unit contracts and module regression tests.
- Message lifecycle browser regression.
- Disposable local Supabase migration/RLS runtime.
- Existing chat regression and architecture contracts.
- Post-merge verification of the same commit.
