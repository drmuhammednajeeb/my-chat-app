# Wave 13.6 — Post-Merge Stability & Architecture Audit

**Repository:** drmuhammednajeeb/my-chat-app  
**Audited ref:** main  
**Audited commit:** 2e3742508d3c1e4d6a3b7074911f5919400ef4bc  
**Audit date:** 2026-12-10  
**Method:** GitHub source, PR metadata, workflow/check-run records and static source inspection. This is not a live authenticated production smoke test.

## 1. Executive result

Wave 13.5 is merged. The merge commit is the current main tip at the time of audit. The PR-head checks and the post-merge checks inspected for that commit completed successfully.

No runtime or database defect was established by this read-only audit. Two documentation records were stale and have been corrected in the accompanying documentation changes. The audit does, however, identify architectural debt that should guide the next engineering wave.

## 2. Merge and CI evidence

| Change | PR | Merge commit | Result |
|---|---:|---|---|
| List Pane isolation | #300 | 9bdde0d85bdcbd7d10fd9704d1e9a3830f23cca7 | Merged |
| Workspace isolation | #304 | 99628e5bafddcebd675347069b3e3d7e3fc0d4ff | Merged |
| Responsive/regression validation | #309 | 2e3742508d3c1e4d6a3b7074911f5919400ef4bc | Merged |

### PR #309 head checks
The inspected check-run list for head 5e85dd6c49d1819d0851d0b570f821db219892a7 contains 13 completed successful checks, including:
- disposable local Supabase runtime and local-only preflight;
- read-only SQL audit and membership-number format;
- message lifecycle chaos and regression;
- PWA cache lifecycle;
- module dependency contracts and architecture safety;
- source-contract regression.

### Post-merge checks
The inspected merge-commit check-run list contains eight completed successful checks:
- module dependency contracts;
- source-contract regression;
- architecture safety;
- chat regression;
- PWA cache lifecycle;
- GitHub Pages build, build-status report and deploy jobs.

The repository-managed GitHub Pages build/deployment workflow ran automatically after the push to main and completed successfully. This audit did not manually invoke a deployment. No Vercel deployment was initiated.

### Scope limitation
The responsive test intentionally loads production shell CSS and the Workspace Host controller into a representative RTL fixture. It covers layout and interaction contracts at ten viewport widths, but it does not boot the complete authenticated application against a live hosted Supabase project. The test must not be described as full production E2E.

## 3. Current source baseline

Static inspection of the audited main snapshot recorded:

| Measure | Observed value |
|---|---:|
| index.html | 240,416 characters / 255,031 bytes |
| Largest inline JavaScript block | 200,928 characters |
| Inline script blocks containing code | 5 |
| External script references | 48 |
| Module script references in the entry document | 40 |
| Registered JavaScript modules | 42 |
| Static DOM IDs | 215 |
| Duplicate static IDs found by the source scan | 0 |
| Service Worker cache revision | v97 |
| Arabic RTL declaration | Present |
| Extracted HTML partial files | 10 |

The 42 registered modules include deferred loading modes; the 40 entry-document module references are not a claim that all modules are eagerly loaded. The source scan is a measurement, not a full AST call-graph analysis.

The generated index.html is not expected to be text-identical to index.template.html: the assembler resolves the named partial markers. The repository's tests/html-partials.test.mjs is the relevant byte-for-byte assembly contract.

## 4. Architecture findings

### A. Core script remains a concentration point — follow-up required
The largest inline application script remains 200,928 characters. The module count has grown, but the central inline Core remains substantial. Further extraction should be ownership-led, not line-count-led.

### B. Ambient/global dependencies remain — follow-up required
The architecture safety inventory records six modules that retain legacy ambient/global dependencies:
- diagnostics controller;
- backup/restore;
- profile status and conversation images;
- status workspace;
- notifications controller;
- conversation workspace.

These are documented compatibility boundaries, not proof of an exploitable vulnerability. They should be migrated behind explicit injected facades in small, tested steps.

### C. Responsive evidence is strong but bounded
The responsive browser suite covers mobile, tablet and desktop widths, RTL, scrolling, focus, accessible labels, reduced motion and repeated viewport changes. Its representative fixture is not equivalent to a full authenticated app boot.

### D. Hosted backend behavior remains a separate acceptance gate
The PR head's disposable local Supabase runtime passed. This proves the isolated CI runtime replay used by that check; it does not prove every hosted Auth, Realtime, Storage or multi-account production path. No production database operation was performed in this audit.

### E. Documentation drift
Before this audit, the Wave 13 architecture document described Workspace isolation as pending, and the Wave 13.3 document described PR #300 as an unmerged draft. GitHub records confirm PR #304 and PR #300 are merged. These records have been corrected in the accompanying documentation changes.

### F. Stacked responsive draft remains open
PR #308 remains open as a Draft and targets the Wave 13.4 branch, not main. PR #309 is the clean mainline responsive-validation merge. PR #308 was not modified or closed during this audit; do not merge it as a substitute for PR #309 without a separate review of its stacked history.

## 5. Safety and scope

- No application runtime code was changed.
- No Supabase schema, migration, RLS, RPC, Auth or production data was changed.
- No production database operation was performed.
- No Vercel deployment was initiated.
- The GitHub Pages build/deployment noted above was repository automation following the main-branch push, not a manually initiated action in this audit.

## 6. Recommended next wave

**Wave 13.7 — Core State Ownership & Legacy Facade Reduction**

Recommended sequence:
1. Inventory the remaining inline Core functions by state domain, call sites and side effects.
2. Select one low-to-medium-risk domain with a bounded contract.
3. Define injected dependencies and lifecycle ownership before moving code.
4. Add contract and regression tests before extraction.
5. Preserve index.template.html as the source of truth and verify assembly.
6. Update module dependency contracts, safety inventory and Service Worker precache when required.
7. Run the relevant browser and CI gates; do not merge on source tests alone.

Do not begin with authentication, message persistence or Realtime ownership. Those remain higher-risk boundaries.

## 7. Acceptance conclusion

**Wave 13.6 audit result: completed with documented follow-up work.**

The merge and inspected CI evidence are green. The audit does not certify the complete hosted production user journey, and it does not claim that the remaining Core/global coupling has been eliminated. The next step is a focused, separately reviewed Wave 13.7 extraction—not a broad rewrite.
