# HTML Extraction Contract — Profile Modal Wave

## Scope

This wave establishes the first file boundary for static HTML without changing the browser runtime. The profile dialog markup is the first isolated fragment because it is a single, identifiable dialog root with stable DOM IDs and ARIA dialog semantics.

## Source of truth

- `index.template.html` is the HTML composition source.
- `partials/profile-modal.html` owns the profile dialog markup.
- `partials/notifications-panel.html` owns the notification-center panel markup.
- `partials/user-directory-panel.html` owns directory filter and result fragments; named fragments preserve their original document positions.
- `partials/team-dashboard.html` owns the team-management dashboard section and its existing nested panels.
- `partials/diagnostics-panel.html` owns the hidden runtime diagnostics `<aside>` and its existing test-focus control/output nodes.
- `partials/status-page.html` owns the hidden `#statusPage` workspace section; its navigation and status lifecycle remain in their existing controllers.
- `partials/pinned-banner.html` owns the hidden `#pinnedBanner` notice and its jump/unpin controls; `modules/message-pin-presentation.js` remains the sole owner of its rendering and action bindings.
- `scripts/assemble-html.mjs` performs deterministic, dependency-free composition.
- `index.html` remains the checked-in, fully assembled static entry point consumed by the existing GitHub Pages path.

Run:

```sh
node scripts/assemble-html.mjs
node --test tests/html-partials.test.mjs
```

The assembler replaces exactly one explicit marker per partial and writes the assembled output to `index.html`. The test requires generated output to match the checked-in entry point exactly. This keeps the browser-facing document stable and prevents an unassembled source template from becoming the deployed entry point.

## Runtime invariants

- No runtime fetch, XHR, iframe, custom-element registration, or asynchronous fragment insertion is introduced.
- Each extracted root remains at the same document position, with its original root tag and stable DOM IDs.
- The notification panel retains its existing non-modal dialog semantics (`aria-modal="false"`) and controller bindings.
- Directory fragments preserve their original positions and stable IDs (`directoryFilters`, `directorySearchInput`, `directoryHelp`, `directorySummary`, `directoryList`, `loadMoreUsers`); shared search, section-header, back, browse, and refresh controls remain in the template.
- Directory data/view controllers, search normalization, Supabase query contract, presence subscription, and direct-message action remain unchanged.
- The profile dialog root ID, child IDs, roles, labels, and attributes are preserved.
- Existing inline controller code and event wiring remain unchanged.
- The team dashboard keeps its existing visibility, nested sections, stable IDs, labels, and location inside `#chat`; no controller, permission check, backend call, or database object is moved.
- The diagnostics panel keeps its `hidden` default, `aria-live` behavior, stable IDs (`diagnosticsPanel`, `testComposerFocus`, `diagnosticsOutput`), and position after the pinned-message banner. `modules/diagnostics-controller.js` remains the sole owner of its open/close, focus-test, output, and diagnostic event behavior; `debugBtn` remains in the chat header and outside the partial.
- Wave 8 keeps the status workspace root at its original position before `#chat` header, with `hidden`, `aria-hidden="true"`, `aria-busy="false"`, its nested section semantics, and stable IDs (`statusPage`, `statusPagePublish`, `statusPageBack`, `statusOwnHeading`, `statusOwnCard`, `statusFeedHeading`, `statusFeed`, `statusPageMessage`). `modules/status-workspace.js` retains publishing, loading, Realtime, viewer, and storage behavior; `modules/conversation-navigation-controller.js` retains tab switching and return navigation. No status lifecycle or database contract is moved.
- Wave 9 keeps the pinned banner at its original position between the chat-search panel and diagnostics panel, with its initial `hidden` state, polite live-region behavior, and stable IDs (`pinnedBanner`, `pinnedJump`, `pinnedText`, `pinnedUnpin`). `modules/message-pin-presentation.js` remains responsible for selecting the latest visible pin, permission-aware unpin visibility, jump/unpin handlers, and message-level pin marks. No pin persistence, authorization, Realtime, or message mutation logic is moved.
- Service Worker cache version advances from v79 to v80 so clients refresh the regenerated application shell.
- `index.html` remains a complete standalone document; the build does not depend on GitHub Pages supporting HTML includes.

## Artifact boundary

The `partials/` directory and `index.template.html` are build-time source files only. The Pages artifact builder excludes them; only the assembled `index.html` is shipped. The generated entry point is checked in so the current static hosting configuration remains compatible.

## Next candidates

The notification panel is extracted as one bounded section because `modules/notifications-controller.js` owns its behavior and binds to its stable IDs. The directory partial uses named fragments because filters and results are separated by shared workspace controls and the conversation list; each is reinserted at its original DOM position. Wave 6 extracts the bounded `#teamDashboard` section while leaving its controller behavior and authorization flow untouched. Wave 7 extracts the diagnostics `<aside>` as a single-root partial; its controller, header trigger, CSS, and event listeners remain in place. Wave 8 extracts the standalone status workspace `<section>` while preserving its original position and all navigation, rendering, Realtime, publishing, and storage ownership. Wave 9 extracts only the pinned-message banner as a bounded presentation partial; the conversation header, message timeline, typing indicator, and composer remain in the template. The lightbox and dynamically-created dialogs remain untouched. Shared sidebar controls are not extracted. The lightbox and dynamically-created dialogs remain untouched. Each future partial must have a bounded root, documented DOM/event ownership, a deterministic assembly test, and evidence that moving it does not alter runtime ordering or DOM identity. Authentication, conversation, message, and realtime markup are not eligible for mechanical extraction until their lifecycle contracts are mapped.
