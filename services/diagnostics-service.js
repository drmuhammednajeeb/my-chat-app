/* Central, privacy-safe runtime diagnostics for the browser application. */
(function (root) {
  "use strict";

  const MAX_ERRORS = 100;
  const MAX_STAGES = 40;
  const SAFE_CONTEXT_KEYS = new Set([
    "operation", "module", "phase", "method", "endpoint", "rpc",
    "status", "code", "severity", "retryable", "requestId", "source",
    "stage", "stageId", "journeyId", "flow", "component", "attempt"
  ]);

  function cleanText(value, limit = 500) {
    let text = String(value == null ? "" : value);
    text = text.replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, "Bearer [redacted]");
    text = text.replace(/\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[token]");
    text = text.replace(/([?&](?:token|access_token|refresh_token|apikey|api_key|code|password)=)[^&#\s]*/gi, "$1[redacted]");
    text = text.replace(/\b(password|passwd|secret|authorization|access_token|refresh_token|apikey)\b\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]");
    text = text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]");
    text = text.replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, "[id]");
    text = text.replace(/https?:\/\/[^\s"'<>]+/gi, raw => {
      try { const url = new URL(raw); return url.origin + url.pathname; }
      catch (_) { return "[url]"; }
    });
    return text.slice(0, limit);
  }

  function safeEndpoint(input) {
    try {
      const raw = typeof input === "string" ? input : input?.url || String(input || "");
      const url = new URL(raw, root.location?.href || "https://local.invalid");
      const path = url.pathname
        .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "/:id")
        .replace(/\/\d+(?=\/|$)/g, "/:id")
        .replace(/(\/storage\/v1\/object\/(?:sign\/)?[^/]+)\/.+$/i, "$1/:object");
      return { host: url.hostname, path: cleanText(path, 180) };
    } catch (_) {
      return { host: "", path: "[unknown]" };
    }
  }

  function classifyEndpoint(path) {
    if (/\/auth\/v1\//i.test(path)) return "auth";
    if (/\/rest\/v1\/rpc\//i.test(path)) return "rpc";
    if (/\/rest\/v1\//i.test(path)) return "supabase";
    if (/\/storage\/v1\//i.test(path)) return "attachment";
    if (/\/realtime\/v1\//i.test(path)) return "realtime";
    if (/\.(?:js|mjs|css)(?:$|\/)/i.test(path)) return "module-load";
    return "network";
  }

  function stackLocation(stack) {
    const lines = String(stack || "").split("\n").slice(1);
    let fallback = null;
    for (const line of lines) {
      if (/diagnostics-service\.js/.test(line)) continue;
      let match = line.match(/at\s+(.*?)\s+\((.*?):(\d+):(\d+)\)\s*$/);
      if (!match) match = line.match(/at\s+(.*?):(\d+):(\d+)\s*$/);
      if (!match) match = line.match(/^(.*?)@(.*?):(\d+):(\d+)\s*$/);
      if (!match) continue;
      const candidate = match.length === 5
        ? { function: cleanText(match[1] || "anonymous", 120), file: cleanText(match[2].split("?")[0], 220), line: Number(match[3]), column: Number(match[4]) }
        : { function: "anonymous", file: cleanText(match[1].split("?")[0], 220), line: Number(match[2]), column: Number(match[3]) };
      if (!fallback) fallback = candidate;
      if (candidate.file.includes("/modules/") || candidate.file.includes("/services/") || candidate.file.endsWith("/index.html")) return candidate;
    }
    return fallback || { function: "unknown", file: "unknown", line: null, column: null };
  }

  function create(options = {}) {
    const win = options.window || root;
    const doc = options.document || win.document;
    const errors = [];
    const counts = Object.create(null);
    const listeners = [];
    const subscribers = new Set();
    let sequence = 0;
    let initialized = false;
    let disposed = false;
    let originalFetch = null;
    let wrappedFetch = null;
    let stageSequence = 0;
    const journeyId = "journey-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 7);
    const journeyStages = [];
    const activeStages = [];

    function listen(target, type, handler, capture = false) {
      target?.addEventListener?.(type, handler, capture);
      listeners.push(() => target?.removeEventListener?.(type, handler, capture));
    }

    function capture(error, context = {}) {
      if (disposed) return null;
      let err;
      if (error instanceof Error) err = error;
      else if (error && typeof error === "object") {
        err = new Error(cleanText(error.message || error.error_description || error.details || error.hint || "Unknown error"));
        err.name = cleanText(error.name || "Error", 80);
        if (error.code != null) err.code = error.code;
      } else err = new Error(cleanText(error || "Unknown error"));
      const activeStage = activeStages.length ? activeStages[activeStages.length - 1] : null;
      const journey = Object.freeze({
        id: cleanText(context.journeyId || activeStage?.journeyId || journeyId, 80),
        stage: cleanText(context.stage || activeStage?.stage || "", 80) || null,
        stageId: context.stageId == null ? (activeStage?.id ?? null) : Number(context.stageId)
      });
      const stack = cleanText(err.stack || "", 2400);
      const location = stackLocation(err.stack);
      const endpoint = context.endpoint ? safeEndpoint(context.endpoint) : null;
      const category = cleanText(context.category || (endpoint ? classifyEndpoint(endpoint.path) : "javascript"), 40);
      const safeContext = {};
      for (const key of SAFE_CONTEXT_KEYS) {
        if (context[key] == null) continue;
        safeContext[key] = key === "endpoint"
          ? endpoint?.path || safeEndpoint(context[key]).path
          : typeof context[key] === "boolean" || typeof context[key] === "number"
            ? context[key]
            : cleanText(context[key], 160);
      }
      if (endpoint?.host) safeContext.host = endpoint.host;
      const record = Object.freeze({
        id: ++sequence,
        at: new Date().toISOString(),
        category,
        type: cleanText(context.type || err.name || "Error", 80),
        message: cleanText(context.message || err.message || err, 500),
        code: cleanText(context.code || err.code || context.status || "", 80) || null,
        source: Object.freeze({
          file: cleanText(context.sourceFile || location.file, 220),
          function: cleanText(context.sourceFunction || location.function, 120),
          line: context.line == null ? location.line : Number(context.line),
          column: context.column == null ? location.column : Number(context.column)
        }),
        context: Object.freeze(safeContext),
        journey,
        stack: stack ? stack.split("\n").slice(0, 8).join("\n") : ""
      });
      errors.push(record);
      if (errors.length > MAX_ERRORS) errors.splice(0, errors.length - MAX_ERRORS);
      counts[category] = (counts[category] || 0) + 1;
      for (const listener of subscribers) { try { listener(record); } catch (_) {} }
      return record;
    }

    function notifyStage(stage) {
      for (const listener of subscribers) { try { listener({ type: "journey-stage", stage }); } catch (_) {} }
    }

    function beginStage(stage, context = {}) {
      if (disposed) return null;
      const name = cleanText(stage || "unknown", 80);
      const startedAt = Date.now();
      const record = {
        id: ++stageSequence, journeyId, stage: name,
        status: "running", startedAt: new Date(startedAt).toISOString(),
        durationMs: null, category: cleanText(context.category || "ui", 40),
        operation: cleanText(context.operation || name, 100),
        component: cleanText(context.component || "", 80) || null
      };
      journeyStages.push(record);
      if (journeyStages.length > MAX_STAGES) journeyStages.splice(0, journeyStages.length - MAX_STAGES);
      activeStages.push(record);
      notifyStage(record);
      return Object.freeze({ id: record.id, journeyId, stage: name });
    }

    function finishStage(handle, status, error, context = {}) {
      if (!handle || disposed) return null;
      const record = journeyStages.find(item => item.id === handle.id && item.journeyId === handle.journeyId);
      if (!record || record.status !== "running") return null;
      const endedAt = Date.now();
      record.status = status;
      record.endedAt = new Date(endedAt).toISOString();
      record.durationMs = Math.max(0, endedAt - Date.parse(record.startedAt));
      const activeIndex = activeStages.findIndex(item => item.id === record.id);
      if (activeIndex >= 0) activeStages.splice(activeIndex, 1);
      let diagnostic = null;
      if (status === "failed") {
        diagnostic = capture(error || new Error("Journey stage failed"), {
          ...context,
          category: context.category || record.category,
          operation: context.operation || record.operation,
          component: context.component || record.component,
          stage: record.stage, stageId: record.id, journeyId: record.journeyId,
          severity: context.severity || "error"
        });
        record.errorId = diagnostic?.id || null;
      }
      notifyStage(record);
      return diagnostic || Object.freeze({ ...record });
    }

    function completeStage(handle, context = {}) { return finishStage(handle, "completed", null, context); }
    function failStage(handle, error, context = {}) { return finishStage(handle, "failed", error, context); }

    async function runStage(stage, operation, context = {}) {
      if (typeof operation !== "function") throw new TypeError("runStage requires an operation function");
      const handle = beginStage(stage, context);
      try {
        const result = await operation();
        if (result === false && context.failureWhenFalse) {
          failStage(handle, new Error(context.failureMessage || "Journey stage returned an unsuccessful result"), context);
        } else if (result?.error) {
          failStage(handle, result.error, context);
        } else {
          completeStage(handle, context);
        }
        return result;
      } catch (error) {
        failStage(handle, error, context);
        throw error;
      }
    }

    function getJourneySnapshot() {
      const byStatus = { running: 0, completed: 0, failed: 0 };
      for (const stage of journeyStages) byStatus[stage.status] = (byStatus[stage.status] || 0) + 1;
      const latest = journeyStages.length ? journeyStages[journeyStages.length - 1] : null;
      return Object.freeze({
        id: journeyId,
        activeStage: activeStages.length ? Object.freeze({ ...activeStages[activeStages.length - 1] }) : null,
        latest: latest ? Object.freeze({ ...latest }) : null,
        byStatus: Object.freeze(byStatus),
        stages: Object.freeze(journeyStages.slice(-MAX_STAGES).map(item => Object.freeze({ ...item })))
      });
    }

    function captureResult(result, context = {}) {
      if (!result?.error) return result;
      capture(result.error, {
        ...context,
        code: result.error.code || result.error.status || context.code,
        status: result.status || result.error.status || context.status
      });
      return result;
    }

    function track(value, context = {}) {
      return Promise.resolve(value).then(result => {
        captureResult(result, context);
        return result;
      }, error => {
        capture(error, context);
        throw error;
      });
    }

    function captureWindowError(event) {
      const target = event?.target;
      if (target && target !== win && (target.src || target.href)) {
        const source = target.src || target.href;
        const endpoint = safeEndpoint(source);
        const tagName = String(target.tagName || "resource").toUpperCase();
        capture(new Error("A browser resource failed to load"), {
          category: tagName === "SCRIPT" || tagName === "LINK" ? "module-load" : "resource",
          type: "resource-error",
          sourceFile: endpoint.path,
          operation: tagName.toLowerCase(),
          endpoint: endpoint.path
        });
        return;
      }
      capture(event?.error || new Error(event?.message || "Uncaught browser exception"), {
        category: "javascript",
        type: "uncaught-exception",
        sourceFile: event?.filename || undefined,
        line: event?.lineno,
        column: event?.colno
      });
    }

    function installFetch() {
      if (typeof win.fetch !== "function" || win.fetch.__bizmindDiagnosticsWrapped) return;
      originalFetch = win.fetch;
      const callFetch = originalFetch.bind(win);
      wrappedFetch = function (input, init) {
        const endpoint = safeEndpoint(input);
        const method = String(init?.method || input?.method || "GET").toUpperCase();
        const category = classifyEndpoint(endpoint.path);
        const journeyStage = category === "attachment" && ["POST", "PUT"].includes(method)
          ? "attachment_upload"
          : category === "supabase" && method === "POST" && /\/rest\/v1\/chat_messages(?:\/|$)/i.test(endpoint.path)
            ? "message_send"
            : category === "rpc" && endpoint.path.endsWith("/rpc/edit_message_secure")
              ? "message_send" : null;
        const diagnosticCategory = journeyStage === "message_send" ? "messages" : journeyStage === "attachment_upload" ? "attachment" : category;
        const requestStage = journeyStage ? beginStage(journeyStage, {
          category: journeyStage === "attachment_upload" ? "attachment" : "messages",
          operation: journeyStage === "attachment_upload" ? "storage-upload" : "persist-message",
          component: "supabase-fetch"
        }) : null;
        const callsite = stackLocation(new Error().stack);
        const sourceContext = {
          sourceFile: callsite.file, sourceFunction: callsite.function,
          line: callsite.line, column: callsite.column
        };
        let requestId = null;
        return callFetch(input, init).then(response => {
          requestId = response?.headers?.get?.("x-request-id")
            || response?.headers?.get?.("sb-request-id") || null;
          if (response && !response.ok) {
            const error = new Error("HTTP request failed with status " + response.status);
            const context = {
              category: diagnosticCategory, type: "http-response-error", operation: "fetch", method,
              endpoint: endpoint.path, status: response.status, requestId, ...sourceContext
            };
            if (requestStage) failStage(requestStage, error, context);
            else capture(error, context);
          } else if (requestStage) completeStage(requestStage);
          return response;
        }, error => {
          if (error?.name === "AbortError") {
            if (requestStage) completeStage(requestStage);
          } else {
            const context = {
              category: diagnosticCategory, type: "network-request-error", operation: "fetch",
              method, endpoint: endpoint.path, ...sourceContext
            };
            if (requestStage) failStage(requestStage, error, context);
            else capture(error, context);
          }
          throw error;
        });
      };
      Object.defineProperty(wrappedFetch, "__bizmindDiagnosticsWrapped", { value: true });
      win.fetch = wrappedFetch;
    }

    function init() {
      if (initialized || disposed) return false;
      initialized = true;
      listen(win, "error", captureWindowError, true);
      listen(win, "unhandledrejection", event => {
        capture(event?.reason || new Error("Unhandled promise rejection"), {
          category: "javascript",
          type: "unhandled-rejection"
        });
      });
      listen(win, "offline", () => capture(new Error("Browser network connection is offline"), {
        category: "network", type: "network-offline", severity: "warning"
      }));
      listen(win, "online", () => capture(new Error("Browser network connection restored"), {
        category: "network", type: "network-restored", severity: "info"
      }));
      installFetch();
      return true;
    }

    function getSnapshot(limit = 50) {
      const count = Math.max(0, Number(limit) || 0);
      if (!count) return [];
      return errors.slice(-count).map(item => ({
        ...item, source: { ...item.source }, context: { ...item.context }
      }));
    }

    function getStats() {
      return Object.freeze({
        total: sequence,
        retained: errors.length,
        byCategory: Object.freeze({ ...counts }),
        latest: errors.length ? getSnapshot(1)[0] : null
      });
    }

    function subscribe(listener) {
      if (typeof listener !== "function" || disposed) return () => {};
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    }

    function clear() {
      errors.length = 0;
      for (const key of Object.keys(counts)) delete counts[key];
      journeyStages.length = 0;
      activeStages.length = 0;
      for (const listener of subscribers) { try { listener(null); } catch (_) {} }
      return true;
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      listeners.splice(0).forEach(remove => { try { remove(); } catch (_) {} });
      subscribers.clear();
      activeStages.length = 0;
      if (wrappedFetch && win.fetch === wrappedFetch && originalFetch) win.fetch = originalFetch;
    }

    return Object.freeze({ init, capture, captureResult, track, subscribe, getSnapshot, getStats, getJourneySnapshot, beginStage, completeStage, failStage, runStage, clear, dispose });
  }

  root.BizmindDiagnosticsService = Object.freeze({ create });
})(typeof window !== "undefined" ? window : globalThis);
