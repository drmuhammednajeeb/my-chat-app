# Central Diagnostics Architecture

## Purpose

The central browser diagnostics service correlates runtime failures with the user journey. It complements the diagnostics controller and the in-app panel; it is not a remote telemetry backend.

## Captured categories

- `javascript`: uncaught exceptions and unhandled promise rejections.
- `auth`: Supabase Auth result errors and rejected Auth operations.
- `rpc`: failed Supabase RPC HTTP requests.
- `supabase`: failed Supabase REST/database requests.
- `attachment`: failed Supabase Storage requests.
- `realtime`: channel errors, timeouts, closures, and lifecycle failures.
- `messages`: message history loading, rendering, and send failures.
- `navigation`: directory search and conversation navigation failures.
- `module-load`: failed script, stylesheet, and static module resources.
- `network`: browser offline/online transitions and other network failures.
- `ui`: explicitly reported rendering and interface operation failures.

## Journey stages

The service exposes `beginStage`, `completeStage`, `failStage`, `runStage`, and `getJourneySnapshot`. Stage records are bounded to the newest 40 and include a local journey ID, stage ID, start/end timestamps, duration, status, operation, and category. Error records automatically inherit the currently active stage unless an explicit stage is supplied.

Instrumented application boundaries include authentication, session restoration, logout, directory search, conversation opening, message-history loading, and message sending. Fetch-level failures are also attributed to the active stage when possible. Realtime channel errors remain classified as `realtime` and include the active journey stage.

## Event contract

Every retained error includes a monotonic local ID, ISO timestamp, category, error type, sanitized message, optional error code, source file/function/line/column, allowlisted operation context, journey ID/stage/stage ID, and a bounded stack excerpt.

The service retains at most 100 errors and 40 journey-stage records in memory. `getSnapshot(limit)`, `getStats()`, and `getJourneySnapshot()` return copies/snapshots. `clear()` clears retained errors and stage history. `dispose()` removes listeners and restores the original fetch function when this service still owns the wrapper.

## Privacy and security

- Never capture message text, attachment bytes, passwords, access/refresh tokens, authorization headers, or raw request/response bodies.
- Never persist diagnostics to localStorage, IndexedDB, Supabase, or a third-party telemetry endpoint.
- URL query strings are discarded; credential-like values, email addresses, and UUID-like identifiers in messages are redacted.
- Context fields are allowlisted. Unknown fields are discarded.
- Request and response bodies are never read by the diagnostics service.
- Aborted fetch requests are ignored to avoid recording expected cancellation as a fault.
- Journey IDs are random page-local correlation identifiers and are not account or conversation identifiers.

## Adding an operation-level diagnostic

Use `runStage` when the operation's rejection should remain visible to its caller:

```js
return window.BizmindDiagnostics?.runStage('conversation_open', () => openConversation(id), {
  category: 'navigation',
  operation: 'open-conversation'
});
```

For a result object or a failure handled locally, use `beginStage` and finish it explicitly:

```js
const stage = window.BizmindDiagnostics?.beginStage('attachment_upload', {
  category: 'attachment',
  operation: 'upload-attachment'
});
try {
  const result = await upload();
  if (result.error) window.BizmindDiagnostics?.failStage(stage, result.error);
  else window.BizmindDiagnostics?.completeStage(stage);
} catch (error) {
  window.BizmindDiagnostics?.failStage(stage, error);
  throw error;
}
```

## Interpretation

The panel shows the current/latest stage and recent stage timeline alongside categorized errors. A failed record carries the stage that was active when captured, plus source attribution. Supabase HTTP failures include a sanitized endpoint path, method, status, and request ID when available. Operation-level stages provide the strongest correlation.

Diagnostics are page-lifetime only. They are intentionally not uploaded or persisted; export/remote monitoring requires a separately reviewed privacy and retention design.
