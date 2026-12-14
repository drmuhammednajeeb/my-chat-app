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

## Reader / writer / initialization / cleanup matrix status

This table separates what is confirmed from what still needs semantic tracing. “Observed modules” identifies source-level references, not proof that a module is the exclusive owner. “Cleanup/reset” remains explicitly pending unless a concrete invalidation or disposal path has been verified.

| Domain | Initialization evidence | Observed readers / writers | Cleanup / reset evidence | Reconciliation status |
|---|---|---|---|---|
| Identity and session | `user`, `profile`, `userSettings` are in the Core initializer; other account-scoped settings are attached by feature flows. | Core, `auth-light.js`, `backup-restore.js`, `user-settings-theme-controller.js`, `profile-status-and-conversation-images.js`, `notifications-controller.js`, conversation controllers. | Account-switch guards exist in selected loaders, but a single authoritative sign-out reset inventory has not yet been proven. | Pending; critical |
| Conversation collection and navigation | `conversations`, `active`, `sidebarView` and `sidebarReturnView` are initialized in Core; load/open generation fields are attached elsewhere. | Core, `conversation-lifecycle-controller.js`, `conversation-navigation-controller.js`, `conversation-organization-controller.js`, `list-pane-state-controller.js`, custom-list modules. | Conversation open generations and active-conversation close paths exist; cross-domain reset and all stale completion guards still need field-by-field tracing. | Partial; `sidebarReturnView` migrated |
| Message timeline and paging | Base arrays/sets and poll fields are initialized in Core; timeline commit/render and history fields are attached by loader flows. | Core, `message-loader.js`, `older-message-loader.js`, `message-lifecycle.js`, `conversation-lifecycle-controller.js`. | Generation/version guards exist; complete timer, pending promise, render-frame and account-switch disposal matrix remains pending. | Pending; critical |
| Message interactions and metadata | Base maps/sets and reply/edit fields are initialized in Core; selection/star/private-context fields are attached later. | Core, `message-lifecycle.js`, `message-reactions.js`, `message-pin-presentation.js`, `conversation-composer-view.js`. | Some request IDs and message lifecycle cleanup exist; every map/set clear and conversation transition still needs tracing. | Pending; high |
| Realtime and delivery | Channels, typing timers, poll state and pending sends begin in Core. | Core, `diagnostics-controller.js`, `message-loader.js`, `older-message-loader.js`, profile/status controllers. | Generation guards and subscription lifecycle paths exist; ownership and disposal across sign-out, account switch and active conversation switch remain unproven as a whole. | Pending; critical |
| Notifications | Notification arrays, counters, filters and channel/loading flags are initialized in Core. | Core and `notifications-controller.js`. | Controller-level lifecycle must be reconciled against sign-out and account-switch reset; not yet accepted as exclusive owner. | Pending; high |
| Directory and presence | Directory query, paging, timer, users and presence channel are initialized in Core. | Core, `user-directory-data-controller.js`, `user-directory-view-controller.js`, `list-pane-state-controller.js`. | Request IDs and debounce cancellation are present; presence subscription teardown and account reset need field-level proof. | Pending; high |
| Team and membership | Team data, member collections, loading flags, search and role flag are initialized in Core; membership event/group settings fields are attached later. | Core, navigation/list-pane controllers, membership flows. | Team load/role transitions and membership state cleanup need explicit owner and lifecycle tests. | Pending; critical |
| Composer and media | Attachment, upload, voice duration and message counters are initialized in Core. | Core, `conversation-composer-view.js`, `voice-recorder.js`, composer and upload flows. | Recorder cancellation and stale-conversation protections exist in tests; all upload/send completion and account-switch cleanup still need mapping. | Pending; high |
| Workspace and organization | Workspace labels/classifications/rules and active selection are attached by a Core `Object.assign` initializer. | Core, `conversation-workspace.js`, `list-pane-state-controller.js`, navigation controller. | Workspace request generation invalidation and close/switch tests exist; full field reset and note-editor lifecycle matrix remains pending. | Partial; medium-high |
| Custom lists | `customLists`, `chatListItems`, `activeListId` are lazy fields populated by custom-list loading. | Core, `custom-lists-controller.js`, `custom-lists-view.js`, `list-pane-state-controller.js`, navigation controller. | The loader rejects a stale account result and selection is normalized when a list disappears; full sign-out clearing and account-switch reset still require proof. | Pending; medium |
| Diagnostics | State shape is created by `BizmindDiagnosticsController.createState()`; Core keeps `state.diagnostics` as compatibility alias. | Diagnostics controller plus legacy Core instrumentation writes. | Controller listeners and MutationObserver are disposed; diagnostics object lifetime/reset and remaining Core writers are still pending. | Partial |
| Navigation return view | Controller creates isolated `navigationState`; Core keeps `state.sidebarReturnView` compatibility alias. | Navigation controller captures; Core consumes through controller API. | Consume clears authoritative state and alias synchronously. | Complete for this field only |

