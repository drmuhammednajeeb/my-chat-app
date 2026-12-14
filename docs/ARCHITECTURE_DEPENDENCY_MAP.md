> **Historical snapshot notice (2026-12-14):** This document preserves the original extraction rationale and earlier wave measurements. Its branch, commit, file counts, and module totals are not the current `main` baseline. Use [`STEP1_ARCHITECTURE_AUDIT_2026-12-14.md`](STEP1_ARCHITECTURE_AUDIT_2026-12-14.md) for current source measurements and findings. Do not use the historical counts below as current repository facts.

# Architecture & Dependency Map

> Reviewed branch: `engineering/wave-user-directory-presence-20261203` (User Directory Presentation & Presence Wave)
> Source snapshot: base `main` commit `b5deb7730cff8f5165f85e8bbb5a3bac445fa6d1` (pre-wave)
> `index.html` blob reviewed: `ec80903206b83663d3ceeb0613ffbf3de51ffda0`
> Scope: behavior-preserving frontend extraction and architecture record. No database schema, RLS, production data, secrets, or deployment settings are changed by this wave.

## 1. Executive assessment

The frontend is a static, Arabic-first single-page application. Its current runtime is concentrated in `index.html`, with a separate membership controller and stylesheet, plus a service worker. The main architectural risk is not file size by itself; it is shared mutable state and cross-module calls through browser globals.

The safest migration is incremental and behavior-preserving:
1. establish repeatable checks and a dependency inventory;
2. extract styles without changing selectors or values;
3. isolate infrastructure and shared state behind stable interfaces;
4. extract low-coupling features;
5. extract chat, messages, realtime, and media last.

Do not combine extraction with feature changes, database changes, permission changes, or UI redesign.

## 2. Verified repository baseline

**Pre-wave baseline:** `main` at `b5deb7730cff8f5165f85e8bbb5a3bac445fa6d1` (2026-12-03). The Wave result is recorded in Section 12.

| Area | Current verified state |
|---|---|
| Main frontend | `index.html`: 2539 lines, 254098 Unicode characters, 269831 bytes |
| Main inline application controller | 4 inline script blocks; 223,822 total inline-script characters; largest block 220,576 characters |
| Script loading | 36 external script references: 33 extracted modules, runtime config, Supabase UMD CDN, and `membership.js` |
| Styling | 22 CSS files; no inline `<style>` blocks; CSS-3 split is present |
| DOM/event wiring | 214 static IDs, no duplicate IDs, and no inline HTML event-handler attributes |
| Extracted JavaScript | 33 modules under `modules/`, 277,719 blob bytes |
| Dependency contracts | 33 modules; 17 use injected dependencies and 16 retain legacy ambient/global contracts |
| Implicit globals | Six modules are explicitly recorded in the architecture-safety inventory |
| PWA | `service-worker.js` cache version `v74`; shell assets are precached and runtime config is network-only |
| Runtime config | `deployment-config.js` declares `pages-production`; `modules/runtime-config.js` validates the target, host and public browser key |
| Hosting workflow | Pages artifact workflow exists, but prepares a review-only artifact and does not deploy |
| Hosted backend verification | Real authenticated Supabase E2E remains blocked/not executed |

Counts are snapshot-specific. The inline script and DOM scans are source measurements, not AST-based call-graph analysis. The repository does not expose live Pages source settings, protected Environment values, or Supabase Auth dashboard configuration; those remain owner-side verification items.

## 3. Current runtime and global contracts

### 3.1 Core globals

| Global | Role | Consumers / risk |
|---|---|---|
| `supabaseClient` | Single Supabase JS client configured with the project URL and publishable browser key | Auth, profiles, conversations, messages, groups, channels, storage, notifications, workspace, membership. Critical shared dependency |
| `state` | Shared mutable application state: user/profile, conversations, active conversation, messages, presence, notifications, team and workspace data, media/recording state, request versions | Nearly every feature. Critical shared dependency |
| `$` | `getElementById` shorthand | Nearly all UI code; depends on stable DOM IDs |
| `toast` | Shared transient feedback UI | Membership and feature modules |
| `esc`, `initials`, `time` | Formatting / escaping helpers | Rendering and UI modules |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Browser connection configuration | Client initialization; publishable key only, never service-role credentials |
| Theme / performance globals | Theme preference, media query, performance sample buffer and persistence timer | Theme and diagnostics; currently browser-local |

