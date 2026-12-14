# Core State Ownership Map

- Repository: `drmuhammednajeeb/my-chat-app`
- Branch: `engineering/step1-architecture-hardening-20261214`
- Baseline head audited: `051fc07abb392687456fff01c8d5f52b6d02a0b9`
- Status: inventory baseline; ownership migration not yet complete.

## Method and limits

A static source scan was performed against the assembled `index.html` and all 44 JavaScript files under `modules/` on this branch. The scan records dotted references of the form `state.<field>`. It found 90 distinct referenced field names. The Core initializer declares 76 top-level fields; 27 referenced names are not in that initializer and therefore appear to be lazily added, initialized elsewhere, or attached by a lifecycle path.

This is a reliable first inventory, not a semantic read/write proof. A dotted-reference scan alone cannot distinguish reads from writes, property-descriptor access, destructuring, alias writes, nested object mutation, Map/Set mutation, callback-mediated access, or references captured before an account/conversation switch. Those require targeted source/AST and lifecycle review before moving ownership.

## Domain ownership candidates

| Domain | Fields (source names) | Proposed owner boundary | Observed consumers / coupling | Risk |
|---|---|---|---|---|
| Identity and session | `user`, `profile`, `userSettings`, `authMode`, `profileChannel` | Session/identity controller; session-scoped state with explicit reset | Core; `user-settings-theme-controller.js`; `profile-status-and-conversation-images.js`; `status-workspace.js`; `user-directory-*`; `notifications-controller.js`; conversation controllers | Critical: sign-out/account switching and authorization scope |
| Conversation collection and navigation | `conversations`, `conversationsLoading`, `active`, `sidebarView`, `sidebarReturnView`, `conversationFilter`, `activeListId`, `chatListItems`, `customLists`, `chatPrefs`, `activeChatPreference`, `userConversationSettings`, `pinnedConversationIds`, `directConversationPromises`, `conversationOpenVersion`, `conversationsLoadVersion` | Conversation repository + lifecycle/navigation controller; one authoritative active-conversation transition | `conversation-lifecycle-controller.js`, `conversation-navigation-controller.js`, `conversation-organization-controller.js`, `conversation-workspace.js`, `custom-lists-controller.js`, `custom-lists-view.js`, `list-pane-state-controller.js`, Core | Critical: concurrent opens, stale async results, multi-chat isolation |
| Message timeline and paging | `messages`, `messageIds`, `hasMoreMessages`, `isLoadingMessages`, `loadingOlderMessages`, `loadingOlderRequestId`, `loadedHistoryIds`, `messageLoadVersion`, `messageLoadPromise`, `messageTimelineCommitVersion`, `messageTimelineConversationId`, `messageTimelineRenderOwner`, `batchRenderingMessages`, `batchRenderingConversationId`, `historyScrollFrame`, `messageRenderPromises` | Message lifecycle/timeline controller; state must be conversation-keyed or generation-guarded | `message-loader.js`, `older-message-loader.js`, `message-lifecycle.js`, `message-pin-presentation.js`, `message-reactions.js`, conversation lifecycle, Core | Critical: cross-conversation leakage and stale response commits |
| Message interactions and metadata | `reactions`, `pinnedMessages`, `replyMessages`, `privateReplyContexts`, `privateReplyPending`, `hiddenMessageIds`, `hiddenMessageIdsReady`, `hiddenMessageRequestId`, `replyTarget`, `editTarget`, `selectedMessageIds`, `selectionMode`, `starredMessageIds` | Message interaction subcontrollers, with explicit conversation/message identifiers | `message-reactions.js`, `message-lifecycle.js`, `message-pin-presentation.js`, `conversation-composer-view.js`, Core | High: message identity and active-conversation coupling |
| Realtime and delivery | `channel`, `typingChannel`, `typingTimer`, `typingSent`, `realtimeStatus`, `messagePollTimer`, `messagePollBusy`, `messagePollGeneration`, `messagePollCursor`, `messagePollLastCheckedAt`, `messagePollOffset`, `messagePollOffsetConversationId`, `pendingMessageSends`, `receiptQueues`, `personalChannel` | Realtime/session service and message delivery coordinator; explicit dispose/reset contract | Core; `message-loader.js`; `diagnostics-controller.js`; `profile-status-and-conversation-images.js`; `status-workspace.js` | Critical: subscription cleanup, account switching, duplicate delivery |
| Notifications | `notifications`, `notificationUnread`, `notificationFilter`, `notificationChannel`, `notificationLoading` | Notifications controller and notification repository | `notifications-controller.js`, Core | High: user-scoped channel and stale notification results |
| Directory and presence | `directoryUsers`, `directoryLoading`, `directoryRequestId`, `directorySearch`, `directoryFilter`, `directorySearchTimer`, `directoryOffset`, `directoryHasMore`, `onlineUsers`, `presenceChannel` | Directory query/data controller and presence service | `user-directory-data-controller.js`, `user-directory-view-controller.js`, `conversation-navigation-controller.js`, Core | High: user scope, request generations, subscription cleanup |
| Team and membership | `teamLoading`, `teamData`, `teamSelectedGroupId`, `teamSearch`, `teamMembers`, `teamMembersLoading`, `teamMembersLoadedFor`, `isTeamAdmin`, `memberReads`, `membershipEvents`, `groupSettings` | Team/membership domain controller; authorization-derived state must not be writable by presentation modules | `conversation-navigation-controller.js`, `message-pin-presentation.js`, Core and membership integration | Critical: role/authorization and tenant isolation |
| Composer and media | `attachment`, `uploading`, `voiceDuration`, `newMessageCount` | Composer/media controller, with upload cancellation and conversation identity | Core; `conversation-composer-view.js`; voice/media modules | High: upload completion after conversation/account change |
| Workspace and organization | `workspaceActiveLabelId`, `workspaceCategory`, `workspaceClassifications`, `workspaceEditingNoteId`, `workspaceLabelItems`, `workspaceLabels`, `workspaceRules` | Conversation workspace controller | `conversation-workspace.js`, `conversation-navigation-controller.js`, `list-pane-state-controller.js` | Medium-high: user/conversation scoped workspace state |
| Search and diagnostics | `chatSearchTimer`, `chatSearchRequest`, `diagnostics` | Search controller; diagnostics controller owns diagnostics shape and API | Core; `diagnostics-controller.js`; search module | Medium; diagnostics state creation is already injected, Core compatibility writes remain |
| Other Core-owned / lifecycle fields | `typingChannel` (Realtime), `voiceDuration` (Composer), `newMessageCount` (Conversation UI) | Assign to the domain above during the next semantic pass; do not create a catch-all store | Core and feature modules | To be refined |

