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
  const session = { user: { id: "user-a" } };
  const subscription = { unsubscribe() {} };
  for (const method of ["getSession","signUp","signInWithPassword","signOut","resetPasswordForEmail","resend","onAuthStateChange"]) {
    auth[method] = (...args) => {
      calls.push([method, ...args]);
      if (method === "onAuthStateChange") {
        args[0]("TOKEN_REFRESHED", session);
        return { data: { subscription }, error: null };
      }
      return Promise.resolve({ data: method === "getSession" ? { session: null } : {}, error: null });
    };
  }
  return { auth, calls, session, subscription };
}
test("factory requires a Supabase Auth client and the complete supported contract", () => {
  const api = load();
  assert.throws(() => api.create({}), /injected Supabase client/);
  assert.throws(() => api.create({ supabaseClient: { auth: {} } }), /auth.getSession/);
});
test("service exposes only the approved Auth operations and keeps the client private", async () => {
  const api = load(), { auth, calls, session, subscription } = makeAuth();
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
  let received = null;
  const registration = service.onAuthStateChange((event, nextSession) => { received = [event, nextSession]; });
  assert.equal(registration.data.subscription, subscription);
  assert.deepEqual(received, ["TOKEN_REFRESHED", session]);
  assert.deepEqual(calls.map(call => call[0]), ["getSession","signUp","signInWithPassword","signOut","resetPasswordForEmail","resend","onAuthStateChange"]);
});
test("service preserves Supabase result objects and callback arguments without policy mutation", async () => {
  const api = load(), { auth } = makeAuth();
  const expected = { data: { user: { id: "user-a" } }, error: null };
  auth.signInWithPassword = async input => { assert.equal(input.email, "member@example.test"); return expected; };
  const service = api.create({ supabaseClient: { auth } });
  assert.equal(await service.signInWithPassword({ email: "member@example.test" }), expected);
});

test("Auth boundary reports Supabase result errors and rejected Auth calls centrally", async () => {
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const captured = [];
  context.BizmindDiagnostics = {
    captureResult: (result, details) => captured.push({ kind: "result", result, details }),
    capture: (error, details) => captured.push({ kind: "throw", error, details })
  };
  const auth = makeAuth().auth;
  auth.signInWithPassword = async () => ({ data: null, error: { message: "Invalid login", code: "AUTH_INVALID" } });
  auth.getSession = async () => { throw new Error("session transport failed"); };
  const service = context.BizmindAuthService.create({ supabaseClient: { auth } });
  await service.signInWithPassword({ email: "member@example.test" });
  await assert.rejects(service.getSession(), /session transport failed/);
  assert.deepEqual(captured.map(item => item.kind), ["result", "throw"]);
  assert.equal(captured[0].details.category, "auth");
  assert.equal(captured[0].details.operation, "signInWithPassword");
  assert.equal(captured[1].details.operation, "getSession");
});


test("Auth boundary records authentication, session restoration, and logout journey stages", async () => {
  const context = vm.createContext({});
  vm.runInContext(source, context);
  const stages = [];
  context.BizmindDiagnostics = {
    beginStage: (name, details) => { const stage = { name, details }; stages.push({ stage, outcome: "running" }); return stage; },
    completeStage: stage => { stages.find(item => item.stage === stage).outcome = "completed"; },
    failStage: (stage, error) => { stages.find(item => item.stage === stage).outcome = "failed"; }
  };
  const auth = makeAuth().auth;
  auth.signOut = async () => ({ data: null, error: { message: "logout rejected", code: "AUTH_LOGOUT" } });
  const service = context.BizmindAuthService.create({ supabaseClient: { auth } });
  await service.signInWithPassword({ email: "member@example.test" });
  await service.getSession();
  await service.signOut({ scope: "local" });
  assert.deepEqual(stages.map(item => item.stage.name), ["authentication", "session_restore", "logout"]);
  assert.deepEqual(stages.map(item => item.outcome), ["completed", "completed", "failed"]);
  assert.equal(stages[2].stage.details.category, "auth");
});
