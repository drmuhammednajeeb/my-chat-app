# Stage 6 — Message Text & Sticker Rendering

## Scope

Extract the safe DOM rendering and sticker-token codec for message text into `modules/message-text-sticker-renderer.js`.

The module owns:
- The immutable catalog of supported chat stickers.
- Encoding and strict decoding of the existing `[[bizmind-sticker:...]]` token format.
- Rendering ordinary message text through `textContent` (never HTML parsing).
- Rendering supported stickers as accessible `.message-sticker` nodes.
- A consistent sticker preview label for conversation/message previews.

## Preserved behavior

- Existing sticker catalog and token format remain unchanged.
- Unknown, malformed, prefixed, or unsupported sticker tokens remain ordinary text.
- Ordinary message content is assigned through `textContent`, preventing HTML interpretation.
- Sticker nodes retain `role="img"` and the Arabic accessible label.
- Empty content produces no content node.
- Existing message metadata, delivery status, reply quotes, attachment rendering, reactions, menus, pinning, selection, gestures, lifecycle, and scrolling remain owned by their existing code.

## Architecture

- Classic-script module with injected `document`; no imports/exports or ambient application state.
- Frozen module facade and immutable sticker catalog.
- Loaded after `message-bubble-structure.js` and before the inline application.
- Registered in the module dependency contract and architecture inventory.
- Added to the service-worker shell precache; cache namespace advances from v58 to v59.

## Validation

- Unit coverage for API immutability, supported token encoding/decoding, invalid token fallback, safe text rendering, accessible sticker rendering, previews, empty content, and required injected dependencies.
- Integration coverage for script ordering, single inclusion, renderer delegation, and service-worker precache/version.
- Existing message bubble, message lifecycle, timeline, reactions, architecture, dependency-contract, and PWA regression suites remain required.

## Non-goals

No schema, database, authorization, message transport, upload, attachment, reaction, message menu, gesture, or production configuration changes.
