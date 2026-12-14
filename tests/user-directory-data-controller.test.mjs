import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(here, "../modules/user-directory-data-controller.js"), "utf8");

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

function harness(searchDirectoryPage) {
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
    directorySearch: "", directoryFilter: "all", onlineUsers: new Set(),
    sidebarView: "users"
  };
  const window = {};
  const sandbox = { window, console, Date, Set, Map, Array, Number, String, Object, JSON, Math, Promise };
  vm.runInNewContext(source, sandbox, { filename: "user-directory-data-controller.js" });
  const controller = window.BizmindUserDirectoryData.create({
    state,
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
