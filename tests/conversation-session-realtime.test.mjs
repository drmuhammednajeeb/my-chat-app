import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const templateSource = await readFile(new URL('../index.template.html', import.meta.url), 'utf8');
const workspaceSource = await readFile(new URL('../modules/conversation-workspace.js', import.meta.url), 'utf8');
const organizationSource = await readFile(new URL('../modules/conversation-organization-controller.js', import.meta.url), 'utf8');
const lifecycleSource = await readFile(new URL('../modules/conversation-lifecycle-controller.js', import.meta.url), 'utf8');
const sessionIdentitySource = await readFile(new URL('../modules/session-identity-controller.js', import.meta.url), 'utf8');
const groupSettingsStateSource = await readFile(new URL('../modules/group-settings-state.js', import.meta.url), 'utf8');

function extractFunction(name, input = source) {
  const marker = 'function ' + name + '(';
  let start = input.indexOf(marker);
  assert.notEqual(start, -1, 'missing function: ' + name);
  if (input.slice(0, start).endsWith('async ')) start -= 6;
  const open = input.indexOf('{', start);
  let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let i = open; i < input.length; i += 1) {
    const char = input[i], next = input[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) { if (escaped) { escaped = false; continue; } if (char === '\\') { escaped = true; continue; } if (char === quote) quote = null; continue; }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === "'" || char === '"' || char === '`') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}' && --depth === 0) return input.slice(start, i + 1);
  }
  throw new Error('unbalanced function: ' + name);
}

test('conversation realtime callbacks are fenced by open generation, user, active conversation and channel identity', () => {
  const context = vm.createContext({ state: {
    conversationOpenVersion: 4,
    active: { id: 'conversation-1' },
    user: { id: 'user-1' },
    channel: null
  }});
  const isCurrent = vm.runInNewContext('(' + extractFunction('isConversationSessionCurrent') + ')', context);
  const guard = vm.runInNewContext('(' + extractFunction('guardConversationRealtimeHandler') + ')', context);
  const channel = {};
  context.state.channel = channel;
  assert.equal(isCurrent(4, 'conversation-1', 'user-1', channel), true);
  assert.equal(isCurrent(3, 'conversation-1', 'user-1', channel), false);
  assert.equal(isCurrent(4, 'conversation-1', 'user-2', channel), false);
  assert.equal(isCurrent(4, 'conversation-2', 'user-1', channel), false);
  assert.equal(isCurrent(4, 'conversation-1', 'user-1', {}), false);

  let calls = 0;
  const callback = guard(() => { calls += 1; return 'handled'; }, () => isCurrent(4, 'conversation-1', 'user-1', channel));
  assert.equal(callback({ new: { id: 'message-1' } }), 'handled');
  assert.equal(calls, 1);
  context.state.conversationOpenVersion = 5;
  assert.equal(callback({ new: { id: 'late-message' } }), undefined);
  assert.equal(calls, 1);
});

test('opening a conversation passes its immutable session identity into realtime and async hydration', () => {
  const open = source.slice(source.indexOf('async function performOpenConversation(c,lifecycle)'), source.indexOf('\nconst CHAT_STICKERS'));
  assert.ok(open.includes('const userId=state.user.id'));
  assert.ok(open.includes('const {openToken,isCurrentOpen}=lifecycle;'));
  assert.ok(lifecycleSource.includes('isCurrentOpen: () => isCurrent(openToken, conversation.id, userId)'));
  assert.ok(lifecycleSource.includes('state.active = conversation'));
  assert.ok(open.includes('subscribeConversation(openToken,userId)'));
  assert.ok(open.includes('loadStarredMessageIds(c.id,openToken,userId)'));
  assert.ok(open.includes('loadGroupSettings(c.id,openToken,userId)'));
  assert.ok(open.includes('loadUserConversationSettings(c.id,openToken,userId)'));
});

