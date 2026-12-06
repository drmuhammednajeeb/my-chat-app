import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const template = readFileSync(new URL("../index.template.html", import.meta.url), "utf8");
const worker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
const release = JSON.parse(readFileSync(new URL("../version.json", import.meta.url), "utf8"));

function section(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, "missing section start: " + start);
  const to = source.indexOf(end, from + start.length);
  assert.notEqual(to, -1, "missing section end: " + end);
  return source.slice(from, to);
}

test("Supabase CDN connection is prepared before the blocking SDK script is encountered", () => {
  const sdkUrl = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js";
  assert.match(html, /<link rel="preconnect" href="https:\/\/cdn\.jsdelivr\.net" crossorigin>/);
  assert.ok(html.includes('<link rel="preload" href="' + sdkUrl + '" as="script" crossorigin="anonymous">'));
  assert.ok(html.includes('<script src="' + sdkUrl + '" crossorigin="anonymous"></script>'));
});

test("persisted Supabase session restoration starts immediately after client creation", () => {
  const client = html.indexOf("const supabaseClient=window.supabase.createClient");
  const sessionStart = html.indexOf("const __startupSessionStartedAt=performance.now()");
  const sessionPromise = html.indexOf("const __startupSessionPromise=");
  const coreFacade = html.indexOf("const $=id=>document.getElementById(id)");
  assert.ok(client >= 0 && client < sessionStart && sessionStart < sessionPromise && sessionPromise < coreFacade);
  assert.match(html, /autoRefreshToken:true,persistSession:true,detectSessionInUrl:true/);

  const boot = section(html, "supabaseClient.auth.onAuthStateChange", "})();\n\n// Profile Center");
  assert.match(boot, /__startupSessionPromise/);
  assert.doesNotMatch(boot, /supabaseClient\.auth\.getSession\(\)/);
  assert.match(boot, /recordPerf\('startup_get_session'/);
});

test("signup-only validators and the app updater are not eager script requests", () => {
  for (const path of [
    "./modules/app-updater.js",
    "./modules/password-strength.js",
    "./modules/signup-name-validation.js"
  ]) {
    assert.equal(html.includes('<script src="' + path + '"></script>'), false, path + " must not be an eager script tag");
    assert.ok(html.includes(path), path + " must remain declared in the lazy module map");
  }
  assert.match(html, /const __LAZY_STARTUP_MODULES=Object\.freeze\(/);
  assert.match(html, /script\.async=true/);
  assert.match(html, /requestIdleCallback\(start,\{timeout:5000\}\)/);
  assert.match(html, /loadStartupModule\('appUpdater'\).*BizmindAppUpdater\?\.start\(\)/);
});

test("signup tab waits for the two signup-only modules before enabling signup mode", () => {
  const handler = section(html, "$('signupTab').onclick=async()=>", "$('resetPasswordBtn').addEventListener");
  assert.match(handler, /Promise\.all\(\[loadStartupModule\('passwordStrength'\),loadStartupModule\('signupNameValidation'\)\]\)/);
  assert.ok(handler.indexOf("await Promise.all") < handler.indexOf("setAuthMode('signup')"));
  assert.match(html, /const calculate=window\.BizmindPasswordStrength\?\.calculate/);
});

test("membership verification starts before workspace readiness but authenticated entry remains gated", () => {
  const entry = section(html, "async function enterApp(user)", "async function enterAppInternal");
  const membershipStart = entry.indexOf("supabaseClient.rpc('get_my_membership_state')");
  const workspaceWait = entry.indexOf("await __conversationWorkspaceReady");
  const internalCall = entry.indexOf("return enterAppInternal(user,lifecycleVersion,membershipGate)");
  assert.ok(membershipStart >= 0 && membershipStart < workspaceWait && workspaceWait < internalCall);
  const internal = section(html, "async function enterAppInternal", "state.user=user");
  assert.match(internal, /membershipGate\?\.promise/);
  assert.match(internal, /membershipState\?\.membership_status!=='active'/);
  assert.match(internal, /membership_number_verified!==true/);
});

test("versioned service worker serves precached static scripts but keeps deployment config network-only", () => {
  assert.match(worker, /const CACHE_VERSION = "v89"/);
  assert.match(worker, /request\.destination === "script"/);
  assert.match(worker, /const cached = await cache\.match\(request\)/);
  const configHandler = worker.indexOf('url.pathname.endsWith("/deployment-config.js")');
  const scriptHandler = worker.indexOf('request.destination === "script"');
  assert.ok(configHandler >= 0 && scriptHandler > configHandler);
  assert.match(worker, /fetch\(request, \{ cache: "no-store" \}\)/);
});

test("generated template and published source share the optimized startup contract", () => {
  for (const pattern of [
    /__startupSessionPromise/,
    /__LAZY_STARTUP_MODULES/,
    /scheduleAppUpdaterStart/,
    /loadStartupModule\('signupNameValidation'\)/,
    /app-version" content="2026\.12\.06\.1"/
  ]) {
    assert.match(html, pattern);
    assert.match(template, pattern);
  }
  assert.equal(release.version, "2026.12.06.1");
  assert.match(release.releaseNotes[0], /تسريع الإقلاع/);
});