The matrix is deliberately not marked complete for a domain merely because its primary controller exists. Completion requires tracing direct and indirect writes, nested mutations, collection mutation, initialization order, async guards, sign-out/account-switch behavior, and dispose/reset behavior for every field in that domain.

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


## Semantic trace update — custom lists, workspace, and List Pane

This pass inspected the complete current source of `custom-lists-controller.js`, `custom-lists-view.js`, `conversation-workspace.js`, and `list-pane-state-controller.js`. The entries below record concrete operations found in those files; they do not imply that every Core or cross-module call site has already been reconciled.

### Custom lists

| Field | Initialization / authoritative mutation observed | Readers | Cleanup / invalidation observed | Status |
|---|---|---|---|---|
| `customLists` | Replaced with `lists.data || []` in `loadLists()`; appended after successful create; filtered after delete. | Custom-list view, custom-list controller, Core conversation rendering. | No explicit sign-out clear or controller dispose in this module. A stale-account response is rejected after the parallel queries, but the previous list remains in state until a later successful load replaces it. | Partial; account-bound |
| `chatListItems` | Rebuilt as a new `Map` in `loadLists()`; each conversation maps to a `Set` of list IDs. `toggleConversation()` mutates that Set and writes it back to the Map. | Custom-list picker/view and Core conversation filtering. | No explicit sign-out clear. Rebuild occurs only after successful list/item reads. | Partial; account-bound Map/Set |
| `activeListId` | Set by `custom-lists-view.js:setActiveList()`; normalized to null if the selected custom list disappears in `loadLists()` or is deleted. Also read/written by List Pane snapshots and Core. | Custom-list view and Core conversation rendering; List Pane snapshot/restore. | Selection is normalized when the selected list is absent; no explicit account reset was found in the inspected custom-list files. | Partial; shared writer |
| Editor-local state | `editorTarget` and `editorBusy` are closure-local variables, not shared `state` fields. | Editor save/delete/open/close handlers. | `closeEditor()` clears target and busy state; async save/delete use `finally` to release busy and button state. | Bounded local lifecycle |

**Concrete lifecycle gap:** `loadLists()` captures `userId` and rejects a result if `state.user.id` changes, which protects account A results from being committed after switching to account B. It does not use a request generation, so two overlapping loads for the same user can complete out of order. On a no-user call it returns without clearing the prior account's in-memory lists. This is a UI-state freshness/reset gap, not evidence of a database authorization bypass. Add a per-load generation and an explicit account teardown/reset contract before treating this domain as owned.

### Workspace and organization