test('opening a conversation clears the prior group settings before asynchronous hydration', () => {
  const open = extractFunction('performOpenConversation');
  assert.ok(open.includes('state.active=c;state.groupSettings=null;'));
  assert.ok(open.indexOf('state.active=c;state.groupSettings=null;') < open.indexOf('loadGroupSettings(c.id,openToken,userId)'));
});

test('per-conversation auxiliary hydration cannot commit after a newer open or user switch', () => {
  for (const name of ['loadStarredMessageIds', 'loadGroupSettings', 'loadUserConversationSettings']) {
    const fn = extractFunction(name, name === 'loadUserConversationSettings' ? organizationSource : source);
    assert.ok(fn.includes('state.conversationOpenVersion===openToken'));
    assert.ok(fn.includes('state.user?.id===userId'));
    assert.ok(fn.includes(name === 'loadGroupSettings' ? 'groupSettingsState.isCurrentLoad(token)' : 'if(!isCurrent())return'));
  }
});

test('sign-out invalidates open sessions and removes the profile realtime subscription', () => {
  const signedOut = source.slice(source.indexOf("if(event==='SIGNED_OUT'){"), source.indexOf('\n(async()=>{'));
  assert.ok(signedOut.includes('resetSessionIdentityState()'));
  assert.ok(sessionIdentitySource.includes('state.conversationOpenVersion = (Number(state.conversationOpenVersion) || 0) + 1'));
  assert.ok(sessionIdentitySource.includes('state.conversationsLoadVersion = (Number(state.conversationsLoadVersion) || 0) + 1'));
  assert.ok(sessionIdentitySource.includes('state.messageLoadVersion = (Number(state.messageLoadVersion) || 0) + 1'));
  assert.ok(sessionIdentitySource.includes('state.profileChannel = null'));
});


test('conversation INSERT realtime upsert uses the captured conversation identity in both HTML sources', () => {
  for (const html of [source, templateSource]) {
    const start = html.indexOf('async function subscribeConversation(openToken=');
    const end = html.indexOf('\nasync function editMessage', start);
    assert.ok(start >= 0 && end > start, 'conversation subscription function must be present');
    const body = html.slice(start, end);
    assert.ok(body.includes('messageTimelineStore.upsert(incoming,{conversationId:id})'));
    assert.equal(body.includes('messageTimelineStore.upsert(incoming,{conversationId});'), false,
      'Realtime callback must not reference an undeclared conversationId');
  }
});

