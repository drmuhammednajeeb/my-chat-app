import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const bootFailsafe = require("../modules/boot-failsafe.js");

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
  const html = { classList: classList(["auth-booting"]), dataset: {} };
  const boot = { hidden: false, attributes: {}, setAttribute(k, v) { this.attributes[k] = v; } };
  const auth = { classList: classList(["hidden"]) };
  const app = { classList: classList(["hidden"]) };
  const error = { textContent: "", classList: classList(["hidden"]) };
  const nodes = new Map([["boot-screen", boot], ["auth", auth], ["app", app], ["authError", error]]);
  const doc = { documentElement: html, getElementById: id => nodes.get(id) || null };
  const win = {
    setTimeout(fn, delay) { const id = ++nextTimer; timers.set(id, { fn, delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); }
  };
  return {
    doc, win, timers, listeners, html, boot, auth, app, error,
    fireTimer() { const [id, item] = [...timers.entries()][0] || []; if (item) { timers.delete(id); item.fn(); } }
  };
}

test("boot timeout releases the blocking overlay and restores the login form", () => {
  const h = harness();
  const controller = bootFailsafe.install(h.doc, h.win, { delayMs: 15000 });
  h.fireTimer();

  assert.equal(h.html.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.boot.attributes["aria-hidden"], "true");
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.match(h.error.textContent, /إعادة تحميل الصفحة/);
  assert.equal(h.error.classList.contains("hidden"), false);
  assert.equal(h.html.dataset.bootFailsafe, "timeout");
  assert.equal(controller.release("late"), false);
});

test("runtime JavaScript errors release the boot overlay immediately", () => {
  const h = harness();
  bootFailsafe.install(h.doc, h.win, { delayMs: 15000 });
  h.listeners.get("error")({ error: new Error("startup failed"), message: "startup failed" });

  assert.equal(h.html.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.equal(h.html.dataset.bootFailsafe, "runtime-error");
  assert.equal(h.timers.size, 0);
});

test("a completed normal boot is never overridden by the failsafe", () => {
  const h = harness();
  bootFailsafe.install(h.doc, h.win, { delayMs: 15000 });
  h.html.classList.remove("auth-booting");
  h.fireTimer();

  assert.equal(h.boot.hidden, false);
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.equal(h.html.dataset.bootFailsafe, undefined);
});

test("boot recovery does not reveal login over an already visible application", () => {
  const h = harness();
  h.app.classList.remove("hidden");
  bootFailsafe.releaseBoot(h.doc, "runtime-error");

  assert.equal(h.html.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.equal(h.error.textContent, "");
});

test("unhandled startup promise rejections release the boot overlay", () => {
  const h = harness();
  bootFailsafe.install(h.doc, h.win, { delayMs: 15000 });
  h.listeners.get("unhandledrejection")({ reason: new Error("workspace startup rejected") });

  assert.equal(h.html.classList.contains("auth-booting"), false);
  assert.equal(h.boot.hidden, true);
  assert.equal(h.auth.classList.contains("hidden"), false);
  assert.equal(h.html.dataset.bootFailsafe, "unhandled-rejection");
  assert.equal(h.timers.size, 0);
});