### 3.2 State domains that should become explicit interfaces

- Identity: `user`, `profile`, `userSettings`, membership state and admin flag.
- Navigation: `sidebarView`, `conversationFilter`, `active`.
- Conversations: `conversations`, `conversationsLoading`, direct-conversation promises and per-conversation preferences.
- Messages: `messages`, `messageIds`, `messageLoadVersion`, reply/edit targets, pins, stars and selections.
- Realtime/presence: channel subscriptions, online users, typing, realtime status and polling lifecycle.
- Media: attachment/upload state and voice recorder/stream/timers/chunks.
- Notifications: list, unread count, filter and subscription.
- Team/admin: team dashboard data, member lists, selection and loading flags.
- Workspace: classifications, labels, rules, private notes, documents and private-reply context.

Do not split the state object mechanically at first. Define ownership and permitted mutations before changing its shape.

## 4. Feature dependency map

Risk scale: **Critical** = shared lifecycle, auth, security-sensitive or realtime; **High** = cross-feature state or complex persistence; **Medium** = mostly bounded UI/data flow; **Low** = isolated presentation/helper code. Risk describes extraction risk, not feature importance.

| Target unit | Current functions / entry points observed | Shared globals / dependencies | Related files / backend | Risk |
|---|---|---|---|---|
| App bootstrap, theme and PWA | `applyAppTheme`, `loadUserSettings`, `saveUserSetting`, `toggleAppTheme`; install prompt and service-worker registration | `state`, `supabaseClient`, `$`, theme globals, browser storage and media-query APIs | `index.html`, `service-worker.js`, `manifest.json`, icons | High |
| Authentication and profile | `setAuthMode`, `authError`, `authProgress`, password-reset helpers, `withAuthTimeout`, `ensureProfile`, `enterApp`, `enterAppInternal`, avatar/profile helpers, `uploadProfileAvatar`, profile modal open/close | `state.user`, `state.profile`, `supabaseClient.auth`, `$`, `toast`, profile lifecycle and membership validation | `index.html`; Supabase Auth, `profiles`, Storage and membership RPCs | Critical |
| Shared UI and formatting | `$`, `esc`, `initials`, `time`, `toast`, avatar rendering, skeleton helpers, modal helpers | DOM IDs, theme tokens, shared state, browser DOM | `index.html`, `membership.css` | Medium |
| User directory data | `normalizeDirectoryDigits`, `normalizeDirectorySearch`, `directoryMembershipDigits`, `formatDirectoryMembershipNumber`, `buildDirectoryQuery`, `loadDirectory` | Injected `state`, `supabaseClient`, DOM accessor, `renderDirectory`, performance and skeleton callbacks | `modules/user-directory-data-controller.js`; `profiles` | High |
| Directory presentation and presence | `renderDirectory`, `startPresence`, `stopPresence` | Injected `state`, `document`, `# Architecture & Dependency Map

> Reviewed branch: `engineering/wave-user-directory-presence-20261203` (User Directory Presentation & Presence Wave)
> Source snapshot: base `main` commit `b5deb7730cff8f5165f85e8bbb5a3bac445fa6d1` (pre-wave)
> `index.html` blob reviewed: `ec80903206b83663d3ceeb0613ffbf3de51ffda0`
> Scope: behavior-preserving frontend extraction and architecture record. No database schema, RLS, production data, secrets, or deployment settings are changed by this wave.

## 1. Executive assessment

The frontend is a static, Arabic-first single-page application. Its current runtime is concentrated in `index.html`, with a separate membership controller and stylesheet, plus a service worker. The main architectural risk is not file size by itself; it is shared mutable state and cross-module calls through browser globals.

The safest migration is incremental and behavior-preserving:
1. establish repeatable checks and a dependency inventory;
2. extract styles without changing selectors or values;
3. isolate infrastructure and shared state behind stable interfaces;
4. extract low-coupling features;
5. extract chat, messages, realtime, and media last.

Do not combine extraction with feature changes, database changes, permission changes, or UI redesign.

## 2. Verified repository baseline

**Pre-wave baseline:** `main` at `b5deb7730cff8f5165f85e8bbb5a3bac445fa6d1` (2026-12-03). The Wave result is recorded in Section 12.

| Area | Current verified state |
|---|---|
| Main frontend | `index.html`: 2,599 lines, 258,149 Unicode characters, 274,107 blob bytes |
| Main inline application controller | 4 inline script blocks; 223,822 total inline-script characters; largest block 220,576 characters |
| Script loading | 36 external script references: 33 extracted modules, runtime config, Supabase UMD CDN, and `membership.js` |
| Styling | 22 CSS files; no inline `<style>` blocks; CSS-3 split is present |
| DOM/event wiring | 220 static IDs, no duplicate IDs, and no inline HTML event-handler attributes |
| Extracted JavaScript | 33 modules under `modules/`, 277,719 blob bytes |
| Dependency contracts | 33 modules; 17 use injected dependencies and 16 retain legacy ambient/global contracts |
| Implicit globals | Six modules are explicitly recorded in the architecture-safety inventory |
| PWA | `service-worker.js` cache version `v74`; shell assets are precached and runtime config is network-only |
| Runtime config | `deployment-config.js` declares `pages-production`; `modules/runtime-config.js` validates the target, host and public browser key |
| Hosting workflow | Pages artifact workflow exists, but prepares a review-only artifact and does not deploy |
| Hosted backend verification | Real authenticated Supabase E2E remains blocked/not executed |

Counts are snapshot-specific. The inline script and DOM scans are source measurements, not AST-based call-graph analysis. The repository does not expose live Pages source settings, protected Environment values, or Supabase Auth dashboard configuration; those remain owner-side verification items.

## 3. Current runtime and global contracts

### 3.1 Core globals

| Global | Role | Consumers / risk |
|---|---|---|
| `supabaseClient` | Single Supabase JS client configured with the project URL and publishable browser key | Auth, profiles, conversations, messages, groups, channels, storage, notifications, workspace, membership. Critical shared dependency |
| `state` | Shared mutable application state: user/profile, conversations, active conversation, messages, presence, notifications, team and workspace data, media/recording state, request versions | Nearly every feature. Critical shared dependency |
| `$` | `getElementById` shorthand | Nearly all UI code; depends on stable DOM IDs |
| `toast` | Shared transient feedback UI | Membership and feature modules |
| `esc`, `initials`, `time` | Formatting / escaping helpers | Rendering and UI modules |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Browser connection configuration | Client initialization; publishable key only, never service-role credentials |
| Theme / performance globals | Theme preference, media query, performance sample buffer and persistence timer | Theme and diagnostics; currently browser-local |

### 3.2 State domains that should become explicit interfaces

- Identity: `user`, `profile`, `userSettings`, membership state and admin flag.
- Navigation: `sidebarView`, `conversationFilter`, `active`.
- Conversations: `conversations`, `conversationsLoading`, direct-conversation promises and per-conversation preferences.
- Messages: `messages`, `messageIds`, `messageLoadVersion`, reply/edit targets, pins, stars and selections.
- Realtime/presence: channel subscriptions, online users, typing, realtime status and polling lifecycle.
- Media: attachment/upload state and voice recorder/stream/timers/chunks.
- Notifications: list, unread count, filter and subscription.
- Team/admin: team dashboard data, member lists, selection and loading flags.
- Workspace: classifications, labels, rules, private notes, documents and private-reply context.

Do not split the state object mechanically at first. Define ownership and permitted mutations before changing its shape.

## 4. Feature dependency map

Risk scale: **Critical** = shared lifecycle, auth, security-sensitive or realtime; **High** = cross-feature state or complex persistence; **Medium** = mostly bounded UI/data flow; **Low** = isolated presentation/helper code. Risk describes extraction risk, not feature importance.

| Target unit | Current functions / entry points observed | Shared globals / dependencies | Related files / backend | Risk |
|---|---|---|---|---|
| App bootstrap, theme and PWA | `applyAppTheme`, `loadUserSettings`, `saveUserSetting`, `toggleAppTheme`; install prompt and service-worker registration | `state`, `supabaseClient`, `$`, theme globals, browser storage and media-query APIs | `index.html`, `service-worker.js`, `manifest.json`, icons | High |
| Authentication and profile | `setAuthMode`, `authError`, `authProgress`, password-reset helpers, `withAuthTimeout`, `ensureProfile`, `enterApp`, `enterAppInternal`, avatar/profile helpers, `uploadProfileAvatar`, profile modal open/close | `state.user`, `state.profile`, `supabaseClient.auth`, `$`, `toast`, profile lifecycle and membership validation | `index.html`; Supabase Auth, `profiles`, Storage and membership RPCs | Critical |
| Shared UI and formatting | `$`, `esc`, `initials`, `time`, `toast`, avatar rendering, skeleton helpers, modal helpers | DOM IDs, theme tokens, shared state, browser DOM | `index.html`, `membership.css` | Medium |
| User directory data | `normalizeDirectoryDigits`, `normalizeDirectorySearch`, `directoryMembershipDigits`, `formatDirectoryMembershipNumber`, `buildDirectoryQuery`, `loadDirectory` | Injected `state`, `supabaseClient`, DOM accessor, `renderDirectory`, performance and skeleton callbacks | `modules/user-directory-data-controller.js`; `profiles` | High |
, Supabase client, avatar/formatting and direct-message callbacks; directory data controller facade | `modules/user-directory-view-controller.js`, `index.html` compatibility wrappers, `modules/user-directory-data-controller.js`, `modules/conversation-navigation-controller.js`; `profiles`, Supabase Realtime Presence | High |
| Conversation list and direct chats | `isSelfConversation`, `ensureSelfConversation`, `otherMember`, `convName`, `convPreview`, `renderConversations`, `bindConversationSwipe`, `loadConversations`, `findDirectConversation`, `openDirectConversation`, direct-chat preference and archive/clear helpers, `openConversation` | `state.conversations`, `state.active`, `state.user`, `state.chatPrefs`, `supabaseClient`, DOM IDs, message lifecycle | `index.html`; `conversations`, `conversation_members`, `user_settings` / preference data | Critical |
| Message lifecycle and rendering | `renderMessage`, `loadMessages`, `loadOlderMessages`, `sendMessage`, `editMessage`, `deleteMessage`, `messagePreview`, composer reply/edit helpers, read receipts, typing | `state.active`, `state.messages`, `state.messageIds`, `state.replyTarget`, `state.editTarget`, `state.messageLoadVersion`, `supabaseClient`, `toast`, DOM | `index.html`; `chat_messages`, receipts, typing and related RPC/RLS | Critical |
| Realtime and polling | `subscribeConversation`, `subscribeProfileUpdates`, `subscribeNotifications`, `subscribePersonalChatData`, `handleMessageUpdateRealtime`, `handlePinRealtime`, `handleMembershipRealtime`, `startMessagePolling`, `stopMessagePolling`, `pollMessagesFallback` | `state.channel`, `state.profileChannel`, `state.notificationChannel`, `state.typingChannel`, request/version flags, `supabaseClient` | `index.html`; Supabase Realtime channels and Postgres changes | Critical |
| Pins and message actions | `bindMessageGestures` (swipe-to-reply), pin load/toggle/render helpers, message menu actions | Active conversation/message identity, `state.pinnedMessages`, message rendering and realtime handlers | `index.html`; pin tables/RPCs and RLS | High |
| Voice, attachments and media | `formatVoiceDuration`, voice elapsed/timer/UI helpers, cleanup/pause/resume, `sendVoiceRecording`, `encodeVoiceWav`, fallback recorder, `startVoiceRecording`, `stopVoiceRecording`, `cancelVoiceRecording`, `showAttachmentPreview`, `uploadAttachment` | `state.voice*`, `state.attachment`, `state.uploading`, `state.active`, browser MediaRecorder/stream APIs, `supabaseClient.storage` | `index.html`; private Storage buckets and message attachment metadata | Critical |
| Groups and group administration | `loadGroupCandidates`, `renderGroupCandidates`, `renderGroupSelection`, group modal helpers, `groupRole`, `isGroupAdmin`, `ensureGroupModal`, `openGroupManagement`, `closeGroupManagement`, member/role/settings and composer-permission helpers, group menu actions | `state.active`, group members/roles, `state.groupSettings`, `supabaseClient`, message composer and modal DOM | `index.html`; `conversations`, `conversation_members`, group settings and storage | Critical |
| Channels | `renderMyChannels`, `openChannelModal`, `closeChannelModal`, `shareChannelInvite` and channel directory/create/join event handlers | `state.conversations`, `state.sidebarView`, active conversation, `supabaseClient`, group-role and conversation helpers | `index.html`; channel fields, public/private channel RPCs, avatar Storage and RLS | High |
| Notifications | `notificationIcon`, `renderNotificationBadge`, `renderNotifications`, `loadNotifications`, `subscribeNotifications`, `markNotificationRead`, `markAllNotificationsRead`, `openNotification` | `state.notifications`, unread count/filter/channel, `state.active`, `supabaseClient`, `toast` | `index.html`; notifications table, Realtime and RLS | High |
| Team dashboard and admin | `loadTeamDashboard`, `teamDate`, `teamIsActive`, `renderTeamDashboard`, `renderTeamGroups`, `renderTeamGroupOptions`, `loadTeamMembers`, `renderTeamMembers`, `refreshTeamDashboard`, `changeTeamMemberRole`, `removeTeamMember`, `addTeamMember` | `state.isTeamAdmin`, team data/member state, `supabaseClient`, admin RPCs | `index.html`; private admin RPCs and `app_private.team_admins` | Critical |
| Membership administration | IIFE-private `loadMembershipAdmin`, `createInvites`, `downloadInvites`, `renderMembers`, `renderPendingInvites`, `renderGeneratedInvites` | Reads global `state.isTeamAdmin`, `supabaseClient`, `toast`, fixed DOM IDs; internal loading/invite state | `membership.js`, `membership.css`; membership invitation tables and admin RPCs | High |
| Personal settings, custom lists and saved messages | `loadCustomLists`, `renderCustomLists`, `createCustomList`, `manageCustomList`, picker/toggle helpers, `loadStarredMessageIds`, `openStarredMessages`, `toggleMessageStar`, selection/export helpers, conversation preference and mute/tone/favorite helpers | `state.user`, active conversation, custom-list/star/selection/settings maps and sets, `supabaseClient`, DOM | `index.html`; user-scoped lists, stars, conversation settings and related RLS | High |
| Workspace and private reply context | `loadWorkspaceData`, `runWorkspaceClassificationRules`, `renderWorkspaceInboxTabs`, `setConversationCategory`, workspace modal/labels/rules/notes/documents helpers, `replyPrivatelyToGroupMessage`, `loadPrivateReplyContexts`, `renderPrivateReplyQuote` | `state.user`, conversations, workspace maps/arrays, `state.active`, `supabaseClient`, `toast`, DOM and Storage | `index.html`; classifications, labels, rules, private notes, documents, private reply contexts and Storage | High |
| Diagnostics and performance | `diagLog`, `updateDiagnostics`, `recordComposerInteraction`, `persistPerfSamples`, `recordPerf`, `performanceSummary` | Performance APIs, `localStorage`, diagnostics state and DOM | `index.html`; browser-local performance samples | Medium |
| Service worker / offline shell | install, activate, fetch handlers | Cache names/version, registration scope, asset paths | `service-worker.js`, `manifest.json`, icons, `index.html`, `membership.js`, `membership.css` | High |

**Important:** this is a responsibility map, not a claim that every function has been exhaustively assigned or that the call graph is complete. The code still contains shared closures, callbacks and event-driven entry points. Before moving a function, inspect its full body and all direct/indirect callers.

## 5. File-to-file and deployment dependencies

| File / location | Responsibility | Change implications |
|---|---|---|
| `index.html` | App shell, markup, styles, main controller and event binding | Highest blast radius; avoid bulk extraction |
| `membership.js` | Admin membership UI in an IIFE | Currently relies on globals from the main controller; make dependencies explicit before moving |
| `membership.css` | Membership-specific presentation | Can remain separate; preserve load order |
| `service-worker.js` | Offline shell and static asset cache | Every new extracted CSS/JS asset must be added to install precache if offline support requires it; increment cache version when shell assets change |
| `manifest.json`, icon assets | PWA metadata and install icons | Keep URLs and scope valid |
| `supabase/migrations/` | Ordered database change history | Never reorder or replay blindly; reconcile against the live database before any schema work |
| `database/` | Historical/change SQL material | Determine canonical status before treating as executable migrations |
| `README.md` | Setup, Supabase and deployment instructions | Must match the actual hosting configuration |

### Script order contract

The current page loads the Supabase UMD client before the main inline controller and loads `membership.js` after the main controller. That ordering is a functional dependency. If introducing ES modules or a bundler, replace it deliberately and test the complete startup/auth lifecycle; do not simply add `type="module"` to the existing script tags.

### PWA cache contract

The current `service-worker.js` uses cache version `v76`. Its shell precache includes the local HTML dependencies and extracted assets, with `deployment-config.js` deliberately excluded and fetched network-only using `cache: "no-store"`. Navigation falls back to the cached `index.html` and then the application root. Do not cache authenticated API, Realtime, message, upload, or private-document data. The complete current asset and hosting evidence is recorded in `docs/STABILITY_4_1_ENGINEERING_BASELINE_2026-12-03.md`.

## 6. Recommended extraction order

| Phase | Scope | Why this order | Gate before proceeding |
|---|---|---|---|
| 0 | Baseline inventory, test checklist, deployment confirmation | Establish a known-good reference | Record current commit, deployed URL/build and smoke-test results |
| 1 | CSS-3 extraction | Completed on main: monolithic app.css split into ordered responsibility modules; cascade position and PWA precache guarded by tests | Keep the extracted order stable; future CSS changes require regression checks |
| 2 | Small pure utilities and UI primitives | Reduces duplication without changing data flow | Unit/snapshot checks for escaping, formatting and DOM helpers |
| 3 | Supabase client/config and explicit service adapters | Centralizes infrastructure before feature movement | Auth, RPC, Storage, RLS and Realtime smoke tests |
| 4 | Diagnostics, theme/settings and notifications | More bounded than chat lifecycle | Persistence, multi-tab theme sync and notification receipt tests |
| 5 | Membership and workspace | Clear feature domains but sensitive data/admin paths | Owner-only access, invitation lifecycle, private notes/docs and Storage policy tests |
| 6 | Directory, presence, groups and channels | Crosses conversation membership and realtime permissions | Two-account membership, discover/join, private/public visibility and admin-role tests |
| 7 | Messages, pins and media | Highest coupling and lifecycle sensitivity | Full two-account realtime, edit/delete, reply, pins, voice and attachment tests |

Each phase must be a separate reviewable commit or pull request. A phase must preserve observable behavior. No phase may weaken RLS or replace server-side authorization with client checks.

## 7. Required regression and acceptance tests

### 7.1 Authentication and session
- Sign in, sign out, reload with a valid session, expired session and recovery flow.
- Verify unverified/inactive membership cannot enter the app.
- Verify owner/admin-only surfaces remain hidden and server-protected for ordinary members.
- Verify profile edit and avatar selection/save/cancel on desktop and mobile.

### 7.2 Direct chat and two-account Realtime
Use two separately authenticated test accounts, Account A and Account B, in separate browser profiles or devices:
1. A opens or creates a direct conversation with B.
2. A sends a text message; B receives it without manual refresh.
3. B replies; A receives it.
4. Verify sender, timestamps, unread/read receipts and ordering.
5. Test edit, delete/soft-delete, reply, typing and reconnect after network interruption.
6. Confirm users outside the conversation cannot read the messages.

### 7.3 Groups
- Create a group with A and B; verify both see it and receive messages in realtime.
- Verify admin-only send permissions, member role changes, removal, leaving and owner transfer.
- Verify custom group settings, disappearing-message settings, wallpaper/theme and notifications persist after reload.
- Verify non-members cannot read group messages or files.

### 7.4 Channels
- Create a private channel and invite/join B; verify an unrelated account C cannot discover or join it.
- Create a public channel; verify it appears in discovery and B can join through the supported flow.
- Verify public/private state survives reload and unauthorized users cannot read private channel content.
- Upload, display and refresh channel avatar; verify private Storage access and signed URL expiry/refresh.
- Send messages in a channel and test realtime delivery between A and B.
- Test channel visibility changes, membership changes, invite links and leave/rejoin behavior.

### 7.5 Message actions
- Verify swipe-to-reply remains available without long-press or click reaction activation.
- Verify message menu actions (reply, pin, star, edit and delete) remain available across direct chats, groups and channels.

### 7.6 Media and voice
- Upload and open supported image/document attachments; verify signed URL behavior and membership restrictions.
- Record, pause, resume, cancel and send a voice note; test microphone denial and unsupported browser fallback.
- Verify no duplicate upload/message after retry or interrupted network.

### 7.7 PWA, responsive UI and cache
- Install/open the PWA; verify app shell loads online and offline.
- Confirm the service worker does not cache authenticated/private API responses.
- Test current Chrome desktop and mobile viewport, RTL, light/dark themes, dialogs and long conversations.
- After each asset extraction, verify cache versioning and that stale CSS/JS is not served.

### 7.8 Automated checks
- Add a repeatable static/build check appropriate to the chosen toolchain before introducing one.
- Add unit tests for pure helpers and service contract tests.
- Add browser E2E tests with two independent authenticated contexts for the scenarios above.
- Record which checks are automated and which remain manual. A successful static scan is not proof of authenticated Realtime behavior.

## 8. Security and data-integrity constraints

- Keep the browser key publishable/anon only. Never commit service-role keys, access tokens, invite codes, or secrets.
- RLS and server-side RPC authorization remain the security boundary.
- Do not change Supabase schema, policies, buckets, functions or production data as part of frontend extraction without a separate explicit approval.
- Treat membership numbers and invitation flows as privileged data.
- Preserve private notes/documents and conversation membership boundaries.
- Do not include message contents, personal identifiers or secrets in diagnostics.
- Review SQL in `supabase/migrations/` and `database/` before any database deployment; establish one canonical migration source.

## 9. Known uncertainties / work required before code extraction

1. The current main inline application script remains approximately 220,576 characters; size reduction must be incremental and guarded by behavior tests.
2. Six extracted modules retain documented implicit-global dependencies; see `docs/architecture-safety-module-inventory.json`.
3. The module contract registry covers all 33 extracted JavaScript modules, but it is a classic-script ordering/dependency contract rather than a complete AST call graph.
4. The repository identifies GitHub Pages as the production target and includes a review-only artifact workflow. The live Pages source mode, protected Environment configuration, and currently published commit require owner-side verification.
5. Supabase Auth Site URL and Redirect URLs are dashboard settings and cannot be verified from Git files alone.
6. Hosted authenticated Supabase E2E remains blocked/not executed until a separate isolated non-production backend and reviewed full-app runner are available.
7. Reconcile `supabase/migrations/` with `database/` and the live schema before any database-related work; this frontend baseline does not authorize SQL or schema changes.
8. Produce an AST-backed dependency/call graph before changing ownership of shared mutable state.
9. The complete current measurements and release-evidence boundaries are maintained in `docs/STABILITY_4_1_ENGINEERING_BASELINE_2026-12-03.md`.

## 10. Definition of done for each extraction phase

A phase is complete only when:
- the extracted module has a single documented responsibility and explicit dependencies;
- no accidental globals or duplicate Supabase clients are introduced;
- existing behavior and security boundaries are preserved;
- relevant tests pass, including two-account Realtime where applicable;
- PWA asset caching is updated when needed;
- preview deployment is checked;
- the diff is reviewed and approved before merge.

---
This document is an engineering plan and inventory. It does not itself authorize database changes, production deployment, merging, or broad refactoring.


## 8. Removed conversation feature

- Emoji message reactions have been removed from the client runtime, message rendering, composer/menu entry points, gesture handlers, CSS, and Realtime subscriptions.
- Historical SQL migration files that originally created or constrained `public.message_reactions` are intentionally retained as immutable migration history. The existing database table and historical rows are left untouched; no production schema change or data deletion is performed by this UI removal.


## 11. Current post-CSS-3 module inventory and architecture baseline

The CSS-3 split is complete on the reviewed `main` snapshot. The exact 10-file extraction order is enforced in `index.html` and covered by the CSS source-contract test. The full current measurements, largest modules, and module contract counts are recorded in [STABILITY-4.1 Engineering Baseline](STABILITY_4_1_ENGINEERING_BASELINE_2026-12-03.md).

The earlier phase tables in this document are historical planning records. For current source state, use Section 2 and the STABILITY-4.1 baseline rather than treating the original pre-extraction counts or CSS phases as current.

### Current extraction priorities

1. Reduce ambient dependencies in the six explicitly inventoried modules only after their ownership/callback contracts are documented.
2. Keep `backup-restore.js` as a separately reviewed security/data-integrity unit; do not combine it with general extraction.
3. Keep authentication, conversation switching, message lifecycle, Realtime and media extraction at the end of the sequence.
4. Build an AST-backed call/dependency graph before changing shared mutable state ownership.
5. Preserve classic-script order until a dedicated migration plan and startup regression gate are approved.


## 12. Wave — User Directory Presentation & Presence

- Extracted directory card rendering and Supabase Realtime Presence lifecycle into `modules/user-directory-view-controller.js`.
- Kept query construction, normalization, pagination, stale-request fencing and query performance measurement in `modules/user-directory-data-controller.js`.
- Kept `index.html` compatibility facades for `renderDirectory()`, `startPresence()` and `stopPresence()`; the existing navigation controller continues to use the facade without owning directory UI.
- Presence callbacks verify both channel identity and authenticated user identity before mutating online state. Sign-out delegates channel cleanup to the extracted controller.
- Registered the module in the classic-script dependency contract, safety inventory, HTML load order and service-worker shell cache. Cache version advances to `v76`.
- Added isolated tests for rendering, verified membership display, direct-message delegation, Presence subscription/track/sync/error/cleanup and stale-callback fencing.
- No Supabase schema, RLS, Storage, production data, deployment settings or existing pull requests were changed.


## 12. Wave — User Directory Presentation & Presence

- Extracted directory card rendering and Supabase Realtime Presence lifecycle into `modules/user-directory-view-controller.js`.
- Kept query construction, normalization, pagination, stale-request fencing and query performance measurement in `modules/user-directory-data-controller.js`.
- Kept `index.html` compatibility facades for `renderDirectory()`, `startPresence()` and `stopPresence()`; the existing navigation controller continues to use the facade without owning directory UI.
- Presence callbacks verify both channel identity and authenticated user identity before mutating online state. Sign-out delegates channel cleanup to the extracted controller.
- Registered the module in the classic-script dependency contract, safety inventory, HTML load order and service-worker shell cache. Cache version advances to `v76`.
- Added isolated tests for rendering, verified membership display, direct-message delegation, Presence subscription/track/sync/error/cleanup and stale-callback fencing.
- Post-wave snapshot: `index.html` 2539 lines / 254098 Unicode characters / 269831 bytes; main inline controller 216457 characters; 34 extracted modules (291580 bytes); 18 injected dependency contracts; Service Worker `v76`.
- No Supabase schema, RLS, Storage, production data, deployment settings or existing pull requests were changed.