test('all conversation postgres-change handlers are wrapped by the session guard', () => {
  const start = source.indexOf('function subscribeConversation(openToken=');
  const end = source.indexOf('\nasync function editMessage', start);
  const body = source.slice(start, end);
  const registered = (body.match(/filter:\{event:/g) || []).length;
  const guarded = (body.match(/guardConversationRealtimeHandler\(/g) || []).length;
  assert.equal(registered, 17);
  assert.equal(guarded, registered);
  assert.ok(body.includes('conversationRealtimeEvents.registerPostgresChanges(channel,'));
  assert.ok(body.includes('conversationRealtimeEvents.registerBroadcast(typingChannel,'));
  assert.ok(body.includes('if(!isCurrent())return'));
  assert.ok(body.includes('await loadConversations();if(!isCurrent())return;'), 'async membership refreshes must recheck the open session after awaiting');
});

test('late per-conversation hydration cannot overwrite a reopened conversation or switched user', async () => {
  function deferred() {
    let resolve;
    const promise = new Promise(yes => { resolve = yes; });
    return { promise, resolve };
  }
  const state = {
    conversationOpenVersion: 7,
    active: { id: 'conversation-1' },
    user: { id: 'user-1' },
    starredMessageIds: new Set(['current-star']),
    groupSettings: { only_admins_can_send: true },
    userConversationSettings: new Map([['conversation-1', { is_muted: true }]])
  };
  for (const [name, table, method, initial, expected] of [
    ['loadStarredMessageIds', 'user_message_stars', 'then', { data: [{ message_id: 'stale-star' }], error: null }, ['current-star']],
    ['loadGroupSettings', 'conversation_group_settings', 'maybeSingle', { data: { only_admins_can_send: false }, error: null }, { only_admins_can_send: true }],
    ['loadUserConversationSettings', 'user_conversation_settings', 'maybeSingle', { data: { is_muted: false }, error: null }, { is_muted: true }]
  ]) {
    const pending = deferred();
    const query = {
      select() { return this; },
      eq() { return this; },
      maybeSingle() { return pending.promise; },
      then(resolve, reject) { return pending.promise.then(resolve, reject); }
    };
    const supabaseClient = { from(name) { assert.equal(name, table); return query; } };
    const ownerContext = vm.createContext({}); ownerContext.window = ownerContext; vm.runInContext(groupSettingsStateSource, ownerContext);
    const groupSettingsState = ownerContext.BizmindGroupSettingsState.create();
    if (name === 'loadGroupSettings') {
      groupSettingsState.set(state.groupSettings);
      Object.defineProperty(state, 'groupSettings', { configurable:true, get:()=>groupSettingsState.get(), set:value=>{ if(value==null)groupSettingsState.clear(); else groupSettingsState.set(value); } });
    }
    const context = { state, supabaseClient, console, groupSettingsState, applyGroupTheme() {}, updateGroupComposerPermission() {}, updateConversationMenu() {} };
    let load;
    if (name === 'loadUserConversationSettings') {
      const organizationContext = vm.createContext({ console });
      vm.runInContext(organizationSource, organizationContext);
      const controller = organizationContext.BizmindConversationOrganization.create({
        state, supabaseClient, toast() {}, renderConversations() {}, applyDirectChatTheme() {},
        updateConversationMenu() {}, onActiveArchived() {}, isSelfConversation: () => false
      });
      load = controller.loadUserConversationSettings;
    } else {
      load = vm.runInNewContext('(' + extractFunction(name) + ')', context);
    }
    const operation = load('conversation-1', 7, 'user-1');
    state.conversationOpenVersion = 8;
    state.user.id = 'user-2';
    pending.resolve(initial);
    assert.notEqual(await operation, true, name + ' must reject stale hydration');
    if (name === 'loadStarredMessageIds') assert.deepEqual([...state.starredMessageIds], expected);
    if (name === 'loadGroupSettings') assert.deepEqual(state.groupSettings, expected);
    if (name === 'loadUserConversationSettings') assert.deepEqual(state.userConversationSettings.get('conversation-1'), expected);
    state.conversationOpenVersion = 7;
    state.user.id = 'user-1';
  }
});


test('workspace and group-management async hydration is fenced by conversation session identity', () => {
  for (const name of ['loadPrivateConversationNotes', 'loadConversationDocuments']) {
    const fn = extractFunction(name, workspaceSource);
    assert.ok(fn.includes('const userId=state.user?.id,openToken=state.conversationOpenVersion'));
    assert.ok(fn.includes('state.user?.id===userId&&state.conversationOpenVersion===openToken'));
    assert.ok(fn.includes('if(!isCurrent())return false'));
  }
  const groupStart = source.indexOf('async function openGroupManagement()');
  assert.ok(groupStart >= 0);
  const group = source.slice(groupStart, groupStart + 12000);
  assert.ok(group.includes('const c=state.active,openToken=state.conversationOpenVersion,userId=state.user?.id'));
  assert.match(group,/await loadGroupSettings\(c\.id,openToken,userId\);\s*if\(!isCurrentHistory\(\)\)return;/);
  assert.match(group,/\]\);\s*if\(!isCurrentHistory\(\)\)return;/);
  assert.ok(group.includes(".in('id',eventUserIds);if(!isCurrentHistory())return;"));
});

test('early notification wiring retains a hoisted facade until the lifecycle controller is loaded', () => {
  assert.ok(source.includes('async function openConversation(...args){return window.BizmindConversationLifecycleController.openConversation(...args)}'));
  const notifications = source.slice(source.indexOf('const notificationsController=window.BizmindNotificationsController.create('), source.indexOf('notificationsController.init();'));
  assert.ok(notifications.includes('openConversation'));
});
