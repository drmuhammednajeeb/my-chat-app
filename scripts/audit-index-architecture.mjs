#!/usr/bin/env node
import { readFileSync } from "node:fs";

const inputPath = process.argv[2] || "index.html";
let html;

try {
  html = readFileSync(inputPath, "utf8");
} catch (error) {
  console.error(`Unable to read audit input "${inputPath}": ${error.message}`);
  process.exit(2);
}

const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .map(([, attrs, body]) => ({ attrs, body }));
const inline = scripts.filter(({ attrs, body }) => !/\bsrc\s*=/.test(attrs) && body.trim());
const main = inline.find(({ body }) => body.includes("__bootMainScriptStarted"));
const checks = [];
const add = (name, pass, detail) => checks.push({ name, pass: Boolean(pass), detail });

add(
  "Arabic RTL contract",
  /<html[^>]*lang="ar"[^>]*dir="rtl"/i.test(html),
  "Arabic RTL remains declared."
);
add(
  "Main inline script identified",
  Boolean(main),
  "Main inline application script identified."
);
add(
  "Main inline script within interim ceiling",
  Boolean(main) && main.body.length <= 260000,
  main ? `${main.body.length} chars; ceiling 260000` : "not identified"
);
add(
  "No duplicate static IDs",
  (() => {
    const ids = [...html.matchAll(/\sid=["']([^"']+)["']/g)].map((match) => match[1]);
    return new Set(ids).size === ids.length;
  })(),
  "Static IDs are unique."
);
add(
  "No inline event-handler attributes",
  !/\son(?:click|input|change|submit|keydown|keyup|load)\s*=/.test(html),
  "Inline HTML handlers absent."
);

const moduleScriptCount = scripts.filter(
  ({ attrs }) => /\bsrc\s*=/.test(attrs) && /\.\/modules\//.test(attrs)
).length;
add(
  "At least 13 module script references",
  moduleScriptCount >= 13,
  `${moduleScriptCount} module script references detected; minimum 13.`
);

const beforeMain = (modulePath) => {
  const moduleIndex = html.indexOf(modulePath);
  const mainIndex = html.indexOf("__bootMainScriptStarted");
  return moduleIndex >= 0 && mainIndex >= 0 && moduleIndex < mainIndex;
};

add(
  "Signup name-validation module precedes core",
  beforeMain("./modules/signup-name-validation.js"),
  "Extracted signup-name utility loads before consumer."
);
const conversationSearchLazy = /conversationSearch:\s*["']\.\/modules\/conversation-search\.js["']/.test(html)
  && html.indexOf("await loadStartupModule('conversationSearch')") >= 0
  && html.indexOf("await loadStartupModule('conversationSearch')") < html.indexOf("BizmindConversationSearch.searchConversationMessages");
add(
  "Conversation search module is available before use",
  beforeMain("./modules/conversation-search.js") || conversationSearchLazy,
  conversationSearchLazy ? "Extracted search module is loaded on demand before its first consumer." : "Extracted search module loads before consumer."
);
add(
  "Password module precedes core",
  beforeMain("./modules/password-strength.js"),
  "Extracted utility loads before consumer."
);
add(
  "Runtime config precedes core",
  beforeMain("./modules/runtime-config.js"),
  "Config script precedes core."
);
add(
  "Performance analytics module precedes core",
  beforeMain("./modules/performance-analytics.js"),
  "Analytics module loads before consumer."
);

// Build the report only after every check has been registered.
const failed = checks.filter(({ pass }) => !pass).length;
const report = {
  checks,
  summary: {
    total: checks.length,
    passed: checks.length - failed,
    failed
  }
};

console.log(JSON.stringify(report, null, 2));
if (failed > 0) process.exitCode = 1;
