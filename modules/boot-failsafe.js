(function (root) {
  "use strict";

  const DEFAULT_DELAY_MS = 15000;
  const FAILURE_MESSAGE = "تعذر إكمال تهيئة التطبيق تلقائياً. يمكنك إعادة تحميل الصفحة والمحاولة مجدداً.";

  function releaseBoot(doc, reason) {
    const html = doc && doc.documentElement;
    if (!html || !html.classList || !html.classList.contains("auth-booting")) return false;

    html.classList.remove("auth-booting");
    if (html.dataset) html.dataset.bootFailsafe = reason || "unknown";

    const bootScreen = doc.getElementById("boot-screen");
    if (bootScreen) {
      bootScreen.hidden = true;
      bootScreen.setAttribute("aria-hidden", "true");
    }

    const auth = doc.getElementById("auth");
    const app = doc.getElementById("app");
    const appIsHidden = !app || app.classList.contains("hidden");
    if (auth && appIsHidden) {
      auth.classList.remove("hidden");
      const error = doc.getElementById("authError");
      if (error && !String(error.textContent || "").trim()) {
        error.textContent = FAILURE_MESSAGE;
        error.classList.remove("hidden");
      }
    }
    return true;
  }

  function install(doc, win, options) {
    if (!doc || !win || !doc.documentElement || !win.setTimeout) {
      throw new TypeError("Boot failsafe requires a document and window.");
    }

    const config = options || {};
    const requestedDelay = Number(config.delayMs);
    const delayMs = Number.isFinite(requestedDelay) && requestedDelay >= 0
      ? requestedDelay
      : DEFAULT_DELAY_MS;
    let finished = false;
    let timer = null;

    function cleanup() {
      if (timer !== null) {
        win.clearTimeout(timer);
        timer = null;
      }
      win.removeEventListener?.("error", onError);
      win.removeEventListener?.("unhandledrejection", onRejection);
    }

    function release(reason) {
      if (finished) return false;
      const released = releaseBoot(doc, reason);
      finished = true;
      cleanup();
      return released;
    }

    function onError(event) {
      // Ignore resource-load errors; release only for script/runtime exceptions.
      if (event && (event.error || typeof event.message === "string")) {
        release("runtime-error");
      }
    }

    function onRejection() {
      release("unhandled-rejection");
    }

    win.addEventListener?.("error", onError);
    win.addEventListener?.("unhandledrejection", onRejection);
    timer = win.setTimeout(() => release("timeout"), delayMs);

    return Object.freeze({
      release,
      dispose() {
        if (finished) return false;
        finished = true;
        cleanup();
        return true;
      }
    });
  }

  const api = Object.freeze({ install, releaseBoot, DEFAULT_DELAY_MS });
  if (typeof module === "object" && module.exports) module.exports = api;
  root.BizmindBootFailsafe = api;
  if (root.document && typeof root.setTimeout === "function") {
    try { install(root.document, root); }
    catch (error) { root.console?.error?.("Boot failsafe could not be installed:", error); }
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
