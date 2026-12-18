import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

test("AST ownership audit parses every extracted module and both application HTML entrypoints", () => {
  const result = spawnSync(process.execPath, ["scripts/audit-core-state-ownership-ast.mjs"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.parser, "acorn");
  assert.equal(report.parserVersion, "8.15.0");
  assert.equal(report.analyzedModuleCount, 57);
  assert.equal(report.analyzedHtmlCount, 2);
  assert.ok(report.analyzedInlineScriptCount > 0);
  assert.equal(report.parseErrorCount, 0, JSON.stringify(report.parseErrors));
  assert.ok(report.findings.length > 0, "the AST audit must report state access sites");
  assert.equal(report.findingCount, report.findings.length);
  assert.equal(report.propertyCount, new Set(report.findings.map(row => row.property)).size);
  assert.ok(report.aggregatedProperties.some(row => row.property === "messages" && row.writes >= 0));
  assert.ok(report.aggregatedProperties.every(row => Array.isArray(row.moduleFiles) && Array.isArray(row.inlineHtmlFiles)));
  assert.ok(report.findings.every(row => row.file && row.property && Number.isInteger(row.reads) && Number.isInteger(row.writes)));
});

test("AST audit distinguishes reads, direct writes, and collection mutations", () => {
  const result = spawnSync(process.execPath, ["scripts/audit-core-state-ownership-ast.mjs"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.ok(report.findings.some(row => row.reads > 0), "reader inventory is empty");
  assert.ok(report.findings.some(row => row.writes > 0), "writer inventory is empty");
  assert.ok(report.findings.some(row => row.mutations > 0), "collection mutation inventory is empty");
});
