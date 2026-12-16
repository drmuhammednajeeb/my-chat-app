import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const source = read("../modules/conversation-actions-controller.js");
const html = read("../index.html");
const template = read("../index.template.html");

function loadApi() {
  const window = {};
  vm.runInNewContext(source, { window });
  return window.BizmindConversationActions;
}

function harness({ answer = "3", saveResult = true, active = { id: "group-1" }, role = "member" } = {}) {
  const calls = { saved: [], toasts: [], bindings: {}, played: [], closed: 0 };
  const state = { active, selectionMode: false, userConversationSettings: new Map() };
  const elements = Object.fromEntries([
    "groupInfoBtn", "selectMessagesBtn", "muteNotificationsBtn", "notificationSettingsBtn",
    "disappearingBtn", "starredMessagesBtn", "groupThemeBtn", "favoriteConversationBtn",
    "addToCustomListBtn", "closeConversationBtn", "clearConversationBtn", "leaveGroupBtn", "messageInput", "sendBtn"
  ].map(id => [id, {}]));
  class AudioContextMock {
    constructor() {
      this.currentTime = 1;
      this.destination = {};
      this.oscillator = { frequency: {}, connect() {}, start() { calls.played.push("start"); }, stop() { calls.played.push("stop"); } };
      this.gain = { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
    }
    createOscillator() { return this.oscillator; }
    createGain() { return this.gain; }
    resume() { return Promise.resolve(); }
    close() { calls.played.push("close"); }
  }
  const window = { AudioContext: AudioContextMock, closeActiveConversation() { calls.closed++; } };
  const callbacks = Object.fromEntries([
    "openGroupManagement", "setMessageSelectionMode", "openStarredMessages",
    "toggleFavoriteConversation", "openCustomListPicker", "clearActiveConversation", "leaveActiveGroup"
  ].map(name => [name, (...args) => calls.bindings[name] = args]));
  const api = loadApi().create({
    state,
    saveUserConversationSettings: async patch => { calls.saved.push(patch); return saveResult; },
    toast: message => calls.toasts.push(message),
    prompt: () => answer,
    window,
    $: id => elements[id],
    ...callbacks,
    getNavigationHistoryController: () => ({ back: () => false }),
    groupRole: () => role
  });
  return { api, state, elements, calls, window };
}

test("factory requires explicit state, browser, preference and action dependencies", () => {
  assert.throws(() => loadApi().create({}), /requires state, preference, browser and action dependencies/);
});

test("menu bindings preserve the existing action ownership and callback targets", () => {
  const h = harness();
  h.api.bindMenuActions();
  assert.equal(typeof h.elements.groupInfoBtn.onclick, "function");
  assert.equal(typeof h.elements.muteNotificationsBtn.onclick, "function");
  assert.equal(typeof h.elements.notificationSettingsBtn.onclick, "function");
  assert.equal(typeof h.elements.closeConversationBtn.onclick, "function");
  assert.equal(typeof h.elements.clearConversationBtn.onclick, "function");
  assert.equal(typeof h.elements.leaveGroupBtn.onclick, "function");
  h.elements.selectMessagesBtn.onclick();
  assert.deepEqual(h.calls.bindings.setMessageSelectionMode, [true]);
  h.elements.groupInfoBtn.onclick();
  assert.deepEqual(h.calls.bindings.openGroupManagement, []);
  h.elements.closeConversationBtn.onclick();
  assert.equal(h.calls.closed, 1);
});

test("mute preference toggles the active conversation and reports only a successful save", async () => {
  const h = harness();
  await h.api.toggleMuteConversation();
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.saved)), [{ is_muted: true }]);
  assert.deepEqual(h.calls.toasts, ["تم كتم إشعارات هذه المحادثة"]);
  h.state.userConversationSettings.set("group-1", { is_muted: true });
  await h.api.toggleMuteConversation();
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.saved[1])), { is_muted: false });
  assert.equal(h.calls.toasts[1], "تم إلغاء كتم الإشعارات");
});

