import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const worker = read("../service-worker.js");
const manifest = JSON.parse(read("../manifest.json"));
const moduleContracts = JSON.parse(read("../docs/module-dependency-contracts.json"));

function localAsset(value) {
  if (!value || /^(?:https?:|data:|#|mailto:|javascript:)/i.test(value)) return null;
  return value.replace(/^\.\//, "").split(/[?#]/)[0];
}
function workerPrecacheAssets() {
  const install = worker.match(/cache\.addAll\(\[([\s\S]*?)\]\)/);
  assert.ok(install, "service worker must define a shell precache manifest");
  return new Set([...install[1].matchAll(/new URL\(["']\.\/([^"']+)["']/g)].map(([, path]) => path));
}
function htmlLocalDependencies() {
  const styles = [...html.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)].map(([tag]) => tag.match(/href=["']([^"']+)["']/i)?.[1]).filter(Boolean);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map(([, attrs]) => attrs.match(/src=["']([^"']+)["']/i)?.[1]).filter(Boolean);
  return [...styles, ...scripts].map(localAsset).filter(Boolean);
}

test("local HTML dependencies exist in the repository", () => {
  for (const path of htmlLocalDependencies()) {
    assert.ok(existsSync(new URL("../" + path, import.meta.url)), "missing referenced asset: " + path);
  }
});

test("local HTML stylesheet and script assets are covered by shell precache", () => {
  const precache = workerPrecacheAssets();
  const intentional = new Set(["deployment-config.js"]); // network-only, no-store; never precached
  for (const path of htmlLocalDependencies()) {
    if (intentional.has(path)) continue;
    assert.ok(precache.has(path), "HTML dependency missing from service-worker shell precache: " + path);
  }
});

test("service-worker cache version and deployment-config network-only contract are explicit", () => {
  assert.match(worker, /const CACHE_VERSION = ["']v\d+["']/);
  assert.doesNotMatch(worker, /new URL\(["']\.\/deployment-config\.js["']\s*,\s*base\)/);
  assert.match(worker, /url\.pathname\.endsWith\(["']\/deployment-config\.js["']\)/);
  assert.match(worker, /fetch\(request,\s*\{\s*cache:\s*["']no-store["']\s*\}\)/);
});

test("manifest icon declarations remain local and represented in shell cache", () => {
  const icons = manifest.icons || [];
  assert.ok(icons.length >= 2, "manifest must declare multiple app icons");
  const precache = workerPrecacheAssets();
  for (const icon of icons) {
    const path = localAsset(icon.src);
    assert.ok(path, "manifest icon must be a local path");
    assert.ok(precache.has(path), "manifest icon missing from shell precache: " + path);
  }
});

test("static HTML IDs are unique to avoid ambiguous DOM wiring", () => {
  const ids = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map(([, id]) => id);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual([...new Set(duplicates)], [], "duplicate static IDs: " + [...new Set(duplicates)].join(", "));
});

test("extracted module inventory is explicitly classified before expanding module boundaries", () => {
  const inventory = JSON.parse(read("../docs/architecture-safety-module-inventory.json"));
  const expected = [
    "app-updater.js","audio-player.js","auth-error-messages.js","auth-light.js","backup-restore.js","composer-attachment-state.js","conversation-workspace.js","custom-lists-controller.js","custom-lists-view.js","conversation-composer-view.js","conversation-drafts.js","conversation-image-policy.js","conversation-navigation-controller.js","conversation-organization-controller.js","conversation-lifecycle-controller.js","conversation-read-state.js","conversation-realtime-controller.js","conversation-realtime-events.js","personal-chat-realtime-events.js",
    "message-loader.js","message-timeline-store.js","message-timeline-renderer.js","message-reactions.js","message-history-index.js","message-pin-store.js","message-render-index.js","message-reply-parent-cache.js","profile-status-and-conversation-images.js",
    "runtime-config.js","password-strength.js","signup-name-validation.js","conversation-search.js","status-workspace.js","voice-recorder.js","performance-analytics.js","diagnostics-controller.js","notifications-controller.js","message-bubble-structure.js","message-media-presentation.js","message-options-presentation.js","message-gesture-presentation.js","message-status-presentation.js","message-text-sticker-renderer.js","message-pin-presentation.js","older-message-loader.js","list-pane-state-controller.js","workspace-host-controller.js","message-render-preparation.js","user-directory-data-controller.js","user-directory-view-controller.js","user-directory-query-policy.js","message-lifecycle.js","user-settings-theme-controller.js","navigation-history-controller.js","session-identity-controller.js","team-state-controller.js","group-membership-history-controller.js","team-search-state.js","group-settings-state.js","conversation-actions-controller.js","password-reset-cooldown.js","password-reset-request.js","auth-mode-controller.js"
  ].sort();
  assert.deepEqual(inventory.modules.sort(), expected, "module inventory must be reviewed and updated intentionally");
  assert.ok(inventory.implicitGlobals.length > 0, "global-contract debt must be documented rather than hidden");
  assert.equal(inventory.implicitGlobals.some(item => item.module === "message-loader.js"), false,
    "message-loader dependencies are injected and must not be classified as implicit globals");
  const messageLoaderContract = moduleContracts.modules.find(item => item.path === "modules/message-loader.js");
  assert.equal(messageLoaderContract?.dependencyMode, "injected");
  assert.ok(messageLoaderContract.dependsOn.includes("deps.supabaseClient"));
  assert.ok(messageLoaderContract.dependsOn.includes("deps.renderMessage"));
  assert.ok(messageLoaderContract.dependsOn.every(dependency => dependency.startsWith("deps.")),
    "injected message-loader contract must not claim ambient application globals");
  for (const item of inventory.implicitGlobals) {
    assert.ok(item.module && item.globals.length && item.reason, "each global exception requires module, globals, and rationale");
  }
});


test("initial Supabase session restoration starts immediately after client creation and is reused by boot", () => {
  const clientCreation = html.indexOf("const supabaseClient=window.supabase.createClient(");
  const authServiceCreation = html.indexOf("const authService=window.BizmindAuthService.create({supabaseClient});");
  const sessionPrefetch = html.indexOf("const __initialSessionPromise=authService.getSession();");
  const bootStart = html.indexOf("(async()=>{", html.indexOf("supabaseClient.auth.onAuthStateChange("));
  assert.ok(clientCreation >= 0 && authServiceCreation > clientCreation && sessionPrefetch > authServiceCreation, "session restoration starts immediately after Auth service composition");
  assert.ok(bootStart > sessionPrefetch, "session prefetch begins before the boot sequence and overlaps controller setup");
  assert.match(html, /sessionResult=await withAuthTimeout\(\s*__initialSessionPromise,/);
  assert.match(html, /const sessionStarted=__initialSessionStarted;/);
  assert.equal((html.match(/authService\.getSession\(\)/g) || []).length, 3,
    "initial restore, send-time revalidation, and same-owner stale-upload compensation each revalidate the session");
});

test("diagnostics domain state is created by its owning controller and injected explicitly",()=>{
 const source=read("../modules/diagnostics-controller.js");
 assert.match(source,/function createState\(\)/);
 assert.match(source,/create\(\{state,diagnosticsState,document,window,\$,performanceSummary,renderIndex,diagnosticsService\}\)/);
 assert.doesNotMatch(source,/state\.diagnostics/);
 assert.match(html,/diagnostics:window\.BizmindDiagnosticsController\.createState\(\)/);
 assert.match(html,/window\.BizmindDiagnostics=window\.BizmindDiagnosticsService\.create\(\{window,document\}\)/);
 assert.match(html,/BizmindDiagnosticsController\.create\(\{state,diagnosticsState,document,window,\$,performanceSummary,renderIndex:messageRenderIndex,diagnosticsService\}\)/);
});

test("active message collection mutations are owned by the timeline store", () => {
  const template = read("../index.template.html");
  const loader = read("../modules/message-loader.js");
  const olderLoader = read("../modules/older-message-loader.js");
  const sessionIdentity = read("../modules/session-identity-controller.js");
  for (const [label, source] of [["index.html", html], ["index.template.html", template], ["message-loader", loader], ["older-message-loader", olderLoader], ["session-identity-controller", sessionIdentity]]) {
    assert.equal(source.includes("state.messages ="), false, label + " must not assign the message collection");
    assert.equal(source.includes("state.messages="), false, label + " must not assign the message collection");
    assert.equal(source.includes("state.messages.push("), false, label + " must not append outside MessageTimelineStore");
    assert.equal(source.includes("state.messages.splice("), false, label + " must not splice outside MessageTimelineStore");
  }
  assert.ok(html.includes("BizmindMessageTimelineStore.create"));
  assert.ok(html.includes("timelineStore:messageTimelineStore"));
  assert.ok(template.includes("BizmindMessageTimelineStore.create"));
  assert.ok(template.includes("timelineStore:messageTimelineStore,renderIndex:messageRenderIndex"));
  assert.ok(loader.includes("timelineStore.replace"));
  assert.ok(olderLoader.includes("timelineStore.replace"));
  assert.ok(sessionIdentity.includes("timelineStore.clear"));
  assert.ok(html.includes("timelineStore:messageTimelineStore,renderIndex:messageRenderIndex"));
});
