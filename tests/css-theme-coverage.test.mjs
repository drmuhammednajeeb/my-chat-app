import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFileSync(join(root, path), "utf8");
const html = read("index.html");
const worker = read("service-worker.js");

function walkCss(directory = root) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...walkCss(path));
    else if (entry.isFile() && entry.name.endsWith(".css")) {
      found.push(relative(root, path).split("\\").join("/"));
    }
  }
  return found.sort();
}

function attribute(tag, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return tag.match(new RegExp("\\b" + escaped + "\\s*=\\s*([\"'])(.*?)\\1", "i"))?.[2] ?? null;
}

function localPath(value) {
  if (!value || /^(?:https?:|data:|#|mailto:|javascript:)/i.test(value)) return null;
  return value.replace(/^\.\//, "").split(/[?#]/)[0];
}

function stylesheetPaths() {
  return [...html.matchAll(/<link\\b[^>]*>/gi)]
    .map(([tag]) => /stylesheet/i.test(attribute(tag, "rel") || "") ? localPath(attribute(tag, "href")) : null)
    .filter(Boolean)
    .filter(path => path.endsWith(".css"))
    .sort();
}

function precachedPaths() {
  const install = worker.match(/cache\\.addAll\\(\\[([\\s\\S]*?)\\]\\)/);
  assert.ok(install, "service worker must declare its shell precache manifest");
  return new Set([...install[1].matchAll(/new URL\\(["']\\.\\/([^"']+)["']\\s*,\\s*base\\)/g)].map(([, path]) => path));
}

function hardcodedColorDeclarationCount(css) {
  const declarations = [...css.matchAll(/(?:^|[;{])\\s*(?:color|background(?:-color)?|border(?:-[\\w-]+)?-color|outline(?:-color)?|box-shadow|text-shadow|fill|stroke)\\s*:\\s*([^;{}]+)\\s*;/gmi)];
  return declarations.filter(([, value]) => /#(?:[0-9a-f]{3,8})\\b|rgba?\\(|hsla?\\(/i.test(value)).length;
}

const expectedColorBaseline = {
  "membership.css": 4,
  "app.css": 0,
  "styles/theme-tokens.css": 0,
  "modules/voice-recorder.css": 8,
  "modules/audio-player.css": 2,
  "modules/message-reactions.css": 2,
  "modules/profile-status-and-conversation-images.css": 8,
  "modules/status-workspace.css": 16,
  "app-overrides.css": 0,
  "modules/auth-light.css": 19,
  "modules/app-updater.css": 2
};

const expectedInlineStyleAttributes = [
  "font-size:20px",
  "color:var(--muted);font-size:11px",
  "margin:4px 0 10px",
  "margin-top:8px",
  "margin:0 12px 12px",
  "margin:0 0 9px;padding:7px 10px;border:0;border-radius:8px;background:#00a884;color:#fff;cursor:pointer",
  "font-size:11px;color:var(--muted);padding:7px 12px",
  "display:flex;gap:5px;align-items:center",
  "position:fixed;inset:0;z-index:10;background:#000e;display:grid;place-items:center;padding:20px",
  "position:absolute;top:20px;left:20px",
  "max-width:95vw;max-height:90vh;border-radius:14px",
  "padding:12px",
  "padding:12px",
  "padding:12px"
].sort();

test("every repository CSS file is linked exactly once by index.html", () => {
  const cssFiles = walkCss();
  const links = stylesheetPaths();
  assert.deepEqual(links, cssFiles, "stylesheet links must cover every local CSS file exactly once and preserve a one-to-one inventory");
  for (const path of links) assert.ok(existsSync(join(root, path)), "missing local stylesheet: " + path);
});

test("every linked CSS file is included in the service-worker shell precache", () => {
  const precache = precachedPaths();
  for (const path of stylesheetPaths()) {
    assert.ok(precache.has(path), "local stylesheet missing from service-worker precache: " + path);
  }
});

test("all CSS modules preserve the reviewed hard-coded color baseline", () => {
  const cssFiles = walkCss();
  assert.deepEqual(cssFiles, Object.keys(expectedColorBaseline).sort(),
    "CSS inventory changed; review each new, removed, or renamed stylesheet before updating this contract");
  for (const path of cssFiles) {
    const actual = hardcodedColorDeclarationCount(read(path));
    assert.equal(actual, expectedColorBaseline[path],
      path + " changed its reviewed hard-coded color declaration count; assess semantic token impact before updating the baseline");
  }
});

test("all local CSS files have balanced rule blocks", () => {
  for (const path of walkCss()) {
    const css = read(path);
    const opens = (css.match(/{/g) || []).length;
    const closes = (css.match(/}/g) || []).length;
    assert.equal(opens, closes, path + " has unbalanced CSS blocks");
  }
});

test("the inline style block has a stable identity and covers only the reviewed boot and custom-list surfaces", () => {
  const blocks = [...html.matchAll(/<style\\b([^>]*)>([\\s\\S]*?)<\\/style>/gi)];
  assert.equal(blocks.length, 1, "inline stylesheet inventory changed; review before extracting or adding a block");
  const [, attrs, css] = blocks[0];
  const id = attrs.match(/\\bid=["']([^"']+)["']/i)?.[1];
  assert.equal(id, "boot-screen-styles");
  assert.match(css, /#boot-screen/);
  assert.match(css, /\\.custom-list-editor-modal/);
  assert.match(css, /@media\\s*\\(prefers-reduced-motion:\\s*reduce\\)/);
});

test("static style attributes match the reviewed index.html baseline", () => {
  const tags = [...html.matchAll(/<[a-z][\\w-]*\\b[^>]*>/gi)].map(([tag]) => tag);
  const actual = tags.map(tag => attribute(tag, "style")).filter(value => value !== null).sort();
  assert.deepEqual(actual, expectedInlineStyleAttributes,
    "static inline style inventory changed; migrate stable presentation to component CSS or explicitly review the new exception");
});
