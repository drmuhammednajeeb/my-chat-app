import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const source = read("../modules/user-directory-query-policy.js");
const controller = read("../modules/user-directory-data-controller.js");
const html = read("../index.html");
const worker = read("../service-worker.js");
const contracts = JSON.parse(read("../docs/module-dependency-contracts.json"));

function loadPolicy() {
  const context = vm.createContext({});
  vm.runInContext(source, context);
  return context.BizmindUserDirectoryQueryPolicy;
}

test("directory query policy is frozen, DOM-free, and loaded before its controller", () => {
  const policy = loadPolicy();
  assert.equal(Object.isFrozen(policy), true);
  assert.equal(typeof policy.buildDirectoryQuery, "function");
  assert.ok(html.indexOf("./modules/user-directory-query-policy.js") < html.indexOf("./modules/user-directory-data-controller.js"));
  assert.equal(contracts.modules.find(item => item.path === "modules/user-directory-query-policy.js")?.loadOrder, 36);
  assert.equal(contracts.modules.find(item => item.path === "modules/user-directory-data-controller.js")?.loadOrder, 37);
  assert.match(worker, /new URL\(["']\.\/modules\/user-directory-query-policy\.js["'], base\)\.href/);
  assert.match(worker, /CACHE_VERSION = ["']v101["']/);
  assert.doesNotMatch(source, /document|supabase|localStorage|querySelector/);
});

test("Arabic and Persian digits normalize to ASCII without changing Latin digits", () => {
  const policy = loadPolicy();
  assert.equal(policy.normalizeDirectoryDigits("٩٧١۱۲۳ABC"), "971123ABC");
  assert.equal(policy.normalizeDirectorySearch("  مُحَمَّد ٩٧١  "), "مُحَمَّد 971");
});

test("membership parsing and formatting preserve verified-number rules", () => {
  const policy = loadPolicy();
  assert.equal(policy.directoryMembershipDigits("٩٧١-٠٠٠ ٠٠٠-٠٠١"), "971000000001");
  assert.equal(policy.directoryMembershipDigits("971ABC000001"), "");
  assert.equal(policy.formatDirectoryMembershipNumber("٩٧١٠٠٠٠٠٠٠٠١"), "971-000-000-001");
  assert.equal(policy.formatDirectoryMembershipNumber("invalid"), "invalid");
});

test("query policy preserves verified exact and prefix membership lookup and pagination", () => {
  const policy = loadPolicy(), calls = [];
  const query = {
    select(value) { calls.push(["select", value]); return this; },
    neq(...args) { calls.push(["neq", ...args]); return this; },
    eq(...args) { calls.push(["eq", ...args]); return this; },
    ilike(...args) { calls.push(["ilike", ...args]); return this; },
    order(...args) { calls.push(["order", ...args]); return this; },
    range(...args) { calls.push(["range", ...args]); return this; },
    or(...args) { calls.push(["or", ...args]); return this; },
    in(...args) { calls.push(["in", ...args]); return this; }
  };
  const client = { from(table) { calls.push(["from", table]); return query; } };
  assert.equal(policy.buildDirectoryQuery(client, "viewer", "971000000001", "all", [], 0, 49), query);
  assert.ok(calls.some(call => call[0] === "eq" && call[1] === "membership_number_verified" && call[2] === true));
  assert.ok(calls.some(call => call[0] === "eq" && call[1] === "membership_number" && call[2] === "971000000001"));
  calls.length = 0;
  policy.buildDirectoryQuery(client, "viewer", "971000", "all", [], 50, 99);
  assert.ok(calls.some(call => call[0] === "ilike" && call[1] === "membership_number" && call[2] === "971000%"));
  assert.ok(calls.some(call => call[0] === "range" && call[1] === 50 && call[2] === 99));
});

test("name search escapes filter metacharacters and online filter requires IDs", () => {
  const policy = loadPolicy(), calls = [];
  const query = {
    select() { return this; }, neq() { return this; },
    or(value) { calls.push(value); return this; },
    order() { return this; }, range() { return this; },
    in(value, ids) { calls.push(ids); return this; }
  };
  const client = { from() { return query; } };
  policy.buildDirectoryQuery(client, "viewer", "@a_b", "all", [], 0, 49);
  assert.ok(calls[0].includes("a\\_b"));
  assert.equal(policy.buildDirectoryQuery(client, "viewer", "", "online", [], 0, 49), null);
});

test("data controller consumes the policy facade through compatibility delegates", () => {
  assert.match(controller, /root\.BizmindUserDirectoryQueryPolicy/);
  assert.ok(controller.includes("function normalizeDirectoryDigits(value) { return getLegacyPolicy().normalizeDirectoryDigits(value); }"));
  assert.ok(controller.includes("function buildDirectoryQuery(...args) { return getLegacyPolicy().buildDirectoryQuery(...args); }"));
  assert.ok(controller.includes("const state = deps?.state, directoryService = deps?.directoryService, $ = deps?.$;"));
  assert.doesNotMatch(controller, /deps\?\.supabaseClient|client\.from\(/);
  assert.ok(html.indexOf("./services/user-directory-service.js") < html.indexOf("./modules/user-directory-data-controller.js"));
});


test("directory data controller can be evaluated without a preinstalled policy global and requires explicit injection", () => {
  const context = vm.createContext({});
  vm.runInContext(controller, context);
  const api = context.BizmindUserDirectoryData;
  assert.equal(Object.isFrozen(api), true);
  assert.throws(
    () => api.create({ state: {}, $: () => ({}) }),
    /requires state, directoryService and \$/
  );
  const instance = api.create({
    directoryService: { async searchDirectoryPage() { return { data: [], error: null }; } },
    state: {},
    $: () => ({})
  });
  assert.equal(typeof instance.loadDirectory, "function");
});
