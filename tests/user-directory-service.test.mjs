import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
function loadApi() {
  const context = vm.createContext({});
  vm.runInContext(read("../modules/user-directory-query-policy.js"), context);
  vm.runInContext(read("../services/user-directory-service.js"), context);
  return { api: context.BizmindUserDirectoryService, policy: context.BizmindUserDirectoryQueryPolicy };
}
function makeClient(response = { data: [], error: null }) {
  const calls = [];
  const client = { from(table) {
    calls.push(["from", table]);
    return {
      select(...a) { calls.push(["select", ...a]); return this; },
      neq(...a) { calls.push(["neq", ...a]); return this; },
      eq(...a) { calls.push(["eq", ...a]); return this; },
      ilike(...a) { calls.push(["ilike", ...a]); return this; },
      or(...a) { calls.push(["or", ...a]); return this; },
      in(...a) { calls.push(["in", ...a]); return this; },
      order(...a) { calls.push(["order", ...a]); return this; },
      range(...a) { calls.push(["range", ...a]); return this; },
      then(resolve, reject) { return Promise.resolve(response).then(resolve, reject); }
    };
  }};
  return { client, calls };
}
test("service factory requires an explicit client and query policy", () => {
  const { api, policy } = loadApi();
  assert.throws(() => api.create({ queryPolicy: policy }), /injected supabaseClient/);
  assert.throws(() => api.create({ supabaseClient: { from() {} } }), /requires queryPolicy/);
});
test("service exposes only its domain method and never leaks the Supabase client", async () => {
  const { api, policy } = loadApi();
  const { client } = makeClient({ data: [{ id: "profile-1" }], error: null });
  const service = api.create({ supabaseClient: client, queryPolicy: policy });
  assert.deepEqual(Object.keys(service), ["searchDirectoryPage"]);
  const result = await service.searchDirectoryPage({ userId: "viewer-a", search: "", filter: "all", onlineIds: [], from: 0, to: 49 });
  assert.equal(result.data[0].id, "profile-1");
  assert.equal("client" in service, false);
});
test("viewer scoping excludes the current user and membership lookup requires verification", async () => {
  const { api, policy } = loadApi();
  const { client, calls } = makeClient();
  const service = api.create({ supabaseClient: client, queryPolicy: policy });
  for (const userId of ["viewer-a", "viewer-b"]) {
    await service.searchDirectoryPage({ userId, search: "971000000001", filter: "all", onlineIds: [], from: 0, to: 49 });
  }
  assert.deepEqual(calls.filter(call => call[0] === "neq"), [["neq", "id", "viewer-a"], ["neq", "id", "viewer-b"]]);
  assert.equal(calls.filter(call => call[0] === "eq" && call[1] === "membership_number_verified" && call[2] === true).length, 2);
  assert.equal(calls.filter(call => call[0] === "eq" && call[1] === "membership_number" && call[2] === "971000000001").length, 2);
});
test("online filter with no active IDs returns an empty page without executing a query", async () => {
  const { api, policy } = loadApi();
  const { client, calls } = makeClient();
  const service = api.create({ supabaseClient: client, queryPolicy: policy });
  const result = await service.searchDirectoryPage({ userId: "viewer-a", search: "", filter: "online", onlineIds: new Set(), from: 0, to: 49 });
  assert.equal(result.data.length, 0);
  assert.equal(result.error, null);
  assert.equal(calls.some(call => call[0] === "range"), false);
  assert.equal(calls.some(call => call[0] === "in"), false);
});
test("service rejects missing identity and invalid or oversized pagination ranges", async () => {
  const { api, policy } = loadApi();
  const { client } = makeClient();
  const service = api.create({ supabaseClient: client, queryPolicy: policy });
  await assert.rejects(service.searchDirectoryPage({ from: 0, to: 49 }), /authenticated userId/);
  await assert.rejects(service.searchDirectoryPage({ userId: "viewer-a", from: -1, to: 49 }), /valid page range/);
  await assert.rejects(service.searchDirectoryPage({ userId: "viewer-a", from: 0, to: 50 }), /valid page range/);
});
test("service preserves Supabase query errors for the controller to handle", async () => {
  const { api, policy } = loadApi();
  const failure = { message: "permission denied", code: "42501" };
  const { client } = makeClient({ data: null, error: failure });
  const service = api.create({ supabaseClient: client, queryPolicy: policy });
  const result = await service.searchDirectoryPage({ userId: "viewer-a", search: "", filter: "all", onlineIds: [], from: 0, to: 49 });
  assert.equal(result.error, failure);
});
