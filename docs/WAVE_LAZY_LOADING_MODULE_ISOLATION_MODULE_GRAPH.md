# Wave A — Module Dependency Graph (source audit)

- Audited source ref: `main`
- Main baseline: `f757be6e8c370edc465b079deccdb3b674f8e4b1`
- Target engineering branch: `engineering/lazy-loading-module-isolation-20261208`
- Scope: all 40 registered `modules/*.js` files, the module contract registry, and the HTML script sequence.
- This is a source-derived graph, not a runtime trace. Callback edges routed through the inline application core are recorded separately and are not presented as direct module imports.

## 1. Registry integrity

The current registry contains 40 unique module paths with unique positive loadOrder values. All 40 paths exist and all 40 appear exactly once in the HTML script source. The 43 external script references include the 40 extracted modules plus the deployment config, Supabase SDK and membership script. The static script order matches the registry loadOrder.

| Contract mode | Count | Meaning |
|---|---:|---|
| Injected | 22 | Factory/API receives explicit `deps` values |
| Ambient | 18 | Reads existing globals, browser globals, or inline-core lexical state |
| Total | 40 | All remain eager in current main |

## 2. Module inventory and coupling classification

| # | Module | Contract | Main dependency / coupling note |
|---:|---|---|---|
| 1 | `message-loader.js` | Injected | state, Supabase, DOM, render/reaction/pin/receipt callbacks |
| 2 | `message-timeline-renderer.js` | Injected | document only |
| 3 | `message-bubble-structure.js` | Injected | document only |
| 4 | `message-text-sticker-renderer.js` | Injected | document only |
| 5 | `message-reactions.js` | Injected | state, Supabase, DOM, window, toast |
| 6 | `voice-recorder.js` | Ambient | state and toast; media capture lifecycle |
| 7 | `audio-player.js` | Ambient | self-contained facade, but core creates/uses it during boot and message rendering |
| 8 | `app-updater.js` | Ambient | state; service-worker registration/update lifecycle |
| 9 | `auth-error-messages.js` | Ambient | no declared runtime dependencies |
| 10 | `auth-light.js` | Ambient | state and auth DOM/controller integration |
| 11 | `runtime-config.js` | Ambient | self-contained configuration validation; boot-order critical |
| 12 | `password-strength.js` | Ambient | pure validation helper; synchronous signup consumer |
| 13 | `signup-name-validation.js` | Ambient | pure validation helper; synchronous signup consumer |
| 14 | `conversation-search.js` | Ambient | Supabase client passed per call; only user-invoked query facade |
| 15 | `performance-analytics.js` | Ambient | localStorage, Performance APIs, navigator; pagehide persistence side effect |
| 16 | `diagnostics-controller.js` | Ambient | state, DOM, window and callbacks; boot-time global error/composer listeners |
| 17 | `notifications-controller.js` | Ambient | state, Supabase, toast, DOM and core callbacks including openConversation |
| 18 | `message-render-preparation.js` | Injected | message/context/Supabase/preview/currentness callbacks |
| 19 | `message-lifecycle.js` | Injected | state, Supabase, clock and warning callback |
| 20 | `user-settings-theme-controller.js` | Injected | state, Supabase, DOM, window, selector and toast; storage event |
| 21 | `conversation-workspace.js` | Ambient | broad state/Supabase/DOM/core callbacks; workspace readiness is boot-gated |
| 22 | `conversation-navigation-controller.js` | Injected | state, DOM, navigation and directory/team callbacks; references status workspace facade |
| 23 | `conversation-image-policy.js` | Ambient | window facade; pure file policy behind a small wrapper |
| 24 | `profile-status-and-conversation-images.js` | Ambient | state/Supabase/toast; depends on image-policy facade; DOMContentLoaded and keydown listeners |
| 25 | `status-workspace.js` | Ambient | state/Supabase/toast; enterApp and sidebar callbacks; visibility/focus/keyboard/DOMContentLoaded listeners |
| 26 | `backup-restore.js` | Ambient | state/Supabase/toast/crypto; DOMContentLoaded installer; large restore/storage workflow |
| 27 | `conversation-composer-view.js` | Injected | state, selector and message-preview callback |
| 28 | `message-media-presentation.js` | Injected | document only |
| 29 | `message-options-presentation.js` | Injected | document and window |
| 30 | `message-gesture-presentation.js` | Injected | window |
| 31 | `message-status-presentation.js` | Injected | document only |
| 32 | `message-pin-presentation.js` | Injected | state, DOM, preview/jump/pin callbacks |
| 33 | `custom-lists-view.js` | Injected | state, DOM and list/conversation callbacks |
| 34 | `custom-lists-controller.js` | Injected | state, Supabase, DOM and customListsView adapter |
| 35 | `older-message-loader.js` | Injected | state, Supabase, DOM, reaction/pin/render/timeline callbacks |
| 36 | `user-directory-query-policy.js` | Ambient | pure query/normalization policy |
| 37 | `user-directory-data-controller.js` | Injected | state, Supabase and policy facade |
| 38 | `user-directory-view-controller.js` | Injected | state, Supabase, DOM and openDirectConversation callback |
| 39 | `conversation-organization-controller.js` | Injected | state, Supabase and conversation/theme callbacks |
| 40 | `conversation-lifecycle-controller.js` | Injected | state, Supabase, toast and open/close lifecycle callbacks |

