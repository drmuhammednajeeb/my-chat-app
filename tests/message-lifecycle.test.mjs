import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import audioPlayer from '../modules/audio-player.js';
import RealtimeService from '../services/realtime-service.js';

const source = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const templateSource = await readFile(new URL('../index.template.html', import.meta.url), 'utf8');
const olderLoaderSource = await readFile(new URL('../modules/older-message-loader.js', import.meta.url), 'utf8');
const timelineStoreSource = await readFile(new URL('../modules/message-timeline-store.js', import.meta.url), 'utf8');
const preparationSource = await readFile(new URL('../modules/message-render-preparation.js', import.meta.url), 'utf8');
const lifecycleSource = await readFile(new URL('../modules/message-lifecycle.js', import.meta.url), 'utf8');
const messageVisibilityMigration = await readFile(new URL('../supabase/migrations/20261212000000_unlimited_per_user_message_hiding.sql', import.meta.url), 'utf8');
const repositorySource = await readFile(new URL('../services/chat-message-repository.js', import.meta.url), 'utf8');
const olderLoaderContext = { window: {}, console };
vm.runInNewContext(repositorySource, olderLoaderContext);
vm.runInNewContext(timelineStoreSource, olderLoaderContext);
vm.runInNewContext(olderLoaderSource, olderLoaderContext);
const olderLoaderApi = olderLoaderContext.window.BizmindOlderHistory;
function createTimelineStore(state) { return olderLoaderContext.window.BizmindMessageTimelineStore.create({ state, compare: (a,b) => Date.parse(a.created_at)-Date.parse(b.created_at) }); }
const workspaceSource = await readFile(new URL('../modules/conversation-workspace.js', import.meta.url), 'utf8');
const loaderSource = await readFile(new URL('../modules/message-loader.js', import.meta.url), 'utf8');
const overrides = await readFile(new URL('../app-overrides.css', import.meta.url), 'utf8');
const voiceSource = await readFile(new URL('../modules/voice-recorder.js', import.meta.url), 'utf8');
const composerAttachmentSource = await readFile(new URL('../modules/composer-attachment-state.js', import.meta.url), 'utf8');
const sessionIdentitySource = await readFile(new URL('../modules/session-identity-controller.js', import.meta.url), 'utf8');
const conversationRealtimeSource = await readFile(new URL('../modules/conversation-realtime-controller.js', import.meta.url), 'utf8');
const conversationRealtimeEventsSource = await readFile(new URL('../modules/conversation-realtime-events.js', import.meta.url), 'utf8');

function createConversationRealtimeController(realtimeService) {
  const sandbox = { window: {}, console };
  vm.runInNewContext(conversationRealtimeSource, sandbox);
  return sandbox.window.BizmindConversationRealtimeController.create({ realtimeService });
}

function createConversationRealtimeEvents() { const sandbox = { window: {} }; vm.runInNewContext(conversationRealtimeEventsSource, sandbox); return sandbox.window.BizmindConversationRealtimeEvents.create(); }

function extractFunction(name, input = source) {
  const pattern = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const match = pattern.exec(input);
  assert.ok(match, 'Function not found: ' + name);
  const start = match.index;
  const open = input.indexOf('{', start);
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = open; i < input.length; i += 1) {
    const char = input[i], next = input[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) {
      if (char === '*' && next === '/') { blockComment = false; i += 1; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return input.slice(start, i + 1);
    }
  }
  throw new Error('Unbalanced function body: ' + name);
}

test('message reactions are restored through an isolated realtime module and cached assets', async () => {
  const reactionSource = await readFile(new URL('../modules/message-reactions.js', import.meta.url), 'utf8');
  const reactionStyles = await readFile(new URL('../modules/message-reactions.css', import.meta.url), 'utf8');
  const serviceWorker = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
  assert.match(source, /modules\/message-reactions\.js/);
  assert.match(source, /messageReactions\.attach\(row,m,bubble\.querySelector\('\.message-menu-wrap'\)\)/);
  assert.match(source, /messageReactions\.render\(row,m\)/);
  assert.match(source, /messageReactions\.handleRealtime\(p,id\)/);
  assert.match(reactionSource, /repository\.listReactions/);
  assert.match(reactionSource, /repository\.insertReaction/);
  assert.match(reactionSource, /repository\.deleteOwnReaction/);
  assert.doesNotMatch(reactionSource, /state\.reactions/);
  assert.match(reactionSource, /function getSnapshot\(\)/);
  assert.match(reactionSource, /readOwnReaction/);
  assert.match(reactionSource, /applyRealtimeEvent/);
  assert.match(reactionStyles, /\.message-reaction-picker/);
  assert.match(reactionStyles, /\.message-reactions/);
  assert.match(serviceWorker, /modules\/message-reactions\.js/);
  assert.match(serviceWorker, /modules\/message-reactions\.css/);
  assert.match(overrides, /\.message-menu-trigger\{opacity:1;pointer-events:auto\}/);
});

test('message loader does not replace an existing conversation loading status with a second screen', () => {
  assert.match(loaderSource, /area\\.querySelector\\?\\.\\(\\'[role="status"]\\'\\)/);
  assert.match(loaderSource, /performOpenConversation already owns the conversation-level loading state/);
});

test('stickers are sent through the existing message pipeline and rendered as validated sticker content', () => {
  assert.match(source, /id="stickerBtn"/);
  assert.match(source, /\$\('stickerBtn'\)\.onclick=openChatStickerPicker/);
  assert.ok(source.includes("input.value=emoji;input.dataset.bizmindStickerEmoji=emoji;input.dispatchEvent(new Event('input',{bubbles:true}));sendMessage()"));
  assert.ok(source.includes('sanitizeComposerValue'));
  assert.ok(!source.includes("$('messageInput').value=encodeChatSticker(emoji)"));
  assert.match(source, /messageTextStickerRenderer\.encodeSticker\(emoji\)/);
  assert.match(source, /messageTextStickerRenderer\.decodeSticker\(content\)/);
  assert.match(source, /messageTextStickerRenderer\.renderContent\(m\.content\)/);
  assert.doesNotMatch(source, /CHAT_STICKERS\.includes\(emoji\)/);
  assert.match(source, /sanitizeComposerValue/);
});

