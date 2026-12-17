import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");

function matchingBrace(source, start) {
  let depth = 0;
  let quote = "";
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = start; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];
    if (lineComment) { if (char === "\n") lineComment = false; continue; }
    if (blockComment) { if (char === "*" && next === "/") { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "/" && next === "/") { lineComment = true; i++; continue; }
    if (char === "/" && next === "*") { blockComment = true; i++; continue; }
    if (char === "'" || char === '"' || char === "`") { quote = char; continue; }
    if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return i;
  }
  throw new Error("Unbalanced object literal in HTML source");
}

function topLevelKeys(objectBody) {
  const keys = [];
  let start = 0;
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let i = 0; i <= objectBody.length; i++) {
    const char = objectBody[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "'" || char === '"' || char === "`") { quote = char; continue; }
    if ("{[(".includes(char)) depth++;
    else if ("}])".includes(char)) depth--;
    if ((char === "," && depth === 0) || i === objectBody.length) {
      const part = objectBody.slice(start, i).trim();
      const match = part.match(/^(?:([A-Za-z_$][\w$]*)|["']([^"']+)["'])\s*:/);
      if (match) keys.push(match[1] || match[2]);
      start = i + 1;
    }
  }
  return keys;
}

function inventory(source) {
  const stateMatch = source.match(/const state\s*=\s*\{/);
  assert.ok(stateMatch, "Core state initializer must remain discoverable");
  const objectStart = stateMatch.index + stateMatch[0].length - 1;
  const objectEnd = matchingBrace(source, objectStart);
  const initial = topLevelKeys(source.slice(objectStart + 1, objectEnd));
  const additions = [];
  for (const match of source.matchAll(/Object\.assign\s*\(\s*state\s*,\s*\{/g)) {
    const start = match.index + match[0].lastIndexOf("{");
    additions.push(...topLevelKeys(source.slice(start + 1, matchingBrace(source, start))));
  }
  const initializerKeys = [...new Set([...initial, ...additions])].sort();
  const dottedReferences = [...new Set([...source.matchAll(/\bstate\.([A-Za-z_$][\w$]*)/g)].map(match => match[1]))].sort();
  return {
    initializerKeys,
    dottedReferences,
    overlap: initializerKeys.filter(key => dottedReferences.includes(key)),
    referencedOnly: dottedReferences.filter(key => !initializerKeys.includes(key)),
    initializerOnly: initializerKeys.filter(key => !dottedReferences.includes(key))
  };
}

test("Core ownership snapshot metrics are reproducible and identical in both HTML sources", () => {
  const assembled = inventory(read("index.html"));
  const template = inventory(read("index.template.html"));
  assert.deepEqual(assembled, template, "assembled HTML and template must have identical Core state inventories");
  assert.equal(assembled.initializerKeys.length, 65);
  assert.equal(assembled.dottedReferences.length, 67);
  assert.equal(assembled.overlap.length, 54);
  assert.equal(assembled.referencedOnly.length, 13);
  assert.equal(assembled.initializerOnly.length, 11);
});

test("Core ownership snapshot module count matches the real directory and dependency registry", () => {
  const actual = readdirSync(new URL("../modules/", import.meta.url))
    .filter(name => name.endsWith(".js")).map(name => "modules/" + name).sort();
  const contracts = JSON.parse(read("docs/module-dependency-contracts.json"));
  const declared = contracts.modules.map(item => item.path).sort();
  assert.equal(actual.length, 56);
  assert.deepEqual(declared, actual, "dependency registry must match the actual module directory");
  assert.equal(new Set(declared).size, declared.length, "module paths must be unique");
});

test("ownership map labels the refreshed snapshot and its semantic-audit boundary", () => {
  const map = read("docs/CORE_STATE_OWNERSHIP_MAP.md");
  assert.ok(map.includes("Latest static snapshot verification — 2026-12-17"));
  assert.ok(map.includes("c263bd6cd73e43df7fb83acacf206487f24780e9"));
  assert.match(map, /56 JavaScript files under `modules\//);
  assert.match(map, /does \*\*not\*\* re-run the historical reader\/writer/);
});

test("targeted private owner boundaries and remaining shared mirrors are documented accurately", () => {
  const team = read("modules/team-state-controller.js");
  const notifications = read("modules/notifications-controller.js");
  const directory = read("modules/user-directory-data-controller.js");
  const groupSettings = read("modules/group-settings-state.js");
  const navigation = read("modules/conversation-navigation-controller.js");
  const listPane = read("modules/list-pane-state-controller.js");
  const timeline = read("modules/message-timeline-store.js");
  const messageLoader = read("modules/message-loader.js");
  const customLists = read("modules/custom-lists-controller.js");
  const attachment = read("modules/composer-attachment-state.js");
  const session = read("modules/session-identity-controller.js");
  const map = read("docs/CORE_STATE_OWNERSHIP_MAP.md");

  assert.doesNotMatch(team, /\\bstate\\./, "Team domain data must remain private to its owner");
  assert.doesNotMatch(groupSettings, /\\bstate\\./, "Group settings owner must not depend on Core state");
  assert.doesNotMatch(notifications, /state\\.(?:notifications|notificationUnread|notificationFilter|notificationLoading|notificationChannel)\\b/);
  assert.doesNotMatch(directory, /state\\.(?:directoryUsers|directoryLoading|directoryOffset|directoryHasMore|directoryRequestId)\\b/);
  assert.match(navigation, /Object\\.defineProperty\\(state, key/);
  assert.match(navigation, /navigationState\\.sidebarView/);
  assert.match(listPane, /let conversationFilter = 'all'/);
  assert.match(listPane, /let directorySearch = '', directoryFilter = 'all'/);

  assert.match(timeline, /state\\.messages=orderedUnique/);
  assert.match(messageLoader, /state\\.messages/);
  assert.match(customLists, /state\\.customLists=lists\\.data/);
  assert.match(customLists, /state\\.chatListItems=new Map/);
  assert.match(attachment, /state\\.attachment=file/);
  assert.match(attachment, /state\\.voiceDuration=voiceDuration/);
  assert.match(session, /getNotificationsController\\(\\)\\?\\.reset/);
  assert.match(session, /getGroupSettingsStateController\\?\\.\\(\\)\\?\\.reset/);

  assert.ok(map.includes("Targeted semantic ownership spot-check — 2026-12-17"));
  assert.ok(map.includes("Message timeline state is **not** fully encapsulated"));
  assert.ok(map.includes("Session controller is the reset coordinator"));
});
