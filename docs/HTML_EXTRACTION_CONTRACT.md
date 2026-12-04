# HTML Extraction Contract — Profile Modal Wave

## Scope

This wave establishes the first file boundary for static HTML without changing the browser runtime. The profile dialog markup is the first isolated fragment because it is a single, identifiable dialog root with stable DOM IDs and ARIA dialog semantics.

## Source of truth

- `index.template.html` is the HTML composition source.
- `partials/profile-modal.html` owns the profile dialog markup.
- `scripts/assemble-html.mjs` performs deterministic, dependency-free composition.
- `index.html` remains the checked-in, fully assembled static entry point consumed by the existing GitHub Pages path.

Run:

```sh
node scripts/assemble-html.mjs
node --test tests/html-partials.test.mjs
```

The assembler replaces exactly one explicit marker and writes the assembled output to `index.html`. The test requires generated output to match the checked-in entry point exactly. This keeps the browser-facing document stable and prevents an unassembled source template from becoming the deployed entry point.

## Runtime invariants

- No runtime fetch, XHR, iframe, custom-element registration, or asynchronous fragment insertion is introduced.
- The final profile dialog remains at the same document position.
- The profile dialog root ID, child IDs, roles, labels, and attributes are preserved.
- Existing inline controller code and event wiring remain unchanged.
- No script load order, CSS selector, Service Worker cache version, backend call, database object, or deployment setting is changed.
- `index.html` remains a complete standalone document; the build does not depend on GitHub Pages supporting HTML includes.

## Artifact boundary

The `partials/` directory and `index.template.html` are build-time source files only. The Pages artifact builder excludes them; only the assembled `index.html` is shipped. The generated entry point is checked in so the current static hosting configuration remains compatible.

## Next candidates

No additional markup is moved in this wave. Each future partial must have a bounded root, documented DOM/event ownership, a deterministic assembly test, and evidence that moving it does not alter runtime ordering or DOM identity. Authentication, conversation, message, and realtime markup are not eligible for mechanical extraction until their lifecycle contracts are mapped.
