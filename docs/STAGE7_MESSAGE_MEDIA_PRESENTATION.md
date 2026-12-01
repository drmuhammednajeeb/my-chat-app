# Stage 7 — Message Media Presentation

## Scope

Extract presentation-only DOM construction for signed image, video, and generic file attachments into `modules/message-media-presentation.js`.

## Ownership boundary

The module receives an already-authorized signed URL and injected `document`. It owns only DOM presentation: lazy image nodes and lightbox callback, video controls/preload/inline playback/accessibility, and safe generic-file anchors.

The existing renderer retains Supabase Storage access, signed URL generation/expiry, authorization, request freshness fences, errors, audio-player construction and refresh, and all message lifecycle, content, replies, metadata, actions, reactions, pins, gestures, and timeline behavior.

## Architecture and PWA

- Classic-script factory with injected document and frozen public facade.
- Lazy compatibility facade in the existing application layer.
- Registered in dependency contracts at load order 24 and architecture safety inventory.
- Added to the service-worker shell precache; cache version advances v59 to v60.

## Validation

Focused tests cover image/lightbox, video attributes, generic-file link safety, audio exclusion, invalid inputs, factory dependency validation, script registration, compatibility delegation, dependency contract, inventory, precache, and cache version.

## Non-goals

No Storage policy, signed URL lifetime, upload flow, audio player, database schema, authorization, production configuration, or deployment changes.
