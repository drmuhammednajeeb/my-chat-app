# Message Timeline State Contract

- Repository: `drmuhammednajeeb/my-chat-app`
- Audit base: PR #336, commit `5e876bd45957af588f03f276ce8546e248f93355`
- Status: targeted semantic audit; transitional shared-state ownership remains.
- Scope: active-conversation timeline rows, message indexes, reply-parent cache, paging, rendering ownership, and async request fencing.

## Contract

1. **Conversation scope:** every timeline commit must be scoped to the captured `conversationId`; rows from another conversation must never enter the active collection.
2. **Request freshness:** asynchronous work must re-check its request generation and active conversation after every awaited boundary and immediately before model/DOM commits.
3. **Ordering and identity:** rows are unique by message ID and ordered by `created_at`, then stable message ID.
4. **Revision precedence:** an older server snapshot must not overwrite a newer Realtime edit or soft-delete revision.
5. **Mutation boundary:** collection writes should pass through `MessageTimelineStore` (`replace`, `merge`, `upsert`, `remove`, `restore`, `clear`). The store is a mutation facade over `state.messages`, not yet private storage.
6. **Auxiliary indexes:** `messageIds`, `replyMessages`, `loadedHistoryIds`, paging flags, and DOM nodes must be reconciled/rolled back only by the request that owns the relevant conversation and render generation.
7. **Session reset:** sign-out/account replacement invalidates message-load generations and clears timeline/index state; stale continuations must not restore prior-account data.
8. **No premature extraction:** do not move `state.messages` into private module storage until all readers/writers, rollback paths, and realtime reconciliation are mapped and covered.

## Targeted writer and lifecycle map

| Path | Responsibility and observed writes | Fence / caveat |
|---|---|---|
| `modules/message-timeline-store.js` | Central collection mutators; backing array remains `state.messages`. | No independent request generation; callers own freshness checks. |
| `modules/message-loader.js` | Initial fetch, merge, timeline replace/restore, message ID and reply-cache reconciliation, render rollback. | Uses `messageLoadVersion` plus active conversation; serialized load promise. |
| `modules/older-message-loader.js` | Older-page merge, loaded-history IDs, reply parents, paging/render flags, DOM insertion and rollback. | Uses captured load version + conversation ID; stale page regression is covered by PR #336. |
| `index.html` / `index.template.html` — Realtime handlers | Message update uses store upsert; hard delete uses store remove and clears related indexes/DOM. | Handler checks active conversation; revision comparison protects edits/tombstones from older revisions. |
| `index.html` / `index.template.html` — fallback polling | Reconciles fetched rows and updates via the store. | Poll generation, active conversation, and message-load version are checked across awaits. Hard-delete tombstones now fence stale in-flight poll snapshots; tombstones are cleared on account/session reset. |
| `index.html` / `index.template.html` — `jumpToMessage` | Rebuilds a bounded chronological window, resets reply-parent cache, re-renders rows. | Now preserves late inserts and newer revisions for IDs present in the fetched window; covered by a focused regression test. |
| `index.html` / `index.template.html` — `sendMessage` | Persists sends/edits, then upserts the saved row and renders or reloads. | Send generation, auth lifecycle, user identity, conversation ID, and open generation fence async completion. |
| `modules/session-identity-controller.js` | Coordinates account reset; invalidates message load and clears timeline, indexes, reply cache, paging/history state. | Reset coordinator, not exclusive owner of every shared field. |
| `modules/conversation-lifecycle-controller.js` | Invalidates message-load generation on close/reset and advances open generation on open. | Lifecycle generation is distinct from message-load generation. |

## Verified race closure in this change

Before this change, `jumpToMessage` retained Realtime inserts absent from the initial ID snapshot, but fetched rows replaced current rows with the same ID even when the current row carried a newer `updated_at`, `edited_at`, or `deleted_at` revision. The bounded-window reconciler now applies the same revision-time precedence used by the message loader and retains only:
- rows fetched for the requested window;
- rows inserted into the active conversation after the request began; and
- newer current revisions for IDs present in the fetched window.

Rows that were already loaded but lie outside the requested window are intentionally not carried into the rebuilt window.