## 3. Source-visible module-to-module facade edges

The following direct facade references were found by matching module-export names against all 40 module sources:

| Consumer | Provider | Evidence / consequence |
|---|---|---|
| `profile-status-and-conversation-images.js` | `conversation-image-policy.js` | Reads `window.BizmindConversationImagePolicy` at evaluation and throws if missing. Provider must be ready first. |
| `conversation-navigation-controller.js` | `status-workspace.js` | References `BizmindStatusWorkspace`; navigation/status integration requires an explicit readiness contract. |
| `user-directory-data-controller.js` | `user-directory-query-policy.js` | Captures `root.BizmindUserDirectoryQueryPolicy` at evaluation and throws if missing. Provider must be ready first. |

No direct cycle was detected in these source-visible facade edges. This does **not** prove the absence of runtime cycles: the application also passes functions, instances and callbacks through inline-core lexical bindings. Those callback edges require lifecycle-aware tests, not only static facade-name matching.

## 4. Core-mediated dependency edges that must be preserved

These are not direct imports, but they are material runtime contracts:

- `notifications-controller.js` receives `openConversation`; deferring navigation/lifecycle code can break notification actions.
- `conversation-workspace.js` relies on the conversation rendering/navigation surface, including `renderConversations`.
- `conversation-navigation-controller.js` receives navigation, directory and team-dashboard callbacks and references the status workspace.
- `status-workspace.js` calls the core `enterApp` path and sidebar navigation surface.
- `profile-status-and-conversation-images.js` calls core conversation rendering and re-entry callbacks.
- `custom-lists-controller.js` receives a `customListsView` instance; controller and view are a paired feature boundary.
- `older-message-loader.js` receives message reactions, pins, rendering and timeline reconciliation callbacks.
- `message-loader.js` receives reaction/pin loaders, render, receipt and timeline callbacks.
- `user-directory-view-controller.js` receives `openDirectConversation`; directory UI cannot be independently deferred from that callback contract without an async boundary.
- `conversation-lifecycle-controller.js` wraps the core open/close operations and generation fences; it is part of the conversation state lifecycle.

## 5. Evaluation-time side effects

| Module | Evaluation-time side effect found | Lazy-loading implication |
|---|---|---|
| `performance-analytics.js` | Reads localStorage to hydrate samples; registers pagehide persistence | Separate recorder/bootstrap contract before deferring |
| `user-settings-theme-controller.js` | Registers storage event | Must define when cross-tab updates become observable |
| `profile-status-and-conversation-images.js` | Registers keydown and DOMContentLoaded handlers | A late load must explicitly initialize when DOMContentLoaded has already fired |
| `status-workspace.js` | Registers keydown, visibilitychange, focus and DOMContentLoaded handlers | Requires idempotent explicit initializer and lifecycle ownership |
| `backup-restore.js` | Registers DOMContentLoaded installer or installs immediately when ready | Late loader must verify installer runs exactly once |
| `conversation-image-policy.js` | Reads window facade and publishes policy facade | Keep provider before consumer |
| `user-directory-data-controller.js` | Captures policy facade and throws when absent | Keep provider before consumer |

Other modules publish a facade or factory at evaluation; their method-level side effects still depend on the arguments and callbacks supplied at invocation.

## 6. Dependency-contract gaps

