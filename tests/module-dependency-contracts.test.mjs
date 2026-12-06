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

function lazyModuleSources() {
  const declaration = html.match(/const __LAZY_STARTUP_MODULES=Object\.freeze\(\{([\s\S]*?)\}\);/);
  if (!declaration) return [];
  return [...declaration[1].matchAll(/:\s*["']\.\/([^"']+\.js)["']/g)]
    .map(([, src]) => src);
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

test("eager script order and deferred startup module declarations match the dependency contracts", () => {
  const sources = scriptSources();
  const lazySources = lazyModuleSources();
  const eagerContracts = contracts.modules.filter(item => !item.loadMode);
  const lazyContracts = contracts.modules.filter(item => !!item.loadMode);
  const eagerPaths = new Set(eagerContracts.map(item => item.path));

  for (const item of eagerContracts) {
    assert.ok(sources.includes(item.path), item.path + " is not loaded eagerly by index.html");
  }
  const eagerModuleOrder = sources.filter(source => eagerPaths.has(source));
  const sortedEager = [...eagerContracts].sort((a, b) => a.loadOrder - b.loadOrder);
  assert.deepEqual(eagerModuleOrder, sortedEager.map(item => item.path),
    "eager index.html script order drifted from the reviewed dependency contract");

  for (const item of lazyContracts) {
    assert.ok(["idle", "on-demand"].includes(item.loadMode), item.path + " has an unsupported lazy loadMode");
    assert.ok(lazySources.includes(item.path), item.path + " is missing from the lazy startup module map");
  }
  for (const item of contracts.modules) {
    const eagerCount = sources.filter(source => source === item.path).length;
    const lazyCount = lazySources.filter(source => source === item.path).length;
    assert.equal(eagerCount + lazyCount, 1, item.path + " must be declared exactly once as eager or lazy");
  }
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