A second race closure records hard-delete IDs per conversation before local removal. A third closure makes older-history rollback filter its pre-request transcript against the same conversation's hard-delete tombstones before restoring it, preventing a failed render batch from reviving a row deleted while pagination was in flight. Poll reconciliation checks these tombstones before processing fetched rows and prunes the poll's local working set immediately before each timeline commit, so a DELETE event arriving during an in-flight fetch or render cannot be undone by that poll response. The tombstone map is cleared during session identity reset. Retention is now bounded to the active conversation: opening a different conversation advances `conversationOpenVersion` before pruning every inactive conversation's set, while retaining the destination's existing set. Home reset and successful close clear the map. This is safe because pending open/load work from the previous conversation is invalidated before eviction, and hard deletes are already committed server-side; a later fresh open reads canonical server state. The focused regression tests cover stale snapshots, conversation scoping, destination-set preservation, navigation eviction, and Home/close cleanup.

## Reply-parent cache ownership and invalidation

`state.replyMessages` is a conversation-scoped compatibility cache keyed by parent message ID; it is not an independent source of truth. Current writers:
- `modules/message-loader.js`: replaces the cache from the active load's reply-parent query.
- `modules/older-message-loader.js`: adds parent rows returned for an older page.
- `index.html` / `index.template.html` — `jumpToMessage`: resets and repopulates the cache for a rebuilt window.
- `index.html` / `index.template.html` — `loadMessagePins`: hydrates missing pinned-message parents.
- `modules/message-render-preparation.js`: fetches a missing reply parent and caches it after conversation and tombstone checks.
- Realtime UPDATE refreshes an existing cached parent; hard DELETE removes its key.
- Session identity reset clears the entire cache.

Readers include `message-render-preparation.js` (message quote rendering) and `message-pin-presentation.js` (pinned banner lookup). The cache must reject parents outside the captured conversation and IDs in that conversation's hard-delete tombstone set. An edit refreshes a cached parent only if already present; a hard delete invalidates its key. This is a transitional compatibility cache, not an exclusive owner. The private-reply context map is separate state with its own hydration/invalidation contract.

## Additional race closures in this follow-up

- Older-page responses are filtered against conversation-scoped hard-delete tombstones after the page fetch, after asynchronous metadata fetches, and after each asynchronous render. Tombstoned rows are removed from timeline, ID/history indexes, reply-parent cache, and DOM before page commit.
- The initial message loader filters hard-deleted rows and reply parents before commit and rechecks tombstones after render awaits.
- `jumpToMessage` rejects a deleted target, filters fetched/current rows against tombstones, and rechecks after reply-parent and metadata awaits and during rendering.
- Realtime hard-delete records a tombstone only after confirming the row does not belong to another conversation.
- Realtime edits refresh an existing reply-parent cache entry; hard deletes invalidate that cache entry.
- `modules/message-render-preparation.js` rejects tombstoned parents from memory and after asynchronous lookup, and evicts a stale cached parent.
- `loadMessagePins` rejects tombstoned pinned rows and parents after both asynchronous fetches; pin Realtime and mutation completions are also fenced.
- `message-pin-presentation.js` refuses to resolve tombstoned cache entries.
- Late edit/send persistence completions and Realtime UPDATE events cannot upsert a hard-deleted message; composer references to a deleted reply/edit/private-reply source are cleared without discarding the user's unsent draft.

## Timeline reader/writer matrix — targeted source inventory