| Field | Initialization / authoritative mutation observed | Readers | Cleanup / invalidation observed | Status |
|---|---|---|---|---|
| `workspaceClassifications` | Replaced by a `Map` in `loadWorkspaceData()`; manual category set/delete mutates the Map; automatic rules update it after successful upsert. | Core conversation filtering, workspace category controls, inbox tabs. | Workspace data load is fenced by user ID and `conversationsLoadVersion` when a non-null request ID is supplied. Per-conversation modal close increments `workspaceLoadVersion`, not the collection-load version. | Partial; multiple mutation paths |
| `workspaceLabels` | Replaced by query results in `loadWorkspaceData()`; `createWorkspaceLabel()` pushes a new row. | Workspace modal and inbox tabs. | No explicit collection reset/dispose in this module was found in this pass. | Partial |
| `workspaceRules` | Replaced by enabled-rule query results; `createWorkspaceRule()` pushes a new row. | Automatic classification loop and rule creation. | No explicit reset/dispose found in this pass. | Partial |
| `workspaceLabelItems` | Rebuilt as a `Map<conversationId, Set<labelId>>` during load; `toggleWorkspaceLabel()` mutates a Set and stores it back. | Core filtering and workspace modal. | No explicit sign-out reset found in this pass. | Partial; nested collection mutation |
| `workspaceCategory`, `workspaceActiveLabelId` | Written by List Pane snapshot restore/filter paths and read by Core rendering. | Core conversation rendering and List Pane controller. | Leaving Chats resets both to defaults; Chats snapshots restore them on re-entry. | Partial; shared ownership |
| `workspaceEditingNoteId`, `workspaceLoadVersion` | Modal open resets editing ID and increments load version; close increments load version; editing a note sets the note ID. | Workspace note editor and modal lifecycle. | Modal request version invalidates stale modal loads; it does not itself reset every workspace collection. | Partial; modal-scoped |

**Concrete lifecycle gap:** modal note/document reads capture user ID, conversation-open version, and workspace-load version and re-check after awaits. In contrast, category changes, label creation/toggle, rule creation, note save/delete, and document upload/visibility/delete paths do not all share the same captured-user/conversation guard before mutating in-memory state or refreshing the view. These paths need a separate mutation audit and tests before workspace state is moved behind a new owner. Do not infer that read guards cover writes.

### List Pane snapshots and search

| State | Observed behavior | Cleanup / reset | Status |
|---|---|---|---|
| Private `snapshots` Map | Created inside `BizmindListPaneState.create()`; stores one snapshot for each of six sidebar sections. `activate()` captures the previous section then restores the next; `snapshot()` returns a frozen shallow copy. | The Map is closure-private and has no public dispose/reset method. It is scoped to the controller instance; no persistence is involved. | Encapsulated, but lifetime is controller lifetime. |
| `directorySearchTimer` | Debounced search schedules a 250 ms callback; subsequent input cancels the prior timer. | Leaving Users cancels it; Escape cancels it and clears the field. | Partial; timer cancellation paths are explicit. |
| `directorySearch`, `directoryFilter` | List Pane writes these on restore, search input, Escape, and `setFilter()`; Directory Data Controller reads them for query construction. | Search timer is canceled on relevant section/filter changes; directory result request invalidation is owned by Directory Data Controller. | Partial; cross-controller contract |
| `teamSearch` | List Pane writes on restore/search and triggers team dashboard rendering. | Snapshot restore preserves section-local query; no async cleanup is owned here. | Partial |
| `conversationFilter`, `activeListId`, `workspaceCategory`, `workspaceActiveLabelId` | Captured/restored by List Pane; `setFilter()` writes only an allow-listed key for the active section. | Non-Chats sections reset workspace category/label; Chats and Groups restore their own snapshots. | Partial; overlaps Core and feature writers |

The List Pane module already encapsulates its snapshots Map, but it does not own the underlying filter fields; those remain shared on `state`. It is therefore not yet a candidate for declaring the whole filter domain migrated.

## Updated next action and selection gate

The source pass has increased the precision of the Custom Lists, Workspace, and List Pane rows, but the global matrix is still incomplete. The inspected evidence identifies concrete follow-up work (same-user request ordering and account teardown for Custom Lists; mutation guards and account/conversation lifecycle for Workspace; shared filter-field writers for List Pane). None of these three domains is accepted as a lower-risk full-domain migration yet.

Continue semantic reconciliation across the remaining domains and Core call sites. The next ownership migration must be chosen only after the relevant field set has a complete writer/reader inventory, initialization path, reset/dispose path, and deterministic test seam. Keep `sidebarReturnView` as the only completed field-level ownership slice so far.
