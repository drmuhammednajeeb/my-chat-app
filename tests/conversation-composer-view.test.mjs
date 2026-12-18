import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const html = read("../index.html");
const moduleSource = read("../modules/conversation-composer-view.js");
const worker = read("../service-worker.js");
const contracts = JSON.parse(read("../docs/module-dependency-contracts.json"));
const inventory = JSON.parse(read("../docs/architecture-safety-module-inventory.json"));

function loadApi() {
  const context = vm.createContext({ console });
  vm.runInContext(moduleSource, context, { filename: "conversation-composer-view.js" });
  return context.BizmindConversationComposerView;
}

function element() {
  const classes = new Set();
  return {
    classList: {
      add: value => classes.add(value),
      remove: value => classes.delete(value),
      contains: value => classes.has(value)
    },
    textContent: "",
    innerHTML: "",
    title: "",
    disabled: false
  };
}

function harness(state) {
  const elements = Object.fromEntries([
    "composerContext", "composerContextLabel", "composerContextText", "attachBtn", "sendBtn"
  ].map(id => [id, element()]));
  const api = loadApi();
  const view = api.create({
    state,
    $: id => elements[id],
    messagePreview: message => "معاينة: " + message.content
  });
  return { view, elements };
}

test("composer view is registered, loaded and precached without changing service ownership", () => {
  assert.match(html, /<script src="\.\/modules\/conversation-composer-view\.js"><\/script>/);
  assert.ok(html.indexOf("./modules/conversation-composer-view.js") > html.indexOf("./modules/conversation-navigation-controller.js"));
  assert.match(html, /function renderComposerContext\(\)\{if\(!conversationComposerView\)/);
  assert.ok(contracts.modules.some(item => item.path === "modules/conversation-composer-view.js" && item.dependencyMode === "injected"));
  assert.ok(inventory.modules.includes("conversation-composer-view.js"));
  assert.match(worker, /new URL\("\.\/modules\/conversation-composer-view\.js", base\)\.href/);
});

test("empty composer context hides the context panel and restores send controls", () => {
  const { view, elements } = harness({});
  elements.attachBtn.disabled = true;
  view.renderContext();
  assert.equal(elements.composerContext.classList.contains("hidden"), true);
  assert.equal(elements.composerContextText.textContent, "");
  assert.equal(elements.attachBtn.disabled, false);
  assert.equal(elements.sendBtn.title, "إرسال");
  assert.match(elements.sendBtn.innerHTML, /paper-plane-tilt/);
});

test("reply context displays a safe preview and keeps attachment enabled", () => {
  const state = { replyTarget: { id: "m1", content: "<script>bad()</script>" } };
  const { view, elements } = harness(state);
  view.renderContext();
  assert.equal(elements.composerContext.classList.contains("hidden"), false);
  assert.equal(elements.composerContextLabel.textContent, "الرد على الرسالة");
  assert.equal(elements.composerContextText.textContent, "معاينة: <script>bad()</script>");
  assert.equal(elements.sendBtn.title, "إرسال الرد");
  assert.equal(elements.attachBtn.disabled, false);
});

test("edit context takes precedence and switches the send action to save", () => {
  const state = {
    editTarget: { id: "edit-1", content: "النص المعدل" },
    replyTarget: { id: "reply-1", content: "رد أقدم" }
  };
  const { view, elements } = harness(state);
  view.renderContext();
  assert.equal(elements.composerContextLabel.textContent, "تعديل الرسالة");
  assert.equal(elements.composerContextText.textContent, "معاينة: النص المعدل");
  assert.equal(elements.sendBtn.title, "حفظ التعديل");
  assert.match(elements.sendBtn.innerHTML, /ph-check/);
});

test("private group reply displays its quoted content and private label", () => {
  const state = { privateReplyPending: { quotedContent: "رسالة مقتبسة من المجموعة" } };
  const { view, elements } = harness(state);
  view.renderContext();
  assert.equal(elements.composerContextLabel.textContent, "رد خاص من المجموعة");
  assert.equal(elements.composerContextText.textContent, "رسالة مقتبسة من المجموعة");
});

test("renderer safely tolerates a missing composer context container", () => {
  const api = loadApi();
  const view = api.create({ state: {}, $: () => null, messagePreview: () => "" });
  assert.doesNotThrow(() => view.renderContext());
});

test("composer view factory rejects incomplete dependency injection", () => {
  assert.throws(() => loadApi().create({ state: {} }), /requires state, \$, and messagePreview/);
});

test("composer state transitions own reply, edit and clear mutations", () => {
  const state = { replyTarget: null, editTarget: null, privateReplyPending: { sourceMessageId: "s1", quotedContent: "رسالة مقتبسة من المجموعة" } };
  const { view, elements } = harness(state);
  const reply = { id: "reply-2", content: "رد" };
  assert.equal(view.setReply(reply), true);
  assert.equal(state.replyTarget, reply);
  assert.equal(state.editTarget, null);
  assert.equal(state.privateReplyPending.sourceMessageId, "s1");
  assert.equal(elements.composerContextLabel.textContent, "رد خاص من المجموعة");
  assert.equal(elements.composerContextText.textContent, "رسالة مقتبسة من المجموعة");
  const edit = { id: "edit-2", content: "تعديل" };
  assert.equal(view.setEdit(edit), true);
  assert.equal(state.editTarget, edit);
  assert.equal(state.replyTarget, null);
  assert.equal(state.privateReplyPending.sourceMessageId, "s1");
  assert.equal(elements.composerContextLabel.textContent, "تعديل الرسالة");
  assert.equal(view.clear(), true);
  assert.equal(state.replyTarget, null);
  assert.equal(state.editTarget, null);
  assert.equal(state.privateReplyPending, null);
  assert.equal(elements.composerContext.classList.contains("hidden"), true);
});

test("composer state transitions reject invalid messages without changing context", () => {
  const current = { id: "reply-current", content: "current" };
  const state = { replyTarget: current, editTarget: null, privateReplyPending: null };
  const { view } = harness(state);
  assert.equal(view.setReply(null), false);
  assert.equal(view.setReply({ id: "deleted", deleted_at: "now" }), false);
  assert.equal(view.setEdit(null), false);
  assert.equal(state.replyTarget, current);
});
