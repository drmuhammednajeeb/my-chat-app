import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const match = html.match(/<script id="bootFailsafeScript">([\\s\\S]*?)<\\/script>/);
assert.ok(match, "the independent inline boot failsafe must exist in the entry document");
const source = match[1];

function classList(initial = []) {
  const values = new Set(initial);
  return {
    add(value) { values.add(value); },
    remove(value) { values.delete(value); },
    contains(value) { return values.has(value); }
  };
}

function harness() {
  const timers = new Map();
  const listeners = new Map();
  let nextTimer = 0;
  const htmlRoot = { classList: classList(["auth-booting"]), dataset: {} };
  const boot = { hidden: false, attributes: {}, setAttribute(k, v) { this.attributes[k] = v; } };
  const auth = { classList: classList(["hidden"]) };
  const app = { classList: classList(["hidden"]) };
  const error = { textContent: "", classList: classList(["hidden"]) };
  const nodes = new Map([["boot-screen", boot], ["auth", auth], ["app", app], ["authError", error]]);
  const document = { documentElement: htmlRoot, getElementById: id => nodes.get(id) || null };
  const window = {
    document,
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); }
  };
  runInNewContext(source, { window });
  return {
    window, timers, listeners, htmlRoot, boot, auth, app, error,
    fireTimer() { const [id, item] = [...timers.entries()][0] || []; if (item) { timers.delete(id); item.fn(); } }
  };
}

test("startup timeout releases the full-screen overlay and restores login inputs", () => {
  const h = harness();
  assert.equal([...h.timers.values()][0].delay, 15000);
  h.fireTimer();

  assert.equal(h.htmlRoot.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.boot.attributes["aria-hidden"], "true");
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.match(h.error.textContent, /إعادة تحميل الصفحة/);
  assert.equal(h.error.classList.contains("hidden"), false);
  assert.equal(h.htmlRoot.dataset.bootFailsafe, "timeout");
  assert.equal(h.window.__BIZMIND_BOOT_FAILSAFE__.release("late"), false);
});

test("a JavaScript runtime exception releases the overlay immediately", () => {
  const h = harness();
  h.listeners.get("error")({ error: new Error("startup failed"), message: "startup failed" });

  assert.equal(h.htmlRoot.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.equal(h.htmlRoot.dataset.bootFailsafe, "runtime-error");
  assert.equal(h.timers.size, 0);
});

test("an unhandled startup rejection releases the overlay immediately", () => {
  const h = harness();
  h.listeners.get("unhandledrejection")({ reason: new Error("workspace startup rejected") });

  assert.equal(h.htmlRoot.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.equal(h.htmlRoot.dataset.bootFailsafe, "unhandled-rejection");
  assert.equal(h.timers.size, 0);
});

test("normal boot completion is not overridden by the failsafe", () => {
  const h = harness();
  h.htmlRoot.classList.remove("auth-booting");
  h.fireTimer();

  assert.equal(h.boot.hidden, false);
  assert.equal(h.auth.classList.contains("hidden"), true);
  assert.equal(h.htmlRoot.dataset.bootFailsafe, undefined);
});

test("recovery does not reveal login over an already visible application", () => {
  const h = harness();
  h.app.classList.remove("hidden");
  h.window.__BIZMIND_BOOT_FAILSAFE__.release("runtime-error");

  assert.equal(h.htmlRoot.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.auth.classList.contains("hidden"), true);
  assert.equal(h.error.textContent, "");
});
