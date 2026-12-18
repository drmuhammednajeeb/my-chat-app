import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const auditPath = fileURLToPath(new URL("./audit-index-architecture.mjs", import.meta.url));

function makeFixture({ includePerformanceAnalytics = true, duplicateIds = false, mainInlineChars = 120 } = {}) {
  const modules = [
    "./modules/signup-name-validation.js",
    "./lazy-module-loader.js",
    "./modules/password-strength.js",
    "./modules/runtime-config.js",
    ...(includePerformanceAnalytics ? ["./modules/performance-analytics.js"] : []),
    "./modules/a.js", "./modules/b.js", "./modules/c.js", "./modules/d.js",
    "./modules/e.js", "./modules/f.js", "./modules/g.js", "./modules/h.js", "./modules/i.js", "./modules/j.js"
  ];
  const moduleTags = modules.map((path) => `<script type="module" src="${path}"></script>`).join("\n");
  const duplicate = duplicateIds ? '<div id="same"></div><div id="same"></div>' : '<div id="one"></div>';
  const loaderCall = 'window.BizmindLazyModuleLoader.load("conversationSearch"); ';
  const mainMarker = "window.__bootMainScriptStarted = true;";
  const mainBody = loaderCall + " ".repeat(Math.max(0, mainInlineChars - loaderCall.length - mainMarker.length)) + mainMarker;
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>${moduleTags}</head>
<body>${duplicate}
<script>${mainBody}</script>
</body>
</html>`;
}

function runAudit(options) {
  const directory = mkdtempSync(join(tmpdir(), "architecture-audit-"));
  const fixturePath = join(directory, "fixture.html");
  try {
    writeFileSync(fixturePath, makeFixture(options), "utf8");
    const result = spawnSync(process.execPath, [auditPath, fixturePath], { encoding: "utf8" });
    assert.equal(result.error, undefined, result.error?.message);
    const report = JSON.parse(result.stdout);
    return { ...result, report };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("reports every registered check and exits successfully when all checks pass", () => {
  const result = runAudit({});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.report.summary.total, result.report.checks.length);
  assert.equal(result.report.summary.failed, 0);
  assert.equal(result.report.summary.passed, result.report.summary.total);
  assert.equal(
    result.report.checks.some(({ name }) => name === "Performance analytics module precedes core"),
    true
  );
});

test("fails the process when the final performance-analytics check fails", () => {
  const result = runAudit({ includePerformanceAnalytics: false });
  assert.equal(result.status, 1);
  assert.equal(result.report.summary.total, result.report.checks.length);
  assert.equal(result.report.summary.failed, 1);
  assert.equal(result.report.summary.passed, result.report.summary.total - 1);
  assert.equal(
    result.report.checks.find(({ name }) => name === "Performance analytics module precedes core").pass,
    false
  );
});

test("fails on duplicate static IDs and includes the failure in the summary", () => {
  const result = runAudit({ duplicateIds: true });
  assert.equal(result.status, 1);
  assert.equal(result.report.summary.failed, 1);
  assert.equal(result.report.checks.find(({ name }) => name === "No duplicate static IDs").pass, false);
});


test("fails when the main inline application script exceeds the 215000-character architecture ceiling", () => {
  const result = runAudit({ mainInlineChars: 215001 });
  assert.equal(result.status, 1);
  assert.equal(result.report.summary.failed, 1);
  assert.equal(
    result.report.checks.find(({ name }) => name === "Main inline script within interim ceiling").pass,
    false
  );
});

test("returns exit code 2 with a diagnostic when the audit input cannot be read", () => {
  const directory = mkdtempSync(join(tmpdir(), "architecture-audit-missing-"));
  const missingPath = join(directory, "missing.html");
  try {
    const result = spawnSync(process.execPath, [auditPath, missingPath], { encoding: "utf8" });
    assert.equal(result.error, undefined, result.error?.message);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Unable to read audit input/);
    assert.ok(result.stderr.includes("missing.html"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
