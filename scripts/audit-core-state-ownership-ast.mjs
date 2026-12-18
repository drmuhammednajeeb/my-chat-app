import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "acorn";

const root = process.cwd();
const moduleDir = join(root, "modules");
const moduleFiles = readdirSync(moduleDir).filter(name => name.endsWith(".js")).sort().map(name => join("modules", name));
const htmlFiles = ["index.html", "index.template.html"];
const mutationMethods = new Set(["push", "pop", "shift", "unshift", "splice", "sort", "reverse", "copyWithin", "fill", "set", "add", "delete", "clear"]);
const findings = [];
const parseErrors = [];
let analyzedInlineScriptCount = 0;

function staticProperty(node) {
  if (!node || node.type !== "MemberExpression") return null;
  if (!node.computed && node.property.type === "Identifier") return node.property.name;
  if (node.computed && node.property.type === "Literal" && (typeof node.property.value === "string" || typeof node.property.value === "number")) return String(node.property.value);
  return null;
}

function stateRoot(node, aliases) {
  return node?.type === "Identifier" && (node.name === "state" || aliases.has(node.name));
}

function stateProperty(node, aliases) {
  let current = node;
  let property = null;
  while (current?.type === "MemberExpression") {
    property = staticProperty(current);
    current = current.object;
  }
  return stateRoot(current, aliases) ? property : null;
}

function parseSource(source, filename, offset = 0) {
  let ast;
  try {
    ast = parse(source, { ecmaVersion: "latest", sourceType: "script", allowReturnOutsideFunction: true, allowAwaitOutsideFunction: true, allowHashBang: true, locations: true });
  } catch (error) {
    parseErrors.push({ file: filename, line: error.loc?.line ?? null, message: error.message });
    return;
  }

  const aliases = new Set();
  const propertyAliases = new Map();
  const rows = new Map();
  const record = (property, kind, node, detail) => {
    const key = property ?? "<dynamic>";
    if (!rows.has(key)) rows.set(key, { property: key, reads: 0, writes: 0, mutations: 0, sites: [] });
    const row = rows.get(key);
    if (kind === "read") row.reads++;
    if (kind === "write") row.writes++;
    if (kind === "mutation") { row.reads++; row.writes++; row.mutations++; }
    if (row.sites.length < 30) row.sites.push({ line: (node.loc?.start.line ?? 1) + offset, kind, detail });
  };

  function registerPattern(pattern, sourceNode) {
    if (pattern?.type === "Identifier" && sourceNode?.type === "Identifier" && (sourceNode.name === "state" || aliases.has(sourceNode.name))) {
      aliases.add(pattern.name);
      return;
    }
    if (pattern?.type === "Identifier" && sourceNode?.type === "MemberExpression") {
      const property = stateProperty(sourceNode, aliases);
      if (property !== null) propertyAliases.set(pattern.name, property);
    }
    if (pattern?.type === "ObjectPattern" && sourceNode?.type === "Identifier" && (sourceNode.name === "state" || aliases.has(sourceNode.name))) {
      for (const property of pattern.properties) {
        if (property.type !== "Property") continue;
        const name = property.computed ? (property.key.type === "Literal" ? String(property.key.value) : null) : (property.key.name ?? property.key.value);
        const target = property.value.type === "AssignmentPattern" ? property.value.left : property.value;
        if (target.type === "Identifier" && name != null) propertyAliases.set(target.name, name);
      }
    }
  }

  function visit(node, parent = null, key = null) {
    if (!node || typeof node !== "object") return;
    if (node.type === "VariableDeclarator") registerPattern(node.id, node.init);
    if (node.type === "AssignmentExpression" && node.operator === "=" && node.left.type === "Identifier") registerPattern(node.left, node.right);

    if (node.type === "MemberExpression" && stateRoot(node.object, aliases)) {
      const property = staticProperty(node);
      let kind = "read";
      let detail = "member-access";
      if (parent?.type === "AssignmentExpression" && key === "left") {
        kind = parent.operator === "=" ? "write" : "mutation";
        detail = "assignment:" + parent.operator;
      } else if (parent?.type === "UpdateExpression" && key === "argument") {
        kind = "mutation"; detail = "update:" + parent.operator;
      } else if (parent?.type === "UnaryExpression" && parent.operator === "delete") {
        kind = "write"; detail = "delete";
      } else if (parent?.type === "CallExpression" && key === "callee") {
        const method = staticProperty(node);
        if (mutationMethods.has(method)) { kind = "mutation"; detail = "method:" + method; }
      }
      record(property, kind, node, detail);
    }

    if (node.type === "CallExpression" && node.callee?.type === "MemberExpression" && mutationMethods.has(staticProperty(node.callee))) {
      const method = staticProperty(node.callee);
      const property = stateProperty(node.callee.object, aliases);
      if (property !== null) record(property, "mutation", node, "collection-method:" + method);
      else if (node.callee.object?.type === "Identifier" && propertyAliases.has(node.callee.object.name)) {
        record(propertyAliases.get(node.callee.object.name), "mutation", node, "destructured-collection-method:" + method);
      }
    }

    if (node.type === "Identifier" && propertyAliases.has(node.name)) {
      const isWrite = (parent?.type === "AssignmentExpression" && key === "left") || (parent?.type === "UpdateExpression" && key === "argument");
      if (parent?.type !== "VariableDeclarator" && parent?.type !== "Property" && parent?.type !== "ObjectPattern") {
        record(propertyAliases.get(node.name), isWrite ? "write" : "read", node, "destructured-alias:" + node.name);
      }
    }

    for (const childKey of Object.keys(node)) {
      if (childKey === "loc" || childKey === "start" || childKey === "end") continue;
      const value = node[childKey];
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child.type === "string") visit(child, node, childKey);
      } else if (value && typeof value.type === "string") {
        visit(value, node, childKey);
      }
    }
  }

  visit(ast);
  for (const row of rows.values()) findings.push({ file: filename, ...row });
}

