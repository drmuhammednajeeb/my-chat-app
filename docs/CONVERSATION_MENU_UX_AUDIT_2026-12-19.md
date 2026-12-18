# Conversation Menu Audit & UX Refactoring
**Execution date:** 2026-12-19
**Base:** main @ 2c25860d54b05ec9266f3ea531ac07bce522d318
**Branch:** ux/conversation-menu-audit-20261219

## Scope
- Reorganize the existing conversation header menu into labeled groups.
- Preserve existing button IDs, event handlers, persistence, authorization checks, and Supabase behavior.
- Remove duplicate menu entry points for group theme and disappearing-message controls because both already open the group management panel where those settings live.
- Clarify the difference between closing a conversation and clearing its history locally.
- Keep group-only actions conditional and avoid destructive data changes.

## Functional inventory from source review
- Pin: existing direct shortcut control; organization controller also supports user-scoped pin persistence.
- Favorite: user-scoped `user_conversation_settings.is_favorite`.
- Starred messages: reads `user_message_stars` scoped to the current user and conversation; selection toolbar can add stars.
- Custom lists: backed by `chat_lists` and `chat_list_items`.
- Mute and notification tone: persisted in `user_conversation_settings`.
- Group info/settings: loads members, membership events, admin controls, group theme and disappearing-message duration.
- Select messages: selection state and guarded per-message actions.
- Clear history: stores a per-user `cleared_before` preference; does not delete messages for other participants.
- Close conversation: closes the current view and releases realtime resources; does not delete the conversation.
- Leave group: removes the current user's membership, with owner transfer guard.
- Search, install, refresh and diagnostics remain in the application utility area of the menu.

## UX changes in this wave
- Group related actions under Arabic section headings.
- Retain existing action nodes and IDs to avoid breaking existing bindings.
- Remove duplicate group theme/disappearing shortcuts from the menu; their settings remain available in group management.
- Clarify clear/close/leave labels and tooltips.
- Improve menu scroll behavior, touch targets, keyboard focus, and trigger expanded-state semantics.

## Safety constraints
- No production database changes or migrations.
- No changes to main.
- No deletion of feature code or data.
- No merge without explicit approval.

## Validation required
- Syntax checks for the new JavaScript module.
- Verify all referenced element IDs exist in index.html.
- Verify every existing menu action ID is retained exactly once.
- Verify grouping does not detach handlers or duplicate IDs.
- Run repository CI and browser regression tests on the PR branch before merge.
