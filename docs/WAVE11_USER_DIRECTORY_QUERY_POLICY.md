# Wave 11 — User Directory Query Policy Boundary

## Objective
Separate deterministic user-directory search and membership-number rules from the asynchronous directory data controller without changing the visible search contract or database access behavior.

## Change
- Add `modules/user-directory-query-policy.js` as a frozen, DOM-free classic-script policy facade.
- Move Arabic/Persian digit normalization, search normalization, verified membership-number parsing/formatting, and Supabase query construction into that policy.
- Keep pagination, request-generation protection, loading/error UI, performance recording, and query execution in `modules/user-directory-data-controller.js`.
- Preserve the existing `BizmindUserDirectoryData` compatibility facade so inline callers and the view controller continue using the same public methods.
- Load the policy before the data controller in both `index.html` and `index.template.html`.
- Register the new module in dependency contracts and architecture inventory.
- Add focused policy tests and precache the new asset; advance Service Worker cache v82 → v83.

## Preserved behavior
- Arabic-Indic and Persian digits normalize to ASCII.
- Search normalization retains Arabic letter/mark/number handling and the existing 60-character limit.
- Membership lookup remains restricted to verified membership numbers.
- Exact 12-digit membership numbers use equality; shorter valid prefixes use prefix matching.
- Name/username matching retains escaping behavior.
- Online-only filtering returns no query when there are no online IDs.
- Pagination ordering and range semantics remain unchanged.
- No schema, SQL, RPC, RLS, Storage, authentication, or production configuration changes.

## Validation gates
- `tests/user-directory-query-policy.test.mjs`
- Existing user-directory view/controller tests.
- Module dependency contract and architecture safety tests.
- Service Worker lifecycle and all required GitHub Actions checks.
- Browser-level search and online-filter smoke testing remains a separate check if the available environment does not provide an actual browser session.

No changes are made directly to `main`; all work is isolated on the Wave 11 branch.
