# Post-Wave 11 Function & Dependency Audit

- Repository: `drmuhammednajeeb/my-chat-app`
- Audited branch: `engineering/wave12-user-settings-theme-20261204`
- Source commit at audit: `f27607c1b144f074368f4038496ff62f53ddb2e3`
- index.html blob: `6210bc44e3913b205b73bed5aa9742a4c72574c6`
- Scope: static source inventory and Wave 12 extraction review. No production database, RLS, secrets, or deployment configuration changes.

## 1. Executive result

Wave 12 extracts the application-level user settings and theme controller into `modules/user-settings-theme-controller.js`. The module uses an explicit `create(deps)` factory and receives `state`, `supabaseClient`, `document`, `window`, `$`, and `toast`. Core constructs and initializes the controller after shared state and toast are available, then delegates account settings loading to it.

| Measurement | Current branch snapshot |
|---|---:|
| index.html characters | 251,403 |
| index.html lines | 2,502 |
| Core function declarations (text scan) | 209 |
| Named arrow-function declarations (text scan) | 18 |
| Static DOM IDs | 214 (214 unique; 0 duplicates) |
| Script tags | 44 (40 external, 4 inline) |
| Module script references | 37 |
| Registered module contracts | 37 |
| Safety inventory modules | 37 |
| Service-worker shell cache | `v84` |

Counts are lexical/source measurements. Function counts do not include anonymous callbacks, methods, class methods, or every function-like expression. They are not an AST-derived call graph.

## 2. Wave 12 extraction boundary

| Function moved from Core | New owner | Contract |
|---|---|---|
| `applyAppTheme` | `modules/user-settings-theme-controller.js` | Resolves dark/light/system; updates root classes, data-theme, color-scheme and toggle accessibility state; optional local persistence |
| `loadUserSettings` | `modules/user-settings-theme-controller.js` | Reads `user_settings.settings` for current user; rejects stale-user completion; applies valid theme |
| `saveUserSetting` | `modules/user-settings-theme-controller.js` | Calls `patch_my_user_settings` RPC and updates local settings only if the same user remains active |
| `toggleAppTheme` | `modules/user-settings-theme-controller.js` | Toggles dark/light, persists locally, asynchronously syncs account preference and preserves toast failure behavior |

### Preserved invariants
- Local storage key: `bizmindmakers-chat-theme`.
- Supported preference values: `dark`, `light`, `system`.
- Account read: `user_settings`, selecting `settings`, filtered by `user_id`, using `maybeSingle()`.
- Account write: RPC `patch_my_user_settings` with `{ p_patch: { [key]: value } }`.
- Stale-user fencing remains on read and write completion.
- System preference changes apply only while preference is `system`. Cross-tab `storage` changes remain supported.
- Theme click listener is idempotently initialized; `dispose()` removes listeners.
- Initial head-level theme boot remains to avoid first-paint flash; controller initializes synchronously after Core state and toast are constructed.
- No schema, SQL migration, RLS, production data, or backend changes were made.

### Explicit injected dependencies
The module declares `dependencyMode: injected` and `deps.state`, `deps.supabaseClient`, `deps.document`, `deps.window`, `deps.$`, `deps.toast`. It receives browser APIs through injected `window` and `document` rather than reading ambient application globals.

## 3. Core function inventory

The following 209 named function declarations were detected in the current `index.html` snapshot. Line numbers refer to this branch snapshot and will move as later waves extract code.