| State / index | Writers and mutation paths | Readers / consumers | Current protection and remaining caveat |
|---|---|---|---|
| `state.messages` | `MessageTimelineStore`; `message-loader`; `older-message-loader`; Realtime UPDATE/DELETE; fallback polling; `jumpToMessage`; `sendMessage` post-persistence reconciliation. | render preparation, diagnostics snapshot, message status refresh, pin lookup, reply actions, selection/bulk actions, delete/edit actions, search/jump and conversation previews. | Most collection writes pass through the store; it remains a facade over shared Core state. Every asynchronous caller must apply conversation/generation/tombstone fences. |
| `state.messageIds` / `renderingMessageIds` | render success/failure; initial/older load; jump rebuild; polling; Realtime update/delete; rollback; session reset. | render de-duplication, diagnostics snapshot, pagination, send completion, DOM selection and receipt paths. | Must remain synchronized with actual DOM rows; render rollback now filters hard-deleted IDs from its snapshot. |
| `state.replyMessages` | initial loader; older-page reply-parent fetch; `jumpToMessage`; `loadMessagePins`; `message-render-preparation`; Realtime UPDATE; hard DELETE; session reset. | `message-render-preparation` and `message-pin-presentation`. | Cache is parent-ID keyed and non-authoritative; all asynchronous hydration paths reject tombstones, hard-delete invalidates keys, edit refreshes existing entries. |
| `state.loadedHistoryIds` | older-page load and `rollbackCancelledOlderHistory`; conversation-open reset. | initial loader reconciliation, older-page deduplication and paging. | Tombstoned rows are removed during older-page reconciliation; cancellation/rollback ownership remains generation-scoped. |
| `state.messageHardDeletedIds` | Realtime hard-delete handler; conversation lifecycle controller prunes inactive conversation entries. | poll reconciliation, initial loader, older-page loader, jump rebuild, render preparation, pin hydration, send/edit completion and Realtime UPDATE. | Active-conversation-only session-local tombstone fence. Previous conversation sets are evicted after the open generation advances; Home reset, successful close and account reset clear all entries. |
| `state.hasMoreMessages` / older-loading flags | initial loader, older-page loader, conversation open/clear, session reset. | scroll/pagination trigger and loading UI. | Owned by the current older-page request; rollback restores original pagination state only while its request owns the render. |

## Edit/delete rollback boundary

Message editing is persisted through `edit_message_secure` and is not optimistically written into the timeline. The returned row is reconciled only after the request/session fence. A hard-delete tombstone now blocks both a late Realtime UPDATE and a late persistence completion from re-inserting the row. Initial-load render rollback also filters its model snapshot, DOM snapshot, ID set, and reply-parent cache against tombstones before restoration.

## Lexical module sweep — 2026-12-18

All 57 extracted JavaScript modules were scanned for direct references to the timeline collection and its auxiliary indexes (`messages`, `messageIds`, `renderingMessageIds`, `replyMessages`, `loadedHistoryIds`, paging flags, hard-delete tombstones, and composer reply/edit references). Direct references were confined to the owners/readers named in this contract, plus `conversation-composer-view.js` for composer context and `diagnostics-controller.js` for a read-only diagnostics snapshot. This sweep does not detect indirect access through injected aliases, destructuring, computed property access, or closures; it is not an AST-complete proof.

## Remaining audit gaps — do not infer coverage

- A complete AST-derived reader/writer matrix across every application entry point, including aliases, destructuring, Map/Set mutations, and DOM side effects.
- Full reply-parent cache invalidation semantics for hide-for-me, clear-before, and parent visibility changes.
- Race tests for a hard delete interleaving with edit persistence/rollback and private reply-context hydration.
- Lifecycle-based tombstone-map retention/eviction while a user remains signed in across many conversations.
- A complete AST-derived ownership matrix across all application entry points.

This remains a targeted semantic audit and race-hardening change, not proof that timeline state is fully encapsulated or that all message races are closed.



## Render-index ownership update — 2026-12-18

The rendered-message membership index is now owned by `MessageRenderIndex`, not `state.messageIds`. It is intentionally distinct from the timeline row store and from `state.renderingMessageIds`, which continues to represent in-flight rendering work. Session reset and conversation-scoped loaders receive the owner explicitly. The compatibility facade no longer exposes a mutable Set on the shared application state.


## Jump-to-message ownership

`BizmindMessageLoader.jumpToMessage()` now owns the asynchronous history-window rebuild used when a requested message is not already rendered. Core supplies the active state, repository client, timeline store, renderer, metadata loaders, and visibility/tombstone predicates through an explicit dependency object. The loader rejects unknown hidden-message readiness, rechecks the current account and conversation after asynchronous boundaries, and excludes hidden or hard-deleted rows while reconciling realtime inserts into the requested window. The HTML entry points retain only a compatibility facade; the implementation is in `modules/message-loader.js`.

The loader's browser-independent tests cover fail-closed readiness, the already-rendered fast path, and reconciliation of realtime, hidden, and hard-deleted rows. This is a bounded extraction; it does not complete the full AST-derived reader/writer/lifecycle audit.
