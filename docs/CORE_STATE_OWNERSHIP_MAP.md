# Core State Ownership Map

- Repository: `drmuhammednajeeb/my-chat-app`
- Branch: `engineering/step1-architecture-hardening-20261214`
- Source head audited: `6f965095f683397d8389668178f3e6f22d3d6668`
- Status: partial ownership migration; group-settings, all four List Pane conversation criteria, and navigation section/return state now have explicit owners; remaining Core ownership work is not complete.

## Latest static snapshot verification — 2026-12-17

- **Verified source head:** `c263bd6cd73e43df7fb83acacf206487f24780e9` (PR #334 head; branch `engineering/personal-chat-realtime-events-port-on-333-20261217`).
- **Current extracted-module inventory:** 60 JavaScript files under `modules/`; the checked-in `docs/module-dependency-contracts.json` also declares 60 unique module paths. The registry was checked against the repository tree at this source head.
- **Static Core inventory, recalculated independently from both HTML files:** 65 unique top-level initializer keys (51 in the `const state` object plus 14 top-level `Object.assign(state, { ... })` additions), 67 distinct lexical `state.<field>` references, 54 overlaps, 13 referenced-only names, and 11 initializer-only names.
- **Parity:** `index.html` and `index.template.html` produce identical key sets and identical counts under the documented lexical method.
- **Interpretation limit:** this refresh revalidates the static initializer/reference inventory and module count only. It does **not** re-run the historical reader/writer/alias/Map/Set/cleanup/session-lifecycle semantic audit described below. The detailed ownership matrix and implementation narratives remain provenance-bound to the historical audit and intervening dated notes; they must not be treated as a fully re-certified semantic ownership map for this source head.
- **Lexical caveat retained:** the token `state.js` remains in the 67-reference count because the scan is syntactic; it is not asserted to be a real application state field.

A regression test now recomputes these static metrics from both HTML files and checks the module registry against the actual `modules/` directory. Any change to these counts requires an intentional update to this snapshot record. This test is a drift guard, not proof of exclusive ownership or lifecycle correctness.

## Latest static snapshot verification — 2026-12-18 (PR #337)

- **Verified source head:** `17429e59aa1a9798c821d6f7e56f10f079f181d3` (PR #337 head at the time of this inventory refresh).
- **Static Core inventory, recalculated from both HTML sources:** 65 unique initializer keys, 68 distinct lexical `state.<field>` references, 54 overlaps, 14 referenced-only names, and 11 initializer-only names.
- **Delta from the 2026-12-17 snapshot:** the new lazy `state.messageHardDeletedIds` map adds one dotted reference but no initializer key. It is conversation-scoped and is cleared by the session identity reset coordinator.
- **Parity:** `index.html` and `index.template.html` remain identical under the lexical inventory method.
- **Interpretation limit:** this is a static inventory refresh only; it does not certify exclusive ownership or replace the pending AST-derived reader/writer and lifecycle audit.

## Targeted semantic ownership spot-check — 2026-12-17

The following source-level traces were inspected at the verified PR #334 source head. This is a bounded spot-check of high-risk ownership boundaries, not a complete AST-derived reader/writer matrix across all 60 modules.

| Boundary | Direct source evidence | Current assessment |
|---|---|---|
| Team client state | `team-state-controller.js` keeps dashboard data, admin capability, selected group, member rows, loading/request generations and mutation generation in closure variables; `reset()` invalidates generations and clears them. The module has no direct `state.<field>` access. | Private owner boundary confirmed for the listed Team client-state fields. Database authorization remains separate. |
| Notifications | `notifications-controller.js` keeps notification rows, unread count, filter, loading, channel identity and lifecycle generations in closure variables. It still receives Core state for authenticated identity and conversation context. | Private notification data boundary confirmed; not a claim about Supabase RLS. |
| Directory data | `user-directory-data-controller.js` keeps rows, offset, pagination, loading and request ID private; `getSnapshot()` returns defensive row copies and `reset()` invalidates pending requests. It reads identity and sidebar context from Core. | Private directory-result boundary confirmed; List Pane search/filter is a separate owner. |
| Group settings | `group-settings-state.js` keeps settings, revision/request/lifecycle counters and per-conversation save queues private; `reset()` invalidates outstanding work and clears queues. | Private data/concurrency owner confirmed; Core's compatibility accessor and persistence orchestration remain. |
| Navigation and List Pane | `conversation-navigation-controller.js` stores section and return-view in `navigationState` and installs compatibility accessors on Core state. `list-pane-state-controller.js` keeps conversation criteria, directory criteria, snapshots and debounce timer private; it reads `state.sidebarView` to identify the active section. | Ownership split is explicit: navigation owns section/return-view; List Pane owns its criteria. The Core properties are compatibility accessors, not duplicate storage. |
| Message timeline | `message-timeline-store.js` centralizes collection replacement/merge/upsert/remove/restore/clear, but its backing collection is still `state.messages`, not private storage. `message-loader.js` and `older-message-loader.js` still read the shared collection and directly coordinate `messageIds`, `replyMessages`, paging and render flags. | Transitional mutation boundary only. Message timeline state is **not** fully encapsulated; further extraction requires a dedicated compatibility plan and race/lifecycle tests. |
| Custom lists | `custom-lists-controller.js` owns loading/save/delete/membership workflows and session/load generations, but writes `state.customLists` and `state.chatListItems` directly. | Logical workflow owner with shared-state backing; private data ownership is not complete. |
| Composer attachment | `composer-attachment-state.js` keeps the selected File and revision private, but mirrors attachment and voice duration to `state.attachment` and `state.voiceDuration`. | Private draft owner with explicit legacy mirrors; not yet a fully mirror-free boundary. |
| Session reset | `session-identity-controller.js` invokes domain reset APIs (directory, custom lists, notifications, navigation, List Pane, Team, group settings, reactions and others), then clears remaining shared compatibility state and invalidates message/conversation generations. | Session controller is the reset coordinator, not the exclusive owner of every field it clears. Its direct cleanup list remains a cross-domain coupling point that must be reduced only after owner reset contracts are proven. |

### Immediate engineering conclusion

The most important remaining ownership debt is not the number of modules; it is the still-shared message timeline/paging graph and the shared backing collections used by Custom Lists and Composer compatibility mirrors. Do not move these fields by changing initializer metadata alone. The next semantic phase should trace every writer and cleanup path for `messages`, `renderingMessageIds`, timeline/paging generations, and `customLists` / `chatListItems`, then design a narrow owner API with stale-request and session-reset tests before changing call sites.

## Method and limits

A static inventory was recalculated against the assembled `index.html`, `index.template.html`, and all 53 JavaScript files under `modules/` at source head `6f965095f683397d8389668178f3e6f22d3d6668`. The Core scan counts unique top-level keys in the initial state object plus top-level keys passed to `Object.assign(state, { ... })`, and unique dotted references matching `state.<field>`. Both HTML sources produce the same inventory at the reviewed head: 65 initializer keys, 67 distinct dotted-reference names, 54 overlaps, 13 referenced-only names, and 11 initializer-only names. These are syntactic counts, not a semantic ownership proof.

This is a reliable first inventory, not a semantic read/write proof. A dotted-reference scan alone cannot distinguish reads from writes, property-descriptor access, destructuring, alias writes, nested object mutation, Map/Set mutation, callback-mediated access, or references captured before an account/conversation switch. Those require targeted source/AST and lifecycle review before moving ownership. `groupSettings` is a deliberate exception to the initializer count: Core exposes it through an `Object.defineProperty` compatibility accessor backed by `BizmindGroupSettingsState`.

## Domain ownership candidates

| Domain | Fields (source names) | Proposed owner boundary | Observed consumers / coupling | Risk |
|---|---|---|---|---|
| Identity and session | `user`, `profile`, `userSettings`, `authMode`, `profileChannel` | Session/identity controller; session-scoped state with explicit reset | Core; `user-settings-theme-controller.js`; `profile-status-and-conversation-images.js`; `status-workspace.js`; `user-directory-*`; `notifications-controller.js`; conversation controllers | Critical: sign-out/account switching and authorization scope |
| Conversation collection and navigation | `conversations`, `conversationsLoading`, `active`, `chatListItems`, `customLists`, `chatPrefs`, `activeChatPreference`, `userConversationSettings`, `pinnedConversationIds`, `directConversationPromises`, `conversationOpenVersion`, `conversationsLoadVersion` | Conversation repository/lifecycle controller; `BizmindConversationNavigationController` privately owns active section and return-view state; List Pane owns the conversation filter and active custom-list selection | `conversation-lifecycle-controller.js`, `conversation-navigation-controller.js`, `conversation-organization-controller.js`, `conversation-workspace.js`, `custom-lists-controller.js`, `custom-lists-view.js`, `list-pane-state-controller.js`, Core | Critical: concurrent opens, stale async results, multi-chat isolation |
| Message timeline and paging | `messages`, `hasMoreMessages`, `isLoadingMessages`, `loadingOlderMessages`, `loadingOlderRequestId`, `messageLoadVersion`, `messageLoadPromise`, `messageTimelineCommitVersion`, `messageTimelineConversationId`, `messageTimelineRenderOwner`, `batchRenderingMessages`, `batchRenderingConversationId`, `historyScrollFrame`, `messageRenderPromises` | Message lifecycle/timeline controller; state must be conversation-keyed or generation-guarded | `message-loader.js`, `older-message-loader.js`, `message-lifecycle.js`, `message-pin-presentation.js`, `message-reactions.js`, conversation lifecycle, Core | Critical: cross-conversation leakage and stale response commits |
| Message interactions and metadata | `privateReplyContexts`, `privateReplyPending`, `hiddenMessageIds`, `hiddenMessageIdsReady`, `hiddenMessageRequestId`, `replyTarget`, `editTarget`, `selectedMessageIds`, `selectionMode`, `starredMessageIds` | Message interaction subcontrollers, with explicit conversation/message identifiers | `message-reactions.js` (private reaction owner), `message-pin-store.js` (private pin owner), `message-reply-parent-cache.js` (private reply-parent owner), `message-lifecycle.js`, `message-pin-presentation.js`, `conversation-composer-view.js`, Core | High: message identity and active-conversation coupling |
| Realtime and delivery | `channel`, `typingChannel`, `typingTimer`, `typingSent`, `realtimeStatus`, `messagePollTimer`, `messagePollBusy`, `messagePollGeneration`, `messagePollCursor`, `messagePollLastCheckedAt`, `messagePollOffset`, `messagePollOffsetConversationId`, `pendingMessageSends`, `receiptQueues`, `personalChannel` | Realtime/session service and message delivery coordinator; explicit dispose/reset contract | Core; `message-loader.js`; `diagnostics-controller.js`; `profile-status-and-conversation-images.js`; `status-workspace.js` | Critical: subscription cleanup, account switching, duplicate delivery |
| Notifications | `notifications`, `notificationUnread`, `notificationFilter`, `notificationChannel`, `notificationLoading` | Notifications controller and notification repository | `notifications-controller.js`, Core | High: user-scoped channel and stale notification results |
| Directory and presence | `directoryUsers`, `directoryLoading`, `directoryRequestId`, `directoryOffset`, `directoryHasMore` | `BizmindUserDirectoryDataController` privately owns rows, request generation, loading and pagination; `BizmindListPaneStateController` owns search/filter/debounce; presence snapshot and channel are private to `user-directory-view-controller.js` | `user-directory-data-controller.js`, `user-directory-view-controller.js`, `conversation-navigation-controller.js` | High: user scope, request generations, subscription cleanup |
| Team and membership | No Team lifecycle fields remain in the Core state initializer | `BizmindTeamStateController` owns dashboard payload/admin capability, dashboard loading/request generation, selected group, member rows/load metadata, and membership mutation session generation; `BizmindTeamSearchState` owns the normalized group query | Core query/write/render orchestration, navigation and membership integration | Critical: role/authorization and tenant isolation |
| Conversation read state | `memberReads` | `BizmindConversationReadState` privately owns per-conversation `last_read_at` timestamps; Core consumes the owner API during the compatibility period | Core conversation loading, list rendering and read-receipt update flow | High: account-scoped receipt isolation |
| Group settings | `groupSettings` (temporary Core compatibility accessor) | `BizmindGroupSettingsState` owns settings data, load/revision tokens, per-conversation save queues and lifecycle generation; Core retains Supabase query/upsert and presentation orchestration | Core conversation open, composer permissions, group management UI and conversation Realtime | Critical: stale conversation/account writes and admin capability |
| Composer and media | `attachment`, `uploading`, `voiceDuration`, `newMessageCount` | Composer/media controller, with upload cancellation and conversation identity | Core; `conversation-composer-view.js`; voice/media modules | High: upload completion after conversation/account change |
| Workspace and organization | `workspaceClassifications`, `workspaceEditingNoteId`, `workspaceLabelItems`, `workspaceLabels`, `workspaceRules` | Conversation workspace data controller; List Pane owns active category and label criteria | `conversation-workspace.js`, `conversation-navigation-controller.js`, `list-pane-state-controller.js` | Medium-high: user/conversation scoped workspace state |
| Search and diagnostics | `chatSearchTimer`, `chatSearchRequest`, `diagnostics` | Search controller; diagnostics controller owns diagnostics shape and API | Core; `diagnostics-controller.js`; search module | Medium; diagnostics state creation is already injected, Core compatibility writes remain |
| Other Core-owned / lifecycle fields | `typingChannel` (Realtime), `voiceDuration` (Composer), `newMessageCount` (Conversation UI) | Assign to the domain above during the next semantic pass; do not create a catch-all store | Core and feature modules | To be refined |

## Core initializer and dotted-reference inventory

The top-level Core initializer declares **65 keys** when the initial object literal and top-level `Object.assign(state, { ... })` additions are counted. The assembled `index.html` has **67 distinct direct dotted-reference names**. Of these, **54 overlap** with initializer keys, **13 are referenced but absent** from the initializer, and **11 initializer keys are absent** from the dotted-reference scan. The same counts were verified against `index.template.html`. `[Core-init]` means present in the combined initializer inventory; `[lazy/other-init]` means directly referenced but absent from it.

### Combined Core initializer keys (65)

`active`, `activeChatPreference`, `attachment`, `authMode`, `batchRenderingConversationId`, `batchRenderingMessages`, `channel`, `chatListItems`, `chatPrefs`, `chatSearchRequest`, `chatSearchTimer`, `conversations`, `conversationsLoading`, `customLists`, `diagnostics`, `directConversationPromises`, `editTarget`, `hasMoreMessages`, `hiddenMessageIds`, `hiddenMessageIdsReady`, `hiddenMessageRequestId`, `loadingOlderMessages`, `loadingOlderRequestId`, `messageLoadVersion`, `messagePollBusy`, `messagePollCursor`, `messagePollGeneration`, `messagePollLastCheckedAt`, `messagePollOffset`, `messagePollOffsetConversationId`, `messagePollTimer`, `messageSendGeneration`, `messages`, `newMessageCount`, `pendingMessageSends`, `personalChannel`, `pinnedConversationIds`, `privateReplyContexts`, `privateReplyPending`, `profile`, `profileChannel`, `realtimeStatus`, `renderingMessageIds`, `replyTarget`, `selectedMessageIds`, `selectionMode`, `starredMessageIds`, `typingChannel`, `typingSent`, `typingTimer`, `uploading`, `uploadingSendGeneration`, `user`, `userConversationSettings`, `userSettings`, `voiceDuration`, `workspaceClassifications`, `workspaceEditingNoteId`, `workspaceLabelItems`, `workspaceLabels`, `workspaceRules`.

### Dotted references absent from the combined Core initializer (13)

`conversationOpenVersion`, `conversationsLoadVersion`, `groupSettings`, `historyScrollFrame`, `isLoadingMessages`, `js`, `messageRenderPromises`, `messageTimelineCommitVersion`, `messageTimelineRenderOwner`, `receiptQueues`, `sidebarReturnView`, `sidebarView`.

### Combined initializer keys not seen in Core dotted references (11)

`attachment`, `directConversationPromises`, `hiddenMessageRequestId`, `reactions`, `userSettings`, `voiceDuration`, `workspaceClassifications`, `workspaceEditingNoteId`, `workspaceLabelItems`, `workspaceLabels`, `workspaceRules`.

> Scope note: these counts describe syntactic Core inventory only. The separate 53-module scan reveals additional consumers and lazily attached fields. The `js` token is retained in the dotted-reference count because the scan is lexical; it must be resolved in the semantic pass. The scan does not classify reads, writes, alias access, nested mutations, Map/Set operations, or lifecycle ownership.
## Reader / writer / initialization / cleanup matrix status

This table separates what is confirmed from what still needs semantic tracing. “Observed modules” identifies source-level references, not proof that a module is the exclusive owner. “Cleanup/reset” remains explicitly pending unless a concrete invalidation or disposal path has been verified.

| Domain | Initialization evidence | Observed readers / writers | Cleanup / reset evidence | Reconciliation status |
|---|---|---|---|---|
| Identity and session | `user`, `profile`, `userSettings` are in the Core initializer; other account-scoped settings are attached by feature flows. | Core, `auth-light.js`, `backup-restore.js`, `user-settings-theme-controller.js`, `profile-status-and-conversation-images.js`, `notifications-controller.js`, conversation controllers. | Account-switch guards exist in selected loaders, but a single authoritative sign-out reset inventory has not yet been proven. | Pending; critical |
| Conversation collection and navigation | `conversations` and `active` remain in the Core initializer; `sidebarView` and `sidebarReturnView` are installed as navigation-controller-backed compatibility accessors after Core bootstrap; load/open generation fields are attached elsewhere. | Core, `conversation-lifecycle-controller.js`, `conversation-navigation-controller.js`, `conversation-organization-controller.js`, `list-pane-state-controller.js`, custom-list modules. | Conversation open generations and active-conversation close paths exist; session reset delegates navigation state to `ConversationNavigationController.reset()` and List Pane criteria to its own reset. Remaining cross-domain guards still need field-by-field tracing. | Partial; active section and return-view state migrated |
| Message timeline and paging | Base arrays/sets and poll fields are initialized in Core; timeline commit/render and history fields are attached by loader flows. | Core, `message-loader.js`, `older-message-loader.js`, `message-lifecycle.js`, `conversation-lifecycle-controller.js`. | Generation/version guards exist; complete timer, pending promise, render-frame and account-switch disposal matrix remains pending. | Pending; critical |
| Remaining message interaction state | Hidden-message visibility, private-reply contexts, reply/edit targets, selection and star state remain in Core or composer compatibility state. | Core, `message-lifecycle.js`, `conversation-composer-view.js`, message interaction facades. | Pin, reaction, reply-parent caches and render membership have dedicated private owners; remaining state requires a separate reader/writer and session-reset audit. | Transitional; high |
| Realtime and delivery | Channels, typing timers, poll state and pending sends begin in Core. | Core, `diagnostics-controller.js`, `message-loader.js`, `older-message-loader.js`, profile/status controllers. | Generation guards and subscription lifecycle paths exist; ownership and disposal across sign-out, account switch and active conversation switch remain unproven as a whole. | Pending; critical |
| Notifications | Notification rows, unread count, filter, loading flag, and channel reference are private to `BizmindNotificationsController`; Core owns only authenticated identity and unrelated conversation context. | `notifications-controller.js` owns initialization, reads/writes, realtime, rendering, and notification navigation. Session reset delegates to `reset()`. | Reset increments generation, releases the account channel, clears private rows/count/loading/filter, closes the panel, removes rendered notification rows, and renders a zero badge. Async reads/writes/navigation remain fenced by generation and user identity. | Complete for the five notification state fields; Supabase RLS remains the database authorization boundary. |
| Directory and presence | Directory query, paging, timer and users remain initialized in Core. | `user-directory-data-controller.js` owns query/paging and profile-row merges through `mergeProfile()`; `user-directory-view-controller.js` privately owns rendering and the presence subscription lifecycle. Core invokes owner APIs on profile events, entry and sign-out. | Presence IDs are exposed only through a defensive snapshot provider; generation and user identity fence sync/status/track callbacks; stop invalidates pending starts, clears the private snapshot/channel reference, and releases the captured account key. Account replacement releases the prior channel before subscribing for the new identity. | Partial; search/filter input ownership and complete directory reset/lifecycle reconciliation remain pending |
| Team and membership | `BizmindTeamStateController` privately owns dashboard payload/admin capability, dashboard loading/request generation, selected group, member rows/load metadata, and membership mutation session generation. `BizmindTeamSearchState` owns the normalized group query. Membership history and group settings retain separate owners. | Team owner plus Core query/write/render orchestration. | Session reset invalidates dashboard and mutation tokens and clears all Team-owned data; stale requests cannot commit. Same-user group changes do not cancel a submitted membership mutation; refresh uses the current selected context. | Team client-state lifecycle fields migrated; database authorization remains authoritative; critical |
| Composer and media | Core initializes compatibility mirrors for attachment and voice duration. `composer-attachment-state.js` owns selected File, voice-duration metadata, and revision snapshots; `voice-recorder.js` owns capture phase, recorder, stream, timer, and chunks. | Core consumes the owner API for file selection, preview removal, send snapshots, upload, send completion, and auth/session reset. The owner mirrors legacy `state.attachment` / `state.voiceDuration` fields during migration; direct Core reads/writes are removed from the active flows. `conversation-composer-view.js` renders reply/edit context. | Message-send upload/persistence is fenced by user, auth lifecycle, conversation-open generation, and per-send ownership. Attachment revision snapshots prevent stale UI clear/send completions from clearing a replacement file. Voice capture snapshots user ID, conversation ID, `conversationOpenVersion`, and `authLifecycleVersion`; late permission results and stop completions are rejected after lifecycle changes. Regression tests cover stale attachment clear, stale send snapshot, same-conversation reopen, and same-user auth lifecycle replacement. | Partial; attachment draft owner extracted, compatibility mirrors retained; per-conversation draft persistence and upload lifecycle remain separate |
| Workspace and organization | Workspace labels/classifications/rules remain initialized by Core; active category and label selection are privately owned by `BizmindListPaneStateController`. | Core, `conversation-workspace.js`, `list-pane-state-controller.js`, navigation controller. | Workspace request generation invalidation and close/switch tests exist; full field reset and note-editor lifecycle matrix remains pending. | Partial; medium-high |
| Custom lists | `customLists` and `chatListItems` are populated by custom-list loading; active list selection is privately owned by `BizmindListPaneStateController`. | `custom-lists-controller.js` owns list loading and membership/editor mutations; Core owns account reset invocation. | Controller reset increments a session generation and closes the editor; list snapshots, save/delete operations and membership writes reject stale completions, including same-account sign-out/relogin. Core invokes reset on SIGNED_OUT in both entry files. | Session fences implemented for reads and writes; full field ownership migration remains pending |
| Diagnostics | State shape is created by `BizmindDiagnosticsController.createState()`; Core keeps `state.diagnostics` only as the compatibility alias to the owned object. | Diagnostics controller owns its domain fields and exposes `recordRenderSuccess`, `recordRenderFailure`, `recordPoll`, `recordRealtimeReceived`, and `recordRealtimeApplied`; Core routes the former direct instrumentation writes through these methods. The only remaining `state.diagnostics` reference in `index.template.html` is alias initialization. | Controller listeners and MutationObserver are disposed. A dedicated reset/lifetime contract and any future diagnostics field additions still require owner-level handling. | Partial; Core writer migration for render/poll/realtime fields complete |
| Navigation state | `ConversationNavigationController` creates private `navigationState.sidebarView` and `navigationState.sidebarReturnView`; Core no longer initializes either field. Configurable `state.sidebarView` / `state.sidebarReturnView` accessors are installed as compatibility bridges after Core bootstrap. | Navigation controller is the only internal writer; legacy Core readers/writers are proxied through the accessors. | `reset()` returns the active section to Chats, clears the return view, and synchronizes the Workspace Host; session identity reset delegates to this API. | Complete for the two navigation fields; legacy accessors remain intentionally |

The matrix is deliberately not marked complete for a domain merely because its primary controller exists. Completion requires tracing direct and indirect writes, nested mutations, collection mutation, initialization order, async guards, sign-out/account-switch behavior, and dispose/reset behavior for every field in that domain.

## Initial low-risk ownership migration: sidebar return-view state

The `sidebarReturnView` field is the first field-level ownership slice selected from the inventory because it is a small, synchronous navigation value with a bounded set of call sites. It is not the broader `sidebarView` state.

| Property | Evidence / contract |
|---|---|
| Initialization | The navigation module creates its private `navigationState` through `createState(initialReturnView, initialView)`; neither field is part of the Core initializer. |
| Authoritative owner | `BizmindConversationNavigationController` private injected `navigationState.sidebarReturnView`. |
| Writer | `setSidebarView('users')` captures the prior sidebar view when entering the users section. |
| Reader | Core's directory-back handler calls `consumeSidebarReturnView()`; direct alias fallback remains only if the controller API is unavailable. |
| Clear / cleanup | `consumeSidebarReturnView()` clears the private return view; `reset()` clears both navigation values and restores the Workspace Host to Chats. Compatibility getters immediately reflect the owner state. |
| Compatibility | The legacy alias remains synchronized until any remaining old consumers are removed. |
| Async / persistence | No async operation or database persistence is involved in this field. |
| Risk | Low, bounded navigation state; protected by controller tests for independent state instances, capture, consume, and clearing. |

The return-view migration did not itself claim browser history, active conversation lifecycle, or List Pane filter snapshots. The later navigation-state follow-up below establishes `sidebarView` ownership separately.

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
| `directorySearchTimer` | Private to List Pane; debounced search schedules a 250 ms callback and subsequent input cancels the prior timer. | Leaving Users, changing filter, Escape, and session reset cancel it. | Migrated; timer handle is not exposed. |
| `directorySearch`, `directoryFilter` | Private to List Pane; snapshots restore them and `getDirectoryCriteria()` exposes a frozen `{ search, filter }` snapshot to data/view consumers. | Directory Data Controller builds queries from the injected criteria provider; Directory View uses the same provider for empty-state and presence refresh. | Migrated; no Core initializer or direct Core field access remains |
| `teamSearch` | `BizmindTeamSearchState` owns the normalized query; List Pane delegates input, snapshot, restore and reset operations. | Both search inputs preserve their existing presentation and route writes through the List Pane facade. | Migrated |
| `activeListId`, `workspaceCategory`, `workspaceActiveLabelId` | Captured/restored by List Pane; `setFilter()` writes allow-listed values through the remaining Core mirrors. | Non-Chats sections reset workspace category/label; Chats and Groups restore their own snapshots. | Partial; these fields still overlap Core and feature writers |
| `conversationFilter` | Private closure state in `BizmindListPaneStateController`; absent from the Core initializer and shared state mirror. | List Pane snapshots, restores and updates it through `setFilter()`; `ConversationNavigationController` reads through injected `getConversationFilter()`. | List Pane `reset()` returns it to `all`; session reset delegates to List Pane reset. | Complete for this field only |

The List Pane now owns directory search/filter values, the debounce timer, and the conversation filter privately. Its directory criteria API returns a frozen snapshot; `getConversationFilter()` exposes only the current scalar filter. The Core initializer and HTML entry points no longer expose these fields. Active-list and workspace selection remain separate shared-state concerns.

## Updated next action and selection gate

The source pass has increased the precision of the Custom Lists, Workspace, and List Pane rows, but the global matrix is still incomplete. The inspected evidence identifies concrete follow-up work (same-user request ordering and account teardown for Custom Lists; mutation guards and account/conversation lifecycle for Workspace; active-list and workspace-selection writers for List Pane). None of these three domains is accepted as a lower-risk full-domain migration yet.

Continue semantic reconciliation across the remaining domains and Core call sites. The next ownership migration must be chosen only after the relevant field set has a complete writer/reader inventory, initialization path, reset/dispose path, and deterministic test seam. Field-level ownership slices completed so far include navigation active/return view, List Pane criteria, and Team `selectedGroupId`.


## Semantic trace update — identity/session, notifications, directory/presence, and team membership

This pass inspected the current source for `auth-light.js`, `user-settings-theme-controller.js`, `notifications-controller.js`, `user-directory-data-controller.js`, `user-directory-view-controller.js`, `conversation-lifecycle-controller.js`, `profile-status-and-conversation-images.js`, and `status-workspace.js`, plus the relevant authentication, team, and group-management sections of assembled `index.html`. The rows below distinguish observed lifecycle fences from gaps; they are not a claim that the entire application-wide state graph is now closed.

### Identity and session

| Field / lifecycle | Initialization and writes observed | Readers / guards | Reset / cleanup observed | Status |
|---|---|---|---|---|
| `user` | `enterApp()` assigns the authenticated user after membership verification; token refresh replaces it; initial no-session and SIGNED_OUT paths set it to null. | Core, auth-dependent controllers and data services. Startup uses `authLifecycleVersion` checks after awaited stages. | SIGNED_OUT increments auth lifecycle and conversation/message generations, releases user realtime resources, resets selected user-scoped state, and returns UI to auth. | Partial; broad Core ownership |
| `profile` | `enterAppInternal()` assigns `ensureProfile(user)`; profile refresh/update flows replace or merge it. | Core profile/avatar surfaces and status/profile modules. | `resetSessionIdentityState()` clears it on SIGNED_OUT, initial no-session boot, and before a new authenticated account is assigned. | Narrow identity reset implemented; broader account-state reset remains partial |
| `userSettings` | Theme controller reads `user_settings.settings` for captured user ID and writes the normalized object; `saveUserSetting()` writes the RPC result/fallback. | Theme controller and Core settings consumers. | Theme controller `resetUserSettings()` clears the object through `resetSessionIdentityState()` on sign-out, initial no-session boot, and before a new account is assigned. | Bounded reset ownership implemented; same-user overlapping-load ordering remains pending |
| Theme preference | Theme controller owns closure-local preference, system media listener and storage listener; persisted locally under a device-level key and synchronized through `patch_my_user_settings`. | Theme toggle, OS theme changes, browser storage events. | `dispose()` removes click, media-query and storage listeners. Local preference is intentionally device-scoped; do not conflate it with `state.userSettings`. | Bounded controller lifecycle |
| Auth-light UI | `auth-light.js` owns DOM state and password-visibility listener. | Auth UI only; it does not own authenticated session or `state.user`. | Password visibility controller exposes `dispose()`; the mount path currently creates it without retaining the returned handle in the inspected source. | UI-only; listener ownership needs follow-up |

**Updated lifecycle finding:** `resetSessionIdentityState()` now clears `profile`, delegates the account-settings clear to the theme controller's `resetUserSettings()`, and nulls `user`. It is called on SIGNED_OUT, initial no-session boot, and immediately before assigning a newly authenticated account. This closes the identified stale profile/settings retention path. It is deliberately a narrow identity reset, not a claim that every account-scoped collection has been centralized. The theme controller's `loadUserSettings()` and `saveUserSetting()` check the captured user ID after awaits; same-user overlapping-load ordering remains a separate follow-up.

### Notifications

| Field | Initialization / mutation observed | Readers | Cleanup / invalidation | Status |
|---|---|---|---|---|
| `notifications` | Loaded from `user_notifications`, merged with current rows, sorted and capped; realtime insert/update mutates/replaces rows. | Notification list and open-notification flow. | Core SIGNED_OUT sets array to empty; controller `reset()` increments generation and unsubscribes, invalidating pending load/subscribe callbacks. | Partial; controller owns data operations, Core owns final reset |
| `notificationUnread` | Loaded from unread count unless a newer realtime revision wins; incremented/decremented on realtime/read operations; mark-all sets zero. | Badge and notification controls. | Core SIGNED_OUT sets zero; realtime revision prevents stale count snapshot from overwriting newer event counts. | Partial |
| `notificationFilter` | Written by notification tab handlers; read by render. | Notification controller. | No explicit reset on sign-out; this is presentation preference state. | Low-risk shared state |
| `notificationLoading` | Set true/false by load; reset/dispose sets false. | Load guard and UI flow. | Generation check in finally prevents an old request from clearing a newer request's loading flag. | Good local lifecycle |
| `notificationChannel` | Set after successful realtime subscribe; cleared in `unsubscribe()`. | Controller and Core compatibility/reset paths. | `reset()` and `dispose()` invalidate generation and release the channel; Core also calls reset on SIGNED_OUT. | Partial; alias retained |

The notifications controller has stronger lifecycle fencing than several other domains: load and realtime callbacks capture a generation and user ID, and mark-read operations re-check the user after the awaited update. `reset()` intentionally does not clear the notifications array or unread count itself; the Core SIGNED_OUT handler currently performs those data resets. The next refactor should make that division explicit rather than silently assuming controller reset clears all state.

### Directory and presence

| Field | Initialization / mutation observed | Readers | Cleanup / invalidation | Status |
|---|---|---|---|---|
| `directoryUsers` | Reset to empty on a reset-load; replaced or concatenated with returned page. | Directory view and direct-conversation actions. | No explicit clear in SIGNED_OUT handler found. | Gap; account-scoped cached rows |
| `directoryRequestId` | Incremented only when `loadDirectory(true)` begins; request captures its value. | Data controller completion guard. | No increment found in SIGNED_OUT handler or `stopPresence()`. | Gap; stale request can survive sign-out |
| `directoryLoading` | Set true at load start and false when current request completes. | Load-more UI and request guard. | A stale completion returns before setting false if request ID changed; no session reset currently increments the ID. | Partial |
| `directoryOffset`, `directoryHasMore` | Reset at start of a reset-load; offset advanced and has-more derived from page size. | Load-more flow. | No explicit sign-out reset found. | Gap |
| `directorySearch`, `directoryFilter` | List Pane writes search/filter; data controller reads them for query; view renders filter state. | Directory search and presence-triggered refresh. | Search debounce timer is canceled on relevant List Pane transitions; filter/search values are retained in List Pane snapshots. | Partial; intentionally persistent UI state |
| Presence channel and online IDs | `user-directory-view-controller.js` privately owns the active channel, subscription identity, generation and online-ID Set. `getOnlineUserIds()` returns a defensive Set copy; `isOnline()` is read-only. | Directory data controller receives a snapshot through the injected `getOnlineUserIds` provider; view rendering consumes a defensive snapshot. | `stopPresence()` invalidates the generation, clears the private snapshot/channel reference and releases the keyed realtime subscription. | Owner boundary established; late subscribe/track/sync completions remain generation-fenced. |
| Directory request identity | Query uses current `state.user.id`, search, filter, online IDs and page range. | Directory data controller. | Completion currently checks only `requestId === state.directoryRequestId`; it does not re-check the captured user ID or current session. | Incomplete critical guard |

**Concrete issue requiring a regression test before migration:** if a directory request is in flight when SIGNED_OUT occurs, the sign-out path does not increment `directoryRequestId` or clear `directoryUsers`. The data controller's post-await guard checks only the request ID, not whether the captured user is still the current user. Consequently, a late response can repopulate the in-memory directory after sign-out. This is a client-side stale-state/lifecycle defect; this source evidence alone does not establish a database authorization bypass. The safe fix seam is to capture user ID and re-check it after the await, plus invalidate/reset the request generation and account-scoped directory rows during session teardown. Add a deterministic deferred-promise test for sign-out during page load and account A to account B.

### Team and membership

| Field / operation | Initialization / mutation observed | Readers / guards | Cleanup / invalidation | Status |
|---|---|---|---|---|
| Dashboard loading and request generation | `BizmindTeamStateController.beginDashboardLoad(userId)` issues a token before `get_team_dashboard_stats`; only the current token/user can commit, and only its token can release the loading flag. | Navigation reads `isDashboardLoading()`; dashboard renderers read owner-held dashboard/admin capability. | Session reset increments the owner generation and clears loading; late results after sign-out or same-account reauthentication cannot commit. | Migrated; overlap/reset regressions added. |
| Selected group identity | `BizmindTeamStateController` privately owns selected group identity through `getSelectedGroupId()`, `selectGroup()`, `reconcileGroups()`, and `reset()`. Core renderers and mutation-context capture consume the owner API; no Core mirror remains. | Session reset invokes owner reset; dashboard reconciliation clears a selection no longer present. | Migrated; group selection invalidates member-row loads and clears prior-group rows. |
| Team member rows and load metadata | `BizmindTeamStateController` owns rows, loading state, loaded group and monotonic request generation. Core supplies captured user/group context to begin/current/commit/fail operations. | Team member renderer and membership actions read rows through `getMembers()`. | Group changes invalidate pending loads and clear old rows; session reset invokes owner `reset()`; stale completions cannot commit and only the current token releases loading. | Migrated; deferred-promise tests cover stale group/account completions. |
| `membershipEvents` | `BizmindGroupMembershipHistoryController` owns the event rows and monotonic load generation; Core begins and commits reads through a token bound to user, conversation and open-version. | Group-management history UI reads through `getEvents()`. | Opening a newer history load invalidates earlier loads even for the same conversation; closing the modal clears rows and invalidates pending reads; session reset invokes owner `reset()`. | Migrated; latest-request and lifecycle fences tested |
| Membership mutation context | Role changes, removals and additions capture an owner token through `captureMutationContext(userId, groupId)` before the write. | Completion calls `isCurrentMutation(token, currentUserId)` before errors, success toasts, control updates or dashboard refresh. | Session reset increments the owner generation, invalidating in-flight mutations including same-account sign-out/relogin. A same-user group switch intentionally preserves the submitted operation; refresh uses the current selected context. | Migrated; Supabase authorization/RLS remains authoritative. |

**Updated lifecycle finding:** dashboard and member-list reads use independent owner-issued request generations plus captured user/group checks. Deferred-promise tests cover overlapping dashboard refreshes, account replacement, sign-out, group A-to-B races, and context changes without a replacement request. Session reset invalidates dashboard and membership mutation tokens, including same-account sign-out/relogin. A same-user group switch does not cancel a submitted membership mutation; the subsequent refresh uses the current selected context. `openGroupManagement()` retains its separate user/conversation/version fence. This is a client-side stale-completion guard, not a replacement for database authorization or RLS.

### Group membership history ownership\n\n`BizmindGroupMembershipHistoryController` owns the in-memory membership-event rows and request generation. Each load token captures the authenticated user ID, active conversation ID and conversation-open version. A later load for the same conversation supersedes the earlier token; completion is accepted only if the token and all three context values still match. Closing group management clears the rows and invalidates pending requests. Session identity reset invokes the owner reset. The Supabase query, Realtime subscription and history rendering remain in Core; no schema, RLS or RPC behavior changes.\n\n### Conversation lifecycle interaction

The conversation lifecycle controller increments `conversationOpenVersion` on each open and invalidates both conversation and message generations on close/reset. Direct-conversation creation captures user ID and checks it after each awaited load/RPC before opening. Its pending-open Map is controller-private and entries are deleted in `finally`. This is a useful lifecycle pattern, but it does not automatically protect unrelated Team, Directory, Workspace or Notifications async operations.

## Prioritized lifecycle defects and next safe action

1. **Directory session fence:** capture `userId`, re-check it after `searchDirectoryPage()`, and invalidate/clear account-scoped directory state on sign-out. Add deterministic stale-response tests.
2. **Team request fencing:** add request generations and captured-user/group checks to `loadTeamDashboard()` and `loadTeamMembers()`; reset team-scoped state during sign-out. Test A-to-B and rapid group selection.
3. **Session reset contract:** centralize the duplicated partial reset behavior so initial no-session, SIGNED_OUT, and account replacement cannot diverge; explicitly decide whether `profile` and `userSettings` are cleared or retained, and test the decision.
4. **Notifications ownership:** document the split between controller `reset()` (generation/channel/loading) and Core (array/count reset); migrate only after the boundary is covered by tests.
5. **Presence teardown:** verify closure-local `presenceUserId`, channel release, and late subscribe completion on sign-out/account replacement.

Do not move the Identity, Directory, Team, Notifications, or Realtime state into new owners yet. The Directory and Team gaps are now concrete test targets, not reasons to perform a broad refactor in this documentation-only pass.

## Semantic trace update — team selected-group ownership (2026-12-15)

The selected team group identifier is now privately owned by `BizmindTeamStateController`. The owner exposes read, select, clear, reconcile, and reset operations; Core no longer initializes or writes `state.teamSelectedGroupId`. Session identity reset invokes the owner reset, while dashboard reconciliation clears a selection that is no longer present. This is a field-level migration only: `teamData`, `teamMembers`, loading flags, role state, and team request/mutation generations remain Core-owned and are not claimed as migrated.

## Semantic trace update — message timeline, interactions, composer/media, diagnostics

Inspected current source: message-loader.js, older-message-loader.js, message-lifecycle.js, message-reactions.js, conversation-composer-view.js, voice-recorder.js, and diagnostics-controller.js. These modules provide useful bounded lifecycle protections, but shared state remains distributed between Core and injected controllers.

### Message timeline and paging

| Field | Initialization / mutation observed | Readers / guards | Reset / cleanup evidence | Status |
|---|---|---|---|---|
| messageLoadVersion | Incremented for each latest-message load; conversation close/reset also increments it. | Latest and older loaders compare captured version and active conversation. | Conversation lifecycle invalidates it on close/reset; SIGNED_OUT increments it. | Strong generation fence; shared writer |
| messageLoadPromise | Latest loader serializes commits behind the prior promise and clears its slot only if it still owns it. | Latest loader. | Slot clears in finally; network work itself is not cancelled. | Bounded async lifecycle |
| messages, messageIds, replyMessages | Latest loader commits a complete fetched/renderable timeline; older loader merges history and reply parents; rollback restores prior model on cancelled/incomplete render. | Core, composer, message interactions and timeline modules. | Load rollback and conversation generations protect active timeline. SIGNED_OUT invalidates versions but does not explicitly clear all three collections in its inspected handler. | Partial; shared model |
| messageTimelineConversationId, messageTimelineCommitVersion, messageTimelineRenderOwner | Attached by latest loader during successful commit; render owner marks an in-progress DOM/model commit. | Latest loader rollback and older-history reconciliation. | Render owner clears on success/rollback; conversation generation invalidates stale writes. | Partial |
| isLoadingMessages, loadingOlderMessages, loadingOlderRequestId | Set by latest and older loaders; older loader clears only when its request ID still owns the slot. | Loader re-entry guards and loading UI. | finally paths clear loading state; stale requests avoid clearing a newer owner's state. | Strong local cleanup |
| hasMoreMessages | Latest loader derives page state; older loader reconciles retained history through `MessageHistoryIndex`. | Paging and timeline reconciliation. | The history index has an explicit conversation-open, rollback, hard-delete and session-reset lifecycle. | Encapsulated index; paging flags remain shared |
| batchRenderingMessages, batchRenderingConversationId | Older loader sets during paged render and clears in finally/rollback. | Timeline reconciliation and rendering guards. | Cleared by matching request ownership and conversation checks. | Strong bounded lifecycle |
| historyScrollFrame, messageRenderPromises | Present in state inventory but not fully traced in this pass. | Requires targeted Core/renderer search. | Not reconciled. | Pending |

The latest-message loader uses versioned serialized commits and DOM/model rollback. Older paging checks the same message-load version and active conversation before/after awaits and during each render. These safeguards do not prove every message Map/Set, receipt queue, poll cursor, or render frame is reset on sign-out.

### Message interactions and metadata

| Field / resource | Initialization / mutation observed | Readers / guards | Reset / cleanup evidence | Status |
|---|---|---|---|---|
| hiddenMessageIds, hiddenMessageIdsReady, hiddenMessageRequestId | Hidden-message loader increments a request ID, replaces the Set, then commits only if request ID, active conversation and user ID match. | Message lifecycle/presentation and Core. | SIGNED_OUT increments hidden-message request ID, invalidating in-flight load. Explicit Set clear was not found in the inspected handler. | Partial |
| reactions | Reaction controller optimistically mutates a Map, reconciles persisted state after errors, applies realtime events, and replaces the Map after a guarded load. | Message renderer and reaction picker. | reset() closes picker and clears Map plus per-conversation realtime revision/change Maps. | Partial |
| Reaction pending/realtime maps | Private Maps track in-flight mutation tokens and per-conversation event revisions. | Toggle and realtime reconciliation. | Pending token removed in finally; reset clears revision/change Maps. Document/viewport listeners are installed at controller creation, but no public dispose removes them. | Listener disposal gap |
| Message pin/reply-parent/history caches | `MessagePinStore` owns pin rows; `MessageReplyParentCache` owns reply-parent enrichment rows; `MessageHistoryIndex` owns retained history IDs; `message-reactions.js` owns reaction rows. | Pin banner/marks, reply quote rendering, pagination deduplication and reaction picker. | All four owners expose defensive reads/snapshots and explicit clear/reset lifecycles; shared Core mirrors have been removed from production entrypoints. | Encapsulated; lifecycle regressions covered |
| replyTarget, editTarget | Core composer actions set/clear targets; composer view reads them to render context. | Composer view and send/edit flow. | Conversation-open and SIGNED_OUT lifecycle paths now clear both targets; the sign-out reset is mirrored in the assembled and template HTML entry points and covered by a source-contract regression. | Gap to verify |

The message lifecycle controller checks user and active conversation when loading hidden-message IDs. `hideForMe()` captures the user object, user ID, and conversation ID before the repository write, then calls `isCurrentIdentity()` after the await before inspecting the result or mutating `hiddenMessageIds`. Deterministic deferred-promise tests cover account replacement and conversation replacement; both late completions return `false` and leave the Set unchanged. The facade also returns before timeline/UI mutation when the lifecycle operation reports a stale completion. Reaction mutations capture user/conversation and use request-version checks before applying rollback/reconciliation state.

### Composer and media

| Field / resource | Initialization / mutation observed | Readers / guards | Reset / cleanup evidence | Status |
|---|---|---|---|---|
| attachment, uploading, voiceDuration | Core file-input handler assigns attachment and clears voice duration; voice recorder reads attachment/uploading from injected context before starting. | Composer view, upload/send flow and voice recorder. | Recorder refuses to start while attachment/upload is active. Full upload cancellation and account-switch cleanup remain untraced. | Pending; high |
| replyTarget, editTarget, privateReplyPending | Composer context adapter is read-only; Core owns target mutations. | conversation-composer-view.js renders labels/preview and toggles controls. | Adapter has no cleanup API because it does not own target state. | Presentation-only |
| Voice recorder private state | Recorder owns phase, generation, MediaRecorder, MediaStream, chunks, interval timer, pending promise and snapshot of user/conversation IDs. | Recorder controls and injected callbacks. | reset() releases timer and media tracks; cancel() increments generation during permission request; stale permission results stop acquired tracks; completion verifies captured user/conversation before handoff. | Strong bounded lifecycle |
| Voice recording handoff | onRecordingReady receives file/duration/MIME; configured send callback performs delivery. | Composer send path. | Recorder settles pending result and catches callback failure; persisted upload state is external. | Partial |

Voice recorder is an isolated low-level resource owner with an internal state machine, generation token, resource cleanup and user/conversation snapshot. It does not own the shared attachment/upload flow; therefore the whole Composer/Media domain is not migrated.

### Diagnostics

| State / resource | Initialization / mutation observed | Readers | Reset / cleanup evidence | Status |
|---|---|---|---|---|
| Diagnostics object | Created by createState() and injected explicitly; Core retains state.diagnostics compatibility alias. | Diagnostics controller and Core instrumentation. | dispose() disconnects MutationObserver and removes tracked listeners; object data itself is not cleared. | Partial; shape owner established |
| Event and interaction buffers | Controller appends bounded event and composer-interaction arrays (18 and 20 entries). | Diagnostics snapshot output. | Bounded by shift; no explicit state reset API. | Partial |
| Observer/listeners | Init installs delegated document listeners, window error/rejection listeners and MutationObserver. | Diagnostics panel. | dispose() disconnects observer, removes tracked listeners and clears direct button handlers. | Good disposal path |

### Additional lifecycle risks and required tests

- `hideForMe()` late-completion coverage is implemented for account and conversation replacement. Extend only if a distinct sign-out/re-auth lifecycle path is introduced; current object-identity validation rejects same-account reauthentication as well.
- Test sign-out while latest/older message loads and metadata requests are pending; old timeline must not repopulate a new session and timers/frames/subscriptions must be released.
- Test reaction reset and picker closure during conversation change; decide whether explicit dispose is needed for permanent document/viewport listeners.
- Test attachment/upload completion after account or conversation switch; voice recorder snapshot does not replace upload-flow guards.
- Test diagnostics disposal against application lifetime and decide whether session-derived diagnostic metadata should survive sign-out.

## Updated ownership selection decision

The message and media inspection does not justify moving the broad Message Timeline, Message Interaction, or Composer/Media domains yet. Voice recorder is already a narrow controller with a strong lifecycle contract; changing its ownership adds little value and risks confusing private recorder resources with shared composer state. The next implementation should first close the concrete Directory request/session fence and Team request/group fences identified above, each with deterministic tests, while continuing remaining Core reconciliation. No database, auth policy, realtime schema, or production operation is part of this source-audit step.

## Implementation follow-up — Directory session fence

Inspected and changed on the working branch after the initial semantic trace:

- `modules/user-directory-data-controller.js` captures the authenticated `userId` before issuing `searchDirectoryPage()` and refuses to commit the result if the active user changed while awaiting the request.
- The controller now exposes `reset()`. It increments `directoryRequestId` to invalidate outstanding responses and clears `directoryUsers`, pagination offset/has-more state, and the loading flag.
- The `SIGNED_OUT` handler invokes the directory controller reset before the session user is nulled. The same call is present in both `index.template.html` and the assembled `index.html`.
- Added deterministic deferred-promise tests for sign-out during a pending page load and account A-to-B replacement during a pending page load.

This closes the specific stale-directory-response path identified above. It does not establish full directory ownership: search/filter inputs, presence-derived online IDs, view lifecycle, and all other account-scoped state still require reconciliation. Team dashboard and team-member request fencing remain the next concrete lifecycle target. Validation is pending on the latest branch head; do not treat this change as accepted until its checks complete.

## Implementation follow-up — Team dashboard and membership request fences

Implemented on the same isolated branch:

- Added independent monotonic request IDs for dashboard statistics and selected-group membership loads.
- Dashboard requests capture the authenticated user ID. A response or error from a superseded request, or from a different active user, cannot update dashboard/admin state. The loading flag is released only by its owning request.
- Group membership requests capture both authenticated user ID and selected group ID. Results and errors are ignored if a newer request owns the slot, the session changed, or the selected group changed.
- Selecting no group invalidates prior membership requests and clears the in-memory member list/loading marker.
- The `SIGNED_OUT` path increments both request generations and clears dashboard/member account-scoped state before clearing the current user.
- Mirrored the changes in `index.html` and `index.template.html`.
- Added deferred-promise regression tests for account replacement during dashboard loading, group A-to-B races, and sign-out during membership loading.

These changes fence stale client responses; they do not replace server-side authorization or RLS. The broader Team state lifecycle and mutation paths (role changes, member removal/addition, and refresh orchestration) remain outside this narrow fix. CI validation for the current branch head is still pending.


## Implementation follow-up — message interaction session reset

The current SIGNED_OUT handler in both `index.html` and `index.template.html` now calls `messageReactions.reset()` and clears `state.replyTarget` and `state.editTarget` before the application returns to the authentication screen. This closes the previously documented gap where an active reaction picker/reaction cache or composer reply/edit target could survive the sign-out transition in the long-lived page instance.

A source-contract regression verifies that both HTML entry points contain the same reset sequence. The reset does not dispose the reaction controller's document/viewport listeners: the controller is a page-lifetime singleton and must remain usable after a subsequent sign-in. Its `reset()` closes transient picker/timer state and clears reaction data/realtime revision maps without destroying the controller.

Latest verified branch head `7e94e69aab5aaad0ed08af5a4c876547dd328bc2` passed 14 checks; two production-only checks were intentionally skipped, with zero failures or pending checks. The disposable local Supabase runtime replay and teardown also succeeded. No production database, deployment, or main-branch change is involved.


## Implementation follow-up — message send/upload lifecycle fence

Both assembled `index.html` and source `index.template.html` now capture a message-send context containing the authenticated user ID, `authLifecycleVersion`, `conversationOpenVersion` and a monotonically increasing send generation. The send path revalidates this context after the session lookup, attachment upload, message insert/read-back and private-reply-context persistence; edit RPC/read-back completions are fenced as well.

The `uploadingSendGeneration` token gives one send operation exclusive ownership of the shared composer lock. A stale operation cannot clear the lock or resize the current user's composer after a newer send has acquired it. The shared `resetSessionIdentityState()` path used by SIGNED_OUT and authenticated account entry advances the generation, clears the lock and pending retry map, and thereby invalidates in-flight continuations, including same-account reauthentication.

The upload request itself is not cancellable through the current Storage API. If Storage has accepted an object but the session/conversation becomes stale before the message row is inserted, the client stops before persistence or UI mutation. That object may remain unreferenced; the code deliberately does not attempt deletion with replacement-session credentials. Existing storage cleanup remains responsible for orphan retention policy. Deterministic tests cover account replacement, auth lifecycle replacement, conversation generation changes and stale lock release. This is a lifecycle fence, not a transactional rollback of an already accepted Storage upload.

## Implementation follow-up — message send and attachment upload lifecycle

The message-send path now carries a monotonically increasing send generation together with the initiating user, conversation, auth lifecycle version, and conversation-open version.

- captureMessageSendContext() creates the ownership token for one send attempt. assertCurrentMessageSend() is checked after session lookup, upload, message persistence, and optional private-reply persistence.
- Sign-out increments messageSendGeneration, clears uploading and its owner generation, and clears pending send records. A later completion can release composer state only when its generation, auth lifecycle, user, and upload-owner generation still match.
- Auth events that reveal a different authenticated user also invalidate the prior send generation before the refreshed user is installed. This covers account replacement even if a sign-out callback is not observed by the UI first.
- A Storage upload that completes after its send context becomes stale is not followed by message-row insertion. The client attempts compensating removal only after confirming the currently authenticated user is still the initiating user; if the account is different or signed out, it deliberately skips cross-account cleanup. A cleanup failure is logged and remains eligible for the application's orphan-storage cleanup policy.
- After awaited timeline reload/render work, the send context is checked again before any further UI state or conversation metadata is committed. A late completion cannot update a newly authenticated session even if it happens to reopen a conversation with the same ID.
- Deferred-promise tests cover account replacement while upload is pending, ownership release by an old operation after a new account starts sending, same-account cleanup of the exact uploaded object, and refusal to attempt cleanup under another account. Both authoritative HTML entry points are checked for matching lifecycle fences.

This is a client-side lifecycle fence, not a substitute for Storage RLS or message-table authorization. It does not cancel an already-issued network upload; when the account has changed before upload completion, safe client-side deletion may no longer be authorized, so the object is intentionally left for the established orphan cleanup process. No schema, RLS, Storage policy, production data, or production deployment was changed.


## Session reset extraction follow-up (2026-12-15)

The session reset path is implemented by the injected `modules/session-identity-controller.js` boundary. Core retains only the compatibility facade `resetSessionIdentityState()` and invokes the controller before assigning the next user and revealing the application shell. The controller invalidates account-scoped request generations, clears conversation/message/team/directory/notification/workspace state, resets dependent controllers, releases the previous user's Realtime handles, and clears sensitive conversation DOM. Acceptance remains conditional on exact-head CI and regression results.


## Implementation follow-up — account-scoped navigation and List Pane reset (2026-12-15)

The session reset boundary now also destroys the active browser-history listener/restore queue, consumes the private sidebar return-view state, and resets the List Pane controller's section snapshots, debounce timer, search strings, and filters. Browser-history snapshots now carry the authenticated `userId`; a popstate destination created under a different user is rejected and the current user's snapshot is restored instead. This closes the remaining navigation-history and section-snapshot retention paths identified during the session ownership trace.

## Diagnostics ownership follow-up — bounded writer migration (2026-12-15)

- Added explicit owner methods for render success/failure, poll timestamps, and received/applied conversation Realtime diagnostics.
- Replaced the corresponding direct Core writes in both `index.template.html` and assembled `index.html` with calls to `BizmindDiagnosticsController`.
- Preserved the existing diagnostics object schema, output serialization, event names, and `state.diagnostics` compatibility alias. The template now has exactly one `state.diagnostics` reference: alias initialization.
- Added controller API tests and a source-contract test that rejects direct writes in both HTML sources. Updated the Realtime lifecycle source assertion to recognize the owner API.
- CI on the exact current head is still running; this ownership slice is not marked runtime-accepted until all relevant checks complete.

## Directory profile-row ownership follow-up — 2026-12-15

- Added `mergeProfile(profile)` to `BizmindUserDirectoryDataController`; it updates only an already-loaded directory row and preserves the existing no-insert behavior for unknown profiles.
- Routed the profile UPDATE Realtime path in both `index.template.html` and assembled `index.html` through the directory data owner instead of assigning `state.directoryUsers` in Core.
- Added unit coverage for merge behavior and a source-contract test that rejects direct Core writes to `state.directoryUsers` in either HTML source.
- This is a bounded writer migration only. Directory search/filter inputs, online presence state, rendering, and complete account-lifecycle ownership are not declared complete.


The team dashboard payload and its derived team-admin capability now belong to `BizmindTeamStateController`. Core reads the dashboard via `getDashboard()` and authorization via `isAdmin()`; successful dashboard loads call `setDashboard()`, denied/failed loads call `clearDashboard()`, and session reset clears both through the existing owner reset. This does not migrate member rows, membership event history, group settings, or dashboard/member request generations.


The dashboard owner migration is a client-state boundary, not an authorization boundary. `isAdmin()` reflects successful dashboard RPC access for UI gating only; all privileged reads and mutations must continue to rely on Supabase RPC authorization and Row Level Security. No database policy or RPC was changed in this slice.


## Team member-row ownership follow-up (2026-12-15)

- Moved selected-group member rows, loading state, loaded-group marker and request generation into `BizmindTeamStateController`.
- Added token-based begin/current/commit/failure/finish operations. Core supplies the captured user ID and selected group ID before a response may commit.
- Selecting a different group or reconciling away from the current group invalidates pending member loads and clears the previous group's rows. Session identity reset already invokes the owner reset.
- Both `index.template.html` and assembled `index.html` now read and mutate member rows only through the owner API. The Core initializer no longer declares member-row or member-load fields.
- This migration does not move `memberReads`, `membershipEvents`, `groupSettings`, or `teamSearch`; these have separate conversation, management-history, settings, and List Pane lifecycles.


## Implementation follow-up — Conversation read-state ownership (2026-12-16)

- Added `BizmindConversationReadState` as the owner of per-conversation `last_read_at` timestamps.
- Conversation loading now replaces the owner's receipt map from the authenticated member rows; conversation list models read their timestamp through `get()`.
- Successful read-receipt updates write through the owner API. Core no longer initializes, reads, or writes `state.memberReads`.
- Session identity reset clears the owner through an optional injected getter, so account replacement and sign-out cannot retain the previous account's read-receipt map.
- Registered the module at load order 26 (before Core bootstrap), added it to the architecture safety inventory and Service Worker shell precache, and advanced the cache version to `v106`.
- Added focused owner, Core wiring, cache, and session-reset regression coverage. This is an in-memory ownership extraction only; the `conversation_members` schema, RLS, receipt update queries, and server authorization are unchanged.

**Boundary note:** `memberReads` here is the current user's per-conversation read timestamp index. It is distinct from per-message delivery/read receipts stored on each active conversation member and from team member rows. Those remain in their existing owners pending separate lifecycle analysis.


## Team group search ownership — 2026-12-16

- `modules/team-search-state.js` owns the normalized Team group-search query. Its API is limited to `getQuery()`, `setQuery(value)`, and `reset()`; the query is private to the owner instance.
- Core rendering reads the query through the owner. Both existing search inputs continue to use the List Pane controller, which delegates query updates, snapshots, restore and session reset to the owner.
- `teamSearch` has been removed from the Core initializer and all direct `state.teamSearch` access paths. Search presentation and filtering behavior are unchanged.


## Group settings ownership — 2026-12-17

`BizmindGroupSettingsState` now owns the in-memory settings object and its concurrency/lifecycle metadata. Core keeps the existing `state.groupSettings` interface temporarily through a property accessor, so current renderers and composer checks do not require a broad call-site rewrite in the same change.

- **State:** `get()`, `set(value)`, and `clear()`; conversation-scoped reads use `get(conversationId)` so another group's settings are not returned for a mismatched ID.
- **Read fencing:** `beginLoad()` issues a request/revision/lifecycle token; `isCurrentLoad(token)` rejects older reads after a newer request, write, Realtime update, conversation open, or session reset.
- **Write fencing:** `beginWrite()` invalidates pending reads and issues a revision/lifecycle token; the Core save facade revalidates the initiating user, active conversation, open generation, admin capability, and owner token after the Supabase await.
- **Serialization:** `enqueueSave(conversationId, operation)` serializes saves per conversation. Queue keys include the owner lifecycle generation; `reset()` clears the owner queue registry so an old session's unresolved save cannot block the same conversation in a replacement session.
- **Realtime:** the existing conversation channel remains the only subscription owner. Its settings UPDATE callback is wrapped by the conversation session/channel guard and writes through `groupSettingsState.set()`, invalidating stale reads and writes.
- **Conversation switching:** the previous settings object is cleared as soon as a new conversation becomes active, before asynchronous hydration begins.
- **Session identity:** `SessionIdentityController.reset()` invokes the group-settings owner reset on sign-out and account replacement. The old compatibility state field is no longer a Core initializer field.
- **Compatibility boundary:** persistence, Supabase query/upsert, admin UI gating, theme application and composer rendering remain orchestrated by Core for this bounded extraction. `isGroupAdmin()` remains UI gating only; database-side authorization and RLS remain authoritative.

Focused coverage now includes concurrent patch serialization, stale save responses after conversation changes, stale reads after navigation and Realtime updates, account replacement, same-account reauthentication after reset, loss of admin capability during a save, session queue release, and HTML/template parity.

This is an in-memory client-state extraction only. No SQL, schema, RLS, RPC, Storage, production data, or deployment behavior was changed. Live authenticated owner/admin plus ordinary-member browser acceptance remains a separate release gate; CI mocks do not replace it.

## Custom Lists same-account load ordering — 2026-12-17

- `BizmindCustomListsController.loadLists()` now issues a monotonic load-generation token in addition to the existing authenticated-session generation.
- Only the latest request for the current session may replace `customLists`, rebuild `chatListItems`, normalize the active list selection, or render the list view. Older successes and failures are ignored.
- A no-session load attempt and `reset()` both invalidate outstanding list-load generations. The session reset still clears the account-scoped collections through the existing session controller.
- Added a deterministic deferred-query regression that resolves two loads for the same user in reverse order and proves the older response cannot overwrite the newer list snapshot.
- The Chat regression workflow runs `node --test tests/*.test.mjs`, so the focused controller test is included without changing workflow scope.
- Client-side ordering protection only; no SQL, RLS, RPC, Storage, production data, or deployment settings changed.

## Conversation workspace async ownership follow-up — 2026-12-17

- Workspace mutations now capture the initiating user, conversation ID, conversation-open generation, and workspace-open generation before awaiting Supabase or Storage operations.
- Category writes, label assignment/removal, label/rule creation, private-note save/delete, and document open/share/delete/upload revalidate that context before committing client state or updating the active UI.
- Document uploads that complete after the initiating workspace becomes stale are not followed by metadata insertion; the uploaded object is submitted for compensating removal. If metadata insertion already succeeded before the context changed, the persisted operation is retained but no stale UI update is applied.
- Workspace opening revalidates the captured account and open generation after notes/documents hydrate.
- Workspace-wide classification hydration now has its own monotonic generation in addition to the conversation-load generation. Realtime-triggered overlapping loads cannot overwrite a newer snapshot; session reset invalidates the generation even when the same account signs in again.
- Deterministic deferred-promise tests cover late category writes after account replacement, late label writes after conversation switching, stale private-note UI completion, workspace load generation, and stale workspace-open completion.
- This is client-side state/lifecycle protection only. Supabase RLS and Storage authorization remain authoritative. No SQL, schema, RLS, RPC, Storage policy, production data, or deployment behavior was changed.
- Session identity reset now increments both workspace load generations, closes the workspace modal, clears private note/order fields and file inputs, and removes note/document/label rows from the DOM before another account is revealed. Opening a different conversation also clears the previous conversation's workspace details before hydration, preventing stale private content from remaining visible while new reads are pending.
- Status composer audience-candidate reads and publication are fenced by a composer-open generation. Closing or reopening the composer invalidates pending work; a media upload that completes after close is compensated only while the initiating account is still active, and a stale audience response cannot overwrite a newly opened composer.


## Implementation follow-up — Team dashboard navigation owner alignment

A post-CI integration review found one remaining legacy read in `modules/conversation-navigation-controller.js`: entering the Team section tested `state.teamData`, even though dashboard data and the admin capability had already moved to `BizmindTeamStateController`. This could select the loading path despite a valid owner-held dashboard.

- Navigation now receives the existing `teamStateController` instance and checks `getDashboard()` for both rendering and whether a refresh is needed.
- The old `state.teamData` read is removed from the navigation controller.
- Added a deterministic navigation regression that covers both an empty owner (skeleton + load) and an owner with a dashboard (render without redundant load).
- This is a source integration correction; it does not change team authorization, RPC behavior, database state, or production configuration.

Validation must be performed on the resulting commit before considering this follow-up closed.


## Team lifecycle ownership closure — 2026-12-17

- Removed `teamLoading`, `teamDashboardRequestId`, and `teamMutationRequestId` from the Core initializer and all Core call sites in both HTML sources.
- `BizmindTeamStateController` now owns dashboard loading/request generation and membership mutation session generation, in addition to the previously migrated dashboard/admin capability, selected group, and member rows/load metadata.
- Navigation consults the owner loading state before starting a dashboard fetch; it no longer reads a Core loading mirror.
- `SessionIdentityController.reset()` delegates Team request invalidation and loading cleanup to the Team owner reset rather than incrementing Core counters.
- Mutation semantics are preserved: account/session replacement invalidates pending UI completions; switching groups as the same user does not invalidate a submitted membership mutation, and its refresh targets the currently selected context.
- Both HTML sources remain aligned. No RPC, SQL, RLS, Storage policy, authorization rule, production data, or deployment configuration changed.


## Directory data ownership closure — 2026-12-17

- Moved directory result rows, loading state, request generation, offset and pagination completion into private variables in `BizmindUserDirectoryDataController`.
- Added `getSnapshot()` with defensive row copies; `BizmindUserDirectoryViewController` renders from this snapshot instead of reading Core data fields.
- Session reset delegates invalidation and clearing to `UserDirectoryDataController.reset()` and no longer increments or clears its internal fields directly.
- Directory search, filter and debounce timer are now private to `BizmindListPaneStateController`; query and view consumers use the frozen `getDirectoryCriteria()` API. This closes the remaining directory criteria ownership boundary without changing search normalization, filter semantics, debounce duration, or persistence behavior.
- Added stale-response, defensive snapshot, profile-merge and session-reset contract coverage. No SQL, RLS, RPC, schema or production data changes.


## Conversation filter ownership — 2026-12-17

- `BizmindListPaneStateController` now privately owns the conversation filter value. The field is no longer declared in the Core initializer in either `index.html` or `index.template.html`.
- Chat-section snapshots capture and restore the owner value. The existing allow-listed `setFilter('conversationFilter', value)` API updates the private value, and `getConversationFilter()` exposes a read-only scalar to consumers.
- `ConversationNavigationController` receives a `getConversationFilter()` function. Its module is initialized before the List Pane owner, so the bridge resolves the owner lazily and uses `all` only during the bootstrap interval before owner creation.
- Session identity reset already delegates to `BizmindListPaneStateController.reset()`, which clears the filter to `all`. Focused tests cover private ownership, snapshot restoration, reset, and navigation behavior driven by the injected owner rather than a Core mirror.
- Service Worker shell cache version advanced to `v110`. No query semantics, DOM structure, database schema, RLS, RPC, production data, or deployment behavior changed.

## List Pane conversation criteria ownership — 2026-12-17

- Extended `BizmindListPaneStateController` to privately own the conversation filter, active custom-list selection, workspace category, and active workspace-label selection.
- Added a frozen `getConversationCriteria()` snapshot and an allow-listed `setConversationCriteria(patch)` API. Validation rejects unknown keys, invalid filter/category values, and malformed identifiers before applying any part of a patch.
- Chat and group section snapshots continue to preserve their independent active-list selection. Chat snapshots also preserve the conversation filter, workspace category, and active label. Leaving Chats clears workspace-only criteria as before; session reset restores all criteria to defaults.
- Conversation navigation, custom-list presentation/persistence, and workspace inbox tabs now consume the List Pane API. Both Core HTML sources no longer initialize or access `activeListId`, `workspaceCategory`, or `workspaceActiveLabelId` on the shared state object.
- Session reset delegates these values to the existing List Pane reset instead of clearing the fields directly. Custom-list deletion and stale-list normalization clear selection through the owner API.
- This is an in-memory client-state ownership migration only. No SQL, schema, RLS, RPC, Storage, production data, or deployment behavior changed.

## Navigation state ownership — 2026-12-17

- `BizmindConversationNavigationController` now privately owns both the active sidebar section (`navigationState.sidebarView`) and the return-view value (`navigationState.sidebarReturnView`).
- Removed both fields from the Core initializer in `index.html` and `index.template.html`. The navigation controller installs configurable compatibility accessors on the shared state object after Core bootstrap; legacy reads and writes are routed to the private navigation state rather than stored independently in Core.
- Added `getSidebarView()` and `reset()` to the navigation API. `reset()` restores Chats, clears the return view, and aligns `BizmindWorkspaceHostController` with the Chats surface.
- Session identity reset now delegates navigation cleanup to `ConversationNavigationController.reset()`. `ListPaneStateController.reset()` is limited to its search, filter, debounce, and section-snapshot state; it no longer changes the active navigation section.
- Team-section authorization now reads `BizmindTeamStateController.isAdmin()` instead of the removed Core `state.isTeamAdmin` mirror. Navigation rejects unknown sections before closing the active conversation or mutating workspace state.
- Focused tests cover private navigation ownership, compatibility accessors, unified reset, List Pane/navigation reset separation, and Team-owner authorization.
- This remains a client-side presentation/navigation change. No database schema, RLS, RPC, production data, or deployment behavior changed.


## Message render-index ownership extraction — 2026-12-18

- New owner: `modules/message-render-index.js`.
- The owner keeps the set of IDs represented by rendered message DOM nodes private and exposes only `add`, `delete`, `has`, `clear`, defensive `snapshot`/`restore`, and read-only `size`.
- The former `state.messageIds` property was removed from application state. Both HTML entrypoints now create and inject the owner into initial loading, older-page loading, session reset, and diagnostics.
- This index is deliberately separate from `MessageTimelineStore`: it tracks rendered DOM presence, not persisted or cached timeline rows.
- `renderingMessageIds` remains a separate in-flight guard and is not moved by this change.
- This extraction does not privatize `state.messages`, paging state, reply caches, or hard-delete tombstones.


## Reply-parent cache ownership extraction — 2026-12-18

- New owner: `modules/message-reply-parent-cache.js`.
- `MessageReplyParentCache` privately owns the active-conversation, non-authoritative reply-parent Map. It exposes `get/has/set/delete/clear`, defensive `snapshot/restore`, and bulk `replace` without returning the backing Map.
- The shared `state.replyMessages` initializer and all active application call sites were replaced with the injected owner. Loader, older-page loader, render preparation, pin presentation and session reset now use the owner.
- The cache is deliberately separate from `MessageTimelineStore`: it contains fetched parent rows used for quote previews and pin presentation, not the authoritative message timeline.
- Legacy `state.replyMessages` fallbacks remain only for isolated compatibility fixtures that instantiate modules without the new injected dependency; the production entrypoints inject the owner.


## Wave 14 consolidation verification — 2026-12-18

The rendered-message membership index, reply-parent enrichment cache, reaction rows, and pinned-message rows now have dedicated owners. `state.messages` remains the authoritative conversation timeline; the next ownership phase must focus on its collection/paging lifecycle and the remaining Custom Lists and Composer compatibility mirrors, rather than reintroducing these extracted maps into Core.
