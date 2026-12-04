# Wave 10 — Conversation Image Policy Boundary

## Objective
Extract the pure conversation-image policy from the browser/Storage controller into a small, immutable classic-script module. This is a dependency-boundary improvement, not a change to the image feature.

## Baseline
- Base commit: `c196dabf806081941d8899788b7d46fddf8ba4f1` (Wave 9 / PR #271).
- The current image controller is `modules/profile-status-and-conversation-images.js`.
- Before this wave, the controller owns MIME validation, the 3 MiB size limit, file-extension mapping, and creator/owner/admin eligibility alongside DOM, Storage, RPC, and Realtime work.
- The controller has an existing regression suite, but its policy rules are coupled to the browser controller source.

## Change
- Add `modules/conversation-image-policy.js` as a DOM-free policy module.
- Expose a frozen `window.BizmindConversationImagePolicy` facade with supported MIME types, the existing 3 MiB maximum, file acceptance, prepared-image extension mapping, and conversation image manager eligibility.
- Update the existing controller to consume this facade. It retains all DOM creation, upload/removal, signed URL caching, Storage operations, RPC calls, list/avatar rendering, and Realtime lifecycle.
- Add focused Node tests for the policy contract and integration/load order.
- Register the new module in the dependency registry and architecture inventory.
- Precache the module and advance the Service Worker shell/CDN cache version from v81 to v82.

## Preserved behavior and safety
- Accepted MIME types remain JPEG, PNG, and WebP.
- The maximum remains inclusive at exactly 3 MiB; files larger than the limit remain rejected.
- Extension mapping remains PNG → `png`, JPEG → `jpg`, and other prepared output → `webp`.
- Only group/channel creators or owner/admin members can manage conversation images; direct conversations and missing users remain ineligible.
- No image upload, deletion, signed URL, RPC, Realtime, database, Storage policy, or authorization implementation is moved or modified.
- No migration, hosted Supabase, secrets, production deployment, or `main` change is performed.

## Validation gates
- `tests/conversation-image-policy.test.mjs`
- `tests/profile-status-and-conversation-images.test.mjs`
- `tests/module-dependency-contracts.test.mjs`
- `tests/service-worker-lifecycle.test.mjs`
- `tests/architecture-safety-contract.test.mjs`
- Existing repository CI remains authoritative; no local execution is claimed by this report.