## Complete field inventory

The following 90 names were observed in `state.<field>` references. `[Core-init]` means present in the top-level `const state = { ... }` initializer. `[lazy/other-init]` means referenced but not present in that initializer; its creation path must be located before migration.

### Core-initialized fields (76)

- Identity/session: `user`, `profile`, `userSettings`, `profileChannel`, `authMode`.
- Conversation/navigation: `conversations`, `conversationsLoading`, `active`, `conversationFilter`, `sidebarView`, `sidebarReturnView`, `chatPrefs`, `activeChatPreference`, `directConversationPromises`, `pinnedConversationIds`.
- Team/membership: `teamLoading`, `teamData`, `teamSelectedGroupId`, `teamSearch`, `teamMembers`, `teamMembersLoading`, `teamMembersLoadedFor`, `isTeamAdmin`, `memberReads`.
- Directory/presence: `directoryUsers`, `directoryLoading`, `directoryRequestId`, `directorySearch`, `directoryFilter`, `directorySearchTimer`, `directoryOffset`, `directoryHasMore`, `onlineUsers`, `presenceChannel`.
- Notifications: `notifications`, `notificationUnread`, `notificationFilter`, `notificationChannel`, `notificationLoading`.
- Message timeline/interactions: `messageIds`, `messages`, `reactions`, `hasMoreMessages`, `loadingOlderMessages`, `loadingOlderRequestId`, `batchRenderingMessages`, `batchRenderingConversationId`, `pinnedMessages`, `replyMessages`, `hiddenMessageIds`, `hiddenMessageIdsReady`, `hiddenMessageRequestId`, `replyTarget`, `editTarget`, `messageLoadVersion`, `renderingMessageIds`.
- Realtime/delivery: `channel`, `typingChannel`, `typingTimer`, `typingSent`, `realtimeStatus`, `messagePollTimer`, `messagePollBusy`, `messagePollGeneration`, `messagePollCursor`, `messagePollLastCheckedAt`, `messagePollOffset`, `messagePollOffsetConversationId`, `pendingMessageSends`.
- Composer/media: `voiceDuration`, `attachment`, `uploading`, `newMessageCount`.
- Search/diagnostics: `chatSearchTimer`, `chatSearchRequest`, `diagnostics`.

