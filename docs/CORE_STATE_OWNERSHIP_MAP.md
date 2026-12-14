# Core State Ownership Map

- Repository: `drmuhammednajeeb/my-chat-app`
- Branch: `engineering/step1-architecture-hardening-20261214`
- Baseline head audited: `051fc07abb392687456fff01c8d5f52b6d02a0b9`
- Status: inventory baseline; ownership migration not yet complete.

## Method and limits

A static source scan was performed against the assembled `index.html` and all 44 JavaScript files under `modules/` on this branch. The Core-only scan of dotted references of the form `state.<field>` found 90 distinct names in `index.html`. The Core initializer declares 76 top-level fields; 28 of the 90 Core-referenced names are not in that initializer and therefore appear to be lazily added, initialized elsewhere, or attached by a lifecycle path. The module scan is a separate consumer inventory and includes additional names not necessarily referenced by the Core text.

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

## Core initializer and dotted-reference inventory

The top-level Core initializer declares 76 keys. A separate scan of direct `state.<field>` references in assembled `index.html` found 90 distinct names: 62 overlap with initializer keys and 28 are referenced but absent from that initializer. Fourteen initializer keys do not appear in this dotted-reference scan; they may be accessed through another syntax or may be unused, and must be resolved during the semantic pass. `[Core-init]` means present in the initializer; `[lazy/other-init]` means directly referenced but absent from it.

### Core initializer keys (76)

- Identity/session: `user`, `profile`, `userSettings`, `profileChannel`, `authMode`.
- Conversation/navigation: `conversations`, `conversationsLoading`, `active`, `conversationFilter`, `sidebarView`, `sidebarReturnView`, `chatPrefs`, `activeChatPreference`, `directConversationPromises`, `pinnedConversationIds`.
- Team/membership: `teamLoading`, `teamData`, `teamSelectedGroupId`, `teamSearch`, `teamMembers`, `teamMembersLoading`, `teamMembersLoadedFor`, `isTeamAdmin`, `memberReads`.
- Directory/presence: `directoryUsers`, `directoryLoading`, `directoryRequestId`, `directorySearch`, `directoryFilter`, `directorySearchTimer`, `directoryOffset`, `directoryHasMore`, `onlineUsers`, `presenceChannel`.
- Notifications: `notifications`, `notificationUnread`, `notificationFilter`, `notificationChannel`, `notificationLoading`.
- Message timeline/interactions: `messageIds`, `messages`, `reactions`, `hasMoreMessages`, `loadingOlderMessages`, `loadingOlderRequestId`, `batchRenderingMessages`, `batchRenderingConversationId`, `pinnedMessages`, `replyMessages`, `hiddenMessageIds`, `hiddenMessageIdsReady`, `hiddenMessageRequestId`, `replyTarget`, `editTarget`, `messageLoadVersion`, `renderingMessageIds`.
- Realtime/delivery: `channel`, `typingChannel`, `typingTimer`, `typingSent`, `realtimeStatus`, `messagePollTimer`, `messagePollBusy`, `messagePollGeneration`, `messagePollCursor`, `messagePollLastCheckedAt`, `messagePollOffset`, `messagePollOffsetConversationId`, `pendingMessageSends`.
- Composer/media: `voiceDuration`, `attachment`, `uploading`, `newMessageCount`.
- Search/diagnostics: `chatSearchTimer`, `chatSearchRequest`, `diagnostics`.

### Dotted references absent from the Core initializer (28)

`activeListId`, `chatListItems`, `conversationOpenVersion`, `conversationsLoadVersion`, `customLists`, `groupSettings`, `historyScrollFrame`, `isLoadingMessages`, `loadedHistoryIds`, `membershipEvents`, `messageRenderPromises`, `messageTimelineCommitVersion`, `messageTimelineRenderOwner`, `personalChannel`, `privateReplyContexts`, `privateReplyPending`, `receiptQueues`, `selectedMessageIds`, `selectionMode`, `starredMessageIds`, `userConversationSettings`, `workspaceActiveLabelId`, `workspaceCategory`, `workspaceClassifications`, `workspaceEditingNoteId`, `workspaceLabelItems`, `workspaceLabels`, `workspaceRules`.

### Initializer keys not seen in Core dotted references (14)

`userSettings`, `directConversationPromises`, `conversationFilter`, `directoryLoading`, `directoryRequestId`, `directorySearch`, `directoryFilter`, `directorySearchTimer`, `directoryOffset`, `directoryHasMore`, `presenceChannel`, `notificationFilter`, `notificationLoading`, `reactions`.

> Scope note: these counts describe only the assembled Core `index.html`. The separate 44-module scan reveals additional consumers and lazily attached fields (for example, message-loader lifecycle fields). The cross-file matrix must reconcile those references and classify aliasing, nested mutations, Map/Set operations, and cleanup paths; this static count is not yet the final semantic matrix.

## First low-risk ownership migration: sidebar return-view state

The `sidebarReturnView` field is the first field-level ownership slice selected from the inventory because it is a small, synchronous navigation value with a bounded set of call sites. It is not the broader `sidebarView` state.

| Property | Evidence / contract |
|---|---|
| Initialization | Core initializes the compatibility alias as `null`; the navigation module creates its own `navigationState` through `createState(initialReturnView)`. |
| Authoritative owner | `BizmindConversationNavigationController` private injected `navigationState.sidebarReturnView`. |
| Writer | `setSidebarView('users')` captures the prior sidebar view when entering the users section. |
| Reader | Core's directory-back handler calls `consumeSidebarReturnView()`; direct alias fallback remains only if the controller API is unavailable. |
| Clear / cleanup | `consumeSidebarReturnView()` returns the previous view and clears both authoritative state and the legacy `state.sidebarReturnView` alias. |
| Compatibility | The legacy alias remains synchronized until any remaining old consumers are removed. |
| Async / persistence | No async operation or database persistence is involved in this field. |
| Risk | Low, bounded navigation state; protected by controller tests for independent state instances, capture, consume, and clearing. |

This migration does not claim ownership of `sidebarView`, browser history, active conversation lifecycle, or List Pane filter snapshots. Those remain separate state domains and must not be conflated with this field.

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
