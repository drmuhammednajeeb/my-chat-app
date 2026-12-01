# Stage 5 — Message Bubble Structure

## Scope

Extract only the structural DOM factory for a message row and its bubble into `modules/message-bubble-structure.js`.

The module owns:
- Creating `article.message` and the `.bubble` element.
- The row's `mine` class and `data-day`, `data-message-id`, and `data-created-at` metadata.
- The deleted-bubble class.
- An incoming sender label for group/channel messages.
- Returning a frozen, narrow pair of DOM references (`row`, `bubble`).

## Non-goals

No content, sticker, attachment, reply quote, meta/status, context menu, reactions, pin mark, selection, gesture, fetching, state, authorization, scroll, or CSS rendering is extracted in this stage.

## Integration

The inline `renderMessageInternal()` retains the existing facade and lifecycle. It computes the day and sender and calls the structural factory, then continues rendering content and decorations in place. The classic script is loaded before the inline application script. The module is precached and the service-worker shell cache version advances.

## Regression checks

- Row metadata and mine class.
- Sender label only for incoming group/channel messages.
- Deleted bubble class.
- Injected document and immutable narrow API.
- Existing message rendering, timeline, reactions, selection, pinning, and context-menu tests.