| Function | Line |
|---|---:|
| `showListSkeleton` | 278 |
| `showTeamDashboardSkeleton` | 282 |
| `isMessagesNearBottom` | 290 |
| `updateNewMessagesIndicator` | 291 |
| `clearNewMessages` | 292 |
| `jumpToLatestMessages` | 293 |
| `scheduleMessagesBottom` | 294 |
| `persistPerfSamples` | 304 |
| `recordPerf` | 305 |
| `performancePercentile` | 306 |
| `performanceSummary` | 307 |
| `getMessageMediaPresentation` | 320 |
| `getMessageOptionsPresentation` | 322 |
| `getMessageGesturePresentation` | 324 |
| `getMessageStatusPresentation` | 326 |
| `getMessagePinPresentation` | 328 |
| `getCustomListsPresentation` | 330 |
| `notificationIcon` | 338 |
| `renderNotificationBadge` | 339 |
| `renderNotifications` | 340 |
| `loadNotifications` | 341 |
| `subscribeNotifications` | 342 |
| `markNotificationRead` | 343 |
| `markAllNotificationsRead` | 344 |
| `openNotification` | 345 |
| `diagLog` | 348 |
| `updateDiagnostics` | 349 |
| `setAuthMode` | 350 |
| `normalizeSignupDisplayName` | 351 |
| `validateSignupDisplayName` | 352 |
| `updatePasswordStrength` | 353 |
| `authError` | 361 |
| `authProgress` | 362 |
| `resetCooldownKey` | 366 |
| `readResetExpiry` | 367 |
| `formatResetRemaining` | 368 |
| `updateResetCooldown` | 369 |
| `startResetCooldown` | 381 |
| `sendPasswordReset` | 387 |
| `withAuthTimeout` | 407 |
| `slug` | 408 |
| `ensureProfile` | 409 |
| `enterApp` | 429 |
| `enterAppInternal` | 442 |
| `renderAvatar` | 566 |
| `renderChatAvatar` | 572 |
| `prepareAvatarImage` | 578 |
| `withProfileTimeout` | 592 |
| `uploadProfileAvatar` | 597 |
| `setSidebarView` | 628 |
| `normalizeDirectoryDigits` | 629 |
| `normalizeDirectorySearch` | 630 |
| `directoryMembershipDigits` | 631 |
| `formatDirectoryMembershipNumber` | 632 |
| `buildDirectoryQuery` | 633 |
| `loadDirectory` | 634 |
| `renderDirectory` | 635 |
| `startPresence` | 636 |
| `stopPresence` | 637 |
| `isSelfConversation` | 639 |
| `ensureSelfConversation` | 640 |
| `otherMember` | 652 |
| `convName` | 653 |
| `convPreview` | 654 |
| `renderConversations` | 655 |
| `loadConversations` | 658 |
| `findDirectConversation` | 706 |
| `openDirectConversation` | 709 |
| `loadDirectChatPreferences` | 749 |
| `saveDirectChatPreference` | 760 |
| `applyDirectChatTheme` | 768 |
| `archiveConversation` | 786 |
| `toggleDirectChatTheme` | 798 |
| `toggleDirectChatShortcut` | 803 |
| `clearDirectChatForMe` | 822 |
| `renderConversationStatus` | 833 |
| `openConversation` | 842 |
| `encodeChatSticker` | 889 |
| `decodeChatSticker` | 890 |
| `openChatStickerPicker` | 891 |
| `bindMessageGestures` | 897 |
| `showMessageDetailModal` | 902 |
| `openMessageEditHistory` | 916 |
| `messagePreview` | 939 |
| `renderComposerContext` | 941 |
| `beginReply` | 942 |
| `canEditMessage` | 943 |
| `beginEditMessage` | 944 |
| `cancelComposerContext` | 949 |
| `renderPinnedBanner` | 950 |
| `searchActiveConversation` | 951 |
| `jumpToMessage` | 968 |
| `loadMessagePins` | 1025 |
| `toggleMessagePin` | 1047 |
| `renderMessagePinMark` | 1048 |
| `latestReceiptTimestamp` | 1049 |
| `mergeConversationMemberReceipts` | 1055 |
| `renderMessageStatus` | 1061 |
| `handlePinRealtime` | 1062 |
| `handleMembershipRealtime` | 1063 |
| `markConversationReceipt` | 1064 |
| `publishTyping` | 1090 |
| `renderMessage` | 1091 |
| `reconcileMessageTimeline` | 1110 |
| `renderMessageInternal` | 1113 |
| `loadMessages` | 1174 |
| `compareMessagesChronologically` | 1184 |
| `rollbackCancelledOlderHistory` | 1185 |
| `loadOlderMessages` | 1207 |
| `messagePollingDelay` | 1214 |
| `scheduleMessagePolling` | 1223 |
| `requestImmediateMessageReconciliation` | 1231 |
| `stopMessagePolling` | 1255 |
| `startMessagePolling` | 1263 |
| `pollMessagesFallback` | 1268 |
| `subscribeProfileUpdates` | 1334 |
| `isMessageRevisionNewer` | 1351 |
| `handleMessageUpdateRealtime` | 1357 |
| `handleMessageDeleteRealtime` | 1400 |
| `isConversationSessionCurrent` | 1418 |
| `guardConversationRealtimeHandler` | 1421 |
| `subscribeConversation` | 1424 |
| `editMessage` | 1490 |
| `canDeleteMessageForMe` | 1491 |
| `canDeleteMessageForEveryone` | 1492 |
| `loadHiddenMessageIds` | 1493 |
| `hideMessageForMe` | 1494 |
| `deleteMessageForEveryone` | 1505 |
| `deleteMessage` | 1513 |
| `showAttachmentPreview` | 1526 |
| `resolveChatAttachmentMime` | 1544 |
| `uploadAttachment` | 1550 |
| `isPendingMessageSendRowEquivalent` | 1559 |
| `isMessageComposerSnapshotCurrent` | 1563 |
| `sendMessage` | 1569 |
| `resizeComposer` | 1639 |
| `closeChatHeaderMenu` | 1646 |
| `loadGroupCandidates` | 1693 |
| `renderGroupCandidates` | 1714 |
| `renderGroupSelection` | 1727 |
| `loadTeamDashboard` | 1738 |
| `teamDate` | 1745 |
| `teamIsActive` | 1746 |
| `renderTeamDashboard` | 1747 |
| `renderTeamGroups` | 1757 |
| `renderTeamGroupOptions` | 1763 |
| `loadTeamMembers` | 1768 |
| `renderTeamMembers` | 1776 |
| `refreshTeamDashboard` | 1789 |
| `changeTeamMemberRole` | 1790 |
| `removeTeamMember` | 1791 |
| `addTeamMember` | 1792 |
| `renderMyChannels` | 1794 |
| `openChannelModal` | 1820 |
| `closeChannelModal` | 1824 |
| `shareChannelInvite` | 1849 |
| `openGroupModal` | 1861 |
| `closeGroupModal` | 1865 |
| `resetProfilePhotoSelection` | 2002 |
| `openProfileModal` | 2011 |
| `closeProfileModal` | 2020 |
| `groupRole` | 2074 |
| `isGroupAdmin` | 2075 |
| `ensureGroupModal` | 2076 |
| `subscribePersonalChatData` | 2091 |
| `loadCustomLists` | 2098 |
| `renderCustomLists` | 2112 |
| `ensureCustomListEditor` | 2113 |
| `closeCustomListEditor` | 2133 |
| `openCustomListEditor` | 2134 |
| `saveCustomListEditor` | 2144 |
| `confirmDeleteCustomList` | 2162 |
| `deleteCustomList` | 2170 |
| `createCustomList` | 2179 |
| `manageCustomList` | 2180 |
| `openCustomListPicker` | 2181 |
| `toggleConversationInList` | 2186 |
| `loadStarredMessageIds` | 2194 |
| `loadGroupSettings` | 2209 |
| `saveGroupSettings` | 2219 |
| `applyGroupTheme` | 2227 |
| `updateGroupComposerPermission` | 2231 |
| `loadAllUserConversationSettings` | 2238 |
| `loadUserConversationSettings` | 2239 |
| `saveUserConversationSettings` | 2248 |
| `updateConversationMenu` | 2256 |
| `openGroupManagement` | 2268 |
| `closeGroupManagement` | 2309 |
| `openStarredMessages` | 2310 |
| `toggleMessageStar` | 2318 |
| `setMessageSelectionMode` | 2332 |
| `decorateMessageSelection` | 2338 |
| `selectionClick` | 2344 |
| `updateMessageSelectionToolbar` | 2346 |
| `starSelectedMessages` | 2347 |
| `deleteSelectedForMe` | 2348 |
| `deleteSelectedForEveryone` | 2354 |
| `clearActiveConversation` | 2361 |
| `closeActiveConversation` | 2367 |
| `leaveActiveGroup` | 2374 |
| `toggleFavoriteConversation` | 2382 |
| `toggleMuteConversation` | 2386 |
| `setNotificationTone` | 2391 |
| `playNotificationTone` | 2398 |
| `applyGroupComposerOnOpen` | 2402 |
| `groupMenuActions` | 2407 |
| `replyPrivatelyToGroupMessage` | 2460 |
| `loadPrivateReplyContexts` | 2461 |
| `renderPrivateReplyQuote` | 2476 |

