import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const source = readFileSync(new URL("../services/auth-service.js", import.meta.url), "utf8");
function load() {
  const context = vm.createContext({});
  vm.runInContext(source, context);
  return context.BizmindAuthService;
}
function makeAuth() {
  const calls = [];
  const auth = {};
  for (const method of ["getSession","signUp","signInWithPassword","signOut","resetPasswordForEmail","resend","onAuthStateChange"]) {
    auth[method] = (...args) => { calls.push([method, ...args]); return Promise.resolve({ data: method === "getSession" ? { session: null } : {}, error: null }); };
  }
  return { auth, calls };
}
test("factory requires a Supabase Auth client and the complete supported contract", () => {
  const api = load();
  assert.throws(() => api.create({}), /injected Supabase client/);
  assert.throws(() => api.create({ supabaseClient: { auth: {} } }), /auth.getSession/);
});
test("service exposes only the approved Auth operations and keeps the client private", async () => {
  const api = load(), { auth, calls } = makeAuth();
  const service = api.create({ supabaseClient: { auth } });
  assert.deepEqual(Object.keys(service), ["getSession","signUp","signInWithPassword","signOut","resetPasswordForEmail","resend","onAuthStateChange"]);
  assert.equal("client" in service, false);
  assert.equal("auth" in service, false);
  await service.getSession();
  await service.signUp({ email: "member@example.test" });
  await service.signInWithPassword({ email: "member@example.test" });
  await service.signOut({ scope: "local" });
  await service.resetPasswordForEmail("member@example.test", { redirectTo: "https://example.test/" });
  await service.resend({ type: "signup", email: "member@example.test" });
  service.onAuthStateChange(() => {});
  assert.deepEqual(calls.map(call => call[0]), ["getSession","signUp","signInWithPassword","signOut","resetPasswordForEmail","resend","onAuthStateChange"]);
});
test("service preserves Supabase result objects and callback arguments without policy mutation", async () => {
  const api = load(), { auth } = makeAuth();
  const expected = { data: { user: { id: "user-a" } }, error: null };
  auth.signInWithPassword = async input => { assert.equal(input.email, "member@example.test"); return expected; };
  const service = api.create({ supabaseClient: { auth } });
  assert.equal(await service.signInWithPassword({ email: "member@example.test" }), expected);
});
