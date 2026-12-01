# Stage 4 — Message Timeline Rendering

## Scope

Extract the DOM reconciliation responsibility for the visible message timeline from the inline application script into `modules/message-timeline-renderer.js`.

The module owns only:
- Chronological ordering of direct `.message` children by `data-created-at`, with message ID as a deterministic tie-break.
- One day divider per consecutive day group, reusing the first existing divider for that day.
- Preservation of non-message, non-divider timeline nodes.
- Avoiding DOM replacement when the timeline is already in the desired order.

## Explicit non-goals

The module does not fetch messages, own message state, apply authorization or visibility rules, render message bodies or bubbles, handle realtime events, load reactions, or manage scroll position. Those remain with the existing loader and application renderer.

## Integration

The classic-script module is loaded before the inline application script and receives `document` through its factory. The inline `reconcileMessageTimeline(area)` function remains as a compatibility facade for existing call sites.

The module is included in the service-worker shell precache. The shell cache version is advanced so clients do not retain a stale module graph.

## Regression coverage

- Chronological ordering and deterministic tie-break.
- Day grouping and divider reuse/deduplication.
- Preservation of fixed timeline nodes.
- Idempotent no-op when the DOM is already correct.
- Empty timeline and missing-area behavior.
- Dependency injection and frozen facade.
- Existing message lifecycle, module-order, architecture, and service-worker contracts.
