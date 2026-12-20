import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const contracts = JSON.parse(read("docs/module-dependency-contracts.json"));
const html = read("index.html");

function scriptSources() {
  return [...html.matchAll(/<script\b[^>]*src=["']([^"']+)["'][^>]*>/gi)]
    .map(([, src]) => src.replace(/^\.\//, ""));
}

test("dependency contract registry covers every extracted JavaScript module exactly once", () => {
  const actual = readdirSync(new URL("modules/", root)).filter(name => name.endsWith(".js")).map(name => "modules/" + name).sort();
  const declared = contracts.modules.map(item => item.path).sort();
  assert.deepEqual(declared, actual, "new or removed modules require an explicit contract update");
  assert.equal(new Set(declared).size, declared.length, "module paths must be unique");
});

test("every module contract is explicit, ordered, and backed by an existing file", () => {
  const orders = contracts.modules.map(item => item.loadOrder);
  assert.equal(new Set(orders).size, orders.length, "loadOrder values must be unique");
  for (const item of contracts.modules) {
    assert.ok(Number.isInteger(item.loadOrder) && item.loadOrder > 0, item.path + " requires a positive loadOrder");
    assert.ok(Array.isArray(item.dependsOn), item.path + " requires an explicit dependsOn array");
    assert.ok(item.dependsOn.every(dep => typeof dep === "string" && dep.length), item.path + " has an invalid dependency");
    assert.doesNotThrow(() => read(item.path), "missing module file: " + item.path);
  }
});

test("classic-script load order in HTML matches the dependency contract registry", () => {
  const sources = scriptSources();
  const eagerModules = contracts.modules.filter(item => !["on-demand", "idle"].includes(item.loadingMode));
  const positions = eagerModules.map(item => ({ ...item, index: sources.indexOf(item.path) }));
  for (const item of positions) assert.notEqual(item.index, -1, item.path + " is not loaded by index.html");
  const sorted = [...positions].sort((a, b) => a.loadOrder - b.loadOrder);
  assert.deepEqual(sorted.map(item => item.path), [...positions].sort((a, b) => a.index - b.index).map(item => item.path),
    "index.html script order drifted from the reviewed dependency contract");
  for (const item of eagerModules) {
    assert.equal(sources.filter(source => source === item.path).length, 1, item.path + " must be loaded exactly once");
  }
  const lazySearch = contracts.modules.find(item => item.path === "modules/conversation-search.js");
  assert.equal(lazySearch.loadingMode, "on-demand");
  assert.equal(sources.includes(lazySearch.path), false, "on-demand modules must not be eagerly loaded");
  assert.ok(read("lazy-module-loader.js").includes("conversationSearch:Object.freeze"));
  assert.ok(read("service-worker.js").includes("./modules/conversation-search.js"));
  const idleUpdater = contracts.modules.find(item => item.path === "modules/app-updater.js");
  assert.equal(idleUpdater.loadingMode, "idle");
  assert.equal(sources.includes(idleUpdater.path), false, "idle modules must not be loaded as eager script tags");
  assert.ok(read("lazy-module-loader.js").includes("appUpdater:Object.freeze"));
  assert.ok(read("service-worker.js").includes("./modules/app-updater.js"), "idle module must remain available offline");
  assert.match(html, /BizmindLazyModuleLoader\.load\(["']appUpdater["']\)/);
  assert.match(html, /requestIdleCallback\(load,\{timeout:2500\}\)/);
});

test("extracted modules do not silently introduce unmanaged ES module edges", () => {
  for (const item of contracts.modules) {
    const source = read(item.path);
    assert.doesNotMatch(source, /^\s*import\s/m, item.path + " adds an import; update the module graph and contract deliberately");
    assert.doesNotMatch(source, /^\s*export\s/m, item.path + " adds an export; update the module graph and contract deliberately");
  }
});

test("shared runtime dependencies are declared as module contracts", () => {
  for (const item of contracts.modules) {
    const source = read(item.path);
    for (const globalName of ["state", "supabaseClient", "toast"]) {
      if (new RegExp("\\b" + globalName + "\\b").test(source)) {
        const dependencyName = item.dependencyMode === "injected" ? "deps." + globalName : globalName;
        assert.ok(item.dependsOn.includes(dependencyName),
          item.path + " uses " + globalName + " without declaring " + dependencyName);
      }
    }
  }
});

test("message reactions injects browser dependencies without ambient document or window fallbacks", () => {
  const item = contracts.modules.find(entry => entry.path === "modules/message-reactions.js");
  const source = read(item.path);
  assert.equal(item.dependencyMode, "injected");
  assert.ok(item.dependsOn.includes("deps.document"));
  assert.ok(item.dependsOn.includes("deps.window"));
  assert.match(source, /const documentRef = deps\?\.document \|\| null;/);
  assert.match(source, /const viewport = deps\?\.window \|\| null;/);
});


test("direct module provider edges resolve to registered modules and form an acyclic graph", () => {
  const byPath = new Map(contracts.modules.map(item => [item.path, item]));
  const graph = new Map();
  for (const item of contracts.modules) {
    const providers = item.moduleDependencies ?? [];
    assert.ok(Array.isArray(providers), item.path + " moduleDependencies must be an array");
    assert.equal(new Set(providers).size, providers.length, item.path + " repeats a provider module");
    for (const provider of providers) {
      assert.ok(byPath.has(provider), item.path + " references an unregistered provider: " + provider);
    }
    graph.set(item.path, providers);
  }

  const visiting = new Set();
  const visited = new Set();
  function visit(path, chain = []) {
    assert.ok(!visiting.has(path), "circular module dependency: " + [...chain, path].join(" -> "));
    if (visited.has(path)) return;
    visiting.add(path);
    for (const provider of graph.get(path) ?? []) visit(provider, [...chain, path]);
    visiting.delete(path);
    visited.add(path);
  }
  for (const path of graph.keys()) visit(path);
});

test("known direct facade dependencies are represented as provider edges, not ambient-name guesses", () => {
  assert.deepEqual(
    contracts.modules.find(item => item.path === "modules/profile-status-and-conversation-images.js").moduleDependencies,
    ["modules/conversation-image-policy.js"]
  );
  assert.deepEqual(
    contracts.modules.find(item => item.path === "modules/conversation-navigation-controller.js").moduleDependencies,
    ["modules/status-workspace.js", "modules/user-directory-data-controller.js"]
  );
  assert.deepEqual(
    contracts.modules.find(item => item.path === "modules/user-directory-data-controller.js").moduleDependencies,
    ["modules/user-directory-query-policy.js"]
  );
});

test("diagnostics controller uses its injected state and browser capabilities", () => {
  const item = contracts.modules.find(entry => entry.path === "modules/diagnostics-controller.js");
  const source = read(item.path);
  assert.equal(item.dependencyMode, "injected");
  for (const dependency of ["deps.state", "deps.diagnosticsState", "deps.document", "deps.window", "deps.$", "deps.performanceSummary"]) {
    assert.ok(item.dependsOn.includes(dependency), "diagnostics contract is missing " + dependency);
  }
  assert.doesNotMatch(source, /global\.(?:getComputedStyle|MutationObserver)/,
    "diagnostics must use its injected window rather than ambient browser globals");
});