The existing contract test verifies that every module has a `dependsOn` array and specifically checks only three shared names (`state`, `supabaseClient`, `toast`) according to the declared dependency mode. It does not parse all free identifiers, distinguish evaluation-time reads from method-time reads, or construct a directed graph from injected callback identities.

The registry's `dependsOn` entries are mostly dependency names, not stable provider module IDs. In particular, entries such as `deps.renderMessage`, `deps.openConversation`, `deps.messageReactions` and `deps.customListsView` do not identify their provider module. A future contract schema should separate:
- `moduleDependencies`: provider module IDs and required facade/API names;
- `runtimeDependencies`: platform/core services such as state, Supabase, DOM and storage;
- `callbacks`: caller-owned functions with readiness and invocation semantics;
- `evaluationEffects`: event listeners, storage reads, observers, timers and DOM installation;
- `loadMode`: eager, idle or on-demand, with explicit readiness and failure policy.

Do not bulk-convert the 18 ambient modules to injected modules as part of the first lazy-loading experiment.

## 7. First-boundary decision

The only first experiment remains `conversation-search.js`. It has one known core entry point, the user opens the chat-search panel and then invokes `searchActiveConversation()`; the module exports a small frozen facade and does not register boot-time event listeners. The caller is already asynchronous and can await an explicit module-ready Promise.

Keep the current search behavior, stale-request fence, hidden-message filtering and error presentation. Keep the module in the Service Worker precache for offline use. The loader must validate that `BizmindConversationSearch.searchConversationMessages` exists before resolving readiness.

## 8. Scope boundary

This graph does not authorize changing authentication, membership/RLS, Supabase startup, conversation workspace readiness, message loading/rendering, Realtime, audio, updater, backup/restore, diagnostics, storage or Service Worker cache policy. Those remain outside the first experiment.

 
## 9. Implemented first lazy boundary contract

The first implementation adds a root-level classic-script loader, `lazy-module-loader.js`, deliberately outside `modules/` so the existing extracted-module inventory remains an inventory of feature modules rather than infrastructure bootstrap scripts.

Allowed public name:
- `conversationSearch` → `./modules/conversation-search.js`
- Readiness predicate: `BizmindConversationSearch.searchConversationMessages` is a function.
- Consumer: asynchronous `searchActiveConversation()` awaits `BizmindLazyModuleLoader.load("conversationSearch")` before invoking the facade.

Loader invariants:
- Fixed allowlist; no caller-provided URL or path.
- One shared in-flight Promise per allowed module name.
- Resolve only after the script load event and facade validation.
- 8-second default timeout and one retry.
- Failed script nodes and in-flight entries are cleared to permit a later retry.
- Search module remains in the Service Worker shell precache; loader itself is also precached.

This boundary intentionally does not change search query semantics, hidden-message filtering, stale request fencing, authentication, or message data ownership.

 
The first lazy-loading change adds the loader to the existing shell precache while intentionally retaining cache revision v90. The service worker's existing install lifecycle adds the new shell asset; no fetch strategy or cache namespace policy is changed.


## 10. Service Boundary Isolation — first incremental slice

Baseline for the Service Boundary Isolation Wave: main at c292ad3fbf723844df696bd8e213311605d4950f.

This slice makes two existing architectural facts machine-checkable and removes one module-to-module ambient dependency from the directory data controller:

- The dependency registry now separates direct moduleDependencies (provider module paths) from runtime services and caller-owned callbacks in dependsOn.
- The three source-traced direct facade edges are declared explicitly: profile/status images → conversation image policy; conversation navigation → status workspace; directory data → directory query policy.
- The contract test constructs this provider graph, rejects missing providers and duplicate edges, and performs cycle detection with a path-bearing failure message.
- user-directory-data-controller.js no longer captures the query-policy global during module evaluation. Its create(deps) contract requires directoryQueryPolicy explicitly. The legacy helper facade and current browser composition path remain compatible; the composition root passes the already-loaded policy into the controller.
- A VM test evaluates the controller without preinstalling the policy global, verifies that missing injection fails deterministically, and verifies successful construction with an injected policy.

This is intentionally an incremental boundary, not a claim that all 40 modules are isolated. The registry still has ambient runtime dependencies and callback-mediated core edges. The next slices should migrate one controller at a time to explicit service facades (state, Supabase query capability, notifications/toast, and DOM adapters) while preserving the existing browser composition root. Authentication, membership, message lifecycle, Realtime, backup/restore and Service Worker behavior remain excluded until dedicated lifecycle contracts exist.
