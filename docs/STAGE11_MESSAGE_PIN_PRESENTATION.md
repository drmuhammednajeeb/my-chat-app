# Stage 11 — Message Pin Presentation

## Scope

Extract the pinned-message banner and per-message pin marker DOM presentation from `index.html` into `modules/message-pin-presentation.js`.

## Ownership boundary

The module receives the existing application state, document, DOM lookup, message preview, jump-to-message, and pin-toggle callbacks. It only renders the pinned banner and message marker.

The application retains pin loading, database insert/delete operations, realtime pin updates, permission decisions enforced by backend policies, and the underlying pinned-message state.

## Compatibility

- Preserve the newest visible pin selection and the `cleared_before` history boundary.
- Preserve Arabic preview/marker text and existing DOM IDs/classes.
- Preserve unpin visibility for the pin owner, conversation owner/admin, and team admin.
- Preserve jump and unpin click callbacks.
- Preserve marker replacement and exclusion of deleted/unpinned messages.

## Architecture and PWA

- Register an injected classic-script factory with explicit dependencies.
- Keep compatibility facades in `index.html`.
- Register load order 28 and add the module to the architecture safety inventory.
- Add the module to Service Worker shell precache and advance cache version v63 to v64.

## Validation

Focused tests cover cutoff filtering, newest-pin selection, permission-based control visibility, jump/unpin callbacks, idempotent message markers, deleted-message exclusion, module contracts, inventory, and precache.

## Non-goals

No pin persistence, realtime subscription, database schema, RLS, authorization, message lifecycle, CSS redesign, or deployment changes.
