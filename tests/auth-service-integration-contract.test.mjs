import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const htmlFiles = ["index.html", "index.template.html"];
const passwordResetRequest = read("modules/password-reset-request.js");

test("both browser entry documents load the Auth service after Supabase SDK and before app bootstrap", () => {
  for (const path of htmlFiles) {
    const html = read(path);
    const sdk = html.indexOf('src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js"');
    const service = html.indexOf('src="./services/auth-service.js"');
    const bootstrap = html.indexOf("const supabaseClient=window.supabase.createClient");
    const composition = html.indexOf("const authService=window.BizmindAuthService.create({supabaseClient});");
    assert.ok(sdk >= 0 && service > sdk && bootstrap > service && composition > bootstrap, path + " has an invalid Auth service boot order");
    assert.match(html, /const __initialSessionPromise=authService\.getSession\(\);/, path + " must start session restoration through the service immediately");
  }
});

test("browser entry documents contain no direct Supabase Auth SDK calls", () => {
  for (const path of htmlFiles) {
    const html = read(path);
    assert.doesNotMatch(html, /supabaseClient\.auth\./, path + " bypasses the Auth service");
    for (const method of ["getSession","signUp","signInWithPassword","signOut","resend","onAuthStateChange"]) {
      assert.match(html, new RegExp("authService\\." + method + "\\("), path + " does not route " + method + " through the service");
    }
  }
  assert.match(passwordResetRequest, /authService\\.resetPasswordForEmail\\(/, "password reset request module must call the injected Auth service");
  assert.match(read("index.html"), /passwordResetRequestController = window\\.BizmindPasswordResetRequest\\.create\\([\\s\\S]*?authService,/, "entrypoint must inject the Auth service into the request controller");
});

test("Auth state lifecycle and membership gate remain present after service wiring", () => {
  const html = read("index.html");
  assert.match(html, /authService\.onAuthStateChange\(\(event,session\)/);
  assert.match(html, /event==='TOKEN_REFRESHED'/);
  assert.match(html, /event==='SIGNED_OUT'/);
  assert.match(html, /get_my_membership_state/);
  assert.match(html, /membership_number_verified!==true/);
  assert.match(html, /authService\.signOut\(\{scope:'local'\}\)/);
});

test("offline shell precaches the Auth service under a rotated cache version", () => {
  const sw = read("service-worker.js");
  assert.match(sw, /const CACHE_VERSION = "v125"/);
  assert.match(sw, /new URL\("\.\/services\/auth-service\.js", base\)\.href/);
});
