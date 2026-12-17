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

A second race closure records hard-delete IDs per conversation before local removal. A third closure makes older-history rollback filter its pre-request transcript against the same conversation's hard-delete tombstones before restoring it, preventing a failed render batch from reviving a row deleted while pagination was in flight. Poll reconciliation checks these tombstones before processing fetched rows and prunes the poll's local working set immediately before each timeline commit, so a DELETE event arriving during an in-flight fetch or render cannot be undone by that poll response. The tombstone map is cleared during session identity reset. The focused regression test covers stale snapshots, conversation scoping, and preservation of unrelated rows.

## Remaining audit gaps — do not infer coverage

- Hard-delete/edit/rollback ordering while an older-history render batch is in progress.
- A full reader/writer inventory including aliases, destructuring, Map/Set mutations, and DOM side effects.
- Reply-parent cache ownership and invalidation when a parent is edited, hidden, or hard-deleted.
- A complete AST-derived ownership matrix across all application entry points.

This is a bounded source audit and one targeted race fix, not a claim that timeline state is fully encapsulated or that all message races are closed.
