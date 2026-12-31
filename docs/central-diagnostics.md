# Central Diagnostics Architecture

## Purpose

`services/diagnostics-service.js` is the in-memory diagnostics boundary for browser runtime failures. It complements, rather than replaces, the existing diagnostics panel/controller.

## Captured categories

- `javascript`: uncaught exceptions and unhandled promise rejections.
- `auth`: Supabase Auth result errors and rejected Auth operations.
- `rpc`: failed Supabase RPC HTTP requests.
- `supabase`: failed Supabase REST/database requests.
- `attachment`: failed Supabase Storage requests.
- `realtime`: channel errors, timeouts, closures, and lifecycle failures.
- `messages`: message history loading and jump-to-message failures.
- `module-load`: failed script, stylesheet, and static module resources.
- `network`: browser offline/online transitions and other network failures.
- `ui`: explicitly reported rendering and interface operation failures.

## Event contract

Every retained record includes a monotonic local ID, ISO timestamp, category, error type, sanitized message, optional error code, source file/function/line/column, allowlisted operation context, and a bounded stack excerpt.

The service retains at most 100 records in memory. `getSnapshot(limit)` returns a copy; `getStats()` returns total and category counts; `clear()` clears retained records and category counts; `dispose()` removes listeners and restores the original fetch function when this service still owns the wrapper.

## Privacy and security

- Never capture message text, attachment bytes, passwords, access/refresh tokens, or authorization headers.
- Never persist diagnostics to localStorage, IndexedDB, Supabase, or a third-party telemetry endpoint.
- URL query strings are discarded; credential-like values and email addresses are redacted.
- Context fields are allowlisted. Unknown fields are discarded.
- Request bodies and response bodies are never read by the diagnostics service.
- Aborted fetch requests are ignored to avoid recording expected cancellation as a fault.

## Adding an operation-level diagnostic

Use the global API after application bootstrap:

```js
window.BizmindDiagnostics?.capture(error, {
  category: 'navigation',
  operation: 'open-conversation',
  sourceFunction: 'openConversation'
});
```

For Supabase-style result objects:

```js
window.BizmindDiagnostics?.captureResult(result, {
  category: 'rpc',
  operation: 'ensure-self-chat'
});
```

For promise operations that should preserve rejection semantics:

```js
return window.BizmindDiagnostics.track(operationPromise, {
  category: 'attachments',
  operation: 'upload-attachment'
});
```

## Interpretation

A `module-load` record identifies the failed resource path. JavaScript exceptions include the browser-provided source location where available. Stack parsing adds the first non-diagnostics frame as the likely originating function. Supabase HTTP failures include a sanitized endpoint path, method, status, and request ID when the server provides one. Application-level failures should use explicit `capture`/`captureResult` calls to provide the most precise operation name.

This is client-side diagnostics, not a remote observability backend. Records are local to the current page lifetime and can be inspected in the existing diagnostics panel.