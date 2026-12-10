# Wave 13 — Adaptive Navigation & Workspace Architecture

## Approved objective
Move BizmindMakers Chat Pro from a two-pane interface to a responsibility-separated application shell:
1. Navigation Rail — global section navigation and account-level controls.
2. List Pane — section-specific search, filters and item lists.
3. Active Workspace — the selected conversation, status view, channel or team workspace.

This is a progressive refactor, not a rewrite.

## Non-negotiable constraints
- Preserve existing feature behavior, DOM identifiers used by current controllers, permissions, messaging lifecycle and Realtime ownership.
- Do not change Supabase schema, migrations, production data, authentication semantics or message persistence as part of this UI wave.
- Keep index.template.html authoritative and regenerate index.html from the template and partials.
- Keep Arabic RTL as a first-class layout direction.
- Desktop uses three panes; mobile uses a compact bottom navigation rail and one active content surface. Do not squeeze three columns onto a phone.
- Each section must eventually own its search/filter view state without leaking it into another section.
- No phase is accepted on build success alone; regression and responsive evidence are required.

## Wave plan
### 13.1 — Source review and layout specification
Completed as a read-only review. The current app uses a 340px sidebar and a workspace pane. Navigation is coordinated by ConversationNavigationController.setSidebarView(), which mutates multiple existing UI regions. Existing lifecycle, organization, workspace and Realtime services are to be preserved.
### 13.2 — Application Shell and Navigation Rail
Completed on the isolated Wave 13.2 branch after desktop/mobile Chromium and disposable Supabase acceptance passed. Establish the three-region DOM shell, move global navigation/account controls into the rail, and provide desktop vertical / mobile horizontal rail presentation. Existing navigation IDs and controller entry points remain stable.
Acceptance:
- Exactly one rail, list pane and workspace.
- Existing IDs remain unique and stable.
- Existing section buttons remain wired to the existing controller.
- Rail labels remain accessible to assistive technology.
- Mobile rail respects safe areas and preserves the current sidebar-open/closed interaction.
- Template and generated HTML remain byte-for-byte consistent after assembly.
### 13.3 — List Pane isolation
Implementation and automated acceptance completed and merged through PR #300 on `engineering/wave-13-3-list-pane-isolation-20261209`. Separate section-specific list presentation and preserve independent search/filter state for chats, groups, channels, directory, status and team.
### 13.4 — Workspace isolation
Provide a consistent workspace host for conversation, status, channels and team surfaces without rewriting their data/service layers.
### 13.4 — Workspace isolation implementation
Implemented on `engineering/wave-13-4-workspace-isolation-20261209` (PR pending). Add a small injected Workspace Host controller that maps section navigation to a stable workspace identity (conversation, channels, directory, status or team), publishes the active surface on the existing workspace root, and maintains mutually exclusive accessible state for status and team surfaces. Navigation, data loaders, authorization decisions, message lifecycle and Realtime remain in their existing owners.
Acceptance:
- Chats and groups resolve to the conversation workspace identity; channels resolve to the distinct `channels` identity; directory remains a distinct `directory` surface.
- Status and team activation expose mutually exclusive `aria-hidden` state, verified in a Chromium browser test.
- Browser navigation tests verify section-to-workspace mapping, selected-tab state, accessible surface labels and rejection of unauthorized/unknown activation.
- Unauthorized team activation and unknown sections do not mutate the active workspace.
- Workspace host has no Supabase, data-fetch or Realtime dependency.
- Both entry documents load the host and Service Worker precaches it; module contracts and safety inventory remain synchronized.
### 13.5 — Responsive and regression validation
Validate desktop/tablet/mobile, RTL, keyboard access, theme contrast, permissions, message lifecycle, Realtime subscription ownership and performance.

## Scoring rubric
Every phase receives a phase score out of 100 for implementation quality and acceptance evidence, and a cumulative architecture score out of 1000. Scores must be evidence-based. A passing build is necessary but not sufficient. Unverified browser behavior must be reported as unverified.