test('voice recording is isolated in its own module and legacy capture code is absent from the app shell', () => {
  assert.match(source, /<script src="\.\/modules\/voice-recorder\.js"><\/script>/);
  assert.match(source, /window\.BizmindVoiceRecorder\.create/);
  assert.match(source, /\$\('sendBtn'\)\.onclick=\(\)=>voiceRecorder\.isActive\(\)\?voiceRecorder\.send\(\):sendMessage\(\)/);
  assert.doesNotMatch(source, /MediaRecorder|createFallbackVoiceRecorder|encodeVoiceWav|state\.voiceRecorder/);
  assert.match(voiceSource, /requestData\(\)/);
  assert.match(voiceSource, /currentRecorder\.onstop/);
  assert.match(voiceSource, /snapshotIsCurrent/);
});
test('voice messages use the custom player with one shared exclusive playback coordinator', () => {
  assert.match(source, /<link rel="stylesheet" href="\.\/modules\/audio-player\.css">/);
  assert.match(source, /<script src="\.\/modules\/audio-player\.js"><\/script>/);
  assert.match(source, /const voiceMessagePlayer=window\.BizmindAudioPlayer\.create\(\)/);
  assert.match(source, /voiceMessagePlayer\.createPlayer\(/);
  assert.doesNotMatch(source, /audio\.controls=true/);

  const coordinator = audioPlayer.createPlaybackCoordinator();
  const events = [];
  const first = { pause() { events.push('first'); } };
  const second = { pause() { events.push('second'); } };
  coordinator.activate(first);
  coordinator.activate(second);
  assert.deepEqual(events, ['first']);
  assert.equal(coordinator.getActive(), second);
  coordinator.release(first);
  assert.equal(coordinator.getActive(), second);
});

test('message bubbles enforce stable flex direction, intrinsic width and safe text wrapping', () => {
  assert.match(overrides, /#messages>\.message\{[\s\S]*?flex-direction:column/);
  assert.match(overrides, /#messages \.bubble\{[\s\S]*?min-width:0/);
  assert.match(overrides, /#messages \.message-content\{[\s\S]*?overflow-wrap:anywhere/);
});


test('chat timeline rows cannot flex-shrink or rely on browser scroll anchoring', () => {
  assert.match(overrides, /#chat \.messages\{overflow-anchor:none\}/);
  assert.match(overrides, /#chat \.messages>\.message,[\s\S]*?#chat \.messages>\.messages-history-loader\{flex:0 0 auto\}/);
});

test('all inline JavaScript blocks parse without a bundler', () => {
  const blocks = [...source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(match => !/\bsrc\s*=/.test(match[1]) && match[2].trim());
  assert.ok(blocks.length > 0, 'Expected inline application scripts');
  blocks.forEach((match, index) => {
    new vm.Script(match[2], { filename: 'inline-script-' + index + '.js' });
  });
});

test('chronological comparator orders timestamps then stable IDs', () => {
  const compare = vm.runInNewContext('(' + extractFunction('compareMessagesChronologically') + ')');
  assert.ok(compare({ created_at: '2026-11-09T10:00:00Z', id: 'a' }, { created_at: '2026-11-09T10:00:00Z', id: 'b' }) < 0);
  assert.ok(compare({ created_at: '2026-11-09T10:00:01Z', id: 'a' }, { created_at: '2026-11-09T10:00:00Z', id: 'z' }) > 0);
});

test('message renderer serializes same-ID work and retries with the newest row', async () => {
  const state = { active: { id: 'c1' }, hiddenMessageIdsReady: true, messageLoadVersion: 7, messages: [], messageIds: new Set(), messageRenderPromises: new Map() };
  let releaseFirst;
  const gate = new Promise(resolve => { releaseFirst = resolve; });
  const calls = [];
  const renderMessageInternal = async message => {
    calls.push(message.version);
    if (calls.length === 1) { await gate; return false; }
    state.messageIds.add(message.id);
    return true;
  };
  const renderMessage = vm.runInNewContext('(' + extractFunction('renderMessage') + ')', { state, renderMessageInternal });
  const oldRow = { id: 'm1', version: 'old' }, newRow = { id: 'm1', version: 'new' };
  state.messages = [oldRow];
  const first = renderMessage(oldRow, 'c1', 7);
  await Promise.resolve();
  state.messages = [newRow];
  const second = renderMessage(oldRow, 'c1', 7);
  releaseFirst();
  assert.equal(await first, false);
  assert.equal(await second, true);
  assert.deepEqual(calls, ['old', 'new']);
  assert.equal(state.messageIds.has('m1'), true);
  assert.equal(state.messageRenderPromises.size, 0);
});

test('renderer never retries a message after it has been removed from the active conversation', async () => {
  const state = { active: { id: 'c1' }, hiddenMessageIdsReady: true, messageLoadVersion: 4, messages: [], messageIds: new Set(), messageRenderPromises: new Map() };
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const renderMessageInternal = async () => { calls += 1; await gate; return false; };
  const renderMessage = vm.runInNewContext('(' + extractFunction('renderMessage') + ')', { state, renderMessageInternal });
  const pending = renderMessage({ id: 'deleted-1' }, 'c1', 4);
  await Promise.resolve();
  state.messages = [];
  release();
  assert.equal(await pending, false);
  assert.equal(calls, 1);
  assert.equal(state.messageRenderPromises.size, 0);
});

test('message timeline compatibility facade delegates to the extracted renderer', () => {
  const facade = extractFunction('reconcileMessageTimeline');
  assert.match(facade, /messageTimelineRenderer\.reconcile\(area\)/);
});

test('hard-delete realtime handler removes the row and all local message indexes', () => {
  let removed = false;
  const row = { dataset: { messageId: 'm1' }, remove() { removed = true; } };
  const area = {};
  const state = {
    active: { id: 'c1' },
    messages: [{ id: 'm1', conversation_id: 'c1' }, { id: 'm2', conversation_id: 'c1' }],
    messageIds: new Set(['m1', 'm2']), renderingMessageIds: new Set(['m1']), loadedHistoryIds: new Set(['m1']),
    pinnedMessages: new Map([['m1', {}]]),
    replyMessages: new Map([['m1', {}]]), privateReplyContexts: new Map([['m1', {}]]),
    hiddenMessageIds: new Set(['m1']), selectedMessageIds: new Set(['m1']), starredMessageIds: new Set(['m1']),
    editTarget: { id: 'm1' }, replyTarget: { id: 'm1' }, privateReplyPending: { sourceMessageId: 'm1' },
    conversations: []
  };
  const messageReactions = { removeMessage() {} };
  const messageTimelineStore = createTimelineStore(state);
  const document = { querySelectorAll: selector => selector === '.message' ? [row] : [] };
  const input = { value: 'draft edit' }; let composerRefreshes = 0;
  const handler = vm.runInNewContext('(' + extractFunction('handleMessageDeleteRealtime') + ')', {
    state, messageTimelineStore, document, messageReactions: { removeMessage() {} },
    $: id => id === 'messageInput' ? input : area, reconcileMessageTimeline: () => {},
    renderComposerContext: () => { composerRefreshes += 1; }, resizeComposer() {},
    rememberHardDeletedMessage: vm.runInNewContext('(' + extractFunction('rememberHardDeletedMessage') + ')', { state })
  });
  assert.equal(handler({ old: { id: 'm1' } }, 'c1'), true);
  assert.deepEqual(Array.from(state.messages, message => message.id), ['m2']);
  assert.equal(state.messageIds.has('m1'), false);
  assert.equal(state.pinnedMessages.has('m1'), false);
  assert.equal(state.replyMessages.has('m1'), false);
  assert.equal(state.privateReplyContexts.has('m1'), false);
  assert.equal(state.hiddenMessageIds.has('m1'), false);
  assert.equal(state.selectedMessageIds.has('m1'), false);
  assert.equal(state.starredMessageIds.has('m1'), false);
  assert.equal(state.renderingMessageIds.has('m1'), false);
  assert.equal(state.loadedHistoryIds.has('m1'), false);
  assert.equal(state.editTarget, null);
  assert.equal(state.replyTarget, null);
  assert.equal(state.privateReplyPending, null);
  assert.equal(input.value, 'draft edit', 'the unsent edit text is preserved when its target is deleted');
  assert.equal(composerRefreshes, 1);
  assert.equal(removed, true);
});

test('conversation subscription listens for hard deletes and soft-delete rendering is local', () => {
  const subscribe = extractFunction('subscribeConversation');
  const update = extractFunction('handleMessageUpdateRealtime');
  assert.match(subscribe, /filter:\{event:'DELETE',schema:'public',table:'chat_messages'\}/);
  assert.match(subscribe, /filter:\{event:'INSERT',schema:'public',table:'chat_messages'\},handler:guardConversationRealtimeHandler\(p=>\{diagnosticsController\.recordRealtimeReceived\(p\.new\?\.conversation_id\|\|null\);if\(p\.new\?\.conversation_id!==id\|\|state\.active\?\.id!==id\)return/);
  assert.doesNotMatch(subscribe, /filter:\{event:'INSERT',schema:'public',table:'chat_messages',filter:/);
  assert.match(subscribe, /handleMessageDeleteRealtime\(p,id\)/);
  assert.match(subscribe, /channelHasSubscribed&&s==='SUBSCRIBED'/);
  assert.match(subscribe, /requestImmediateMessageReconciliation\(s==='SUBSCRIBED'\?'realtime-subscribed':'realtime-unavailable'\)/);
  assert.match(update, /renderMessage\(incoming,conversationId,state\.messageLoadVersion\)/);
  assert.doesNotMatch(update, /Deleted message refresh failed/);
});

test('hard-deleting the final message restores the empty-conversation state', () => {
  const state = {
    active: { id: 'c1' }, messages: [{ id: 'm1', conversation_id: 'c1' }],
    messageIds: new Set(['m1']), pinnedMessages: new Map(),
    replyMessages: new Map(), conversations: []
  };
  const area = { innerHTML: '' };
  const messageTimelineStore = createTimelineStore(state);
  const handler = vm.runInNewContext('(' + extractFunction('handleMessageDeleteRealtime') + ')', {
    state, messageTimelineStore, document: { querySelectorAll: () => [] }, messageReactions: { removeMessage() {} }, $: () => area,
    reconcileMessageTimeline() {}, rememberHardDeletedMessage: vm.runInNewContext('(' + extractFunction('rememberHardDeletedMessage') + ')', { state })
  });
  assert.equal(handler({ old: { id: 'm1' } }, 'c1'), true);
  assert.equal(state.messages.length, 0);
  assert.match(area.innerHTML, /بداية محادثة جديدة/);
});

test('duplicate soft-delete events do not repeatedly replace the tombstone row', () => {
  const deletedAt = '2026-11-10T10:00:00.000Z';
  const row = { dataset: { messageId: 'm1' }, querySelector: selector => selector === '.bubble.deleted' ? {} : null };
  const state = {
    active: { id: 'c1' },
    messages: [{ id: 'm1', conversation_id: 'c1', deleted_at: deletedAt }],
    messageIds: new Set(['m1'])
  };
  let renders = 0;
  const handler = vm.runInNewContext('(' + extractFunction('handleMessageUpdateRealtime') + ')', {
    state, document: { querySelectorAll: () => [row] },
    isMessageRevisionNewer: vm.runInNewContext('(' + extractFunction('isMessageRevisionNewer') + ')'),
    isHardDeletedMessage: () => false,
    renderMessage: () => { renders += 1; }, console
  });
  handler({ new: { id: 'm1', conversation_id: 'c1', deleted_at: deletedAt } }, 'c1');
  assert.equal(renders, 0);
  assert.equal(state.messageIds.has('m1'), true);
});

test('global message deletion delegates secure persistence and reconciles only the server-confirmed row', () => {
  const remove = extractFunction('deleteMessageForEveryone');
  const persist = extractFunction('deleteForEveryone', lifecycleSource);
  assert.ok(remove.includes('messageLifecycle.deleteForEveryone(message)'));
  assert.ok(remove.includes('handleMessageUpdateRealtime({new:deleted},deleted.conversation_id)'));
  assert.ok(!remove.includes('loadMessages()'));
  assert.ok(repositorySource.includes('delete_message_secure'));
  assert.ok(persist.includes('Array.isArray(result.data) ? result.data[0] : result.data'));
});

test('message loader reconciles the latest server page while preserving explicitly loaded history', () => {
  const load = extractFunction('loadMessages');
  const older = extractFunction('loadOlderMessages', olderLoaderSource);
  const open = extractFunction('performOpenConversation');
  assert.match(load, /window\.BizmindMessageLoader\.loadMessages/);
  assert.match(loaderSource, /function mergeWindow\(currentRows, fetchedRows, conversationId, syncStartedAt, clearedBefore, compare, loadedHistoryIds\)/);
  assert.match(loaderSource, /isAfterClear\(row, clearedBefore\)/);
  assert.match(older, /older\.forEach\(message=>state\.loadedHistoryIds\.add\(message\.id\)\)/);
  assert.match(open, /state\.loadedHistoryIds=new Set\(\)/);
  assert.match(older, /rollbackCancelledOlderHistory\(state,conversationId,olderIds,renderedHistoryIds,area,requestId,originalMessageIdSet,requestRowsById,originalLoadedHistoryIds\)/);
  assert.match(older, /const rollbackApplied=rollbackCancelledOlderHistory/);
  assert.match(older, /if\(rollbackApplied\)\{/);
  assert.match(older, /messageTimelineRenderOwner===requestId/);
  assert.match(loaderSource, /state\.messageTimelineCommitVersion = requestId/);
  assert.doesNotMatch(loaderSource, /slice\(-100\)/);
});

test('cancelled older-history loading rolls back only its own rows and protects a newer render owner', () => {
  const rollback = extractFunction('rollbackCancelledOlderHistory');
  const removed = [];
  const area = {
    querySelectorAll() {
      return [{
        dataset: { messageId: 'old-1' },
        remove() { removed.push('old-1'); }
      }];
    }
  };
  const state = {
    active: { id: 'c1' },
    messages: [
      { id: 'old-1', conversation_id: 'c1' },
      { id: 'recent-1', conversation_id: 'c1' },
      { id: 'realtime-1', conversation_id: 'c1' }
    ],
    messageIds: new Set(['old-1', 'recent-1', 'realtime-1']),
    messageTimelineRenderOwner: null
  };
  const runFor = targetState => vm.runInNewContext('(' + rollback + ')', { messageTimelineStore: createTimelineStore(targetState) });
  const run = runFor(state);
  assert.equal(run(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 7, new Set(), new Map([['old-1', state.messages[0]]]), new Set()), true);
  assert.deepEqual(Array.from(state.messages, message => message.id), ['recent-1', 'realtime-1']);
  assert.equal(state.messageIds.has('old-1'), false);
  assert.deepEqual(removed, ['old-1']);

  const newerState = {
    ...state,
    messages: [
      { id: 'old-2', conversation_id: 'c1' },
      { id: 'recent-2', conversation_id: 'c1' }
    ],
    messageIds: new Set(['old-2', 'recent-2']),
    messageTimelineRenderOwner: 8
  };
  const newerRemoved = [];
  const newerArea = {
    querySelectorAll() {
      return [{
        dataset: { messageId: 'old-2' },
        remove() { newerRemoved.push('old-2'); }
      }];
    }
  };
  assert.equal(runFor(newerState)(newerState, 'c1', new Set(['old-2']), new Set(['old-2']), newerArea, 7), false, 'a newer render owner must reject rollback');
  assert.deepEqual(Array.from(newerState.messages, message => message.id), ['old-2', 'recent-2']);
  assert.deepEqual(newerRemoved, [], 'a newer render owner must retain both model and DOM');
  assert.ok(newerState.messageIds.has('old-2'), 'the newer timeline owner retains model IDs as well');
  const committedState = {
    active: { id: 'c1' },
    messages: [{ id: 'old-3' }, { id: 'recent-3' }],
    messageIds: new Set(['old-3', 'recent-3']),
    messageTimelineRenderOwner: null,
    messageTimelineCommitVersion: 9
  };
  const committedRemoved = [];
  const committedArea = {
    querySelectorAll() {
      return [{
        dataset: { messageId: 'old-3' },
        remove() { committedRemoved.push('old-3'); }
      }];
    }
  };
  assert.equal(runFor(committedState)(committedState, 'c1', new Set(['old-3']), new Set(['old-3']), committedArea, 7), false, 'a newer committed timeline must reject rollback');
  assert.deepEqual(Array.from(committedState.messages, message => message.id), ['old-3', 'recent-3']);
  assert.deepEqual(committedRemoved, [], 'a newer committed timeline must never be rolled back by an older request');
});

test('message reconciliation preserves explicitly loaded history across short and empty fetches and keeps newer realtime edits', () => {
  const context = {};
  vm.runInNewContext(loaderSource, context);
  const mergeWindow = context.BizmindMessageLoader.mergeWindow;
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
  const current = Array.from({ length: 140 }, (_, index) => ({
    id: 'm' + String(index + 1).padStart(3, '0'),
    conversation_id: 'c1',
    created_at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()
  }));
  const shortLatestPage = current.slice(-20).reverse();
  const loadedHistoryIds = new Set(current.map(row => row.id));
  const syncStartedAt = '2026-01-01T00:00:00.000Z';

  const shortResult = mergeWindow(current, shortLatestPage, 'c1', syncStartedAt, null, compare, loadedHistoryIds);
  assert.equal(shortResult.length, 140, 'a short latest page must not discard explicitly loaded history');
  assert.deepEqual(Array.from(shortResult, row => row.id), current.map(row => row.id));

  const emptyResult = mergeWindow(current, [], 'c1', syncStartedAt, null, compare, loadedHistoryIds);
  assert.equal(emptyResult.length, 140, 'an empty reconciliation page must not erase explicitly loaded history');

  const untrackedStale = mergeWindow([current[0]], shortLatestPage, 'c1', syncStartedAt, null, compare, new Set());
  assert.equal(untrackedStale.length, 20, 'untracked stale model rows must not be mistaken for loaded history');

  const clearBoundary = current[59].created_at;
  const clearedResult = mergeWindow(current, [], 'c1', syncStartedAt, clearBoundary, compare, loadedHistoryIds);
  assert.equal(clearedResult.length, 80, 'per-user cleared-before boundary must still exclude old messages');
  assert.ok(clearedResult.every(row => row.created_at > clearBoundary));

  const realtimeEdited = {
    ...current[139],
    edited_at: '2026-01-07T00:00:00.000Z',
    content: 'new realtime content'
  };
  const staleFetched = {
    ...current[139],
    edited_at: '2026-01-06T23:00:00.000Z',
    content: 'stale database snapshot'
  };
  const versionResult = mergeWindow([realtimeEdited], [staleFetched], 'c1', syncStartedAt, null, compare, new Set());
  assert.equal(versionResult[0].content, 'new realtime content', 'a newer realtime revision must win over an older fetch snapshot');

  const realtimeDeleted = {
    ...current[139],
    deleted_at: '2026-01-07T00:00:00.000Z',
    content: 'deleted tombstone'
  };
  const staleLiveSnapshot = {
    ...current[139],
    deleted_at: null,
    content: 'old live content'
  };
  const tombstoneResult = mergeWindow([realtimeDeleted], [staleLiveSnapshot], 'c1', syncStartedAt, null, compare, new Set());
  assert.equal(tombstoneResult[0].content, 'deleted tombstone', 'a newer delete tombstone must not be resurrected by a stale fetch');
});

test('in-flight older history is protected from reconciliation and safely removed only when cancelled', async () => {
  const context = {};
  vm.runInNewContext(loaderSource, context);
  const mergeWindow = context.BizmindMessageLoader.mergeWindow;
  const original = { id: 'm3', conversation_id: 'c1', created_at: '2026-01-03T00:00:00Z' };
  const older = [
    { id: 'm2', conversation_id: 'c1', created_at: '2026-01-02T00:00:00Z' },
    { id: 'm1', conversation_id: 'c1', created_at: '2026-01-01T00:00:00Z' }
  ];
  const nodes = [{ className: 'message', dataset: { messageId: 'm3' }, getBoundingClientRect: () => ({ top: 10, bottom: 30 }), remove() { area.children = area.children.filter(node => node !== this); } }];
  const area = {
    children: nodes, style: {}, scrollTop: 0, scrollHeight: 100, clientHeight: 100,
    get childNodes() { return this.children; },
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll(selector) { return selector === '.message' ? this.children.filter(node => node.className === 'message') : []; },
    prepend(node) { this.children.unshift(node); node.parent = this; },
    insertBefore(node) { this.children.unshift(...(node.children || [])); }
  };
  const state = {
    active: { id: 'c1' }, messageLoadVersion: 4, loadingOlderMessages: false,
    hasMoreMessages: true, messages: [original], messageIds: new Set(['m3']),
    loadedHistoryIds: new Set(), replyMessages: new Map(), pinnedMessages: new Map(),
    messageTimelineCommitVersion: 0, messageTimelineRenderOwner: null
  };
  let releaseRender, renderStarted;
  const started = new Promise(resolve => { renderStarted = resolve; });
  const renderGate = new Promise(resolve => { releaseRender = resolve; });
  const supabaseClient = { from: () => ({
    select() { return this; }, eq() { return this; }, or() { return this; },
    order() { return this; }, limit() { return Promise.resolve({ data: older, error: null }); }
  }) };
  const document = {
    createElement: () => ({
      className: '', textContent: '', parent: null,
      get nextSibling() { const i = this.parent.children.indexOf(this); return this.parent.children[i + 1] || null; },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
    }),
    createDocumentFragment: () => ({ children: [], childNodes: [], append(node) { this.children.push(node); this.childNodes.push(node); } })
  };
  const timelineStore = createTimelineStore(state);
  const loadOlder = () => olderLoaderApi.loadOlderMessages({
    state, timelineStore, document, supabaseClient, $: () => area, console,
    rollbackCancelledOlderHistory: vm.runInNewContext('(' + extractFunction('rollbackCancelledOlderHistory') + ')', { messageTimelineStore: timelineStore }),
    compareMessagesChronologically: (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
    loadMessagePins: async () => true, loadPrivateReplyContexts: async () => true,
    messageReactions: { load: async () => true }, reconcileMessageTimeline() {}, toast() {},
    renderMessage: async message => {
      const node = { className: 'message', dataset: { messageId: message.id }, remove() { area.children = area.children.filter(item => item !== this); } };
      area.children.push(node); state.messageIds.add(message.id);
      renderStarted();
      await renderGate;
      return true;
    }
  });
  const pending = loadOlder();
  await started;
  assert.deepEqual([...state.loadedHistoryIds].sort(), ['m1', 'm2'], 'IDs must be registered before the first asynchronous render');
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at);
  const reconciled = mergeWindow(state.messages, [original], 'c1', '2026-01-01T00:00:00Z', null, compare, state.loadedHistoryIds);
  assert.equal(reconciled.length, 3, 'concurrent reconciliation must retain the in-flight historical page');

  state.messageLoadVersion = 5;
  releaseRender();
  assert.equal(await pending, false);
  assert.equal(state.messages.length, 1, 'cancel rollback removes only rows owned by the cancelled request');
  assert.equal(state.messages[0].id, 'm3');
  assert.deepEqual([...state.loadedHistoryIds], [], 'cancelled request IDs must not remain marked as loaded');
  assert.deepEqual(area.querySelectorAll('.message').map(node => node.dataset.messageId), ['m3']);
  assert.deepEqual([...state.messageIds], ['m3']);
});

test('renderer rejects an obsolete request token before starting work', async () => {
  const state = { active: { id: 'c1' }, messageLoadVersion: 9, messages: [], messageIds: new Set(), messageRenderPromises: new Map() };
  let calls = 0;
  const renderMessage = vm.runInNewContext('(' + extractFunction('renderMessage') + ')', { state, renderMessageInternal: async () => { calls += 1; return true; } });
  assert.equal(await renderMessage({ id: 'm1' }, 'c1', 8), false);
  assert.equal(calls, 0);
});

test('poll cadence preserves connected, disconnected, background and offline intervals', () => {
  const state = { realtimeStatus: 'SUBSCRIBED' };
  const document = { visibilityState: 'visible' };
  const navigator = { onLine: true };
  const delay = vm.runInNewContext('(' + extractFunction('messagePollingDelay') + ')', { state, document, navigator });
  assert.equal(delay(), 15000);
  state.realtimeStatus = 'CHANNEL_ERROR';
  assert.equal(delay(), 1200);
  document.visibilityState = 'hidden';
  assert.equal(delay(), 60000);
  document.visibilityState = 'visible';
  navigator.onLine = false;
  assert.equal(delay(), 60000, 'offline browsers must not poll Supabase every 1.2 seconds');
  navigator.onLine = true;
  assert.equal(delay(), 1200, 'the online event can resume fast fallback reconciliation');
  assert.ok(source.includes("window.addEventListener('offline'"));
  assert.ok(source.includes("window.addEventListener('online'"));
});

test('receipt writes are serialized per conversation and delivery/read cursors are independent', async () => {
  const updates = [], resolvers = [];
  const supabaseClient = {
    from() {
      return { update(patch) {
        updates.push(patch);
        return {
          eq() { return this; },
          or() { return new Promise(resolve => resolvers.push(resolve)); }
        };
      } };
    }
  };
  const state = { user: { id: 'u1' }, active: { id: 'c1', members: [] }, messageLoadVersion: 3, memberReads: {}, conversations: [], messages: [] };
  const document = { querySelectorAll: () => [] };
  const conversationReadState = { set() {}, get() { return null; }, clear() {} };
  const receiptContext = vm.createContext({ state, conversationReadState, supabaseClient, document, renderConversations() {}, renderMessageStatus() {}, console });
  receiptContext.latestReceiptTimestamp = vm.runInContext('(' + extractFunction('latestReceiptTimestamp') + ')', receiptContext);
  receiptContext.mergeConversationMemberReceipts = vm.runInContext('(' + extractFunction('mergeConversationMemberReceipts') + ')', receiptContext);
  const receipt = vm.runInContext('(' + extractFunction('markConversationReceipt') + ')', receiptContext);
  const first = receipt('c1', false, 3);
  await new Promise(resolve => setImmediate(resolve));
  const second = receipt('c1', true, 3);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(updates.length, 1);
  assert.deepEqual(Object.keys(updates[0]), ['last_delivered_at']);
  resolvers[0]({ error: null });
  assert.equal(await first, true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(updates.length, 2);
  assert.deepEqual(Object.keys(updates[1]), ['last_delivered_at']);
  resolvers[1]({ error: null });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(updates.length, 3);
  assert.deepEqual(Object.keys(updates[2]), ['last_read_at']);
  resolvers[2]({ error: null });
  assert.equal(await second, true);
  assert.equal(state.receiptQueues.size, 0);
});

test('renderer and extracted message loader retain stale-result and render-completion guards', () => {
  const render = extractFunction('renderMessageInternal'), load = extractFunction('loadMessages');
  assert.match(render, /if\(!isCurrent\(\)\)return false/);
  assert.match(render, /messageRenderPreparation\.prepare/);
  assert.doesNotMatch(render, /from\('chat_messages'\)/);
  assert.match(preparationSource, /from\("chat_messages"\)/);
  assert.match(preparationSource, /createSignedUrl\(message\.attachment_path, 3600\)/);
  assert.match(load, /window\.BizmindMessageLoader\.loadMessages/);
  assert.match(loaderSource, /state\.messageLoadVersion === requestId && state\.active\?\.id === conversationId/);
  assert.match(loaderSource, /state\.messagePollCursor = fetchedRows\[0\]/);
  assert.match(loaderSource, /let allMessagesRendered = true/);
});

test('fallback synchronization pages full batches without dropping loaded history', () => {
  const poll = extractFunction('pollMessagesFallback');
  assert.match(poll, /messagePollCursor/);
  assert.match(poll, /and\(created_at\.eq\./);
  assert.match(poll, /id\.gt\./);
  assert.match(poll, /edited_at\.gt\./);
  assert.match(poll, /deleted_at\.gt\./);
  assert.match(poll, /range\(pollOffset,pollOffset\+199\)/);
  assert.match(poll, /messagePollOffset=pollOffset\+200/);
  assert.match(poll, /messagePollLastCheckedAt=pollCutoffAt/);
  assert.doesNotMatch(poll, /slice\(-100\)/);
  assert.match(poll, /messageRequestId!==state\.messageLoadVersion/);
});

test('failed older-history batch restores the original transcript and pagination state', async () => {
  const existing = { className: 'message', dataset: { messageId: 'm3' }, getBoundingClientRect: () => ({ top: 10, bottom: 30 }) };
  const area = {
    children: [existing, { className: 'message', dataset: { messageId: 'm-deleted' }, getBoundingClientRect: () => ({ top: 40, bottom: 60 }) }], scrollTop: 40, style: {},
    get childNodes() { return this.children; },
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll(selector) { return selector === '.message' ? this.children.filter(node => node.className === 'message') : []; },
    prepend(node) { this.children.unshift(node); node.parent = this; },
    insertBefore(node, reference) { const index = this.children.indexOf(reference); this.children.splice(index < 0 ? this.children.length : index, 0, ...node.children); },
  };
  const state = {
    active: { id: 'c1' }, messageLoadVersion: 4, loadingOlderMessages: false,
    hasMoreMessages: true, messages: [{ id: 'm3', conversation_id: 'c1', created_at: '2026-01-03T00:00:00Z' }, { id: 'm-deleted', conversation_id: 'c1', created_at: '2026-01-04T00:00:00Z' }],
    messageIds: new Set(['m3', 'm-deleted']), messageHardDeletedIds: new Map(), replyMessages: new Map(), pinnedMessages: new Map()
  };
  const rows = [
    { id: 'm2', conversation_id: 'c1', created_at: '2026-01-02T00:00:00Z' },
    { id: 'm1', conversation_id: 'c1', created_at: '2026-01-01T00:00:00Z' }
  ];
  const supabaseClient = { from: () => ({
    select() { return this; }, eq() { return this; }, or() { return this; },
    order() { return this; }, limit() { return Promise.resolve({ data: rows, error: null }); }
  }) };
  const document = {
    createElement: () => ({
      className: '', textContent: '', parent: null,
      get nextSibling() { const i = this.parent.children.indexOf(this); return this.parent.children[i + 1] || null; },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
    }),
    createDocumentFragment: () => ({ children: [], childNodes: [], append(node) { this.children.push(node); this.childNodes.push(node); } })
  };
  const toastMessages = [];
  let renderCount = 0;
  const timelineStore = createTimelineStore(state);
  const loadOlder = () => olderLoaderApi.loadOlderMessages({
    state, timelineStore, document, supabaseClient, $: () => area, console,
    rollbackCancelledOlderHistory: vm.runInNewContext('(' + extractFunction('rollbackCancelledOlderHistory') + ')', { messageTimelineStore: timelineStore }),
    compareMessagesChronologically: (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
    loadMessagePins: async () => true, loadPrivateReplyContexts: async () => true,
    messageReactions: { load: async () => true },
    reconcileMessageTimeline() {}, toast: message => toastMessages.push(message),
    renderMessage: async message => {
      renderCount += 1;
      if (renderCount === 1) {
        // A hard-delete arrives after the older-page snapshot but before the render batch fails.
        state.messageHardDeletedIds.set('c1', new Set(['m-deleted']));
        timelineStore.remove('m-deleted', { conversationId: 'c1' });
        state.messageIds.delete('m-deleted');
        area.children = area.children.filter(node => node.dataset?.messageId !== 'm-deleted');
        const node = { className: 'message', dataset: { messageId: message.id }, parent: area, remove() { area.children = area.children.filter(item => item !== this); } };
        area.children.push(node); state.messageIds.add(message.id); return true;
      }
      return false;
    }
  });
  assert.equal(await loadOlder(), false);
  assert.equal(state.messages.length, 1);
  assert.equal(state.messages[0].id, 'm3');
  assert.deepEqual([...state.messageIds], ['m3']);
  assert.deepEqual(area.querySelectorAll('.message').map(node => node.dataset.messageId), ['m3']);
  assert.equal(state.hasMoreMessages, true);
  assert.equal(state.loadingOlderMessages, false);
  assert.equal(state.loadingOlderRequestId, null);
  assert.equal(state.batchRenderingMessages, false);
  assert.equal(toastMessages.length, 1);
});

test('older-history rendering is transactional and releases only its own loading state', () => {
  const older = extractFunction('loadOlderMessages', olderLoaderSource);
  assert.match(older, /const originalMessages=state\.messages\.slice\(\)/);
  assert.match(older, /originalHasMore=state\.hasMoreMessages/);
  assert.match(older, /renderedHistoryIds\.add\(message\.id\)/);
  assert.match(older, /state\.hasMoreMessages=originalHasMore/);
  assert.match(extractFunction('rollbackCancelledOlderHistory'), /state\.messageIds\.delete\(id\)/);
  assert.match(older, /state\.loadingOlderRequestId===requestId/);
  assert.match(older, /state\.loadingOlderMessages=false/);
});


test('ambiguous message-send verification accepts only the exact persisted payload and attachment', () => {
  const equivalent = extractFunction('isPendingMessageSendRowEquivalent');
  const check = vm.runInNewContext('(' + equivalent + ')');
  const pending = { id: 'm1', conversationId: 'c1', userId: 'u1', content: 'hello', replyTo: 'r1' };
  const attachment = { path: 'c1/u1/file.pdf', type: 'application/pdf' };
  const row = { id: 'm1', conversation_id: 'c1', sender_id: 'u1', content: 'hello', reply_to: 'r1', attachment_path: attachment.path, attachment_type: attachment.type };
  assert.equal(check(row, pending, attachment), true);
  assert.equal(check({ ...row, content: 'different' }, pending, attachment), false);
  assert.equal(check({ ...row, attachment_path: 'other/path' }, pending, attachment), false);
  assert.equal(check({ ...row, reply_to: null }, pending, attachment), false);
  assert.equal(check(null, pending, attachment), false);
});

test('message-send composer snapshot prevents clearing a newer draft or conversation', () => {
  const guard = extractFunction('isMessageComposerSnapshotCurrent');
  const input = { value: 'hello' }, file = null;
  const state = { active: { id: 'c1' }, attachment: file, voiceDuration: 0, replyTarget: null, editTarget: null, privateReplyPending: null };
  const ownerContext = vm.createContext({ state });
  vm.runInContext(composerAttachmentSource, ownerContext);
  const attachmentDraft = ownerContext.BizmindComposerAttachmentState.create({ state });
  const attachmentState = attachmentDraft.snapshot();
  const check = vm.runInNewContext('(' + guard + ')', { state, attachmentDraft, $: id => id === 'messageInput' ? input : null });
  const snapshot = { conversationId: 'c1', draftValue: 'hello', file, attachmentState, replyTo: null, editTargetId: null, privateReplySourceMessageId: null };
  assert.equal(check(snapshot), true);
  input.value = 'new draft'; assert.equal(check(snapshot), false); input.value = 'hello';
  state.active = { id: 'c2' }; assert.equal(check(snapshot), false); state.active = { id: 'c1' };
  state.replyTarget = { id: 'reply-new' }; assert.equal(check(snapshot), false); state.replyTarget = null;
  state.editTarget = { id: 'edit-new' }; assert.equal(check(snapshot), false); state.editTarget = null;
  state.privateReplyPending = { sourceMessageId: 'source-new' }; assert.equal(check(snapshot), false);
});

test('send attempts reuse a stable message ID and uploaded attachment on retry', () => {
  const send = extractFunction('sendMessage');
  assert.match(send, /pendingMessageSends/);
  assert.match(send, /id:crypto\.randomUUID\(\)/);
  assert.match(send, /insert\(\{id:pendingSend\.id/);
  assert.match(send, /eq\('id',pendingSend\.id\)/);
  assert.match(send, /eq\('id',pendingSend\.id\)[\s\S]*?maybeSingle\(\);\s*assertCurrentMessageSend\(sendContext\)/);
  assert.match(send, /pendingSend\?\.attachmentPath/);
  assert.match(send, /Number\(verified\.edit_revision\|\|0\)<=expectedRevision/);
  assert.match(send, /finally\{releaseMessageSendOwnership\(sendContext\)\}/);
  assert.match(send, /assertCurrentMessageSend\(sendContext\)/);
  assert.match(send, /cleanupUncommittedAttachment\(attachment,userId\)/);
});

test('message-send ownership invalidates stale upload completions and cannot release a newer account send', () => {
  const state = {
    user: { id: 'u1' }, active: { id: 'c1' }, conversationOpenVersion: 4,
    messageSendGeneration: 0, uploading: false, uploadingSendGeneration: 0
  };
  let resizeCalls = 0;
  const context = { state, authLifecycleVersion: 8, resizeComposer() { resizeCalls += 1; } };
  const capture = vm.runInNewContext('(' + extractFunction('captureMessageSendContext') + ')', context);
  const isCurrent = vm.runInNewContext('(' + extractFunction('isMessageSendContextCurrent') + ')', context);
  const release = vm.runInNewContext('(' + extractFunction('releaseMessageSendOwnership') + ')', context);

  const oldSend = capture('c1', 'u1');
  state.uploading = true;
  state.uploadingSendGeneration = oldSend.generation;
  assert.equal(isCurrent(oldSend), true);

  // Simulate sign-out/account replacement while Storage upload is pending.
  state.messageSendGeneration += 1;
  state.uploading = false;
  state.uploadingSendGeneration = 0;
  context.authLifecycleVersion += 1;
  state.user = { id: 'u2' };
  state.active = { id: 'c2' };

  const newSend = capture('c2', 'u2');
  state.uploading = true;
  state.uploadingSendGeneration = newSend.generation;
  assert.equal(isCurrent(oldSend), false);
  assert.equal(release(oldSend), false);
  assert.equal(state.uploading, true, 'old completion must not unlock the new account composer');
  assert.equal(isCurrent(newSend), true);
  assert.equal(release(newSend), true);
  assert.equal(state.uploading, false);
  assert.equal(resizeCalls, 1);
});

test('orphaned upload cleanup only removes the exact object while the initiating account is still authenticated', async () => {
  const removed = [];
  let currentUserId = 'u1';
  const cleanup = vm.runInNewContext('(' + extractFunction('cleanupUncommittedAttachment') + ')', {
    authService: { getSession: async () => ({ data: { session: { user: { id: currentUserId } } }, error: null }) },
    supabaseClient: { storage: { from(bucket) {
      assert.equal(bucket, 'chat-media');
      return { remove: async paths => { removed.push([...paths]); return { error: null }; } };
    } } },
    console
  });
  assert.equal(await cleanup({ path: 'c1/u1/unique-file.pdf' }, 'u1'), true);
  assert.deepEqual(removed, [['c1/u1/unique-file.pdf']]);
  currentUserId = 'u2';
  assert.equal(await cleanup({ path: 'c1/u1/another-file.pdf' }, 'u1'), false);
  assert.equal(removed.length, 1, 'a different account must never attempt cleanup of the old user object');
});

test('send lifecycle fences post-render completions and auth account replacement in both HTML entry points', () => {
  for (const entry of [source, templateSource]) {
    assert.match(entry, /assertCurrentMessageSend\(sendContext\);\s*if\(!restored\)/);
    assert.match(entry, /assertCurrentMessageSend\(sendContext\);\s*if\(!rendered\)/);
    assert.match(entry, /function handleAuthStateChange\(event,session\)\{[\s\S]*?auth-account-replaced[\s\S]*?resetSessionIdentityState\(\)[\s\S]*?enterApp\(session\.user\)/);
    assert.match(entry, /if\(event==='TOKEN_REFRESHED'&&session\?\.user&&state\.user\?\.id===session\.user\.id\)/);
    assert.match(entry, /if\(event==='SIGNED_OUT'\)\{[\s\S]*?resetSessionIdentityState\(\)/);
  }
});

test('group-only-admin restrictions survive composer, polling and voice entry points', () => {
  assert.match(extractFunction('resizeComposer'), /groupBlocked/);
  assert.match(extractFunction('pollMessagesFallback'), /groupReadOnly/);
  assert.match(voiceSource, /only_admins_can_send/);
});


test('message stars persist before updating local state and recover from backend failures', async () => {
  const state = {
    user: { id: 'u1' },
    messages: [{ id: 'm1', conversation_id: 'c1' }],
    starredMessageIds: new Set()
  };
  const calls = [];
  let fail = false;
  const supabaseClient = {
    from(table) {
      assert.equal(table, 'user_message_stars');
      return {
        async upsert(row, options) {
          calls.push({ operation: 'upsert', row, options });
          return { error: fail ? { message: 'denied' } : null };
        },
        delete() {
          return { eq(key, value) {
            calls.push({ operation: 'delete-user', key, value });
            return { async eq(secondKey, secondValue) {
              calls.push({ operation: 'delete-message', key: secondKey, value: secondValue });
              return { error: fail ? { message: 'denied' } : null };
            } };
          } };
        }
      };
    }
  };
  const notices = [];
  const toggle = vm.runInNewContext('(' + extractFunction('toggleMessageStar') + ')', {
    state, supabaseClient, toast: message => notices.push(message), console
  });
  assert.equal(await toggle('m1', true), true);
  assert.equal(state.starredMessageIds.has('m1'), true);
  assert.equal(calls[0].options.onConflict, 'user_id,message_id');
  assert.equal(await toggle('m1', false), true);
  assert.equal(state.starredMessageIds.has('m1'), false);
  fail = true;
  assert.equal(await toggle('m1', true), false);
  assert.equal(state.starredMessageIds.has('m1'), false);
  assert.ok(notices.length > 0);
});

test('chat attachment MIME resolution handles browsers that omit file.type', () => {
  const resolve = vm.runInNewContext('(' + extractFunction('resolveChatAttachmentMime') + ')', {
    CHAT_ATTACHMENT_MIME_BY_EXTENSION: {
      docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      mov: 'video/quicktime', webm: 'video/webm', txt: 'text/plain'
    }
  });
  assert.equal(resolve({ name: 'report.docx', type: '' }), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  assert.equal(resolve({ name: 'clip.mov', type: 'application/octet-stream' }), 'video/quicktime');
  assert.equal(resolve({ name: 'voice.webm', type: 'audio/webm;codecs=opus' }), 'audio/webm');
  assert.equal(resolve({ name: 'notes.txt', type: 'text/plain' }), 'text/plain');
});

test('chat attachment upload enforces non-empty bounded files and sends normalized MIME', () => {
  const upload = extractFunction('uploadAttachment');
  assert.match(upload, /file\.size<=0/);
  assert.match(upload, /12\*1024\*1024/);
  assert.match(upload, /CHAT_ATTACHMENT_ALLOWED_MIME_TYPES\.has\(type\)/);
  assert.match(upload, /contentType:type/);
});

test('recorded audio/webm is accepted by the upload MIME allowlist', async () => {
  const allowlistStart = source.indexOf('const CHAT_ATTACHMENT_ALLOWED_MIME_TYPES=');
  const allowlistEnd = source.indexOf(';', allowlistStart);
  assert.ok(allowlistStart >= 0 && allowlistEnd > allowlistStart, 'Expected the attachment MIME allowlist declaration');
  const allowlistExpression = source.slice(allowlistStart, allowlistEnd).split('=').slice(1).join('=');
  const allowed = vm.runInNewContext(allowlistExpression, {
    CHAT_ATTACHMENT_MIME_BY_EXTENSION: {
      jpg: 'image/jpeg', webm: 'video/webm', m4a: 'audio/mp4',
      mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', aac: 'audio/aac'
    }
  });
  assert.equal(allowed.has('audio/webm'), true);

  const uploaded = [];
  const uploadAttachment = vm.runInNewContext('(' + extractFunction('uploadAttachment') + ')', {
    state: { active: { id: 'conversation-1' }, user: { id: 'user-1' } },
    CHAT_ATTACHMENT_ALLOWED_MIME_TYPES: allowed,
    resolveChatAttachmentMime: file => String(file.type || '').split(';')[0].toLowerCase(),
    crypto: { randomUUID: () => 'voice-test-id' },
    supabaseClient: {
      storage: {
        from(bucket) {
          assert.equal(bucket, 'chat-media');
          return { async upload(path, file, options) {
            uploaded.push({ path, type: options.contentType, size: file.size });
            return { error: null };
          } };
        }
      }
    }
  });
  const result = await uploadAttachment({
    name: 'voice-test.webm', type: 'audio/webm;codecs=opus', size: 2048
  }, 'conversation-1', 'user-1');
  assert.equal(result.type, 'audio/webm');
  assert.equal(uploaded.length, 1);
  assert.equal(uploaded[0].type, 'audio/webm');
  assert.equal(uploaded[0].path, 'conversation-1/user-1/voice-test-id_voice-test.webm');
});

test('document storage filename sanitizer removes path separators and unsafe characters', () => {
  const sanitize = vm.runInNewContext('(' + extractFunction('sanitizeStorageFileName', workspaceSource) + ')');
  assert.equal(sanitize('../Report Q4.pdf'), '_Report_Q4.pdf');
  assert.equal(sanitize('   '), '_');
  assert.equal(sanitize('...'), 'attachment');
  assert.equal(sanitize('a'.repeat(140)).length, 120);
  assert.equal(sanitize('folder\\\\name.pdf').includes('/'), false);
  assert.equal(sanitize('folder\\\\name.pdf').includes('\\\\'), false);
});


test('stale conversation realtime status callbacks cannot overwrite the active subscription state', async () => {
  const subscribe = extractFunction('subscribeConversation');
  const channels = [];
  const state = {
    active: { id: 'c1' }, user: { id: 'u1' }, diagnostics: {},
    channel: null, typingChannel: null, messagePollGeneration: 0
  };
  const supabaseClient = {
    channel(name) {
      const channel = {
        name, handlers: [], statusHandler: null,
        on(type, filter, callback) { this.handlers.push({ type, filter, callback }); return this; },
        subscribe(callback) { this.statusHandler = callback || null; return this; }
      };
      channels.push(channel);
      return channel;
    },
    removeChannel() { return Promise.resolve('ok'); }
  };
  const realtimeService = RealtimeService.create({ supabaseClient });
  const conversationRealtimeController = createConversationRealtimeController(realtimeService);
  const ui = { textContent: '' };
  const context = {
    state, supabaseClient, realtimeService, conversationRealtimeController, conversationRealtimeEvents: createConversationRealtimeEvents(), performance: { now: () => 10 },
    isConversationSessionCurrent(openToken, conversationId, userId, channel = null) {
      return state.conversationOpenVersion === openToken && state.active?.id === conversationId &&
        state.user?.id === userId && (!channel || state.channel === channel);
    },
    guardConversationRealtimeHandler(handler, isCurrent) {
      return (...args) => { if (!isCurrent()) return; return handler(...args); };
    },
    diagLog() {}, recordPerf() {}, requestImmediateMessageReconciliation() {},
    scheduleMessagePolling() {}, clearTimeout() {}, setTimeout: () => 1,
    $: () => ui, console
  };
  const run = vm.runInNewContext('(' + subscribe + ')', context);
  await run();
  const oldChat = channels[0];
  state.active = { id: 'c2' };
  await run();
  const currentChat = channels[2];
  currentChat.statusHandler('SUBSCRIBED');
  assert.equal(state.realtimeStatus, 'SUBSCRIBED');
  oldChat.statusHandler('CHANNEL_ERROR');
  assert.equal(state.realtimeStatus, 'SUBSCRIBED');
  assert.equal(ui.textContent, 'متصل');
});

test('typing events and delayed clears from a previous conversation are ignored', async () => {
  const subscribe = extractFunction('subscribeConversation');
  const channels = [];
  const timers = new Map();
  let nextTimer = 0;
  const state = {
    active: { id: 'c1' }, user: { id: 'u1' }, diagnostics: {},
    channel: null, typingChannel: null, messagePollGeneration: 0
  };
  const supabaseClient = {
    channel(name) {
      const channel = {
        name, handlers: [], statusHandler: null,
        on(type, filter, callback) { this.handlers.push({ type, filter, callback }); return this; },
        subscribe(callback) { this.statusHandler = callback || null; return this; }
      };
      channels.push(channel); return channel;
    },
    removeChannel() { return Promise.resolve('ok'); }
  };
  const realtimeService = RealtimeService.create({ supabaseClient });
  const conversationRealtimeController = createConversationRealtimeController(realtimeService);
  const ui = { textContent: '' };
  const context = {
    state, supabaseClient, realtimeService, conversationRealtimeController, conversationRealtimeEvents: createConversationRealtimeEvents(), performance: { now: () => 10 },
    isConversationSessionCurrent(openToken, conversationId, userId, channel = null) {
      return state.conversationOpenVersion === openToken && state.active?.id === conversationId &&
        state.user?.id === userId && (!channel || state.channel === channel);
    },
    guardConversationRealtimeHandler(handler, isCurrent) {
      return (...args) => { if (!isCurrent()) return; return handler(...args); };
    },
    diagLog() {}, recordPerf() {}, requestImmediateMessageReconciliation() {},
    scheduleMessagePolling() {}, console,
    $: () => ui,
    clearTimeout(id) { timers.delete(id); },
    setTimeout(callback) { const id = ++nextTimer; timers.set(id, callback); return id; }
  };
  const run = vm.runInNewContext('(' + subscribe + ')', context);
  await run();
  const oldTyping = channels[1].handlers.find(handler => handler.type === 'broadcast').callback;
  oldTyping({ payload: { user_id: 'u2', is_typing: true, name: 'قديم' } });
  const oldTimer = [...timers.values()][0];
  state.active = { id: 'c2' };
  await run();
  const currentTyping = channels[3].handlers.find(handler => handler.type === 'broadcast').callback;
  currentTyping({ payload: { user_id: 'u3', is_typing: true, name: 'حالي' } });
  assert.match(ui.textContent, /حالي/);
  oldTyping({ payload: { user_id: 'u2', is_typing: true, name: 'قديم' } });
  assert.match(ui.textContent, /حالي/);
  oldTimer?.();
  assert.match(ui.textContent, /حالي/);
});

test('approved chat design keeps message copy/export and forwarding absent while preserving secure 15-minute actions', async () => {
  const tokens = await readFile(new URL('../styles/theme-tokens.css', import.meta.url), 'utf8');
  assert.match(source, /id="chatInfoBtn"/);
  assert.match(source, /conversation-info-mode/);
  assert.match(source, /openProfileModal\(otherMember\(state\.active\),false,true\)/);
  assert.match(overrides, /profile-modal\.conversation-info-mode/);
  assert.match(tokens, /--chat-font:"IBM Plex Sans Arabic"/);
  assert.match(source, /rpc\('edit_message_secure'/);
  assert.match(source, /p_expected_revision:expectedRevision/);
  assert.ok(repositorySource.includes('delete_message_secure'));
  assert.match(source, /function canDeleteMessageForMe\(message\)/);
  assert.match(source, /local\.disabled=!canDeleteMessageForMe\(message\)/);
  assert.ok(lifecycleSource.includes('createdAt + 15 * 60 * 1000'));
  assert.doesNotMatch(source, /exportSelectedMessages|exportActiveConversation|exportConversationBtn/);
  assert.doesNotMatch(source, /نسخ الرسالة|إعادة توجيه الرسالة|forwardMessage/i);
});


test('per-user hidden-message state fails closed across rendering, polling, search and realtime', () => {
  assert.match(source, /hiddenMessageIdsReady:false/);
  const loadGate = source.indexOf('const messageLoadPromise=loadHiddenMessageIds(c.id).then(async loaded=>{');
  const failedGuard = source.indexOf('if(!loaded)', loadGate);
  const realtimeStart = source.indexOf('subscribeConversation(openToken,userId);', loadGate);
  assert.ok(loadGate >= 0 && failedGuard > loadGate && realtimeStart > failedGuard,
    'conversation realtime must start only after hidden-message state loads successfully');
  assert.match(source, /async function renderMessage\([\s\S]{0,500}if\(state\.hiddenMessageIdsReady!==true\)return false;/);
  assert.match(source, /function startMessagePolling\(conversationId\)\{\s*if\(state\.hiddenMessageIdsReady!==true\)return;/);
  assert.match(source, /async function pollMessagesFallback\([\s\S]{0,220}if\(state\.hiddenMessageIdsReady!==true\|\|state\.messagePollBusy/);
  const searchStart = source.indexOf('async function searchActiveConversation');
  const searchEnd = source.indexOf('async function jumpToMessage', searchStart);
  const search = source.slice(searchStart, searchEnd);
  assert.match(search, /if\(state\.hiddenMessageIdsReady!==true\)/);
  assert.match(search, /BizmindLazyModuleLoader\.load\("conversationSearch"\)/);
  assert.match(search, /searchApi\.searchConversationMessages/);
  const hiddenStart = source.indexOf('async function loadHiddenMessageIds');
  const hiddenEnd = source.indexOf('async function hideMessageForMe', hiddenStart);
  const hiddenLoader = source.slice(hiddenStart, hiddenEnd);
  assert.ok(hiddenLoader.includes('messageLifecycle.loadHiddenMessageIds(conversationId)'));
  assert.ok(lifecycleSource.includes('state.hiddenMessageIdsReady = false'));
  assert.ok(lifecycleSource.includes('state.hiddenMessageIdsReady = true'));
  assert.ok(lifecycleSource.includes('state.hiddenMessageRequestId ='));
  assert.ok(lifecycleSource.includes('state.active?.id === conversationId'));
  assert.ok(lifecycleSource.includes('state.user?.id === identity.userId'));
  assert.ok(lifecycleSource.includes('getAuthLifecycleVersion() === identity.authLifecycleVersion'));
  assert.ok(source.includes('const messageLifecycle=window.BizmindMessageLifecycle.create({state,repository:chatMessageRepository,getAuthLifecycleVersion:()=>authLifecycleVersion,'));
  assert.ok(lifecycleSource.includes('if (result.error)'));
});

test('conversation previews use the RLS-safe latest-visible-message RPC', async () => {
  const load = source.slice(source.indexOf('async function loadConversations'), source.indexOf('function findDirectConversation'));
  assert.match(load, /rpc\('get_latest_visible_conversation_messages'/);
  assert.doesNotMatch(load, /from\('chat_messages'\)\.select\('id,conversation_id,content,created_at,sender_id'\)/);
});


test('message realtime revisions reject stale events and accept newer edits or tombstones', () => {
  const revisionSource = extractFunction('isMessageRevisionNewer');
  const check = vm.runInNewContext('(' + revisionSource + ')');
  const original = { id: 'm1', created_at: '2026-12-01T10:00:00Z', edited_at: '2026-12-01T10:01:00Z', content: 'newer' };
  const stale = { id: 'm1', created_at: '2026-12-01T10:00:00Z', edited_at: '2026-12-01T10:00:30Z', content: 'older' };
  const newer = { ...original, edited_at: '2026-12-01T10:02:00Z', content: 'latest' };
  const tombstone = { ...original, deleted_at: '2026-12-01T10:03:00Z' };
  assert.equal(check(stale, original), false);
  assert.equal(check(newer, original), true);
  assert.equal(check(tombstone, newer), true);
  assert.equal(check(original, null), true);
});


test('message reconciliation preserves realtime rows, explicit history, newer revisions and clear boundaries', () => {
  const loaderContext = vm.runInNewContext('({ window: { console } })', { console });
  vm.runInNewContext(loaderSource, loaderContext);
  const mergeWindow = loaderContext.window.BizmindMessageLoader.mergeWindow;
  const compare = (a,b) => {
    const time = Date.parse(a.created_at)-Date.parse(b.created_at);
    return time || String(a.id).localeCompare(String(b.id));
  };
  const fetched = [
    { id:'f2',conversation_id:'c1',created_at:'2026-12-01T10:02:00Z',content:'server' },
    { id:'f1',conversation_id:'c1',created_at:'2026-12-01T10:01:00Z',content:'server' }
  ];
  const realtime = { id:'rt',conversation_id:'c1',created_at:'2026-12-01T10:03:00Z',content:'realtime' };
  const loadedHistory = { id:'hist',conversation_id:'c1',created_at:'2026-12-01T09:00:00Z',content:'history' };
  const tombstone = { id:'f1',conversation_id:'c1',created_at:'2026-12-01T10:01:00Z',deleted_at:'2026-12-01T10:04:00Z',content:'deleted' };
  const merged = mergeWindow(
    [realtime,loadedHistory,tombstone],
    fetched,
    'c1',
    '2026-12-01T10:00:00Z',
    '2026-12-01T08:00:00Z',
    compare,
    new Set(['hist'])
  );
  assert.deepEqual([...merged].map(row=>row.id),['hist','f1','f2','rt']);
  assert.equal(merged.find(row=>row.id==='f1').deleted_at,tombstone.deleted_at);
  assert.equal(merged.find(row=>row.id==='rt').content,'realtime');
  assert.equal(merged.find(row=>row.id==='hist').content,'history');
});

test('message reconciliation excludes rows at or before the cleared-before boundary', () => {
  const loaderContext = vm.runInNewContext('({ window: { console } })', { console });
  vm.runInNewContext(loaderSource, loaderContext);
  const mergeWindow = loaderContext.window.BizmindMessageLoader.mergeWindow;
  const compare = (a,b) => Date.parse(a.created_at)-Date.parse(b.created_at);
  const rows = [
    {id:'before',conversation_id:'c1',created_at:'2026-12-01T09:59:59Z'},
    {id:'boundary',conversation_id:'c1',created_at:'2026-12-01T10:00:00Z'},
    {id:'after',conversation_id:'c1',created_at:'2026-12-01T10:00:01Z'}
  ];
  const merged = mergeWindow(rows,rows,'c1','2026-12-01T09:00:00Z','2026-12-01T10:00:00Z',compare,new Set());
  assert.deepEqual([...merged].map(row=>row.id),['after']);
});


test('message lifecycle keeps editing and global deletion time-limited but allows hiding old messages', () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let currentTime = Date.parse('2026-12-03T12:15:00Z');
  const state = { user: { id: 'u1' }, active: { id: 'c1', type: 'direct' } };
  const lifecycle = context.window.BizmindMessageLifecycle.create({ state, supabaseClient: {}, now: () => currentTime });
  const message = { id: 'm1', conversation_id: 'c1', sender_id: 'u1', created_at: '2026-12-03T12:00:00Z', content: 'hello' };
  assert.equal(lifecycle.canEdit(message), true);
  assert.equal(lifecycle.canDeleteForMe(message), true);
  assert.equal(lifecycle.canDeleteForEveryone(message), true);
  currentTime += 1;
  assert.equal(lifecycle.canEdit(message), false);
  assert.equal(lifecycle.canDeleteForMe(message), true);
  assert.equal(lifecycle.canDeleteForEveryone(message), false);
  currentTime = Date.parse('2026-12-04T12:00:00Z');
  assert.equal(lifecycle.canDeleteForMe(message), true);
  assert.equal(lifecycle.canDeleteForEveryone(message), false);
  currentTime = Date.parse('2026-12-03T12:00:00Z');
  assert.equal(lifecycle.canEdit({ ...message, sender_id: 'u2' }), false);
  assert.equal(lifecycle.canEdit({ ...message, attachment_path: 'c1/a.png' }), false);
  state.active.type = 'channel';
  assert.equal(lifecycle.canEdit(message), false);
  assert.equal(lifecycle.canDeleteForMe({ ...message, deleted_at: '2026-12-03T12:01:00Z' }), false);
});

test('message lifecycle scopes hidden-message reads, fences stale conversations and tolerates duplicate per-user hides', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  const calls = [];
  const state = { user: { id: 'u1' }, active: { id: 'c1' }, hiddenMessageRequestId: 0, hiddenMessageIds: new Set() };
  const builder = {
    select(value) { calls.push(['select', value]); return this; },
    eq(key, value) { calls.push(['eq', key, value]); return this; },
    then(resolve, reject) { return Promise.resolve({ data: [{ message_id: 'hidden-1' }], error: null }).then(resolve, reject); },
    insert(value) { calls.push(['insert', value]); return Promise.resolve({ error: { code: '23505' } }); }
  };
  const client = { from(table) { calls.push(['from', table]); return builder; } };
  const repository = context.window.BizmindChatMessageRepository.create({ supabaseClient: client });
  const lifecycle = context.window.BizmindMessageLifecycle.create({ state, repository, now: () => Date.parse('2026-12-03T12:01:00Z') });
  assert.equal(await lifecycle.loadHiddenMessageIds('c1'), true);
  assert.deepEqual([...state.hiddenMessageIds], ['hidden-1']);
  assert.deepEqual(calls.slice(0, 4), [
    ['from', 'user_hidden_messages'], ['select', 'message_id'],
    ['eq', 'user_id', 'u1'], ['eq', 'conversation_id', 'c1']
  ]);
  assert.equal(await lifecycle.hideForMe({ id: 'm2', conversation_id: 'c1', sender_id: 'u2', created_at: '2026-11-03T12:00:00Z' }), true);
  assert.equal(state.hiddenMessageIds.has('m2'), true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1))), ['insert', { user_id: 'u1', conversation_id: 'c1', message_id: 'm2' }]);
});

test('message hiding RLS migration removes only the time restriction and preserves membership and ownership checks', () => {
  const policyStart = messageVisibilityMigration.indexOf('create policy "Users hide messages for themselves"');
  const policyEnd = messageVisibilityMigration.indexOf(';', policyStart);
  const policy = policyStart >= 0 && policyEnd > policyStart
    ? messageVisibilityMigration.slice(policyStart, policyEnd + 1)
    : '';
  assert.ok(policy, 'expected replacement per-user hide policy');
  assert.ok(messageVisibilityMigration.includes('drop policy if exists "Users hide messages for themselves"'));
  assert.ok(policy.includes('user_id = (select auth.uid())'));
  assert.ok(policy.includes('app_private.is_active_member()'));
  assert.ok(policy.includes('app_private.is_conversation_member(conversation_id)'));
  assert.ok(policy.includes('m.deleted_at is null'));
  assert.doesNotMatch(policy, /created_at|15 minutes|interval/i);
});
test('message lifecycle does not apply hidden-message results after the active conversation changes', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let resolveQuery;
  const query = new Promise(resolve => { resolveQuery = resolve; });
  const builder = { select() { return this; }, eq() { return this; }, then(resolve, reject) { return query.then(resolve, reject); } };
  const state = { user: { id: 'u1' }, active: { id: 'c1' }, hiddenMessageRequestId: 0, hiddenMessageIds: new Set() };
  const lifecycle = context.window.BizmindMessageLifecycle.create({ state, supabaseClient: { from: () => builder } });
  const pending = lifecycle.loadHiddenMessageIds('c1');
  state.active = { id: 'c2' };
  resolveQuery({ data: [{ message_id: 'stale' }], error: null });
  assert.equal(await pending, false);
  assert.equal(state.hiddenMessageIds.has('stale'), false);
  assert.equal(state.hiddenMessageIdsReady, false);
});

test('secure delete lifecycle accepts only a server-confirmed row and returns it to the UI facade', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  const calls = [];
  const state = { user: { id: 'u1' }, active: { id: 'c1', type: 'direct' } };
  const deleted = { id: 'm1', conversation_id: 'c1', sender_id: 'u1', created_at: '2026-12-03T12:00:00Z', deleted_at: '2026-12-03T12:01:00Z' };
  const client = { rpc(name, args) { calls.push([name, args]); return Promise.resolve({ data: [deleted], error: null }); } };
  const lifecycle = context.window.BizmindMessageLifecycle.create({ state, supabaseClient: client, now: () => Date.parse('2026-12-03T12:02:00Z') });
  assert.deepEqual(JSON.parse(JSON.stringify(await lifecycle.deleteForEveryone({ ...deleted, deleted_at: null }))), deleted);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['delete_message_secure', { p_message_id: 'm1' }]]);
  const failingClient = { rpc: async () => ({ data: null, error: { message: 'denied' } }) };
  const failingRepository = context.window.BizmindChatMessageRepository.create({ supabaseClient: failingClient });
  const failing = context.window.BizmindMessageLifecycle.create({ state, repository: failingRepository, now: () => Date.parse('2026-12-03T12:02:00Z') });
  await assert.rejects(() => failing.deleteForEveryone({ ...deleted, deleted_at: null }), error => error?.message === 'denied');
});

test('message lifecycle module is loaded, contracted and precached without moving DOM ownership', async () => {
  const contracts = JSON.parse(await readFile(new URL('../docs/module-dependency-contracts.json', import.meta.url), 'utf8'));
  const inventory = JSON.parse(await readFile(new URL('../docs/architecture-safety-module-inventory.json', import.meta.url), 'utf8'));
  const worker = await readFile(new URL('../service-worker.js', import.meta.url), 'utf8');
  const html = source;
  assert.equal(html.split('./modules/message-lifecycle.js').length - 1, 1);
  assert.ok(html.includes('window.BizmindMessageLifecycle.create({state,repository:chatMessageRepository'));
  assert.ok(html.includes('const chatMessageRepository=window.BizmindChatMessageRepository.create({supabaseClient});'));
  assert.ok(html.includes("local.title=local.disabled?'الرسالة غير متاحة للإخفاء':'إخفاء الرسالة من حسابك فقط';"));
  assert.ok(html.includes("if(!messageLifecycle.canDeleteForMe(message)){toast('لا يمكن إخفاء رسالة غير متاحة');return false}"));
  assert.doesNotMatch(html, /حذف الرسالة من حسابك متاح خلال أول 15 دقيقة/);
  assert.match(worker, /new URL\("\.\/modules\/message-lifecycle\.js", base\)\.href/);
  assert.match(worker, /CACHE_VERSION = "v114"/);
  assert.ok(contracts.modules.some(item => item.path === 'modules/message-lifecycle.js' && item.loadOrder === 20 && item.dependencyMode === 'injected'));
  assert.ok(inventory.modules.includes('message-lifecycle.js'));
});


test('hide-for-me ignores a late repository completion after account or conversation replacement', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  for (const replacement of [
    state => { state.user = { id: 'u2' }; },
    state => { state.active = { id: 'c2' }; }
  ]) {
    let resolveWrite;
    const pendingWrite = new Promise(resolve => { resolveWrite = resolve; });
    const state = { user: { id: 'u1' }, active: { id: 'c1' }, hiddenMessageIds: new Set() };
    const lifecycle = context.window.BizmindMessageLifecycle.create({
      state,
      repository: { hideMessageForUser: () => pendingWrite },
      now: () => Date.parse('2026-12-03T12:01:00Z')
    });
    const pending = lifecycle.hideForMe({
      id: 'm-stale', conversation_id: 'c1', sender_id: 'u2',
      created_at: '2026-11-03T12:00:00Z'
    });
    replacement(state);
    resolveWrite({ error: null });
    assert.equal(await pending, false);
    assert.equal(state.hiddenMessageIds.has('m-stale'), false);
  }
});

test('hide-for-me rejects invocation for a conversation that is no longer active', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let writes = 0;
  const state = { user: { id: 'u1' }, active: { id: 'c2' }, hiddenMessageIds: new Set() };
  const lifecycle = context.window.BizmindMessageLifecycle.create({
    state,
    repository: { hideMessageForUser: async () => { writes++; return { error: null }; } },
    now: () => Date.parse('2026-12-03T12:01:00Z')
  });
  assert.equal(await lifecycle.hideForMe({
    id: 'm1', conversation_id: 'c1', sender_id: 'u2',
    created_at: '2026-11-03T12:00:00Z'
  }), false);
  assert.equal(writes, 0);
  assert.equal(state.hiddenMessageIds.size, 0);
});


test('global delete ignores a late server completion after account replacement', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let resolveWrite;
  const pendingWrite = new Promise(resolve => { resolveWrite = resolve; });
  const originalUser = { id: 'u1' };
  const state = { user: originalUser, active: { id: 'c1', type: 'direct' } };
  const lifecycle = context.window.BizmindMessageLifecycle.create({
    state,
    repository: { deleteMessageForEveryone: () => pendingWrite },
    now: () => Date.parse('2026-12-03T12:02:00Z')
  });
  const pending = lifecycle.deleteForEveryone({
    id: 'm1', conversation_id: 'c1', sender_id: 'u1',
    created_at: '2026-12-03T12:00:00Z'
  });
  state.user = { id: 'u2' };
  resolveWrite({ data: [{ id: 'm1', conversation_id: 'c1' }], error: null });
  assert.equal(await pending, false);
});

test('global delete ignores a late completion after same-account sign-out and reauthentication', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let resolveWrite, authLifecycleVersion = 0;
  const pendingWrite = new Promise(resolve => { resolveWrite = resolve; });
  const state = { user: { id: 'u1' }, active: { id: 'c1', type: 'direct' } };
  const lifecycle = context.window.BizmindMessageLifecycle.create({
    state, getAuthLifecycleVersion: () => authLifecycleVersion,
    repository: { deleteMessageForEveryone: () => pendingWrite },
    now: () => Date.parse('2026-12-03T12:02:00Z')
  });
  const pending = lifecycle.deleteForEveryone({
    id: 'm1', conversation_id: 'c1', sender_id: 'u1',
    created_at: '2026-12-03T12:00:00Z'
  });
  authLifecycleVersion++;
  state.user = { id: 'u1' };
  resolveWrite({ data: [{ id: 'm1', conversation_id: 'c1' }], error: null });
  assert.equal(await pending, false);
});

test('global delete remains valid across same-user token refresh', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let resolveWrite, authLifecycleVersion = 0;
  const pendingWrite = new Promise(resolve => { resolveWrite = resolve; });
  const state = { user: { id: 'u1' }, active: { id: 'c1', type: 'direct' } };
  const lifecycle = context.window.BizmindMessageLifecycle.create({
    state, getAuthLifecycleVersion: () => authLifecycleVersion,
    repository: { deleteMessageForEveryone: () => pendingWrite },
    now: () => Date.parse('2026-12-03T12:02:00Z')
  });
  const pending = lifecycle.deleteForEveryone({
    id: 'm1', conversation_id: 'c1', sender_id: 'u1',
    created_at: '2026-12-03T12:00:00Z'
  });
  state.user = { id: 'u1' };
  resolveWrite({ data: [{ id: 'm1', conversation_id: 'c1' }], error: null });
  assert.deepEqual(await pending, { id: 'm1', conversation_id: 'c1' });
});

test('global delete rejects invocation for a conversation that is no longer active', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let writes = 0;
  const state = { user: { id: 'u1' }, active: { id: 'c2', type: 'direct' } };
  const lifecycle = context.window.BizmindMessageLifecycle.create({
    state,
    repository: { deleteMessageForEveryone: async () => { writes++; return { data: [], error: null }; } },
    now: () => Date.parse('2026-12-03T12:02:00Z')
  });
  assert.equal(await lifecycle.deleteForEveryone({
    id: 'm1', conversation_id: 'c1', sender_id: 'u1',
    created_at: '2026-12-03T12:00:00Z'
  }), false);
  assert.equal(writes, 0);
});


test('hidden-message hydration ignores a late result after same-account sign-out and reauthentication', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let resolveQuery, authLifecycleVersion = 0;
  const query = new Promise(resolve => { resolveQuery = resolve; });
  const state = { user: { id: 'u1' }, active: { id: 'c1' }, hiddenMessageRequestId: 0, hiddenMessageIds: new Set() };
  const lifecycle = context.window.BizmindMessageLifecycle.create({
    state, getAuthLifecycleVersion: () => authLifecycleVersion,
    repository: { loadHiddenMessageIds: () => query }
  });
  const pending = lifecycle.loadHiddenMessageIds('c1');
  authLifecycleVersion++;
  state.user = { id: 'u1' };
  resolveQuery({ data: [{ message_id: 'stale-hidden' }], error: null });
  assert.equal(await pending, false);
  assert.equal(state.hiddenMessageIds.has('stale-hidden'), false);
  assert.equal(state.hiddenMessageIdsReady, false);
});

test('hidden-message hydration remains valid across same-user token refresh', async () => {
  const context = { window: {} };
  vm.runInNewContext(repositorySource, context);
  vm.runInNewContext(lifecycleSource, context);
  let resolveQuery, authLifecycleVersion = 0;
  const query = new Promise(resolve => { resolveQuery = resolve; });
  const state = { user: { id: 'u1' }, active: { id: 'c1' }, hiddenMessageRequestId: 0, hiddenMessageIds: new Set() };
  const lifecycle = context.window.BizmindMessageLifecycle.create({
    state, getAuthLifecycleVersion: () => authLifecycleVersion,
    repository: { loadHiddenMessageIds: () => query }
  });
  const pending = lifecycle.loadHiddenMessageIds('c1');
  state.user = { id: 'u1' };
  resolveQuery({ data: [{ message_id: 'visible-to-user' }], error: null });
  assert.equal(await pending, true);
  assert.equal(state.hiddenMessageIds.has('visible-to-user'), true);
  assert.equal(state.hiddenMessageIdsReady, true);
});

test('hide facade does not mutate the timeline when lifecycle rejects a stale completion', async () => {
  const html = source;
  const template = await readFile(new URL('../index.template.html', import.meta.url), 'utf8');
  for (const entry of [html, template]) {
    assert.match(entry, /const hidden=await messageLifecycle\.hideForMe\(message\);\s*if\(!hidden\)return false;/);
  }
});


test('sign-out resets message reaction and composer interaction state in both HTML entry points', () => {
  const reset = /if\(event==='SIGNED_OUT'\)\{[\s\S]*?resetSessionIdentityState\(\)/;
  assert.match(source, reset);
  assert.match(templateSource, reset);
  assert.ok(sessionIdentitySource.includes("deps.getMessageReactions()?.reset?.()"));
  assert.ok(sessionIdentitySource.includes("state.replyTarget = null;"));
  assert.ok(sessionIdentitySource.includes("state.editTarget = null;"));
});


test('message send context rejects stale account, authentication lifecycle, and conversation completions', () => {
  const helperSource = ['captureMessageSendContext', 'isMessageSendContextCurrent', 'releaseMessageSendOwnership']
    .map(name => extractFunction(name, source)).join('\n');
  const state = { user: { id: 'u1' }, active: { id: 'c1' }, conversationOpenVersion: 4, messageSendGeneration: 0, uploading: false, uploadingSendGeneration: 0 };
  const context = vm.createContext({ state, authLifecycleVersion: 7, resizeComposer() {} });
  vm.runInContext(helperSource, context);
  const first = context.captureMessageSendContext('c1', 'u1');
  assert.equal(context.isMessageSendContextCurrent(first), true);
  state.user = { id: 'u2' };
  assert.equal(context.isMessageSendContextCurrent(first), false);
  state.user = { id: 'u1' };
  const second = context.captureMessageSendContext('c1', 'u1');
  context.authLifecycleVersion++;
  assert.equal(context.isMessageSendContextCurrent(second), false);
  context.authLifecycleVersion--;
  const third = context.captureMessageSendContext('c1', 'u1');
  state.conversationOpenVersion++;
  assert.equal(context.isMessageSendContextCurrent(third), false);
});

test('an obsolete send cannot release the uploading lock owned by a newer send', () => {
  const helperSource = ['captureMessageSendContext', 'isMessageSendContextCurrent', 'releaseMessageSendOwnership']
    .map(name => extractFunction(name, source)).join('\n');
  const state = { user: { id: 'u1' }, active: { id: 'c1' }, conversationOpenVersion: 1, messageSendGeneration: 0, uploading: true, uploadingSendGeneration: 0 };
  const context = vm.createContext({ state, authLifecycleVersion: 1, resizeComposer() {} });
  vm.runInContext(helperSource, context);
  const oldSend = context.captureMessageSendContext('c1', 'u1');
  state.uploadingSendGeneration = oldSend.generation;
  const newSend = context.captureMessageSendContext('c1', 'u1');
  state.uploadingSendGeneration = newSend.generation;
  assert.equal(context.releaseMessageSendOwnership(oldSend), false);
  assert.equal(state.uploading, true);
  assert.equal(state.uploadingSendGeneration, newSend.generation);
  assert.equal(context.releaseMessageSendOwnership(newSend), true);
  assert.equal(state.uploading, false);
  assert.equal(state.uploadingSendGeneration, 0);
  const replacedAccountSend = context.captureMessageSendContext('c1', 'u1');
  state.uploading = true;
  state.uploadingSendGeneration = replacedAccountSend.generation;
  state.user = { id: 'u2' };
  assert.equal(context.releaseMessageSendOwnership(replacedAccountSend), false);
  assert.equal(state.uploading, true);
});

test('both HTML entry points fence upload completion and invalidate pending sends on sign-out', () => {
  for (const entry of [source, templateSource]) {
    assert.match(entry, /attachment=await uploadAttachment\(file,conversationId,userId\);pendingSend\.attachmentPath=attachment\.path;pendingSend\.attachmentType=attachment\.type;/);
    assert.match(entry, /assertCurrentMessageSend\(sendContext\)/);
    assert.match(entry, /cleanupUncommittedAttachment\(attachment,userId\)/);
    assert.match(entry, /p_expected_revision:expectedRevision\}\);\s*assertCurrentMessageSend\(sendContext\)/);
    assert.match(entry, /function resetSessionIdentityState\(\)\{return sessionIdentityController\.reset\(\)\}/);
  }
  assert.ok(sessionIdentitySource.includes("state.messageSendGeneration = (Number(state.messageSendGeneration) || 0) + 1"));
  assert.ok(sessionIdentitySource.includes("state.pendingMessageSends?.clear?.()"));
});


test('account replacement resets the previous identity before starting the new account in both entry points', () => {
  for (const [label, entry] of [['index.html', source], ['index.template.html', templateSource]]) {
    const events = [];
    const elements = new Map();
    const element = id => {
      if (!elements.has(id)) elements.set(id, { classList: {
        add(value) { events.push([id, 'add', value]); },
        remove(value) { events.push([id, 'remove', value]); }
      }, textContent: '' });
      return elements.get(id);
    };
    const state = { user: { id: 'account-a' } };
    const context = {
      state, authLifecycleVersion: 8,
      diagLog: value => events.push(['diag', value]),
      $: element,
      resetSessionIdentityState: () => { events.push(['reset']); state.user = null; },
      enterApp: user => { events.push(['enter', user.id]); return Promise.resolve(true); },
      window: { BizmindAuthLight: { setState: value => events.push(['auth-state', value]) }, location: { reload: () => events.push(['reload']) } },
      console: { error: (...args) => events.push(['error', ...args]) },
      authError: value => events.push(['auth-error', value])
    };
    const handler = vm.runInNewContext('(' + extractFunction('handleAuthStateChange', entry) + ')', context);
    handler('SIGNED_IN', { user: { id: 'account-b' } });
    assert.equal(context.authLifecycleVersion, 9, label + ': invalidate all prior account work');
    assert.equal(state.user, null, label + ': reset must clear the prior identity before entry');
    assert.ok(events.findIndex(event => event[0] === 'reset') < events.findIndex(event => event[0] === 'enter'), label + ': reset must precede new-account startup');
    assert.ok(events.some(event => event[0] === 'app' && event[1] === 'add' && event[2] === 'hidden'), label + ': old app is hidden before reset');
    assert.ok(events.some(event => event[0] === 'auth' && event[1] === 'remove' && event[2] === 'hidden'), label + ': auth surface is shown');
    assert.ok(events.some(event => event[0] === 'enter' && event[1] === 'account-b'), label + ': new account startup is initiated');
  }
});


test('session identity reset completes core cleanup when individual teardown dependencies throw', () => {
  const events = []; const warnings = [];
  const state = { user: { id: 'account-A' }, userSettings: { theme: 'dark' }, conversations: [{ id: 'private' }], messages: [{ id: 'private' }], messageIds: new Set(['private']), chatSearchTimer: 17 };
  const nodes = new Map();
  const $ = id => { if (!nodes.has(id)) nodes.set(id, { value: 'private', disabled: false, textContent: 'private', classList: { add() { events.push(['hidden', id]); } }, replaceChildren() { events.push(['clear', id]); }, setAttribute() {} }); return nodes.get(id); };
  const context = { window: {}, console: { warn: (...args) => warnings.push(args) } };
  vm.runInNewContext(sessionIdentitySource, context);
  const controller = context.window.BizmindSessionIdentityController.create({
    state, timelineStore: createTimelineStore(state), $, attachmentDraft: { clear() { throw new Error('attachment teardown'); } },
    userSettingsThemeController: { resetUserSettings() { throw new Error('settings teardown'); } },
    voiceMessagePlayer: { stopAll() { events.push(['voice-stop']); } },
    realtimeService: { releaseUser: async id => { events.push(['release', id]); } },
    clearTimeout: id => events.push(['timer-clear', id]), console: context.console, getVoiceRecorder: () => null,
    getMessageReactions: () => ({ reset() { throw new Error('reaction teardown'); } }),
    getConversationDraftController: () => null, stopMessagePolling: () => events.push(['poll-stop']),
    getUserDirectoryDataController: () => ({ reset() { events.push(['directory-reset']); } }),
    getCustomListsController: () => ({ reset() {} }), getNotificationsController: () => ({ reset() {} }),
    getStatusWorkspace: () => ({ reset() {} }), stopPresence: () => events.push(['presence-stop']),
    renderNotificationBadge: () => events.push(['badge']),
    getNavigationHistoryController: () => ({ destroy() {} }),
    getConversationNavigationController: () => ({ consumeSidebarReturnView() {} }),
    getListPaneStateController: () => ({ reset() {} })
  });
  assert.equal(controller.reset(), true); assert.equal(state.user, null);
  assert.deepEqual(JSON.parse(JSON.stringify(state.userSettings)), {});
  assert.equal(state.conversations.length, 0); assert.equal(state.messages.length, 0); assert.equal(state.messageIds.size, 0);
  assert.ok(events.some(event => event[0] === 'poll-stop'));
  assert.ok(events.some(event => event[0] === 'directory-reset'));
  assert.ok(events.some(event => event[0] === 'presence-stop'));
  assert.ok(events.some(event => event[0] === 'badge'));
  assert.ok(events.some(event => event[0] === 'release' && event[1] === 'account-A'));
  assert.ok(warnings.length >= 3, 'each failed teardown should be reported without aborting reset');
});


test('jump-to-message window reconciliation preserves newer realtime edits and inserts', () => {
  const context = vm.createContext({ window: {}, console, setTimeout, clearTimeout });
  vm.runInContext(loaderSource, context);
  const fetched = [
    { id: 'edited', conversation_id: 'c1', content: 'stale body', created_at: '2026-01-01T10:00:00Z' },
    { id: 'target', conversation_id: 'c1', created_at: '2026-01-01T11:00:00Z' }
  ];
  const current = [
    { id: 'edited', conversation_id: 'c1', content: 'realtime body', updated_at: '2026-01-01T10:05:00Z', created_at: '2026-01-01T10:00:00Z' },
    { id: 'late-insert', conversation_id: 'c1', content: 'arrived during fetch', created_at: '2026-01-01T12:00:00Z' },
    { id: 'outside-window', conversation_id: 'c1', created_at: '2025-12-31T10:00:00Z' }
  ];
  const newer = (incoming, existing) => Date.parse(incoming.updated_at || incoming.created_at) > Date.parse(existing.updated_at || existing.created_at);
  const compare = (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id));
  const rows = context.window.BizmindMessageLoader.reconcileJumpToMessageWindow(
    fetched, current, 'c1', new Set(['edited', 'outside-window']),
    new Set(['target']), new Set(), newer, compare
  );
  assert.equal(rows.find(message => message.id === 'edited').content, 'realtime body');
  assert.ok(rows.some(message => message.id === 'late-insert'));
  assert.ok(!rows.some(message => message.id === 'outside-window'), 'existing rows outside the requested window stay excluded');
  assert.ok(!rows.some(message => message.id === 'target'), 'a hard-deleted target is excluded even if present in the fetched snapshot');
  assert.deepEqual(Array.from(rows, message => message.id), ['edited', 'late-insert']);
  for (const entry of [source, templateSource]) {
    assert.match(entry, /window\.BizmindMessageLoader\.jumpToMessage/);
  }
});

test('hard-delete tombstones prevent stale poll snapshots from resurrecting messages', () => {
  const sandbox = { state: { messageHardDeletedIds: new Map() } };
  vm.runInNewContext([
    extractFunction('rememberHardDeletedMessage'),
    extractFunction('isHardDeletedMessage'),
    extractFunction('pruneHardDeletedPollRows')
  ].join('\n'), sandbox);
  const fetchedBeforeDelete = [
    { id: 'deleted', conversation_id: 'c1', content: 'stale snapshot' },
    { id: 'live', conversation_id: 'c1', content: 'still present' },
    { id: 'other-conversation', conversation_id: 'c2', content: 'unrelated' }
  ];
  // The DELETE event lands after the poll request starts but before its response is reconciled.
  assert.equal(sandbox.rememberHardDeletedMessage('c1', 'deleted'), true);
  assert.equal(sandbox.isHardDeletedMessage('c1', 'deleted'), true);
  assert.deepEqual(
    Array.from(sandbox.pruneHardDeletedPollRows(fetchedBeforeDelete, 'c1'), row => row.id),
    ['live', 'other-conversation']
  );
  assert.deepEqual(
    Array.from(sandbox.pruneHardDeletedPollRows([
      ...fetchedBeforeDelete,
      { id: 'deleted', conversation_id: 'c2', content: 'same ID, other conversation' }
    ], 'c1'), row => row.id),
    ['live', 'other-conversation', 'deleted']
  );
  const poll = extractFunction('pollMessagesFallback');
  assert.match(poll, /isHardDeletedMessage\(conversationId,message\.id\)\)continue/);
  assert.match(poll, /pruneHardDeletedPollRows\(Array\.from\(current\.values\(\)\),conversationId\)/);
  for (const entry of [source, templateSource]) {
    assert.match(entry, /rememberHardDeletedMessage\(conversationId,deletedId\)/);
    assert.match(entry, /pruneHardDeletedPollRows\(Array\.from\(current\.values\(\)\),conversationId\)/);
  }
});

test('older-history page filters hard deletes arriving during asynchronous metadata and render work', async () => {
  const existing = { className: 'message', dataset: { messageId: 'm3' }, getBoundingClientRect: () => ({ top: 10, bottom: 30 }) };
  const area = {
    children: [existing], scrollTop: 20, style: {},
    get childNodes() { return this.children; },
    getBoundingClientRect: () => ({ top: 0 }),
    querySelectorAll(selector) { return selector === '.message' ? this.children.filter(node => node.className === 'message') : []; },
    prepend(node) { this.children.unshift(node); node.parent = this; },
    insertBefore(fragment, reference) { const index = this.children.indexOf(reference); this.children.splice(index < 0 ? this.children.length : index, 0, ...(fragment.children || [])); }
  };
  const state = {
    active: { id: 'c1' }, messageLoadVersion: 9, loadingOlderMessages: false, hasMoreMessages: true,
    messages: [{ id: 'm3', conversation_id: 'c1', created_at: '2026-01-03T00:00:00Z' }],
    messageIds: new Set(['m3']), messageHardDeletedIds: new Map(), loadedHistoryIds: new Set(),
    replyMessages: new Map(), pinnedMessages: new Map()
  };
  const rows = [
    { id: 'deleted-during-metadata', conversation_id: 'c1', reply_to: 'deleted-during-metadata', created_at: '2026-01-02T00:00:00Z' },
    { id: 'deleted-during-render', conversation_id: 'c1', created_at: '2026-01-02T01:00:00Z' },
    { id: 'live-older', conversation_id: 'c1', created_at: '2026-01-02T02:00:00Z' }
  ];
  const document = {
    createElement: () => ({ className: '', textContent: '', parent: null,
      get nextSibling() { const index = this.parent.children.indexOf(this); return this.parent.children[index + 1] || null; },
      remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); } }),
    createDocumentFragment: () => ({ children: [], childNodes: [], append(node) { this.children.push(node); this.childNodes.push(node); } })
  };
  const timelineStore = createTimelineStore(state);
  const rendered = [];
  const result = await olderLoaderApi.loadOlderMessages({
    state, timelineStore, document, $: () => area, console,
    repository: { fetchOlderPage: async () => ({ data: rows, error: null }), fetchReplyParents: async () => ({ data: [{ id: 'deleted-during-metadata', conversation_id: 'c1' }], error: null }) },
    rollbackCancelledOlderHistory: () => false,
    compareMessagesChronologically: (a,b) => Date.parse(a.created_at)-Date.parse(b.created_at),
    loadMessagePins: async () => true,
    loadPrivateReplyContexts: async () => { state.messageHardDeletedIds.set('c1', new Set(['deleted-during-metadata'])); return true; },
    messageReactions: { load: async () => true }, reconcileMessageTimeline() {}, toast() {},
    renderMessage: async message => {
      rendered.push(message.id); state.messageIds.add(message.id);
      area.children.push({ className: 'message', dataset: { messageId: message.id }, parent: area, remove() { area.children = area.children.filter(node => node !== this); } });
      if (message.id === 'deleted-during-render') { state.messageHardDeletedIds.get('c1').add(message.id); timelineStore.remove(message.id, { conversationId: 'c1' }); state.messageIds.delete(message.id); }
      return true;
    }
  });
  assert.equal(result, true);
  assert.deepEqual(rendered, ['live-older', 'deleted-during-render']);
  assert.deepEqual(Array.from(state.messages, message => message.id), ['live-older', 'm3']);
  assert.deepEqual([...state.messageIds].sort(), ['live-older', 'm3']);
  assert.equal(state.replyMessages.has('deleted-during-metadata'), false);
  assert.equal(state.loadedHistoryIds.has('deleted-during-metadata'), false);
  assert.equal(state.loadedHistoryIds.has('deleted-during-render'), false);
  assert.equal(area.querySelectorAll('.message').some(node => node.dataset.messageId === 'deleted-during-render'), false);
  assert.equal(state.loadingOlderMessages, false);
});

test('message loader and jump-to-message keep reply-parent cache tombstone-aware', () => {
  assert.ok(loaderSource.includes('filter(parent => parent.conversation_id === conversationId'));
  assert.ok(loaderSource.includes('!isHardDeletedMessage(conversationId, parent.id)'));
  assert.ok(loaderSource.includes('!hiddenIds().has(parent.id)'));
  assert.ok(loaderSource.includes('for (const id of state.messageHardDeletedIds?.get(conversationId) || []) nextReplyMessages.delete(id)'));
  for (const entry of [source, templateSource]) {
    assert.ok(entry.includes('window.BizmindMessageLoader.jumpToMessage'));
    assert.ok(entry.includes('if(state.replyMessages?.has(incoming.id))state.replyMessages.set(incoming.id,incoming)'));
  }
});

test('late pinned-message hydration cannot repopulate deleted pin or reply-parent indexes', async () => {
  const state = { active: { id: 'c1' }, messageLoadVersion: 3, messages: [], replyMessages: new Map(), pinnedMessages: new Map(), messageHardDeletedIds: new Map([['c1', new Set()]]) };
  let resolvePins, resolveParents;
  const pinsResult = new Promise(resolve => { resolvePins = resolve; });
  const parentsResult = new Promise(resolve => { resolveParents = resolve; });
  const supabaseClient = { from(table) {
    const query = { select() { return this; }, eq() { return this; },
      order() { return pinsResult; }, in() { return parentsResult; } };
    return query;
  } };
  const fn = vm.runInNewContext('(' + extractFunction('loadMessagePins') + ')', { state, supabaseClient, renderPinnedBanner() {}, console });
  const pending = fn('c1', null);
  resolvePins({ data: [{ id: 'pin-1', conversation_id: 'c1', message_id: 'm-deleted', pinned_by: 'u1' }], error: null });
  await Promise.resolve(); await Promise.resolve();
  state.messageHardDeletedIds.get('c1').add('m-deleted');
  resolveParents({ data: [{ id: 'm-deleted', conversation_id: 'c1', content: 'stale parent' }], error: null });
  assert.equal(await pending, true);
  assert.equal(state.pinnedMessages.has('m-deleted'), false);
  assert.equal(state.replyMessages.has('m-deleted'), false);
});

test('hard-delete tombstones fence late Realtime updates and edit/send persistence completions', () => {
  for (const entry of [source, templateSource]) {
    const update = extractFunction('handleMessageUpdateRealtime', entry);
    const send = extractFunction('sendMessage', entry);
    assert.ok(update.includes('isHardDeletedMessage(conversationId,incoming.id)'), 'Realtime UPDATE must not revive a hard-deleted row');
    assert.ok(send.includes('state.messageHardDeletedIds?.get(conversationId)?.has(savedMessage.id)'), 'a late save completion must not upsert a deleted message');
    assert.ok(send.indexOf('state.messageHardDeletedIds?.get(conversationId)?.has(savedMessage.id)') < send.indexOf('messageTimelineStore.upsert(savedMessage'), 'the tombstone fence must precede the timeline mutation');
  }
});

test('pin realtime and async pin mutations cannot restore hard-deleted message indexes', () => {
  for (const entry of [source, templateSource]) {
    const realtime = extractFunction('handlePinRealtime', entry);
    const toggle = extractFunction('toggleMessagePin', entry);
    const loader = extractFunction('loadMessagePins', entry);
    assert.ok(realtime.includes('isHardDeletedMessage(id,r.message_id)'), 'late pin events must respect the delete tombstone');
    assert.ok(toggle.includes('isHardDeletedMessage(id,m.id)'), 'late pin insert completion must not restore a deleted pin');
    assert.ok(loader.includes('state.conversationOpenVersion===openVersion'), 'pin hydration must remain bound to the captured conversation lifecycle');
  }
});


test('hide-for-me removes the message from active timeline indexes without erasing its hidden marker', () => {
  const hideStart = source.indexOf('async function hideMessageForMe(message)');
  const hideEnd = source.indexOf('async function deleteMessageForEveryone', hideStart);
  const hide = source.slice(hideStart, hideEnd);
  assert.match(hide, /messageTimelineStore\.remove\(message\.id/);
  assert.match(hide, /state\.replyMessages\?\.delete\(message\.id\)/);
  assert.match(hide, /state\.privateReplyContexts\?\.delete\(message\.id\)/);
  assert.match(hide, /state\.pinnedMessages\?\.delete\(message\.id\)/);
  assert.ok(lifecycleSource.includes('state.hiddenMessageIds.add(message.id)'), 'lifecycle persistence records the per-user hidden marker');
  assert.match(source, /hiddenMessageIds:state\.hiddenMessageIds/);
});


test('private reply quote loading and realtime are fenced by the current user hidden-source policy', () => {
  for (const entry of [source, templateSource]) {
    assert.doesNotMatch(entry, /hiddenMessageIdsReady===false/, 'all visibility gates must reject unknown readiness, not only an explicit loading state');
    const replyAction = extractFunction('replyPrivatelyToGroupMessage', entry);
    const loader = extractFunction('loadPrivateReplyContexts', entry);
    const realtime = extractFunction('applyPrivateReplyContextRealtime', entry);
    assert.ok(replyAction.includes('state.hiddenMessageIdsReady!==true') && replyAction.includes('state.hiddenMessageIds?.has(m?.id)'), 'a hidden or not-yet-verified source cannot be quoted into a direct chat');
    assert.ok(loader.includes('state.hiddenMessageIdsReady!==true'), 'context hydration must fail closed until visibility state is confirmed');
    assert.ok(loader.includes("source_conversation_id,source_message_id"), 'context reads must retain source identity for visibility checks');
    assert.ok(loader.includes("from('user_hidden_messages')") && loader.includes('.in(\'message_id\',sourceIds)'), 'context hydration must check this user hidden-source markers');
    assert.ok(loader.includes('state.privateReplyContexts=new Map()'), 'failed visibility verification must fail closed');
    assert.ok(realtime.includes('state.hiddenMessageIdsReady!==true'), 'realtime context must fail closed until visibility state is confirmed');
    assert.ok(realtime.includes("from('user_hidden_messages')") && realtime.includes('.maybeSingle()'), 'realtime inserts must verify hidden-source state before rendering');
    assert.ok(realtime.includes('if(data){state.privateReplyContexts.delete(context.direct_message_id);return false}'), 'hidden sources must never enter the realtime quote cache');
  }
});


test("sticker composer sanitization converts valid internal tokens to emoji and removes malformed internal labels", async () => {
  const stickerSource = await readFile(new URL('../modules/message-text-sticker-renderer.js', import.meta.url), 'utf8');
  const sandbox = {
    window: {},
    document: { createElement: () => ({ setAttribute() {} }) }
  };
  vm.runInNewContext(stickerSource, sandbox);
  const renderer = sandbox.window.BizmindMessageTextStickerRenderer.create({ document: sandbox.document });
  const valid = renderer.sanitizeComposerValue('[[bizmind-sticker:❤️]]');
  assert.equal(valid.value, '❤️');
  assert.equal(valid.stickerEmoji, '❤️');
  const legacy = renderer.sanitizeComposerValue('[[😎:bizmind-sticker]]');
  assert.equal(legacy.value, '😎');
  assert.equal(legacy.stickerEmoji, '😎');
  const malformed = renderer.sanitizeComposerValue('قبل [:bizmind-sticker:]] بعد');
  assert.equal(malformed.value, 'قبل  بعد');
  assert.equal(malformed.stickerEmoji, null);
});


test("conversation preview follows the newest message and ignores stale arrivals", () => {
  const previewFunction = extractFunction('updateConversationPreviewFromMessage');
  let renders = 0;
  const state = {
    hiddenMessageIds: new Set(['hidden']),
    conversations: [
      { id: 'a', created_at: '2026-12-01T00:00:00Z', last_message: { id: 'old', created_at: '2026-12-17T10:00:00Z' } },
      { id: 'b', created_at: '2026-12-01T00:00:00Z', last_message: { id: 'other', created_at: '2026-12-16T10:00:00Z' } }
    ]
  };
  const sandbox = {
    state,
    compareMessagesChronologically: (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)),
    isMessageRevisionNewer: (incoming, existing) => Date.parse(incoming.updated_at || incoming.created_at) >= Date.parse(existing.updated_at || existing.created_at),
    renderConversations: () => { renders++; }
  };
  vm.runInNewContext(previewFunction + '\nthis.updatePreview = updateConversationPreviewFromMessage;', sandbox);
  const newest = { id: 'new', conversation_id: 'a', created_at: '2026-12-18T12:00:00Z', content: 'latest' };
  assert.equal(sandbox.updatePreview(newest), true);
  assert.equal(state.conversations[0].id, 'a');
  assert.equal(state.conversations[0].last_message.id, 'new');
  assert.equal(renders, 1);
  const stale = { id: 'stale', conversation_id: 'a', created_at: '2026-12-15T12:00:00Z', content: 'old arrival' };
  assert.equal(sandbox.updatePreview(stale), false);
  assert.equal(state.conversations[0].last_message.id, 'new');
  assert.equal(renders, 1);
  assert.equal(sandbox.updatePreview({ id: 'hidden', conversation_id: 'a', created_at: '2026-12-19T12:00:00Z' }), false);
  assert.equal(state.conversations[0].last_message.id, 'new');
  assert.ok(source.includes('updateConversationPreviewFromMessage(incoming)'));
  assert.ok(source.includes('updateConversationPreviewFromMessage(message,false)'));
  assert.ok(templateSource.includes('updateConversationPreviewFromMessage(incoming)'));
});