### Lazily added or initialized outside the Core initializer (27)

`activeListId`, `chatListItems`, `conversationOpenVersion`, `conversationsLoadVersion`, `customLists`, `groupSettings`, `historyScrollFrame`, `isLoadingMessages`, `loadedHistoryIds`, `membershipEvents`, `messageLoadPromise`, `messageRenderPromises`, `messageTimelineCommitVersion`, `messageTimelineConversationId`, `messageTimelineRenderOwner`, `personalChannel`, `privateReplyContexts`, `privateReplyPending`, `receiptQueues`, `selectedMessageIds`, `selectionMode`, `starredMessageIds`, `userConversationSettings`, `workspaceActiveLabelId`, `workspaceCategory`, `workspaceClassifications`, `workspaceEditingNoteId`, `workspaceLabelItems`, `workspaceLabels`, `workspaceRules`.

> Correction to the count above: this list currently contains 30 names after consolidating the full cross-file scan. The initializer count remains 76 and the total referenced-name count is 90; therefore some lazily added names may overlap aliases or be conditional names from the scan. Do not treat the lazy list as a verified 27-field delta until the initializer parser and all scan sources are reconciled. The next pass must correct this discrepancy before any code migration.

## First bounded ownership already implemented

The Diagnostics slice adds `BizmindDiagnosticsController.createState()`, injects `diagnosticsState` explicitly, and keeps `state.diagnostics` as a compatibility alias. This establishes explicit state creation/injection, but does not yet centralize every diagnostics write: Core compatibility writers remain.

## Migration order and acceptance gates

1. Reconcile the exact field inventory and locate every initialization site, including conditional/lazy fields.
2. For each field, classify direct reads, direct assignments, nested writes, collection mutations, aliases, callbacks, and lifecycle cleanup.
3. Record the authoritative writer and all consumers; no field is moved based only on module-name assumptions.
4. Migrate low-risk domains first, one domain per PR slice, using injected APIs and temporary compatibility facades.
5. Keep the facade until static search shows no legacy call sites and lifecycle tests prove cleanup.
6. Add deterministic tests for sign-in, sign-out, account A to account B, opening conversations A/B rapidly, multi-conversation message isolation, stale async completion, and disposal of timers/subscriptions/listeners.
7. Do not migrate Auth, message persistence, Realtime, or Supabase ownership until their lifecycle and authorization boundaries are fully mapped.

## Immediate next action

Correct the inventory reconciliation note, then produce a field-level read/write/lifecycle matrix from the Core source and the modules that touch each domain. The next implementation slice should be selected only after that matrix identifies a low-risk domain and its test seam.
