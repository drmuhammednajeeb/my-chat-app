import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "../modules/user-directory-data-controller.js"), "utf8");
const templateSource = fs.readFileSync(path.join(here, "../index.template.html"), "utf8");
const assembledSource = fs.readFileSync(path.join(here, "../index.html"), "utf8");

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function harness(searchDirectoryPage, getOnlineUserIds = () => new Set(["online-member"])) {
  const elements = {
    loadMoreUsers: {
      disabled: false, textContent: "",
      classList: { add() {}, toggle() {} }
    },
    directoryList: { replaceChildren() {}, append() {} },
    directorySummary: { textContent: "" }
  };
  const state = {
    user: { id: "account-A" }, directoryRequestId: 0, directoryUsers: [],
    directoryOffset: 0, directoryHasMore: false, directoryLoading: false,
    directorySearch: "", directoryFilter: "all",
    sidebarView: "users"
  };
  const window = {};
  const sandbox = { window, console, Date, Set, Map, Array, Number, String, Object, JSON, Math, Promise };
  vm.runInNewContext(source, sandbox, { filename: "user-directory-data-controller.js" });
  const controller = window.BizmindUserDirectoryData.create({
    state,
    getOnlineUserIds,
    directoryService: { searchDirectoryPage },
    $: id => elements[id],
    showListSkeleton() {},
    renderDirectory() {},
    recordPerf() {},
    performance: { now: () => 0 },
    document: { createElement: () => ({ className: "", textContent: "" }) },
    console: { error() {} }
  });
  return { state, controller };
}

test("sign-out reset invalidates an in-flight directory response and clears account rows", async () => {
  const pending = deferred();
  const { state, controller } = harness(() => pending.promise);
  state.directoryUsers = [{ id: "private-account-A-row" }];
  state.directoryOffset = 50;
  state.directoryHasMore = true;

  const loading = controller.loadDirectory(true);
  controller.reset();
  assert.equal(state.directoryUsers.length, 0);
  assert.equal(state.directoryOffset, 0);
  assert.equal(state.directoryHasMore, false);
  assert.equal(state.directoryLoading, false);

  pending.resolve({ data: [{ id: "stale-account-A-row" }], error: null });
  await loading;
  assert.equal(state.directoryUsers.length, 0);
  assert.equal(state.directoryLoading, false);
});

test("directory response is discarded when the authenticated account changes", async () => {
  const pending = deferred();
  const { state, controller } = harness(() => pending.promise);
  const loading = controller.loadDirectory(true);

  state.user = { id: "account-B" };
  pending.resolve({ data: [{ id: "account-A-private-row" }], error: null });
  await loading;

  assert.equal(state.directoryUsers.length, 0);
  assert.equal(state.directoryLoading, false);
});

test("directory profile merges are owned by the directory data controller", () => {
  const { state, controller } = harness(async () => ({ data: [], error: null }));
  state.directoryUsers = [
    { id: "member-1", display_name: "Old name", username: "member" },
    { id: "member-2", display_name: "Keep unchanged" }
  ];

  assert.equal(controller.mergeProfile({ id: "member-1", display_name: "Updated name" }), true);
  assert.equal(state.directoryUsers.length, 2);
  assert.equal(state.directoryUsers[0].id, "member-1");
  assert.equal(state.directoryUsers[0].display_name, "Updated name");
  assert.equal(state.directoryUsers[0].username, "member");
  assert.equal(state.directoryUsers[1].id, "member-2");
  assert.equal(state.directoryUsers[1].display_name, "Keep unchanged");
  assert.equal(controller.mergeProfile({ id: "unknown-member", display_name: "Ignored" }), false);
  assert.equal(controller.mergeProfile(null), false);
});

test("Core profile realtime handlers do not write directory rows directly", () => {
  for (const [name, html] of [["template", templateSource], ["assembled", assembledSource]]) {
    assert.doesNotMatch(html, /state[.]directoryUsers[ ]*=/, name + " must not write directory rows directly");
    assert.match(html, /BizmindUserDirectoryDataController[?][.]mergeProfile[(]updated[)]/, name + " must use the directory owner");
  }
});

test("directory queries use the injected defensive presence snapshot provider", async () => {
  let received = null;
  const source = new Set(["online-member"]);
  const { controller } = harness(async args => { received = args.onlineIds; return { data: [], error: null }; }, () => new Set(source));
  await controller.loadDirectory(true);
  assert.ok(received instanceof Set);
  assert.deepEqual([...received], ["online-member"]);
  received.add("forged-member");
  assert.deepEqual([...source], ["online-member"]);
});
