import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../modules/password-reset-cooldown.js", import.meta.url), "utf8");
const template = readFileSync(new URL("../index.template.html", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const contracts = JSON.parse(readFileSync(new URL("../docs/module-dependency-contracts.json", import.meta.url), "utf8"));

function createHarness(options = {}) {
  let now = 1_800_000_000_000;
  let nextTimer = 1;
  const timers = new Map();
  const values = new Map();
  const storage = {
    getItem(key) { if (options.readThrows) throw new Error("storage unavailable"); return values.get(key) ?? null; },
    setItem(key, value) { if (options.writeThrows) throw new Error("storage unavailable"); values.set(key, String(value)); },
    removeItem(key) { if (options.removeThrows) throw new Error("storage unavailable"); values.delete(key); }
  };
  const button = { disabled: false, textContent: "" };
  const label = { hidden: true, textContent: "", innerHTML: "" };
  let email = "  PERSON@example.com  ";
  const sandbox = { window: {}, Map, Number, String, Object, TypeError, Error, Math };
  vm.runInNewContext(source, sandbox);
  const api = sandbox.window.BizmindPasswordResetCooldown;
  const controller = api.create({
    storage, now: () => now,
    setInterval(callback, delay) { const id = nextTimer++; timers.set(id, { callback, delay }); return id; },
    clearInterval(id) { timers.delete(id); },
    getEmail: () => email, getButton: () => button, getLabel: () => label,
    cooldownMs: options.cooldownMs ?? 600_000
  });
  return {
    api, controller, button, label, values, timers,
    setNow(value) { now = value; },
    setEmail(value) { email = value; },
    tick() { for (const timer of [...timers.values()]) timer.callback(); }
  };
}

test("module exposes a frozen classic-script facade and is registered after Core and initialized before user interaction", () => {
  const harness = createHarness();
  assert.equal(Object.isFrozen(harness.api), true);
  assert.equal(Object.isFrozen(harness.controller), true);
  assert.match(template, /<script src="\.\/modules\/password-reset-cooldown\.js"><\/script>/);
  assert.match(html, /<script src="\.\/modules\/password-reset-cooldown\.js"><\/script>/);
  assert.doesNotMatch(template, /resetCountdownTimer|resetCooldownKey|RESET_COOLDOWN_MS/);
  assert.doesNotMatch(html, /resetCountdownTimer|resetCooldownKey|RESET_COOLDOWN_MS/);
  assert.ok(template.indexOf("./modules/password-reset-cooldown.js") > template.indexOf("__bootMainScriptStarted"));
  assert.ok(template.indexOf("./modules/password-reset-cooldown.js") < template.indexOf("resetCooldownController = window.BizmindPasswordResetCooldown.create"));
  assert.ok(html.indexOf("./modules/password-reset-cooldown.js") > html.indexOf("__bootMainScriptStarted"));
  assert.ok(html.indexOf("./modules/password-reset-cooldown.js") < html.indexOf("resetCooldownController = window.BizmindPasswordResetCooldown.create"));
  const contract = contracts.modules.find(item => item.path === "modules/password-reset-cooldown.js");
  assert.ok(contract);
  assert.equal(contract.loadOrder, 61);
  assert.equal(contract.dependencyMode, "injected");
  assert.deepEqual(contract.dependsOn, [
    "deps.storage", "deps.now", "deps.setInterval", "deps.clearInterval",
    "deps.getEmail", "deps.getButton", "deps.getLabel"
  ]);
});

test("formats remaining time using ceiling seconds and clamps expired values", () => {
  const { api } = createHarness();
  assert.equal(api.formatRemaining(60_001), "01:01");
  assert.equal(api.formatRemaining(60_000), "01:00");
  assert.equal(api.formatRemaining(1), "00:01");
  assert.equal(api.formatRemaining(0), "00:00");
  assert.equal(api.formatRemaining(-5_000), "00:00");
});

test("stores a normalized email key and updates countdown UI without exposing timer state", () => {
  const h = createHarness();
  const expiry = h.controller.start(" PERSON@example.com ");
  assert.equal(expiry, 1_800_000_600_000);
  assert.equal(h.values.get("bizmindmakers-password-reset-until:person@example.com"), String(expiry));
  assert.equal(h.button.disabled, true);
  assert.equal(h.button.textContent, "يمكنك إعادة الإرسال بعد");
  assert.equal(h.label.hidden, false);
  assert.match(h.label.innerHTML, /10:00/);
  assert.equal(h.timers.size, 1);
  assert.equal(h.controller.readExpiry("PERSON@example.com"), expiry);
});

test("countdown expiry restores the button, clears the label, storage and owned timer", () => {
  const h = createHarness();
  h.controller.start("person@example.com");
  h.setNow(1_800_000_600_000);
  h.tick();
  assert.equal(h.button.disabled, false);
  assert.equal(h.button.textContent, "نسيت كلمة المرور؟");
  assert.equal(h.label.hidden, true);
  assert.equal(h.label.textContent, "");
  assert.equal(h.values.size, 0);
  assert.equal(h.timers.size, 0);
});

test("read failures fail open while write failures return the established user-facing error", () => {
  const readFailure = createHarness({ readThrows: true });
  assert.equal(readFailure.controller.readExpiry("person@example.com"), 0);
  const writeFailure = createHarness({ writeThrows: true });
  assert.throws(() => writeFailure.controller.start("person@example.com"),
    /تعذر حفظ مؤقت الحماية في المتصفح/);
});

test("dispose is idempotent and releases the controller-owned timer", () => {
  const h = createHarness();
  h.controller.start("person@example.com");
  assert.equal(h.timers.size, 1);
  assert.equal(h.controller.dispose(), true);
  assert.equal(h.controller.dispose(), true);
  assert.equal(h.timers.size, 0);
});
