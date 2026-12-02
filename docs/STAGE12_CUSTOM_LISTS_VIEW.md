# Stage 12 — Custom Conversation Lists View

## Scope
Extract the DOM presentation for the custom conversation-list sidebar chips and the active-conversation list picker from `index.html` into `modules/custom-lists-view.js`.

## Ownership boundary
- The view module owns only DOM construction, visibility, selected-state presentation, and callback delegation.
- The application retains list loading, creation, rename/delete persistence, conversation membership upsert/delete, state ownership, and Supabase access.
- The existing `renderCustomLists()` and `openCustomListPicker()` entry points remain compatibility facades.

## Compatibility
- Preserve All and Favorites filters, custom list selection, manage-list callback, sidebar visibility rules, Arabic labels, and existing CSS classes.
- Preserve current-conversation membership checkboxes and callback behavior.
- Preserve empty-state guidance and create-list actions.

## Architecture and PWA
- Register the injected classic-script module at load order 29.
- Add the module to the architecture safety inventory and Service Worker shell precache.
- Advance the shell cache from v64 to v65.
- Add focused tests for view behavior, callback delegation, module registration, and persistence ownership.

## Non-goals
No Supabase query, schema, RLS, RPC, authorization, list persistence, CSS redesign, or production deployment changes.
