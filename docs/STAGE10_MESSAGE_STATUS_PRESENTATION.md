# Stage 10 — Message Status Presentation

## Scope

Extract the outgoing-message delivery and read indicator DOM presentation from `index.html` into `modules/message-status-presentation.js`.

## Ownership boundary

The module receives a message, its bubble element, the current user ID, and the active conversation member snapshot. It derives the display counts and builds the status indicator only.

The application retains receipt writes, receipt queueing, monotonic timestamp merging, realtime membership updates, active-conversation state, and all Supabase access. The module has no persistence, authorization, or database dependencies.

## Compatibility

- Preserve single-recipient sent, delivered, and read indicators.
- Preserve group delivery and read counts and their existing Arabic labels.
- Preserve the rule that only the current user's non-deleted messages display outgoing status.
- Preserve placement inside `.message-content` when present, otherwise inside the bubble.
- Make rendering idempotent by replacing any existing status indicator.

## Architecture and PWA

- Register the module as an injected classic-script factory with only a document dependency.
- Add a lazy application facade and keep receipt data ownership in `index.html`.
- Register load order 27 and add the module to the architecture safety inventory.
- Add the module to the Service Worker shell precache and advance cache version v62 to v63.

## Validation

Focused tests cover direct and group status states, read/delivery counts, self/deleted message exclusion, idempotent rendering, module ownership boundaries, dependency registration, and Service Worker precaching.

## Non-goals

No receipt mutation or timing changes, database schema changes, RLS policy changes, Supabase subscription changes, CSS redesign, message action changes, or deployment configuration changes.
