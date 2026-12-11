# Wave 13.3 — List Pane Isolation

**Status:** Merged into main through PR #300 (https://github.com/drmuhammednajeeb/my-chat-app/pull/300).

- Merge commit: 9bdde0d85bdcbd7d10fd9704d1e9a3830f23cca7.
- Reviewed PR head: eb6b0c044a453e382f7956caa761871a00f31f29.
- Acceptance: 15 executable check runs succeeded; two production-candidate/preflight jobs were intentionally skipped under the Draft-stage workflow policy.
- No Supabase schema, migrations, RLS, RPC, production data, authentication, message lifecycle or Realtime changes were included.
- No production deployment or database operation was part of this wave.

## Objective
Give each section its own search and filter snapshot so switching sections does not erase or leak the user's current list context.

## Implemented ownership
- Chats: query, conversation filter, custom-list selection, workspace category and label filter.
- Groups: query and custom-list selection; workspace category and label filters are reset to neutral while the group pane is active.
- Channels: independent query.
- User directory: query and online/all filter, retaining the directory's existing normalization and debounced loader.
- Team: retain the team group-search term in the team dashboard's existing search control.
- Status: remains an Active Workspace owned by StatusWorkspace; no sidebar search/filter control is introduced where none currently exists.

## Integration boundary
- modules/list-pane-state-controller.js owns section snapshots, restore behavior, search dispatch and filter-state restoration.
- ConversationNavigationController remains the navigation owner and asks the List Pane controller to activate the next section.
- Existing data loaders, Supabase access, authorization, Realtime subscriptions, and feature renderers retain their current ownership.
- Existing DOM IDs and the current search/filter controls remain unchanged.

## Compatibility and safety
- No database schema, migrations, RLS, RPC, production data, authentication, message lifecycle or Realtime changes.
- index.template.html remains authoritative; index.html is regenerated from the template and existing partials.
- The new controller is registered in module dependency contracts, architecture safety inventory and Service Worker shell precache.
- Service Worker shell cache advanced from v95 to v96 in this wave; Wave 13.4 subsequently advanced it to v97.

## Acceptance
- Switching chats/groups/channels/users/team preserves each section's query.
- Chat and group custom-list selection does not overwrite the other section's selection.
- Chat filter and workspace category/label state return when revisiting chats.
- Directory query and online filter return when revisiting the directory.
- Team search returns to the team dashboard's own search control.
- Escape clears only the active section's query; directory Escape clears immediately and cancels any pending debounce.
- Workspace category controls are visible only in the chats pane and reset to neutral in other sections.
- Directory debounce does not issue a stale request after leaving the directory.
- Template assembly, module dependency order, architecture safety, regression and browser checks were included in the wave's acceptance.

## Explicit limitation
The current StatusWorkspace has no sidebar list-search or list-filter control. Wave 13.3 preserves its workspace ownership and does not add a new status filter as an unrelated feature.