### Named arrow functions detected

| Name | Line |
|---|---:|
| `toast` | 313 |
| `isCurrent` | 662 |
| `recordConversationsLoad` | 664 |
| `task` | 720 |
| `isCurrent` | 751 |
| `isCurrentOpen` | 846 |
| `settingsLoadPromise` | 873 |
| `dismiss` | 910 |
| `isCurrent` | 975 |
| `isCurrent` | 1026 |
| `isCurrent` | 1115 |
| `isCurrent` | 1433 |
| `reset` | 1891 |
| `finish` | 1921 |
| `show` | 2259 |
| `isCurrent` | 2270 |
| `section` | 2285 |
| `isCurrent` | 2462 |

## 4. Module dependency registry

Generated from `docs/module-dependency-contracts.json`. This is the declared classic-script contract, not proof that every runtime edge is captured.

| Module | Load order | Dependency mode | Declared dependencies |
|---|---:|---|---|
| `modules/message-loader.js` | 1 | injected | `deps.state`, `deps.$`, `deps.supabaseClient`, `deps.document`, `deps.performance`, `deps.compareMessagesChronologically`, `deps.renderMessage`, `deps.loadMessageReactions`, `deps.loadMessagePins`, `deps.loadPrivateReplyContexts`, `deps.markConversationReceipt`, `deps.updateNewMessagesIndicator`, `deps.diagLog`, `deps.recordPerf`, `deps.toast` |
| `modules/message-timeline-renderer.js` | 2 | injected | `deps.document` |
| `modules/message-bubble-structure.js` | 3 | injected | `deps.document` |
| `modules/message-text-sticker-renderer.js` | 4 | injected | `deps.document` |
| `modules/message-reactions.js` | 5 | injected | `deps.state`, `deps.supabaseClient`, `deps.document`, `deps.window`, `deps.toast` |
| `modules/voice-recorder.js` | 6 | legacy globals | `state`, `toast` |
| `modules/audio-player.js` | 7 | legacy globals | — |
| `modules/app-updater.js` | 8 | legacy globals | `state` |
| `modules/auth-error-messages.js` | 9 | legacy globals | — |
| `modules/auth-light.js` | 10 | legacy globals | `state` |
| `modules/runtime-config.js` | 11 | legacy globals | — |
| `modules/password-strength.js` | 12 | legacy globals | — |
| `modules/signup-name-validation.js` | 13 | legacy globals | — |
| `modules/conversation-search.js` | 14 | legacy globals | `supabaseClient` |
| `modules/performance-analytics.js` | 15 | legacy globals | `localStorage`, `performance`, `navigator`, `PerformanceObserver`, `updateDiagnostics callback` |
| `modules/diagnostics-controller.js` | 16 | legacy globals | `state`, `document`, `window`, `performanceSummary callback` |
| `modules/notifications-controller.js` | 17 | legacy globals | `state`, `supabaseClient`, `toast`, `document`, `openConversation`, `loadConversations`, `jumpToMessage`, `isMessagesNearBottom`, `playNotificationTone` |
| `modules/message-render-preparation.js` | 18 | injected | `deps.message`, `deps.conversation`, `deps.conversationId`, `deps.currentUserId`, `deps.messages`, `deps.replyMessages`, `deps.privateReplyContexts`, `deps.supabaseClient`, `deps.messagePreview`, `deps.isCurrent`, `deps.warn` |
| `modules/message-lifecycle.js` | 19 | injected | `deps.state`, `deps.supabaseClient`, `deps.now`, `deps.warn` |
| `modules/user-settings-theme-controller.js` | 20 | injected | `deps.state`, `deps.supabaseClient`, `deps.document`, `deps.window`, `deps.$`, `deps.toast` |
| `modules/conversation-workspace.js` | 21 | legacy globals | `state`, `supabaseClient`, `toast`, `$`, `convName`, `convPreview`, `renderConversations`, `messagePreview`, `openDirectConversation`, `renderComposerContext`, `document`, `window`, `crypto`, `prompt`, `confirm`, `Option` |
| `modules/conversation-navigation-controller.js` | 22 | injected | `deps.state`, `deps.document`, `deps.window`, `deps.$`, `deps.toast`, `deps.showListSkeleton`, `deps.isSelfConversation`, `deps.convName`, `deps.convPreview`, `deps.otherMember`, `deps.esc`, `deps.time`, `deps.initials`, `deps.openConversation`, `deps.archiveConversation`, `deps.renderDirectory`, `deps.loadDirectory`, `deps.renderMyChannels`, `deps.renderTeamDashboard`, `deps.showTeamDashboardSkeleton`, `deps.loadTeamDashboard` |
| `modules/conversation-image-policy.js` | 23 | legacy globals | `window` |
| `modules/profile-status-and-conversation-images.js` | 24 | legacy globals | `state`, `supabaseClient`, `toast` |
| `modules/status-workspace.js` | 25 | legacy globals | `state`, `supabaseClient`, `toast`, `addEventListener`, `enterApp` |
| `modules/backup-restore.js` | 26 | legacy globals | `state`, `supabaseClient`, `toast`, `crypto` |
| `modules/conversation-composer-view.js` | 27 | injected | `deps.state`, `deps.$`, `deps.messagePreview` |
| `modules/message-media-presentation.js` | 28 | injected | `deps.document` |
| `modules/message-options-presentation.js` | 29 | injected | `deps.document`, `deps.window` |
| `modules/message-gesture-presentation.js` | 30 | injected | `deps.window` |
| `modules/message-status-presentation.js` | 31 | injected | `deps.document` |
| `modules/message-pin-presentation.js` | 32 | injected | `deps.state`, `deps.document`, `deps.$`, `deps.messagePreview`, `deps.jumpToMessage`, `deps.toggleMessagePin` |
| `modules/custom-lists-view.js` | 33 | injected | `deps.state`, `deps.document`, `deps.$`, `deps.renderConversations`, `deps.manageCustomList`, `deps.toggleConversationInList`, `deps.createCustomList` |
| `modules/older-message-loader.js` | 34 | injected | `deps.state`, `deps.$`, `deps.supabaseClient`, `deps.document`, `deps.loadMessagePins`, `deps.loadPrivateReplyContexts`, `deps.messageReactions`, `deps.renderMessage`, `deps.compareMessagesChronologically`, `deps.rollbackCancelledOlderHistory`, `deps.reconcileMessageTimeline`, `deps.toast` |
| `modules/user-directory-query-policy.js` | 35 | legacy globals | — |
| `modules/user-directory-data-controller.js` | 36 | injected | `deps.state`, `deps.supabaseClient`, `deps.$`, `deps.showListSkeleton`, `deps.renderDirectory`, `deps.recordPerf`, `deps.performance`, `deps.document`, `deps.console`, `window.BizmindUserDirectoryQueryPolicy` |
| `modules/user-directory-view-controller.js` | 37 | injected | `deps.state`, `deps.supabaseClient`, `deps.document`, `deps.$`, `deps.renderAvatar`, `deps.formatDirectoryMembershipNumber`, `deps.directoryMembershipDigits`, `deps.openDirectConversation`, `deps.showListSkeleton`, `deps.loadDirectory`, `deps.console` |

