# Stage 9 — Message Gesture Presentation

## Scope

Extract only the pointer-gesture presentation layer for message bubbles from `index.html` into `modules/message-gesture-presentation.js`.

## Ownership boundary

The module owns pointer event wiring, swipe tracking and visual translation, long-press timing, and delegation to the existing message-menu trigger. It receives the message row, message record, and an application callback for reply.

The application retains reply/edit/delete/pin/star operations, eligibility checks, authorization, message state, and menu actions. The module has no Supabase, persistence, or permission dependencies.

## Compatibility

- Preserve the existing 520 ms long-press threshold.
- Preserve 12 px movement cancellation, 58 px swipe threshold, 1.25 horizontal-to-vertical ratio, and 78 px visual translation cap.
- Preserve RTL/LTR reply direction.
- Ignore interactive descendants, reply quotes, and message menu wrappers.
- Provide explicit listener disposal for safe future lifecycle management.

## Architecture and PWA

- Register the module as an injected classic-script factory with only a window dependency.
- Keep the application compatibility facade responsible for passing `beginReply`.
- Register load order 26 and add the module to architecture safety inventory.
- Add it to the Service Worker shell precache and advance cache version v61 to v62.

## Validation

Focused tests cover registration, RTL/LTR swipe direction, thresholds, long-press menu delegation, interactive target exclusion, pointer cancellation, cleanup, and ownership boundaries.

## Non-goals

No message action implementation, authorization rule, message persistence, database schema, RLS policy, Supabase subscription, CSS redesign, or deployment configuration change.
