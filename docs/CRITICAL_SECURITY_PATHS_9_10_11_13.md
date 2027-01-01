# Critical security paths 9, 10, 11 and 13

This change is a forward-only security candidate. It is validated against disposable local Supabase only; it has **not** been applied to the production project.

## 9. Privileged RPCs, locks and ownership

Five existing public RPC implementations are moved into the non-exposed `app_private` schema and renamed `*_impl`. The public signatures remain available as `SECURITY INVOKER` wrappers. The private implementations are explicitly owned by `postgres`, and execute privileges are revoked from `PUBLIC` and `anon`; only `authenticated` receives the execute permission needed by the wrappers.

Write operations first call `app_private.lock_active_member()`, which serializes against membership revocation and verifies active membership, verified membership number and confirmed email. The group ownership transfer implementation remains postgres-owned and its caller/target and ownership rows are locked before transfer. The shared `can_manage_conversation` predicate also requires strict verified-member eligibility, so an unverified account cannot manage a group merely because its membership row says `admin` or `owner`. Existing direct-conversation creation locks and validates both participants; invite acceptance locks the caller's eligibility rows and the invite row.

## 10. Status expiry and deletion eligibility

Authenticated clients cannot directly insert or update `profile_statuses`. The creation RPC remains the only application write path. A database trigger recomputes `expires_at = created_at + interval '24 hours'` and prevents changing the status owner or creation timestamp. Deletion is limited to the authenticated owner while the account satisfies strict verified-membership eligibility.

## 11. Server-authoritative private reply preview

The `private_reply_contexts` INSERT policy compares `quoted_content` with `app_private.private_reply_quote_preview(...)`, which reads the authoritative source message under the caller's RLS visibility. It reproduces ordinary text, supported current/legacy stickers, malformed sticker placeholders, attachment-only fallbacks and 180 Unicode-code-point truncation. The client preview uses the same code-point truncation rule.

## 13. Private Realtime channels

The central Realtime service forces `config.private = true` for conversation, typing, profile-update, personal-data, notification, conversation-image, status-workspace and online-presence topics. Before joining a protected topic it synchronizes the current Supabase Auth access token with `realtime.setAuth()` and rejects a session whose user ID does not match the subscription owner. The migration adds topic-scoped `realtime.messages` SELECT/INSERT policies for active, verified members. The scope policies are `AS RESTRICTIVE`, paired with narrow authenticated permissive policies, and explicit anonymous deny policies so an unrelated permissive policy cannot widen access. Both SELECT and INSERT checks are topic-scoped because Supabase's private-channel authorization probe performs a transactional insert-and-read check before allowing the join. Conversation and typing topics require conversation membership; personal topics require the topic user to equal `auth.uid()`; shared online presence is limited to eligible members.

Postgres Changes payloads continue to be constrained by the RLS policies on the underlying tables. Realtime's `realtime.messages` policies govern Broadcast and Presence authorization.

### Mandatory production configuration gate

Before production rollout, disable **Allow public access** in Supabase Dashboard → Project Settings → Realtime. Supabase documents this as required to enforce private channels. The SQL migration does not change this project-level setting, and no production dashboard setting has been changed as part of this PR.

Reference: [Supabase Realtime Authorization](https://supabase.com/docs/guides/realtime/authorization).

## Validation and rollout

- Node contract tests cover RPC boundaries, ACLs, expiry/deletion, quote-preview parity and central private-channel configuration.
- The disposable local Supabase replay includes rollback-only synthetic-user SQL probes.
- The local browser E2E verifies that a conversation channel and typing channel are private, that an eligible member can join, and that an eligible member can broadcast typing.
- Production migration execution, deployment and the Realtime project setting remain separate gated actions requiring explicit approval.