## 5. Feature responsibility and coupling map

| Domain | Current Core functions / entry points | Principal shared dependencies | Risk / extraction note |
|---|---|---|---|
| Bootstrap, theme and settings | Theme/settings functions now owned by Wave 12 controller; anti-flash bootstrap remains in head | state.user, state.userSettings, Supabase, localStorage, matchMedia, DOM theme root | Extracted; preserve session fencing and system/storage listeners |
| Authentication and session | setAuthMode, authError, authProgress, sendPasswordReset, withAuthTimeout, ensureProfile, enterApp, enterAppInternal, reset cooldown helpers | state, Supabase Auth, profiles, DOM, toast, membership validation | Critical; map session lifecycle and wrappers before extraction |
| Profile and avatar | renderAvatar, renderChatAvatar, prepareAvatarImage, withProfileTimeout, uploadProfileAvatar, profile modal helpers | profile state, Supabase Storage, DOM, upload lifecycle | High; preserve ownership and async fencing |
| Directory and presence | normalizeDirectoryDigits, normalizeDirectorySearch, directoryMembershipDigits, formatDirectoryMembershipNumber, buildDirectoryQuery, loadDirectory, renderDirectory, startPresence, stopPresence | state, profiles, directory controllers, presence channel, DOM | High; data/view modules exist, integration remains Core-coupled |
| Conversation navigation | setSidebarView, isSelfConversation, ensureSelfConversation, otherMember, convName, convPreview, renderConversations, loadConversations, findDirectConversation, openDirectConversation, openConversation, archiveConversation | shared state, conversations, preferences, directory/team callbacks, DOM | High; navigation module replaces some global entry points |
| Direct-chat preferences | loadDirectChatPreferences, saveDirectChatPreference, applyDirectChatTheme, toggleDirectChatTheme, toggleDirectChatShortcut, clearDirectChatForMe | state, Supabase preferences, active conversation, DOM | High; separate from app-wide theme |
| Message composition and rendering | renderMessage, renderMessageInternal, composer context helpers, sticker helpers, renderPinnedBanner | active conversation, message state, presentation modules, media, DOM | Critical; preserve UI and lifecycle behavior |
| Message load, pagination and polling | loadMessages, reconcileMessageTimeline, loadOlderMessages, scheduleMessagePolling, startMessagePolling, stopMessagePolling, pollMessagesFallback | chat_messages, request/version fences, timeline, receipt callbacks | Critical; preserve cursor, ordering, stale-request and scroll-anchor invariants |
| Message Realtime and receipts | subscribeConversation, handleMessageUpdateRealtime, handleMessageDeleteRealtime, handlePinRealtime, handleMembershipRealtime, markConversationReceipt, publishTyping | Supabase Realtime, conversation/member state, channel lifecycle | Critical; do not combine with Wave 12 |
| Message mutation and media | editMessage, hideMessageForMe, deleteMessageForEveryone, deleteMessage, uploadAttachment, sendMessage | chat_messages, Storage, pins, hidden IDs, composer and pending-send maps | Critical; defer until lifecycle map and focused tests |
| Team, groups and channels | loadTeamDashboard, renderTeamDashboard, loadTeamMembers, renderTeamMembers, changeTeamMemberRole, removeTeamMember, addTeamMember, renderMyChannels, channel/group modal and management functions | team/group/member tables, RPCs, roles, permissions, realtime and DOM | High/Critical; separate data, permission and presentation ownership |
| Custom lists and conversation settings | subscribePersonalChatData, loadCustomLists, renderCustomLists, editor CRUD, loadAllUserConversationSettings, loadUserConversationSettings, saveUserConversationSettings | chat_lists, chat_list_items, user conversation settings, realtime, state | High; view module does not own all persistence/lifecycle |
| Notifications | notificationIcon, renderNotificationBadge, renderNotifications, loadNotifications, subscribeNotifications, read/open actions | notifications table, Supabase Realtime, navigation, state and DOM | High; controller integration needs wrapper audit |
| Diagnostics and performance | diagLog, updateDiagnostics, persistPerfSamples, recordPerf, performancePercentile, performanceSummary | performance API, localStorage, diagnostics DOM, callbacks | Medium; telemetry module exists with Core facade |
| Group settings, stars and selection | loadGroupSettings, saveGroupSettings, applyGroupTheme, composer permissions, starred messages and selection actions | conversation settings, membership/roles, message stars, DOM | High; authorization-sensitive actions remain Core-owned |
| Private replies and workspace | loadPrivateReplyContexts, renderPrivateReplyQuote, workspace composer helpers | private reply context, message data, active conversation, DOM | High; privacy boundaries and RLS must be preserved |