test("notification tone selection persists the selected tone and plays its sound", async () => {
  const h = harness();
  await h.api.setNotificationTone();
  assert.deepEqual(JSON.parse(JSON.stringify(h.calls.saved)), [{ notification_tone: "bell" }]);
  assert.deepEqual(h.calls.toasts, ["تم تحديث نغمة الإشعار"]);
  assert.equal(h.calls.played.includes("start"), true);
  assert.equal(h.calls.played.includes("stop"), true);
});

test("cancelled or invalid tone selection does not write a preference", async () => {
  const cancelled = harness({ answer: null });
  await cancelled.api.setNotificationTone();
  assert.deepEqual(cancelled.calls.saved, []);
  const invalid = harness({ answer: "99" });
  await invalid.api.setNotificationTone();
  assert.deepEqual(invalid.calls.saved, []);
  assert.deepEqual(invalid.calls.toasts, ["اختيار غير صالح"]);
});

test("group composer lifecycle enforces admin-only send settings and restores normal input", () => {
  const h = harness();
  h.state.active = { id: "group-1", type: "group" };
  h.state.groupSettings = { only_admins_can_send: true };
  h.api.applyGroupComposerOnOpen();
  assert.equal(h.elements.messageInput.disabled, true);
  assert.equal(h.elements.sendBtn.disabled, true);
  assert.equal(h.elements.messageInput.placeholder, "الإرسال متاح لمشرفي المجموعة فقط");
  h.state.active = { id: "group-1", type: "group" };
  h.state.groupSettings = { only_admins_can_send: true };
  // The role resolver is supplied at construction; a separate owner instance verifies the allow path.
  const owner = loadApi().create({
    state: h.state, saveUserConversationSettings: async () => true, toast() {}, prompt() {}, window: h.window,
    $: id => h.elements[id], openGroupManagement() {}, setMessageSelectionMode() {}, openStarredMessages() {},
    toggleFavoriteConversation() {}, openCustomListPicker() {}, clearActiveConversation() {}, leaveActiveGroup() {},
    getNavigationHistoryController: () => ({ back: () => false }), groupRole: () => "owner"
  });
  owner.applyGroupComposerOnOpen();
  assert.equal(h.elements.messageInput.disabled, false);
  assert.equal(h.elements.sendBtn.disabled, false);
  assert.equal(h.elements.messageInput.placeholder, "اكتب رسالتك هنا…");
  h.state.active = { id: "channel-1", type: "channel" };
  owner.applyGroupComposerOnOpen();
  assert.equal(h.elements.messageInput.disabled, false);
});

test("audio playback is skipped for silent and default tones", () => {
  const h = harness();
  h.api.playNotificationTone("silent");
  h.api.playNotificationTone("default");
  assert.deepEqual(h.calls.played, []);
});

test("both HTML sources load and initialize the extracted controller before DOMContentLoaded", () => {
  for (const sourceHtml of [html, template]) {
    assert.match(sourceHtml, /<script src="\.\/modules\/conversation-actions-controller\.js"><\/script>/);
    assert.match(sourceHtml, /conversationActionsController = window\.BizmindConversationActions\.create\(/);
    assert.match(sourceHtml, /conversationActionsController\.bindMenuActions\(\)/);
    assert.match(sourceHtml, /function playNotificationTone\(tone\)\{return conversationActionsController\?\.playNotificationTone\(tone\)\}/);
    assert.match(sourceHtml, /function applyGroupComposerOnOpen\(\)\{return conversationActionsController\?\.applyGroupComposerOnOpen\(\)\}/);
    assert.doesNotMatch(sourceHtml, /function (?:toggleMuteConversation|setNotificationTone|groupMenuActions)\(/);
    assert.equal((sourceHtml.match(/function playNotificationTone\(tone\)/g) || []).length, 1);
  }
});
