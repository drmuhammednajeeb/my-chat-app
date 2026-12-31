# State Ownership & Extraction Readiness Plan

> Status: planning artifact; no runtime code changed.
> Base: `main` (reviewed on 2026-11-30)
> Scope: identify bounded extraction candidates and contracts before moving code.

## Guardrails

- Do not change `main`, Supabase schema/RLS, production data, authentication rules, or feature behavior.
- Keep existing `state` field names and semantics until consumers are explicitly migrated.
- Avoid introducing a second source of truth or shadow state.
- Preserve classic-script load order and browser-global compatibility during incremental extraction.
- If a new runtime file is added, review and update the service-worker shell/cache list deliberately.
- No PR merge without explicit approval.

## Evidence and limitations

The reviewed `index.html` snapshot is approximately 306.5k characters and 2,939 lines. A text-based inventory noted broad state sharing and concentrated references to `state.active`, `state.user`, and message lifecycle fields. Counts from text scans are orientation signals, not AST-confirmed call graphs.

Existing `modules/performance-analytics.js` already owns performance sample recording, persistence, percentile summaries, resource summary and long-task observation. Do not re-extract or duplicate that module.

## Ownership domains

| Domain | State/contract | Coupling | Extraction timing |
|---|---|---|---|
| Auth/profile | `user`, `profile`, settings and membership lifecycle | Critical | Late; preserve auth sequence |
| Conversation/navigation | active conversation, list, preferences, view/filter | Critical | After explicit interface mapping |
| Messages | message list/IDs, loading generation, replies, edits, rendering | Critical | Last |
| Realtime/polling | channels, timers, generations, cursors, status | Critical | Alongside message lifecycle only |
| Directory/presence | directory query state, online users, presence subscription | High | After contract/test definition |
| Notifications | rows/count/filter/channel and read state | Medium-high | Candidate after behavior inventory |
| Workspace | labels/classifications/rules/notes/context | Medium-high | After write/read ownership mapping |
| Diagnostics UI | diagnostic event ring, panel DOM, composer observations, error listeners | Medium-high; crosses DOM and message composer | Candidate for a bounded, facade-based extraction |

## First candidate: Diagnostics Controller — feasibility, not immediate blind movement

Performance telemetry is already modularized. The remaining diagnostics UI/controller is not a pure low-coupling feature: it observes the message composer, installs global error/unhandled-rejection handlers, records interaction events, and updates DOM diagnostics. The extraction must therefore preserve these exact behaviors and should not absorb performance analytics.

### Proposed boundary

New module (tentative): `modules/diagnostics-controller.js`

Expose a small factory/facade, e.g. `createDiagnosticsController({state, document, window, $, performanceSummary, diagLog, ...})`. The final contract should be validated against actual call sites before coding. Avoid moving unrelated message, auth or realtime logic.

### Required ownership

- Own diagnostics-panel rendering and hit-testing snapshot logic.
- Own diagnostics-specific composer observation/listener setup and cleanup, where safe.
- Own diagnostics event-list truncation policy only if all mutations are routed through its facade.
- Keep the application-wide `state.diagnostics` object compatible initially; do not redesign state shape during extraction.
- Do not own message send/fetch/render behavior, performance sample storage, auth, or realtime lifecycle.

### Contract and safety constraints

1. Install listeners once; prevent duplicate listeners if initialization is repeated.
2. Keep diagnostics panel hidden-state behavior: avoid expensive DOM inspection while panel is hidden.
3. Keep listener cleanup callable and testable.
4. Keep existing diagnostics output field names stable.
5. Guard DOM lookups when optional diagnostics DOM is absent.
6. Do not capture sensitive message contents; composer observations should remain metadata-only (length/focus/attributes, as currently intended).
7. Avoid new network requests and storage behavior.
8. Keep error reporting from diagnostics itself from causing recursive error loops.
9. Preserve service-worker asset/cache integration if a script file is added.
10. Use a branch and draft PR; do not merge automatically.

## Pre-extraction verification checklist

- [ ] Capture current behavior and relevant DOM identifiers.
- [ ] Locate every read/write of `state.diagnostics` and every call to `diagLog` / `updateDiagnostics`.
- [ ] Confirm initialization order, existing global handlers, MutationObserver ownership and listener duplication risks.
- [ ] Establish unit or contract tests for event-ring truncation, hidden-panel guard, output shape and cleanup.
- [ ] Verify diagnostics panel open/close, composer focus test, and interaction capture manually in a preview.
- [ ] Confirm ordinary chat, message sending, loading, realtime and polling are unaffected.
- [ ] Review service-worker cache list and script ordering.
- [ ] Review diff for unintended changes; keep the extraction behavior-only.

## Sequenced roadmap

1. **Diagnostics controller contract and extraction** — bounded but DOM-coupled; perform detailed call-site audit first.
2. **Notifications** — map load, subscription, read/unread transitions, navigation handoff and cleanup; extract only after contract tests.
3. **Directory/presence** — separate query/render lifecycle from subscription and shared user identity.
4. **Workspace** — map Supabase writes, private-context boundaries, and view-state consumers.
5. **Conversation preferences** — isolate preference persistence only; keep conversation lifecycle untouched.
6. **Team/group management** — after permission-sensitive flows and backend contracts are documented.
7. **Message lifecycle and realtime/polling** — last, with stale-request generation semantics and integration tests.

## Definition of done for each extraction

- No behavior change intended.
- Tests/contract checks pass.
- Dependency and script/cache ordering reviewed.
- Preview smoke checks recorded.
- Shared state fields and public facade documented.
- No production backend change.
- Pull request remains unmerged until approval.