## 6. Supabase object references observed in Core

Names below are literal arguments found in `supabaseClient.from(...)` and `supabaseClient.rpc(...)` calls in `index.html`. This is not a complete schema inventory; extracted modules and dynamic names may not appear.

### Tables / views via from(...)
- `chat_list_items`
- `chat_lists`
- `chat_messages`
- `conversation_group_settings`
- `conversation_member_events`
- `conversation_members`
- `conversations`
- `message_edit_history`
- `message_pins`
- `private_reply_contexts`
- `profiles`
- `user_chat_preferences`
- `user_conversation_pins`
- `user_conversation_settings`
- `user_message_stars`

### RPCs via rpc(...)
- `create_channel_invite`
- `create_private_channel`
- `edit_message_secure`
- `ensure_self_chat`
- `get_latest_visible_conversation_messages`
- `get_my_membership_state`
- `get_or_create_direct_conversation`
- `get_team_dashboard_stats`
- `join_channel_by_invite`
- `transfer_group_ownership`

## 7. DOM and event integration

- Static ID scan: 214 IDs; 214 unique; 0 duplicates.
- Event listener/subscription call scan: 79 calls. Event types: `DOMContentLoaded`, `appinstalled`, `beforeinstallprompt`, `blur`, `broadcast`, `change`, `click`, `contextmenu`, `error`, `focus`, `input`, `keydown`, `load`, `offline`, `online`, `pointercancel`, `pointerdown`, `pointermove`, `pointerup`, `postgres_changes`, `scroll`, `submit`, `visibilitychange`.
- Static event-handler attribute audit remains covered by `scripts/audit-index-architecture.mjs`; this report does not claim a complete DOM-to-handler graph.
- Wave 12 DOM touchpoints: `document.documentElement` theme classes/dataset/style and `#appThemeToggle`. Listener ownership is in the controller; initial head theme bootstrap remains outside it.