for (const file of moduleFiles) parseSource(readFileSync(join(root, file), "utf8"), file);
for (const file of htmlFiles) {
  const html = readFileSync(join(root, file), "utf8");
  const scriptPattern = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let match;
  let inlineIndex = 0;
  while ((match = scriptPattern.exec(html))) {
    const attrs = match[1];
    if (/\bsrc\s*=/.test(attrs)) continue;
    const type = attrs.match(/\btype\s*=\s*["']([^"']+)["']/i)?.[1]?.toLowerCase();
    if (type && !["text/javascript", "application/javascript", "text/ecmascript", "application/ecmascript", "module"].includes(type)) continue;
    inlineIndex++;
    analyzedInlineScriptCount++;
    const before = html.slice(0, match.index);
    const lineOffset = (before.match(/\n/g) ?? []).length;
    parseSource(match[2], file + "#inline-script-" + inlineIndex, lineOffset);
  }
}

const propertySummary = new Map();
for (const finding of findings) {
  const current = propertySummary.get(finding.property) || {
    property: finding.property,
    reads: 0,
    writes: 0,
    mutations: 0,
    findingCount: 0,
    sourceFiles: new Set(),
    moduleFiles: new Set(),
    inlineHtmlFiles: new Set()
  };
  current.reads += finding.reads;
  current.writes += finding.writes;
  current.mutations += finding.mutations;
  current.findingCount++;
  current.sourceFiles.add(finding.file);
  if (finding.file.startsWith("modules/")) current.moduleFiles.add(finding.file);
  else current.inlineHtmlFiles.add(finding.file.split("#")[0]);
  propertySummary.set(finding.property, current);
}
const aggregatedProperties = Array.from(propertySummary.values())
  .map(row => ({
    ...row,
    sourceFiles: Array.from(row.sourceFiles).sort(),
    moduleFiles: Array.from(row.moduleFiles).sort(),
    inlineHtmlFiles: Array.from(row.inlineHtmlFiles).sort()
  }))
  .sort((a, b) => b.writes - a.writes || b.mutations - a.mutations || b.reads - a.reads || a.property.localeCompare(b.property));

const summary = {
  parser: "acorn",
  parserVersion: "8.15.0",
  analyzedModuleCount: moduleFiles.length,
  analyzedHtmlCount: htmlFiles.length,
  analyzedInlineScriptCount,
  propertyCount: aggregatedProperties.length,
  findingCount: findings.length,
  parseErrorCount: parseErrors.length,
  aggregatedProperties,
  findings,
  parseErrors
};
process.stdout.write(JSON.stringify(summary, null, 2) + "\n");
if (parseErrors.length) process.exitCode = 1;
