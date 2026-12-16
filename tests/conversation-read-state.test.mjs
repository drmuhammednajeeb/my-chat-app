import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const source = fs.readFileSync(path.join(root, "../modules/conversation-read-state.js"), "utf8");
const template = fs.readFileSync(path.join(root, "../index.template.html"), "utf8");
const assembled = fs.readFileSync(path.join(root, "../index.html"), "utf8");
const session = fs.readFileSync(path.join(root, "../modules/session-identity-controller.js"), "utf8");
const registry = JSON.parse(fs.readFileSync(path.join(root, "../docs/module-dependency-contracts.json"), "utf8"));
const worker = fs.readFileSync(path.join(root, "../service-worker.js"), "utf8");

function create() {
  const window = {};
  vm.runInNewContext(source, { window, Map, Object, Array });
  return window.BizmindConversationReadState.create();
}

test("read-state owner replaces, updates, snapshots and clears conversation receipts", () => {
  const owner = create();
  owner.setAll([
    { conversation_id: "conversation-A", last_read_at: "2026-12-15T10:00:00Z" },
    { conversation_id: "conversation-B", last_read_at: "2026-12-15T11:00:00Z" }
  ]);
  assert.equal(owner.get("conversation-A"), "2026-12-15T10:00:00Z");
  owner.set("conversation-A", "2026-12-15T12:00:00Z");
  assert.equal(owner.get("conversation-A"), "2026-12-15T12:00:00Z");
  assert.equal(owner.snapshot().size, 2);
  owner.setAll({ "conversation-C": "2026-12-15T13:00:00Z" });
  assert.equal(owner.get("conversation-A"), null);
  assert.equal(owner.get("conversation-C"), "2026-12-15T13:00:00Z");
  assert.equal(owner.clear(), true);
  assert.equal(owner.snapshot().size, 0);
});

test("Core and session reset use the read-state owner rather than shared memberReads", () => {
  for (const html of [template, assembled]) {
    assert.doesNotMatch(html, /state[.]memberReads/);
    assert.match(html, /conversationReadState[.]setAll\(members\|\|\[\]\)/);
    assert.match(html, /conversationReadState[.]get\(c[.]id\)/);
    assert.match(html, /conversationReadState[.]set\(conversationId,next[.]last_read_at\)/);
    assert.match(html, /getConversationReadStateController:\(\)=>conversationReadState/);
    assert.ok(html.indexOf("./modules/conversation-read-state.js") < html.indexOf("<script>\\n'use strict';"));
  }
  assert.match(session, /getConversationReadStateController\?\.\(\)\?\.clear\?\.\(\)/);
  assert.equal(registry.modules.find(x => x.path === "modules/conversation-read-state.js")?.loadOrder, 50);
  assert.match(worker, /CACHE_VERSION = "v106"/);
  assert.match(worker, /[.]\/modules\/conversation-read-state[.]js/);
});