## 8. Known architecture risks

1. `state` remains a large shared mutable object and is not yet divided into ownership boundaries.
2. Core still contains message lifecycle, send/edit/delete/media and Realtime orchestration; these are high-risk extraction candidates.
3. Some modules use injected factories while others retain ambient globals; the dependency registry is a declared manifest and needs runtime-edge validation.
4. `conversation-navigation-controller.js` and other facades can override or wrap Core functions; wrapper/override ownership needs explicit mapping before further extraction.
5. Dependency contract tests check module coverage, load order, declared dependencies and selected contracts; they do not prove absence of all undeclared globals.
6. Prior architecture documents contain older branch/blob snapshots and historical module counts. This audit is the current branch reference after Wave 11.

## 9. Verification status and limits

### Source-verified
- Latest `main` baseline was fetched before branch creation; this branch was created from `main`.
- Theme controller extracted from Core and registered in module inventory and dependency contracts.
- `index.html` references the controller once; service worker precaches it and advances shell cache `v83` → `v84`.
- Focused Wave 12 test file added for factory validation, initialization idempotence, system/storage listeners, account settings read/write, stale-user fencing, dispose and registration/precache contracts.

### Not yet verified
- A GitHub Actions source-contract run executed the existing message regression suite: 105/106 tests passed. The sole failure was an existing assertion hard-coded to service-worker cache v83 after this branch correctly advanced it to v84; the assertion was updated to v84. A post-fix rerun is not yet available.
- The focused Wave 12 test and module dependency-contract test have now been added to the workflow command; their post-change execution remains pending.
- No browser smoke test has run against GitHub Pages.
- No authenticated production Supabase request was made.
- No AST-based analysis or complete call graph was run. Counts and line references are regex/source scans.
- No complete audit of dynamically registered DOM listeners, every wrapper/override, or all module runtime globals has been performed.

## 10. Next engineering gates

1. Run the focused Wave 12 test and existing dependency/architecture regression suites.
2. Fix all failures before considering Wave 12 complete.
3. Browser smoke test: initial theme paint, toggle, reload persistence, system preference, cross-tab storage and account sync.
4. Review final diff and verify cache/module load order.
5. Keep this branch isolated. This audit does not create a PR, merge, deployment or production DB operation.