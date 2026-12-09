# Wave — Realtime Service Boundary Isolation

## Objective

Move ownership of Supabase Realtime channel creation, subscription, de-duplication, invalidation, and removal into `services/realtime-service.js`. UI and feature controllers continue to define domain event handlers, but they no longer call the Supabase channel lifecycle API directly.

## Service contract

The service exposes a deliberately small API:

- `subscribe({ key, topic, userId, conversationId?, generation?, channelConfig?, configure, onStatus? })`
- `release(keyOrHandle)`
- `releaseUser(userId)`
- `releaseAll()`
- `destroy()`
- `getActiveSubscriptions()`

Every subscription must have a non-empty authenticated `userId` scope. A stable key identifies one logical subscription. Reusing a key with the same user, conversation, generation, and topic returns the existing handle; replacing its identity or topic invalidates the previous handle and waits for its channel removal before creating the replacement. A topic cannot be owned by two live keys, including while its previous channel is being removed or cleaned up after a failed configuration. Status callbacks are fenced against stale handles, and asynchronous callback failures are contained.

The handle exposes the channel only for domain-specific channel operations such as Presence `track()`; channel creation, `subscribe()`, and `removeChannel()` remain service-owned. Releasing a handle is identity-checked: a stale handle cannot accidentally release a newer subscription that reused the same key.

## Integrated domains

| Domain | Stable key | Topic |
|---|---|---|
| Active conversation | `conversation:<userId>` | `chat:<conversationId>` |
| Typing | `typing:<userId>` | `typing:<conversationId>` |
| Profile updates | `profile:<userId>` | `profile-updates:<userId>` |
| Personal chat data | `personal:<userId>` | `personal-chat-data:<userId>` |
| Notifications | `notifications:<userId>` | `user-notifications:<userId>` |
| Conversation images | `conversation-images:<userId>` | `conversation-images:<userId>` |
| Profile statuses | `status-workspace:<userId>` | `status-workspace:<userId>` |
| Presence | `presence:<userId>` | `online-users` |

Feature callbacks retain their existing domain guards: authenticated user, active conversation, conversation-open generation, channel identity, recipient ID, and row conversation ID as applicable. Supabase RLS remains the authorization boundary; client-side guards are defense-in-depth and stale-event protection, not a replacement for RLS.

## Lifecycle rules

- Opening a newer conversation replaces the previous conversation and typing subscriptions for the same authenticated user.
- Closing or archiving the active conversation releases its conversation, typing, and profile subscriptions.
- Sign-out invalidates the app's open-session generation and releases every subscription owned by the signed-out user.
- Notification reset/dispose, Presence stop, and conversation-image teardown release their own stable keys, including subscriptions that are still pending creation.
- Duplicate subscription requests share one pending creation; a cancelled pending request cannot create a late channel.
- Supabase's native reconnect behavior is retained for active conversations and data channels. Status-workspace terminal channel errors use bounded exponential retry; conversation status transitions trigger immediate message reconciliation, with polling as the fallback when Realtime is unavailable. The service does not create a second channel just because a channel reports a reconnect status.

## Validation

- Unit tests cover de-duplication, replacement ordering, explicit-release/topic fencing, cancellation during pending removal, duplicate-topic rejection, stale-handle/status fencing, user/global cleanup waiting, cleanup after configuration failure, and permanent disposal.
- Boundary tests ensure UI/feature controllers do not call `channel()` or `removeChannel()` directly and that the service is loaded and precached.
- Conversation-session regressions cover user, conversation, generation, and channel-identity fencing.
- Existing disposable-local Supabase network-partition chaos E2E covers repeated network loss/recovery, immediate reconciliation, no duplicate delivery, and stable channel topic counts.
- No SQL, migration, RLS, production Supabase data, Storage, secrets, or deployment configuration is changed by this wave.
