# Core state AST reader/writer audit

## Scope

This audit parses all 60 extracted `modules/*.js` files and inline executable scripts in both `index.html` and `index.template.html`. It uses Acorn 8.15.0 and fails closed on JavaScript parse errors. The report is emitted as JSON by:

```sh
npm install --no-save --no-package-lock --ignore-scripts acorn@8.15.0
node scripts/audit-core-state-ownership-ast.mjs
```

CI installs the pinned parser without adding a root package manifest or lockfile.

## What is inventoried

- Direct `state.property` member reads.
- Direct assignments and compound assignments to state properties.
- Update and delete expressions.
- Common collection mutations (`push`, `splice`, `set`, `delete`, `clear`, and related methods).
- Simple local aliases of `state` and object-destructured state properties.

Each finding includes its file, property, read/write/mutation counts, and representative source lines.

## Interpretation limits

This is a static inventory, not a complete proof of runtime ownership. Dynamic property names are grouped under `<dynamic>`; aliases crossing function parameters, closures, object containers, reflective APIs, computed control flow, and indirect mutation through returned references may not be fully resolved. Alias tracking is file-local and conservative rather than scope-sensitive. Findings must therefore be reviewed against the call graph and lifecycle contracts before any ownership transfer.

The audit deliberately makes no production changes and does not move `state.messages` or any other state owner. Its purpose is to establish a reproducible AST-backed baseline before planning isolated ownership changes.
