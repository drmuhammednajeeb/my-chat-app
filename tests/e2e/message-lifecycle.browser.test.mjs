import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const html = await readFile(new URL('../../index.html', import.meta.url), 'utf8');
const voiceModuleSource = await readFile(new URL('../../modules/voice-recorder.js', import.meta.url), 'utf8');
const attachmentStateSource = await readFile(new URL('../../modules/composer-attachment-state.js', import.meta.url), 'utf8');
const timelineStoreSource = await readFile(new URL('../../modules/message-timeline-store.js', import.meta.url), 'utf8');
const stickerRendererSource = await readFile(new URL('../../modules/message-text-sticker-renderer.js', import.meta.url), 'utf8');

function extractFunction(name) {
  const pattern = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const match = pattern.exec(html);
  assert.ok(match, 'Missing application function: ' + name);
  const start = match.index;
  const open = html.indexOf('{', start);
  let depth = 0, quote = null, escaped = false, lineComment = false, blockComment = false;
  for (let i = open; i < html.length; i += 1) {
    const char = html[i], next = html[i + 1];
    if (lineComment) { if (char === '\n') lineComment = false; continue; }
    if (blockComment) { if (char === '*' && next === '/') { blockComment = false; i += 1; } continue; }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = null;
      continue;
    }
    if (char === '/' && next === '/') { lineComment = true; i += 1; continue; }
    if (char === '/' && next === '*') { blockComment = true; i += 1; continue; }
    if (char === "'" || char === '"' || char === '\x60') { quote = char; continue; }
    if (char === '{') depth += 1;
    if (char === '}') { depth -= 1; if (depth === 0) return html.slice(start, i + 1); }
  }
  throw new Error('Unbalanced function body: ' + name);
}

const rowEquivalentSource = extractFunction('isPendingMessageSendRowEquivalent');
const composerSnapshotSource = extractFunction('isMessageComposerSnapshotCurrent');
const sendSource = extractFunction('sendMessage');
const sendLifecycleSources = [
  'captureMessageSendContext', 'isMessageSendContextCurrent',
  'assertCurrentMessageSend', 'releaseMessageSendOwnership', 'cleanupUncommittedAttachment'
].map(extractFunction);
const renderSource = extractFunction('renderMessage');
const rollbackSource = extractFunction('rollbackCancelledOlderHistory');
let browser;

before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });

async function newPage() {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><textarea id="messageInput"></textarea><button id="sendBtn"></button><input id="fileInput" type="file"><div id="attachmentPreview"></div><div id="messages"></div></body></html>');
  return page;
}

async function installSendHarness(page, { text = 'hello', attachment = false } = {}) {
  await page.evaluate(({ source, text, attachment, attachmentStateSource, timelineStoreSource, stickerRendererSource, composerSnapshotSource, rowEquivalentSource, sendLifecycleSources }) => {
    const state = window.__state = {
      voiceRecorder: null,
      active: { id: 'conversation-1', type: 'direct', members: [] },
      user: { id: 'user-1' },
      attachment: attachment ? new File(['fixture'], 'proof.pdf', { type: 'application/pdf' }) : null,
      replyTarget: null, editTarget: null, privateReplyPending: null,
      uploading: false, pendingMessageSends: new Map(), conversationOpenVersion: 1, messageSendGeneration: 0, uploadingSendGeneration: 0,
      messageIds: new Set(), messages: [], conversations: [{ id: 'conversation-1' }]
    };
    new Function(attachmentStateSource)();
    new Function(timelineStoreSource)();
    new Function(stickerRendererSource)();
    const stickerRenderer = window.BizmindMessageTextStickerRenderer.create({ document });
    const messageTimelineStore = window.BizmindMessageTimelineStore.create({ state });
    const attachmentDraft = window.BizmindComposerAttachmentState.create({ state });
    const backend = window.__backend = {
      insertCalls: [], insertMode: 'success', verifyCommitted: false, editCalls: [], delayEdit: false, releaseEdit: null,
      delayInsert: false, releaseInsert: null, uploadCalls: 0, notices: [], sessionUserId: 'user-1', delayUpload: false, releaseUpload: null, removed: []
    };
    let uuidCounter = 0;
    const testCrypto = { randomUUID: () => '00000000-0000-4000-8000-' + String(++uuidCounter).padStart(12, '0') };
    const rowFrom = payload => ({
      ...payload, created_at: '2026-11-09T10:00:00.000Z',
      edited_at: null, deleted_at: null, edit_revision: 0
    });
    const supabaseClient = {
      auth: { getSession: async () => ({ data: { session: { user: { id: backend.sessionUserId } } }, error: null }) },
      storage: { from() { return { remove: async paths => { backend.removed.push(...paths); return { error: null }; } }; } },
      rpc(name, args) {
        backend.editCalls.push({ name, args: { ...args } });
        return new Promise(resolve => {
          backend.releaseEdit = () => resolve({ data: [{ id: args.p_message_id, conversation_id: 'conversation-1', sender_id: 'user-1', content: args.p_new_content, created_at: '2026-11-09T10:00:00.000Z', edited_at: '2026-11-09T10:05:00.000Z', edit_revision: 1 }], error: null });
          if (!backend.delayEdit) backend.releaseEdit();
        });
      },
      from(table) {
        return {
          insert(payload) {
            backend.insertCalls.push({ table, payload: { ...payload } });
            return { select() { return { async single() {
              if (backend.delayInsert) await new Promise(resolve => { backend.releaseInsert = resolve; });
              if (backend.insertMode !== 'success') return { data: null, error: { message: 'simulated insert failure' } };
              return { data: rowFrom(payload), error: null };
            } }; } };
          },
          select() {
            const filters = [];
            const query = {
              eq(key, value) { filters.push([key, value]); return query; },
              async maybeSingle() {
                const inserted = backend.insertCalls.at(-1)?.payload;
                const matches = inserted && filters.every(([key, value]) => inserted[key] === value);
                return { data: backend.verifyCommitted && matches ? rowFrom(inserted) : null, error: null };
              }
            };
            return query;
          }
        };
      }
    };
    const $ = id => document.getElementById(id);
    $('messageInput').value = text;
    window.__runSend = new Function(
      'state', '$', 'toast', 'supabaseClient', 'authService', 'withAuthTimeout', 'canEditMessage', 'stickerRenderer',
      'uploadAttachment', 'renderComposerContext', 'resizeComposer', 'publishTyping',
      'loadMessages', 'renderMessage', 'renderConversations', 'console', 'crypto', 'voiceRecorder', 'getConversationDraftController', 'attachmentDraft', 'composerSnapshotSource', 'authLifecycleVersion', 'conversationComposerView', 'messageTimelineStore',
      rowEquivalentSource + ';' + composerSnapshotSource + ';' + sendLifecycleSources.join(';') + '; return (' + source + ');'
    )(
      state, $, message => backend.notices.push(message), supabaseClient,
      { getSession: (...args) => supabaseClient.auth.getSession(...args) },
      promise => promise, () => true, stickerRenderer,
      async file => { backend.uploadCalls += 1; if (backend.delayUpload) await new Promise(resolve => { backend.releaseUpload = resolve; }); return { path: 'conversation-1/user-1/proof.pdf', type: file.type }; },
      () => {}, () => {}, () => {}, async () => true,
      async message => { state.messageIds.add(message.id); return true; },
      () => {}, console, testCrypto, { isActive: () => false }, () => ({ clearConversation: () => true }), attachmentDraft, composerSnapshotSource, 1, { clear: () => { state.replyTarget = null; state.editTarget = null; state.privateReplyPending = null; } }, messageTimelineStore
    );
  }, { source: sendSource, text, attachment, attachmentStateSource, timelineStoreSource, stickerRendererSource, composerSnapshotSource, rowEquivalentSource, sendLifecycleSources });
  return page;
}

test('browser: a successful send persists once, renders, and clears only the sent draft', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      content: window.__backend.insertCalls[0]?.payload.content,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.deepEqual(result, { inserts: 1, content: 'hello', rendered: 1, draft: '', uploading: false });
  } finally { await page.close(); }
});

test('browser: an ambiguous committed insert is verified by the same ID without a duplicate insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__backend.insertMode = 'ambiguous';
      window.__backend.verifyCommitted = true;
      return window.__runSend();
    });
    const result = await page.evaluate(() => ({
      insertCount: window.__backend.insertCalls.length,
      persistedId: window.__backend.insertCalls[0]?.payload.id,
      pendingCount: window.__state.pendingMessageSends.size,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value
    }));
    assert.equal(result.insertCount, 1);
    assert.ok(result.persistedId);
    assert.equal(result.pendingCount, 0);
    assert.equal(result.rendered, 1);
    assert.equal(result.draft, '');
  } finally { await page.close(); }
});

test('browser: a failed attachment send can retry with the same ID and without uploading twice', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'document attached', attachment: true });
    await page.evaluate(() => { window.__backend.insertMode = 'failed'; return window.__runSend(); });
    const first = await page.evaluate(() => ({
      id: window.__backend.insertCalls[0]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      unlocked: !window.__state.uploading
    }));
    assert.equal(first.uploads, 1);
    assert.equal(first.pending, 1);
    assert.equal(first.draft, 'document attached');
    assert.equal(first.unlocked, true);

    await page.evaluate(() => { window.__backend.insertMode = 'success'; return window.__runSend(); });
    const second = await page.evaluate(() => ({
      id: window.__backend.insertCalls[1]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(second.id, first.id);
    assert.equal(second.uploads, 1);
    assert.equal(second.pending, 0);
    assert.equal(second.draft, '');
    assert.equal(second.rendered, 1);
  } finally { await page.close(); }
});


test('browser: duplicate send invocation while persistence is pending is gated to one insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const first = page.evaluate(() => { window.__backend.delayInsert = true; return window.__runSend(); });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.evaluate(() => window.__runSend());
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
    await page.evaluate(() => window.__backend.releaseInsert());
    await first;
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
  } finally { await page.close(); }
});

test('browser: a draft typed while persistence is pending is not erased by the earlier send', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const sendPromise = page.evaluate(() => {
      window.__backend.delayInsert = true;
      return window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.locator('#messageInput').fill('new draft while sending');
    await page.evaluate(() => window.__backend.releaseInsert());
    await sendPromise;
    const result = await page.evaluate(() => ({
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(result.draft, 'new draft while sending');
    assert.equal(result.uploading, false);
    assert.equal(result.rendered, 1);
  } finally { await page.close(); }
});

test('browser: an account switch during attachment upload cannot persist or unlock the replacement account composer', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'private attachment', attachment: true });
    await page.evaluate(() => {
      window.__backend.delayUpload = true;
      window.__sendPromise = window.__runSend();
    });
    await page.waitForFunction(() => typeof window.__backend.releaseUpload === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageSendGeneration += 1;
      state.uploading = true;
      state.uploadingSendGeneration = state.messageSendGeneration;
      state.user = { id: 'user-2' };
      state.active = { id: 'conversation-2', type: 'direct', members: [] };
      state.conversationOpenVersion += 1;
      window.__backend.sessionUserId = 'user-2';
      window.__backend.releaseUpload();
    });
    await page.evaluate(() => window.__sendPromise);
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      removed: window.__backend.removed,
      userId: window.__state.user.id,
      uploading: window.__state.uploading,
      uploadingOwner: window.__state.uploadingSendGeneration,
      generation: window.__state.messageSendGeneration
    }));
    assert.equal(result.inserts, 0, 'the old send must stop before inserting a message');
    assert.deepEqual(result.removed, [], 'replacement credentials must not delete the prior account object');
    assert.equal(result.userId, 'user-2');
    assert.equal(result.uploading, true, 'the stale send must not release the new account upload lock');
    assert.equal(result.uploadingOwner, result.generation);
  } finally { await page.close(); }
});

test('browser: group send restrictions block a non-admin before any persistence call', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__state.active.type = 'group';
      window.__state.active.members = [{ user_id: 'user-1', role: 'member' }];
      window.__state.groupSettings = { only_admins_can_send: true };
    });
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      notices: window.__backend.notices
    }));
    assert.equal(result.inserts, 0);
    assert.equal(result.draft, 'hello');
    assert.equal(result.uploading, false);
    assert.ok(result.notices.some(message => message.includes('مشرفي المجموعة')));
  } finally { await page.close(); }
});

test('browser: obsolete render tokens are rejected before DOM work begins', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = { active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 9, messages: [], messageIds: new Set(), messageRenderPromises: new Map() };
      window.__renderCalls = 0;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(
        state, async () => { window.__renderCalls += 1; return true; }
      );
      window.__runRenderState = state;
    }, { source: renderSource });
    const result = await page.evaluate(async () => ({
      rendered: await window.__runRender({ id: 'stale-message' }, 'conversation-1', 8),
      calls: window.__renderCalls
    }));
    assert.equal(result.rendered, false);
    assert.equal(result.calls, 0);
  } finally { await page.close(); }
});

test('browser: same-ID render requests serialize and retry using the newest in-memory message', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = window.__renderState = {
        active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 4,
        messages: [], messageIds: new Set(), messageRenderPromises: new Map()
      };
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      window.__renderCalls = [];
      const internal = async message => {
        window.__renderCalls.push(message.version);
        if (window.__renderCalls.length === 1) { await gate; return false; }
        state.messageIds.add(message.id);
        return true;
      };
      window.__releaseRender = release;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(state, internal);
    }, { source: renderSource });
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'old' }];
      window.__firstRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
    });
    await page.waitForFunction(() => window.__renderCalls.length === 1);
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'new' }];
      window.__secondRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
      window.__releaseRender();
    });
    const result = await page.evaluate(async () => ({
      first: await window.__firstRender,
      second: await window.__secondRender,
      calls: window.__renderCalls,
      rendered: window.__renderState.messageIds.has('m1'),
      pending: window.__renderState.messageRenderPromises.size
    }));
    assert.equal(result.first, false);
    assert.equal(result.second, true);
    assert.deepEqual(result.calls, ['old', 'new']);
    assert.equal(result.rendered, true);
    assert.equal(result.pending, 0);
  } finally { await page.close(); }
});



test('browser: cancelled history rollback keeps model and DOM under a newer timeline owner', async () => {
  const page = await newPage();
  try {
    await page.setContent('<!doctype html><html><body><div id="messages"><div class="message" data-message-id="old-1"></div><div class="message" data-message-id="recent-1"></div></div></body></html>');
    const result = await page.evaluate(({ source, timelineStoreSource }) => {
      new Function(timelineStoreSource)();
      const area = document.getElementById('messages');
      const state = {
        active: { id: 'c1' },
        messages: [{ id: 'old-1', conversation_id: 'c1' }, { id: 'recent-1', conversation_id: 'c1' }],
        messageIds: new Set(['old-1', 'recent-1']),
        loadedHistoryIds: new Set(['old-1']),
        messageTimelineRenderOwner: 8,
        messageTimelineCommitVersion: 0
      };
      const messageTimelineStore = window.BizmindMessageTimelineStore.create({ state });
      const rollback = new Function('messageTimelineStore', 'return (' + source + ');')(messageTimelineStore);
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 7,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      const protectedState = {
        model: state.messages.map(message => message.id),
        dom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId),
        ids: [...state.messageIds]
      };
      state.messageTimelineRenderOwner = null;
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 9,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      return {
        protectedState,
        rolledBack: state.messages.map(message => message.id),
        remainingDom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId)
      };
    }, { source: rollbackSource, timelineStoreSource });
    assert.deepEqual(result.protectedState, {
      model: ['old-1', 'recent-1'],
      dom: ['old-1', 'recent-1'],
      ids: ['old-1', 'recent-1']
    });
    assert.deepEqual(result.rolledBack, ['recent-1']);
    assert.deepEqual(result.remainingDom, ['recent-1']);
  } finally { await page.close(); }
});

test('isolated voice recorder completes two consecutive browser record/send cycles', async () => {
  const page = await browser.newPage();
  await page.setContent([
    '<!doctype html><html><body>',
    '<div class="composer">',
    '<button id="voiceRecordBtn" type="button"></button>',
    '<button id="stickerBtn" type="button"></button>',
    '<button id="attachBtn" type="button"></button>',
    '<textarea id="messageInput"></textarea>',
    '<div id="voiceRecordingControls" class="hidden">',
    '<button id="voicePauseBtn" type="button"></button>',
    '<strong id="voiceRecordingTime"></strong>',
    '<span id="voiceRecordingStatus"></span>',
    '<button id="voiceTrashBtn" type="button"></button>',
    '</div>',
    '<button id="sendBtn" type="button"></button>',
    '</div>',
    '<div id="attachmentPreview"></div>',
    '</body></html>'
  ].join(''));
  await page.addScriptTag({ content: voiceModuleSource });
  await page.evaluate(() => {
    window.__voiceEvents = [];
    window.__voiceSent = [];
    window.__voiceTracks = [];
    window.__voiceContext = {
      active: { id: 'conversation-a', type: 'direct', members: [] },
      user: { id: 'user-a' },
      uploading: false,
      attachment: null,
      groupSettings: null
    };
    class FakeMediaRecorder {
      static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
      constructor(_stream, options) {
        this.mimeType = options?.mimeType || 'audio/webm';
        this.state = 'inactive';
      }
      start(timeslice) {
        this.timeslice = timeslice;
        this.state = 'recording';
        window.__voiceEvents.push('start');
      }
      requestData() {
        window.__voiceEvents.push('requestData');
        this.ondataavailable?.({ data: new Blob(['final-chunk'], { type: 'audio/webm' }) });
      }
      stop() {
        this.state = 'inactive';
        window.__voiceEvents.push('stop');
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['stop-chunk'], { type: 'audio/webm' }) });
          this.onstop?.();
        });
      }
      pause() { this.state = 'paused'; }
      resume() { this.state = 'recording'; }
    }
    window.__voiceController = window.BizmindVoiceRecorder.create({
      getContext: () => window.__voiceContext,
      mediaDevices: {
        async getUserMedia() {
          const track = { stopped: false, stop() { this.stopped = true; } };
          window.__voiceTracks.push(track);
          return { getTracks: () => [track] };
        }
      },
      MediaRecorder: FakeMediaRecorder,
      isSecureContext: true,
      setInterval: () => 1,
      clearInterval: () => {},
      toast: message => { window.__voiceToast = message; },
      onRecordingReady: ({ file, duration }) => {
        window.__voiceContext.attachment = file;
        window.__voicePreview = { name: file.name, type: file.type, size: file.size, duration };
      },
      send: async () => {
        const file = window.__voiceContext.attachment;
        window.__voiceSent.push({ name: file?.name, type: file?.type });
        window.__voiceContext.attachment = null;
      },
      elements: {
        composer: document.querySelector('.composer'),
        recordButton: document.getElementById('voiceRecordBtn'),
        controls: document.getElementById('voiceRecordingControls'),
        pauseButton: document.getElementById('voicePauseBtn'),
        trashButton: document.getElementById('voiceTrashBtn'),
        time: document.getElementById('voiceRecordingTime'),
        status: document.getElementById('voiceRecordingStatus'),
        sendButton: document.getElementById('sendBtn')
      }
    });
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(await page.evaluate(() => window.__voiceController.start()), true);
    assert.equal(await page.evaluate(() => window.__voiceController.send()), true);
  }
  const result = await page.evaluate(() => ({
    events: window.__voiceEvents,
    sent: window.__voiceSent,
    preview: window.__voicePreview,
    tracksStopped: window.__voiceTracks.every(track => track.stopped),
    active: window.__voiceController.isActive()
  }));
  assert.deepEqual(result.events, [
    'start','requestData','stop',
    'start','requestData','stop'
  ]);
  assert.equal(result.sent.length, 2);
  assert.ok(result.sent.every(item => item.type === 'audio/webm'));
  assert.equal(result.preview.type, 'audio/webm');
  assert.equal(result.tracksStopped, true);
  assert.equal(result.active, false);
  await page.close();
});

test('browser: a late successful edit completion cannot resurrect a message hard-deleted while the RPC was pending', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'edited body' });
    await page.evaluate(() => {
      const state = window.__state;
      state.messages = [{ id: 'message-1', conversation_id: 'conversation-1', sender_id: 'user-1', content: 'before', edit_revision: 0 }];
      state.messageIds.add('message-1');
      state.messageHardDeletedIds = new Map([['conversation-1', new Set()]]);
      state.editTarget = state.messages[0];
      window.__backend.delayEdit = true;
      window.__editPromise = window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.editCalls.length === 1 && typeof window.__backend.releaseEdit === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageHardDeletedIds.get('conversation-1').add('message-1');
      state.messages = state.messages.filter(message => message.id !== 'message-1');
      state.messageIds.delete('message-1');
      window.__backend.releaseEdit();
    });
    await page.evaluate(() => window.__editPromise);
    const result = await page.evaluate(() => ({
      edits: window.__backend.editCalls.length,
      messages: window.__state.messages.map(message => message.id),
      ids: [...window.__state.messageIds],
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.equal(result.edits, 1);
    assert.deepEqual(result.messages, []);
    assert.deepEqual(result.ids, []);
    assert.equal(result.draft, 'edited body');
    assert.equal(result.uploading, false);
  } finally { await page.close(); }
});
, 'toast', 'supabaseClient', 'authService', 'withAuthTimeout', 'canEditMessage', 'stickerRenderer',
      'uploadAttachment', 'renderComposerContext', 'resizeComposer', 'publishTyping',
      'loadMessages', 'renderMessage', 'renderConversations', 'console', 'crypto', 'voiceRecorder', 'getConversationDraftController', 'attachmentDraft', 'composerSnapshotSource', 'authLifecycleVersion', 'conversationComposerView', 'messageTimelineStore',
      rowEquivalentSource + ';' + composerSnapshotSource + ';' + sendLifecycleSources.join(';') + '; return (' + source + ');'
    )(
      state, $, message => backend.notices.push(message), supabaseClient,
      { getSession: (...args) => supabaseClient.auth.getSession(...args) },
      promise => promise, () => true,
      async file => { backend.uploadCalls += 1; if (backend.delayUpload) await new Promise(resolve => { backend.releaseUpload = resolve; }); return { path: 'conversation-1/user-1/proof.pdf', type: file.type }; },
      () => {}, () => {}, () => {}, async () => true,
      async message => { state.messageIds.add(message.id); return true; },
      () => {}, console, testCrypto, { isActive: () => false }, () => ({ clearConversation: () => true }), attachmentDraft, composerSnapshotSource, 1, { clear: () => { state.replyTarget = null; state.editTarget = null; state.privateReplyPending = null; } }, messageTimelineStore
    );
  }, { source: sendSource, text, attachment, attachmentStateSource, timelineStoreSource, composerSnapshotSource, rowEquivalentSource, sendLifecycleSources });
  return page;
}

test('browser: a successful send persists once, renders, and clears only the sent draft', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      content: window.__backend.insertCalls[0]?.payload.content,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.deepEqual(result, { inserts: 1, content: 'hello', rendered: 1, draft: '', uploading: false });
  } finally { await page.close(); }
});

test('browser: an ambiguous committed insert is verified by the same ID without a duplicate insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__backend.insertMode = 'ambiguous';
      window.__backend.verifyCommitted = true;
      return window.__runSend();
    });
    const result = await page.evaluate(() => ({
      insertCount: window.__backend.insertCalls.length,
      persistedId: window.__backend.insertCalls[0]?.payload.id,
      pendingCount: window.__state.pendingMessageSends.size,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value
    }));
    assert.equal(result.insertCount, 1);
    assert.ok(result.persistedId);
    assert.equal(result.pendingCount, 0);
    assert.equal(result.rendered, 1);
    assert.equal(result.draft, '');
  } finally { await page.close(); }
});

test('browser: a failed attachment send can retry with the same ID and without uploading twice', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'document attached', attachment: true });
    await page.evaluate(() => { window.__backend.insertMode = 'failed'; return window.__runSend(); });
    const first = await page.evaluate(() => ({
      id: window.__backend.insertCalls[0]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      unlocked: !window.__state.uploading
    }));
    assert.equal(first.uploads, 1);
    assert.equal(first.pending, 1);
    assert.equal(first.draft, 'document attached');
    assert.equal(first.unlocked, true);

    await page.evaluate(() => { window.__backend.insertMode = 'success'; return window.__runSend(); });
    const second = await page.evaluate(() => ({
      id: window.__backend.insertCalls[1]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(second.id, first.id);
    assert.equal(second.uploads, 1);
    assert.equal(second.pending, 0);
    assert.equal(second.draft, '');
    assert.equal(second.rendered, 1);
  } finally { await page.close(); }
});


test('browser: duplicate send invocation while persistence is pending is gated to one insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const first = page.evaluate(() => { window.__backend.delayInsert = true; return window.__runSend(); });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.evaluate(() => window.__runSend());
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
    await page.evaluate(() => window.__backend.releaseInsert());
    await first;
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
  } finally { await page.close(); }
});

test('browser: a draft typed while persistence is pending is not erased by the earlier send', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const sendPromise = page.evaluate(() => {
      window.__backend.delayInsert = true;
      return window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.locator('#messageInput').fill('new draft while sending');
    await page.evaluate(() => window.__backend.releaseInsert());
    await sendPromise;
    const result = await page.evaluate(() => ({
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(result.draft, 'new draft while sending');
    assert.equal(result.uploading, false);
    assert.equal(result.rendered, 1);
  } finally { await page.close(); }
});

test('browser: an account switch during attachment upload cannot persist or unlock the replacement account composer', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'private attachment', attachment: true });
    await page.evaluate(() => {
      window.__backend.delayUpload = true;
      window.__sendPromise = window.__runSend();
    });
    await page.waitForFunction(() => typeof window.__backend.releaseUpload === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageSendGeneration += 1;
      state.uploading = true;
      state.uploadingSendGeneration = state.messageSendGeneration;
      state.user = { id: 'user-2' };
      state.active = { id: 'conversation-2', type: 'direct', members: [] };
      state.conversationOpenVersion += 1;
      window.__backend.sessionUserId = 'user-2';
      window.__backend.releaseUpload();
    });
    await page.evaluate(() => window.__sendPromise);
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      removed: window.__backend.removed,
      userId: window.__state.user.id,
      uploading: window.__state.uploading,
      uploadingOwner: window.__state.uploadingSendGeneration,
      generation: window.__state.messageSendGeneration
    }));
    assert.equal(result.inserts, 0, 'the old send must stop before inserting a message');
    assert.deepEqual(result.removed, [], 'replacement credentials must not delete the prior account object');
    assert.equal(result.userId, 'user-2');
    assert.equal(result.uploading, true, 'the stale send must not release the new account upload lock');
    assert.equal(result.uploadingOwner, result.generation);
  } finally { await page.close(); }
});

test('browser: group send restrictions block a non-admin before any persistence call', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__state.active.type = 'group';
      window.__state.active.members = [{ user_id: 'user-1', role: 'member' }];
      window.__state.groupSettings = { only_admins_can_send: true };
    });
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      notices: window.__backend.notices
    }));
    assert.equal(result.inserts, 0);
    assert.equal(result.draft, 'hello');
    assert.equal(result.uploading, false);
    assert.ok(result.notices.some(message => message.includes('مشرفي المجموعة')));
  } finally { await page.close(); }
});

test('browser: obsolete render tokens are rejected before DOM work begins', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = { active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 9, messages: [], messageIds: new Set(), messageRenderPromises: new Map() };
      window.__renderCalls = 0;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(
        state, async () => { window.__renderCalls += 1; return true; }
      );
      window.__runRenderState = state;
    }, { source: renderSource });
    const result = await page.evaluate(async () => ({
      rendered: await window.__runRender({ id: 'stale-message' }, 'conversation-1', 8),
      calls: window.__renderCalls
    }));
    assert.equal(result.rendered, false);
    assert.equal(result.calls, 0);
  } finally { await page.close(); }
});

test('browser: same-ID render requests serialize and retry using the newest in-memory message', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = window.__renderState = {
        active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 4,
        messages: [], messageIds: new Set(), messageRenderPromises: new Map()
      };
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      window.__renderCalls = [];
      const internal = async message => {
        window.__renderCalls.push(message.version);
        if (window.__renderCalls.length === 1) { await gate; return false; }
        state.messageIds.add(message.id);
        return true;
      };
      window.__releaseRender = release;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(state, internal);
    }, { source: renderSource });
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'old' }];
      window.__firstRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
    });
    await page.waitForFunction(() => window.__renderCalls.length === 1);
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'new' }];
      window.__secondRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
      window.__releaseRender();
    });
    const result = await page.evaluate(async () => ({
      first: await window.__firstRender,
      second: await window.__secondRender,
      calls: window.__renderCalls,
      rendered: window.__renderState.messageIds.has('m1'),
      pending: window.__renderState.messageRenderPromises.size
    }));
    assert.equal(result.first, false);
    assert.equal(result.second, true);
    assert.deepEqual(result.calls, ['old', 'new']);
    assert.equal(result.rendered, true);
    assert.equal(result.pending, 0);
  } finally { await page.close(); }
});



test('browser: cancelled history rollback keeps model and DOM under a newer timeline owner', async () => {
  const page = await newPage();
  try {
    await page.setContent('<!doctype html><html><body><div id="messages"><div class="message" data-message-id="old-1"></div><div class="message" data-message-id="recent-1"></div></div></body></html>');
    const result = await page.evaluate(({ source, timelineStoreSource }) => {
      new Function(timelineStoreSource)();
      const area = document.getElementById('messages');
      const state = {
        active: { id: 'c1' },
        messages: [{ id: 'old-1', conversation_id: 'c1' }, { id: 'recent-1', conversation_id: 'c1' }],
        messageIds: new Set(['old-1', 'recent-1']),
        loadedHistoryIds: new Set(['old-1']),
        messageTimelineRenderOwner: 8,
        messageTimelineCommitVersion: 0
      };
      const messageTimelineStore = window.BizmindMessageTimelineStore.create({ state });
      const rollback = new Function('messageTimelineStore', 'return (' + source + ');')(messageTimelineStore);
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 7,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      const protectedState = {
        model: state.messages.map(message => message.id),
        dom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId),
        ids: [...state.messageIds]
      };
      state.messageTimelineRenderOwner = null;
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 9,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      return {
        protectedState,
        rolledBack: state.messages.map(message => message.id),
        remainingDom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId)
      };
    }, { source: rollbackSource, timelineStoreSource });
    assert.deepEqual(result.protectedState, {
      model: ['old-1', 'recent-1'],
      dom: ['old-1', 'recent-1'],
      ids: ['old-1', 'recent-1']
    });
    assert.deepEqual(result.rolledBack, ['recent-1']);
    assert.deepEqual(result.remainingDom, ['recent-1']);
  } finally { await page.close(); }
});

test('isolated voice recorder completes two consecutive browser record/send cycles', async () => {
  const page = await browser.newPage();
  await page.setContent([
    '<!doctype html><html><body>',
    '<div class="composer">',
    '<button id="voiceRecordBtn" type="button"></button>',
    '<button id="stickerBtn" type="button"></button>',
    '<button id="attachBtn" type="button"></button>',
    '<textarea id="messageInput"></textarea>',
    '<div id="voiceRecordingControls" class="hidden">',
    '<button id="voicePauseBtn" type="button"></button>',
    '<strong id="voiceRecordingTime"></strong>',
    '<span id="voiceRecordingStatus"></span>',
    '<button id="voiceTrashBtn" type="button"></button>',
    '</div>',
    '<button id="sendBtn" type="button"></button>',
    '</div>',
    '<div id="attachmentPreview"></div>',
    '</body></html>'
  ].join(''));
  await page.addScriptTag({ content: voiceModuleSource });
  await page.evaluate(() => {
    window.__voiceEvents = [];
    window.__voiceSent = [];
    window.__voiceTracks = [];
    window.__voiceContext = {
      active: { id: 'conversation-a', type: 'direct', members: [] },
      user: { id: 'user-a' },
      uploading: false,
      attachment: null,
      groupSettings: null
    };
    class FakeMediaRecorder {
      static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
      constructor(_stream, options) {
        this.mimeType = options?.mimeType || 'audio/webm';
        this.state = 'inactive';
      }
      start(timeslice) {
        this.timeslice = timeslice;
        this.state = 'recording';
        window.__voiceEvents.push('start');
      }
      requestData() {
        window.__voiceEvents.push('requestData');
        this.ondataavailable?.({ data: new Blob(['final-chunk'], { type: 'audio/webm' }) });
      }
      stop() {
        this.state = 'inactive';
        window.__voiceEvents.push('stop');
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['stop-chunk'], { type: 'audio/webm' }) });
          this.onstop?.();
        });
      }
      pause() { this.state = 'paused'; }
      resume() { this.state = 'recording'; }
    }
    window.__voiceController = window.BizmindVoiceRecorder.create({
      getContext: () => window.__voiceContext,
      mediaDevices: {
        async getUserMedia() {
          const track = { stopped: false, stop() { this.stopped = true; } };
          window.__voiceTracks.push(track);
          return { getTracks: () => [track] };
        }
      },
      MediaRecorder: FakeMediaRecorder,
      isSecureContext: true,
      setInterval: () => 1,
      clearInterval: () => {},
      toast: message => { window.__voiceToast = message; },
      onRecordingReady: ({ file, duration }) => {
        window.__voiceContext.attachment = file;
        window.__voicePreview = { name: file.name, type: file.type, size: file.size, duration };
      },
      send: async () => {
        const file = window.__voiceContext.attachment;
        window.__voiceSent.push({ name: file?.name, type: file?.type });
        window.__voiceContext.attachment = null;
      },
      elements: {
        composer: document.querySelector('.composer'),
        recordButton: document.getElementById('voiceRecordBtn'),
        controls: document.getElementById('voiceRecordingControls'),
        pauseButton: document.getElementById('voicePauseBtn'),
        trashButton: document.getElementById('voiceTrashBtn'),
        time: document.getElementById('voiceRecordingTime'),
        status: document.getElementById('voiceRecordingStatus'),
        sendButton: document.getElementById('sendBtn')
      }
    });
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(await page.evaluate(() => window.__voiceController.start()), true);
    assert.equal(await page.evaluate(() => window.__voiceController.send()), true);
  }
  const result = await page.evaluate(() => ({
    events: window.__voiceEvents,
    sent: window.__voiceSent,
    preview: window.__voicePreview,
    tracksStopped: window.__voiceTracks.every(track => track.stopped),
    active: window.__voiceController.isActive()
  }));
  assert.deepEqual(result.events, [
    'start','requestData','stop',
    'start','requestData','stop'
  ]);
  assert.equal(result.sent.length, 2);
  assert.ok(result.sent.every(item => item.type === 'audio/webm'));
  assert.equal(result.preview.type, 'audio/webm');
  assert.equal(result.tracksStopped, true);
  assert.equal(result.active, false);
  await page.close();
});

test('browser: a late successful edit completion cannot resurrect a message hard-deleted while the RPC was pending', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'edited body' });
    await page.evaluate(() => {
      const state = window.__state;
      state.messages = [{ id: 'message-1', conversation_id: 'conversation-1', sender_id: 'user-1', content: 'before', edit_revision: 0 }];
      state.messageIds.add('message-1');
      state.messageHardDeletedIds = new Map([['conversation-1', new Set()]]);
      state.editTarget = state.messages[0];
      window.__backend.delayEdit = true;
      window.__editPromise = window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.editCalls.length === 1 && typeof window.__backend.releaseEdit === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageHardDeletedIds.get('conversation-1').add('message-1');
      state.messages = state.messages.filter(message => message.id !== 'message-1');
      state.messageIds.delete('message-1');
      window.__backend.releaseEdit();
    });
    await page.evaluate(() => window.__editPromise);
    const result = await page.evaluate(() => ({
      edits: window.__backend.editCalls.length,
      messages: window.__state.messages.map(message => message.id),
      ids: [...window.__state.messageIds],
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.equal(result.edits, 1);
    assert.deepEqual(result.messages, []);
    assert.deepEqual(result.ids, []);
    assert.equal(result.draft, 'edited body');
    assert.equal(result.uploading, false);
  } finally { await page.close(); }
});
, 'toast', 'supabaseClient', 'authService', 'withAuthTimeout', 'canEditMessage', 'stickerRenderer',
      'uploadAttachment', 'renderComposerContext', 'resizeComposer', 'publishTyping',
      'loadMessages', 'renderMessage', 'renderConversations', 'console', 'crypto', 'voiceRecorder', 'getConversationDraftController', 'attachmentDraft', 'composerSnapshotSource', 'authLifecycleVersion', 'conversationComposerView', 'messageTimelineStore',
      rowEquivalentSource + ';' + composerSnapshotSource + ';' + sendLifecycleSources.join(';') + '; return (' + source + ');'
    )(
      state, $, message => backend.notices.push(message), supabaseClient,
      { getSession: (...args) => supabaseClient.auth.getSession(...args) },
      promise => promise, () => true, stickerRenderer,
      async file => { backend.uploadCalls += 1; if (backend.delayUpload) await new Promise(resolve => { backend.releaseUpload = resolve; }); return { path: 'conversation-1/user-1/proof.pdf', type: file.type }; },
      () => {}, () => {}, () => {}, async () => true,
      async message => { state.messageIds.add(message.id); return true; },
      () => {}, console, testCrypto, { isActive: () => false }, () => ({ clearConversation: () => true }), attachmentDraft, composerSnapshotSource, 1, { clear: () => { state.replyTarget = null; state.editTarget = null; state.privateReplyPending = null; } }, messageTimelineStore
    );
  }, { source: sendSource, text, attachment, attachmentStateSource, timelineStoreSource, stickerRendererSource, composerSnapshotSource, rowEquivalentSource, sendLifecycleSources });
  return page;
}

test('browser: a successful send persists once, renders, and clears only the sent draft', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      content: window.__backend.insertCalls[0]?.payload.content,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.deepEqual(result, { inserts: 1, content: 'hello', rendered: 1, draft: '', uploading: false });
  } finally { await page.close(); }
});

test('browser: an ambiguous committed insert is verified by the same ID without a duplicate insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__backend.insertMode = 'ambiguous';
      window.__backend.verifyCommitted = true;
      return window.__runSend();
    });
    const result = await page.evaluate(() => ({
      insertCount: window.__backend.insertCalls.length,
      persistedId: window.__backend.insertCalls[0]?.payload.id,
      pendingCount: window.__state.pendingMessageSends.size,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value
    }));
    assert.equal(result.insertCount, 1);
    assert.ok(result.persistedId);
    assert.equal(result.pendingCount, 0);
    assert.equal(result.rendered, 1);
    assert.equal(result.draft, '');
  } finally { await page.close(); }
});

test('browser: a failed attachment send can retry with the same ID and without uploading twice', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'document attached', attachment: true });
    await page.evaluate(() => { window.__backend.insertMode = 'failed'; return window.__runSend(); });
    const first = await page.evaluate(() => ({
      id: window.__backend.insertCalls[0]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      unlocked: !window.__state.uploading
    }));
    assert.equal(first.uploads, 1);
    assert.equal(first.pending, 1);
    assert.equal(first.draft, 'document attached');
    assert.equal(first.unlocked, true);

    await page.evaluate(() => { window.__backend.insertMode = 'success'; return window.__runSend(); });
    const second = await page.evaluate(() => ({
      id: window.__backend.insertCalls[1]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(second.id, first.id);
    assert.equal(second.uploads, 1);
    assert.equal(second.pending, 0);
    assert.equal(second.draft, '');
    assert.equal(second.rendered, 1);
  } finally { await page.close(); }
});


test('browser: duplicate send invocation while persistence is pending is gated to one insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const first = page.evaluate(() => { window.__backend.delayInsert = true; return window.__runSend(); });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.evaluate(() => window.__runSend());
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
    await page.evaluate(() => window.__backend.releaseInsert());
    await first;
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
  } finally { await page.close(); }
});

test('browser: a draft typed while persistence is pending is not erased by the earlier send', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const sendPromise = page.evaluate(() => {
      window.__backend.delayInsert = true;
      return window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.locator('#messageInput').fill('new draft while sending');
    await page.evaluate(() => window.__backend.releaseInsert());
    await sendPromise;
    const result = await page.evaluate(() => ({
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(result.draft, 'new draft while sending');
    assert.equal(result.uploading, false);
    assert.equal(result.rendered, 1);
  } finally { await page.close(); }
});

test('browser: an account switch during attachment upload cannot persist or unlock the replacement account composer', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'private attachment', attachment: true });
    await page.evaluate(() => {
      window.__backend.delayUpload = true;
      window.__sendPromise = window.__runSend();
    });
    await page.waitForFunction(() => typeof window.__backend.releaseUpload === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageSendGeneration += 1;
      state.uploading = true;
      state.uploadingSendGeneration = state.messageSendGeneration;
      state.user = { id: 'user-2' };
      state.active = { id: 'conversation-2', type: 'direct', members: [] };
      state.conversationOpenVersion += 1;
      window.__backend.sessionUserId = 'user-2';
      window.__backend.releaseUpload();
    });
    await page.evaluate(() => window.__sendPromise);
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      removed: window.__backend.removed,
      userId: window.__state.user.id,
      uploading: window.__state.uploading,
      uploadingOwner: window.__state.uploadingSendGeneration,
      generation: window.__state.messageSendGeneration
    }));
    assert.equal(result.inserts, 0, 'the old send must stop before inserting a message');
    assert.deepEqual(result.removed, [], 'replacement credentials must not delete the prior account object');
    assert.equal(result.userId, 'user-2');
    assert.equal(result.uploading, true, 'the stale send must not release the new account upload lock');
    assert.equal(result.uploadingOwner, result.generation);
  } finally { await page.close(); }
});

test('browser: group send restrictions block a non-admin before any persistence call', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__state.active.type = 'group';
      window.__state.active.members = [{ user_id: 'user-1', role: 'member' }];
      window.__state.groupSettings = { only_admins_can_send: true };
    });
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      notices: window.__backend.notices
    }));
    assert.equal(result.inserts, 0);
    assert.equal(result.draft, 'hello');
    assert.equal(result.uploading, false);
    assert.ok(result.notices.some(message => message.includes('مشرفي المجموعة')));
  } finally { await page.close(); }
});

test('browser: obsolete render tokens are rejected before DOM work begins', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = { active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 9, messages: [], messageIds: new Set(), messageRenderPromises: new Map() };
      window.__renderCalls = 0;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(
        state, async () => { window.__renderCalls += 1; return true; }
      );
      window.__runRenderState = state;
    }, { source: renderSource });
    const result = await page.evaluate(async () => ({
      rendered: await window.__runRender({ id: 'stale-message' }, 'conversation-1', 8),
      calls: window.__renderCalls
    }));
    assert.equal(result.rendered, false);
    assert.equal(result.calls, 0);
  } finally { await page.close(); }
});

test('browser: same-ID render requests serialize and retry using the newest in-memory message', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = window.__renderState = {
        active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 4,
        messages: [], messageIds: new Set(), messageRenderPromises: new Map()
      };
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      window.__renderCalls = [];
      const internal = async message => {
        window.__renderCalls.push(message.version);
        if (window.__renderCalls.length === 1) { await gate; return false; }
        state.messageIds.add(message.id);
        return true;
      };
      window.__releaseRender = release;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(state, internal);
    }, { source: renderSource });
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'old' }];
      window.__firstRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
    });
    await page.waitForFunction(() => window.__renderCalls.length === 1);
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'new' }];
      window.__secondRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
      window.__releaseRender();
    });
    const result = await page.evaluate(async () => ({
      first: await window.__firstRender,
      second: await window.__secondRender,
      calls: window.__renderCalls,
      rendered: window.__renderState.messageIds.has('m1'),
      pending: window.__renderState.messageRenderPromises.size
    }));
    assert.equal(result.first, false);
    assert.equal(result.second, true);
    assert.deepEqual(result.calls, ['old', 'new']);
    assert.equal(result.rendered, true);
    assert.equal(result.pending, 0);
  } finally { await page.close(); }
});



test('browser: cancelled history rollback keeps model and DOM under a newer timeline owner', async () => {
  const page = await newPage();
  try {
    await page.setContent('<!doctype html><html><body><div id="messages"><div class="message" data-message-id="old-1"></div><div class="message" data-message-id="recent-1"></div></div></body></html>');
    const result = await page.evaluate(({ source, timelineStoreSource }) => {
      new Function(timelineStoreSource)();
      const area = document.getElementById('messages');
      const state = {
        active: { id: 'c1' },
        messages: [{ id: 'old-1', conversation_id: 'c1' }, { id: 'recent-1', conversation_id: 'c1' }],
        messageIds: new Set(['old-1', 'recent-1']),
        loadedHistoryIds: new Set(['old-1']),
        messageTimelineRenderOwner: 8,
        messageTimelineCommitVersion: 0
      };
      const messageTimelineStore = window.BizmindMessageTimelineStore.create({ state });
      const rollback = new Function('messageTimelineStore', 'return (' + source + ');')(messageTimelineStore);
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 7,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      const protectedState = {
        model: state.messages.map(message => message.id),
        dom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId),
        ids: [...state.messageIds]
      };
      state.messageTimelineRenderOwner = null;
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 9,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      return {
        protectedState,
        rolledBack: state.messages.map(message => message.id),
        remainingDom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId)
      };
    }, { source: rollbackSource, timelineStoreSource });
    assert.deepEqual(result.protectedState, {
      model: ['old-1', 'recent-1'],
      dom: ['old-1', 'recent-1'],
      ids: ['old-1', 'recent-1']
    });
    assert.deepEqual(result.rolledBack, ['recent-1']);
    assert.deepEqual(result.remainingDom, ['recent-1']);
  } finally { await page.close(); }
});

test('isolated voice recorder completes two consecutive browser record/send cycles', async () => {
  const page = await browser.newPage();
  await page.setContent([
    '<!doctype html><html><body>',
    '<div class="composer">',
    '<button id="voiceRecordBtn" type="button"></button>',
    '<button id="stickerBtn" type="button"></button>',
    '<button id="attachBtn" type="button"></button>',
    '<textarea id="messageInput"></textarea>',
    '<div id="voiceRecordingControls" class="hidden">',
    '<button id="voicePauseBtn" type="button"></button>',
    '<strong id="voiceRecordingTime"></strong>',
    '<span id="voiceRecordingStatus"></span>',
    '<button id="voiceTrashBtn" type="button"></button>',
    '</div>',
    '<button id="sendBtn" type="button"></button>',
    '</div>',
    '<div id="attachmentPreview"></div>',
    '</body></html>'
  ].join(''));
  await page.addScriptTag({ content: voiceModuleSource });
  await page.evaluate(() => {
    window.__voiceEvents = [];
    window.__voiceSent = [];
    window.__voiceTracks = [];
    window.__voiceContext = {
      active: { id: 'conversation-a', type: 'direct', members: [] },
      user: { id: 'user-a' },
      uploading: false,
      attachment: null,
      groupSettings: null
    };
    class FakeMediaRecorder {
      static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
      constructor(_stream, options) {
        this.mimeType = options?.mimeType || 'audio/webm';
        this.state = 'inactive';
      }
      start(timeslice) {
        this.timeslice = timeslice;
        this.state = 'recording';
        window.__voiceEvents.push('start');
      }
      requestData() {
        window.__voiceEvents.push('requestData');
        this.ondataavailable?.({ data: new Blob(['final-chunk'], { type: 'audio/webm' }) });
      }
      stop() {
        this.state = 'inactive';
        window.__voiceEvents.push('stop');
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['stop-chunk'], { type: 'audio/webm' }) });
          this.onstop?.();
        });
      }
      pause() { this.state = 'paused'; }
      resume() { this.state = 'recording'; }
    }
    window.__voiceController = window.BizmindVoiceRecorder.create({
      getContext: () => window.__voiceContext,
      mediaDevices: {
        async getUserMedia() {
          const track = { stopped: false, stop() { this.stopped = true; } };
          window.__voiceTracks.push(track);
          return { getTracks: () => [track] };
        }
      },
      MediaRecorder: FakeMediaRecorder,
      isSecureContext: true,
      setInterval: () => 1,
      clearInterval: () => {},
      toast: message => { window.__voiceToast = message; },
      onRecordingReady: ({ file, duration }) => {
        window.__voiceContext.attachment = file;
        window.__voicePreview = { name: file.name, type: file.type, size: file.size, duration };
      },
      send: async () => {
        const file = window.__voiceContext.attachment;
        window.__voiceSent.push({ name: file?.name, type: file?.type });
        window.__voiceContext.attachment = null;
      },
      elements: {
        composer: document.querySelector('.composer'),
        recordButton: document.getElementById('voiceRecordBtn'),
        controls: document.getElementById('voiceRecordingControls'),
        pauseButton: document.getElementById('voicePauseBtn'),
        trashButton: document.getElementById('voiceTrashBtn'),
        time: document.getElementById('voiceRecordingTime'),
        status: document.getElementById('voiceRecordingStatus'),
        sendButton: document.getElementById('sendBtn')
      }
    });
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(await page.evaluate(() => window.__voiceController.start()), true);
    assert.equal(await page.evaluate(() => window.__voiceController.send()), true);
  }
  const result = await page.evaluate(() => ({
    events: window.__voiceEvents,
    sent: window.__voiceSent,
    preview: window.__voicePreview,
    tracksStopped: window.__voiceTracks.every(track => track.stopped),
    active: window.__voiceController.isActive()
  }));
  assert.deepEqual(result.events, [
    'start','requestData','stop',
    'start','requestData','stop'
  ]);
  assert.equal(result.sent.length, 2);
  assert.ok(result.sent.every(item => item.type === 'audio/webm'));
  assert.equal(result.preview.type, 'audio/webm');
  assert.equal(result.tracksStopped, true);
  assert.equal(result.active, false);
  await page.close();
});

test('browser: a late successful edit completion cannot resurrect a message hard-deleted while the RPC was pending', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'edited body' });
    await page.evaluate(() => {
      const state = window.__state;
      state.messages = [{ id: 'message-1', conversation_id: 'conversation-1', sender_id: 'user-1', content: 'before', edit_revision: 0 }];
      state.messageIds.add('message-1');
      state.messageHardDeletedIds = new Map([['conversation-1', new Set()]]);
      state.editTarget = state.messages[0];
      window.__backend.delayEdit = true;
      window.__editPromise = window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.editCalls.length === 1 && typeof window.__backend.releaseEdit === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageHardDeletedIds.get('conversation-1').add('message-1');
      state.messages = state.messages.filter(message => message.id !== 'message-1');
      state.messageIds.delete('message-1');
      window.__backend.releaseEdit();
    });
    await page.evaluate(() => window.__editPromise);
    const result = await page.evaluate(() => ({
      edits: window.__backend.editCalls.length,
      messages: window.__state.messages.map(message => message.id),
      ids: [...window.__state.messageIds],
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.equal(result.edits, 1);
    assert.deepEqual(result.messages, []);
    assert.deepEqual(result.ids, []);
    assert.equal(result.draft, 'edited body');
    assert.equal(result.uploading, false);
  } finally { await page.close(); }
});
, 'toast', 'supabaseClient', 'authService', 'withAuthTimeout', 'canEditMessage', 'stickerRenderer',
      'uploadAttachment', 'renderComposerContext', 'resizeComposer', 'publishTyping',
      'loadMessages', 'renderMessage', 'renderConversations', 'console', 'crypto', 'voiceRecorder', 'getConversationDraftController', 'attachmentDraft', 'composerSnapshotSource', 'authLifecycleVersion', 'conversationComposerView', 'messageTimelineStore',
      rowEquivalentSource + ';' + composerSnapshotSource + ';' + sendLifecycleSources.join(';') + '; return (' + source + ');'
    )(
      state, $, message => backend.notices.push(message), supabaseClient,
      { getSession: (...args) => supabaseClient.auth.getSession(...args) },
      promise => promise, () => true,
      async file => { backend.uploadCalls += 1; if (backend.delayUpload) await new Promise(resolve => { backend.releaseUpload = resolve; }); return { path: 'conversation-1/user-1/proof.pdf', type: file.type }; },
      () => {}, () => {}, () => {}, async () => true,
      async message => { state.messageIds.add(message.id); return true; },
      () => {}, console, testCrypto, { isActive: () => false }, () => ({ clearConversation: () => true }), attachmentDraft, composerSnapshotSource, 1, { clear: () => { state.replyTarget = null; state.editTarget = null; state.privateReplyPending = null; } }, messageTimelineStore
    );
  }, { source: sendSource, text, attachment, attachmentStateSource, timelineStoreSource, composerSnapshotSource, rowEquivalentSource, sendLifecycleSources });
  return page;
}

test('browser: a successful send persists once, renders, and clears only the sent draft', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      content: window.__backend.insertCalls[0]?.payload.content,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.deepEqual(result, { inserts: 1, content: 'hello', rendered: 1, draft: '', uploading: false });
  } finally { await page.close(); }
});

test('browser: an ambiguous committed insert is verified by the same ID without a duplicate insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__backend.insertMode = 'ambiguous';
      window.__backend.verifyCommitted = true;
      return window.__runSend();
    });
    const result = await page.evaluate(() => ({
      insertCount: window.__backend.insertCalls.length,
      persistedId: window.__backend.insertCalls[0]?.payload.id,
      pendingCount: window.__state.pendingMessageSends.size,
      rendered: window.__state.messageIds.size,
      draft: document.getElementById('messageInput').value
    }));
    assert.equal(result.insertCount, 1);
    assert.ok(result.persistedId);
    assert.equal(result.pendingCount, 0);
    assert.equal(result.rendered, 1);
    assert.equal(result.draft, '');
  } finally { await page.close(); }
});

test('browser: a failed attachment send can retry with the same ID and without uploading twice', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'document attached', attachment: true });
    await page.evaluate(() => { window.__backend.insertMode = 'failed'; return window.__runSend(); });
    const first = await page.evaluate(() => ({
      id: window.__backend.insertCalls[0]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      unlocked: !window.__state.uploading
    }));
    assert.equal(first.uploads, 1);
    assert.equal(first.pending, 1);
    assert.equal(first.draft, 'document attached');
    assert.equal(first.unlocked, true);

    await page.evaluate(() => { window.__backend.insertMode = 'success'; return window.__runSend(); });
    const second = await page.evaluate(() => ({
      id: window.__backend.insertCalls[1]?.payload.id,
      uploads: window.__backend.uploadCalls,
      pending: window.__state.pendingMessageSends.size,
      draft: document.getElementById('messageInput').value,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(second.id, first.id);
    assert.equal(second.uploads, 1);
    assert.equal(second.pending, 0);
    assert.equal(second.draft, '');
    assert.equal(second.rendered, 1);
  } finally { await page.close(); }
});


test('browser: duplicate send invocation while persistence is pending is gated to one insert', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const first = page.evaluate(() => { window.__backend.delayInsert = true; return window.__runSend(); });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.evaluate(() => window.__runSend());
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
    await page.evaluate(() => window.__backend.releaseInsert());
    await first;
    assert.equal(await page.evaluate(() => window.__backend.insertCalls.length), 1);
  } finally { await page.close(); }
});

test('browser: a draft typed while persistence is pending is not erased by the earlier send', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    const sendPromise = page.evaluate(() => {
      window.__backend.delayInsert = true;
      return window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.insertCalls.length === 1 && typeof window.__backend.releaseInsert === 'function');
    await page.locator('#messageInput').fill('new draft while sending');
    await page.evaluate(() => window.__backend.releaseInsert());
    await sendPromise;
    const result = await page.evaluate(() => ({
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      rendered: window.__state.messageIds.size
    }));
    assert.equal(result.draft, 'new draft while sending');
    assert.equal(result.uploading, false);
    assert.equal(result.rendered, 1);
  } finally { await page.close(); }
});

test('browser: an account switch during attachment upload cannot persist or unlock the replacement account composer', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'private attachment', attachment: true });
    await page.evaluate(() => {
      window.__backend.delayUpload = true;
      window.__sendPromise = window.__runSend();
    });
    await page.waitForFunction(() => typeof window.__backend.releaseUpload === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageSendGeneration += 1;
      state.uploading = true;
      state.uploadingSendGeneration = state.messageSendGeneration;
      state.user = { id: 'user-2' };
      state.active = { id: 'conversation-2', type: 'direct', members: [] };
      state.conversationOpenVersion += 1;
      window.__backend.sessionUserId = 'user-2';
      window.__backend.releaseUpload();
    });
    await page.evaluate(() => window.__sendPromise);
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      removed: window.__backend.removed,
      userId: window.__state.user.id,
      uploading: window.__state.uploading,
      uploadingOwner: window.__state.uploadingSendGeneration,
      generation: window.__state.messageSendGeneration
    }));
    assert.equal(result.inserts, 0, 'the old send must stop before inserting a message');
    assert.deepEqual(result.removed, [], 'replacement credentials must not delete the prior account object');
    assert.equal(result.userId, 'user-2');
    assert.equal(result.uploading, true, 'the stale send must not release the new account upload lock');
    assert.equal(result.uploadingOwner, result.generation);
  } finally { await page.close(); }
});

test('browser: group send restrictions block a non-admin before any persistence call', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page);
    await page.evaluate(() => {
      window.__state.active.type = 'group';
      window.__state.active.members = [{ user_id: 'user-1', role: 'member' }];
      window.__state.groupSettings = { only_admins_can_send: true };
    });
    await page.evaluate(() => window.__runSend());
    const result = await page.evaluate(() => ({
      inserts: window.__backend.insertCalls.length,
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading,
      notices: window.__backend.notices
    }));
    assert.equal(result.inserts, 0);
    assert.equal(result.draft, 'hello');
    assert.equal(result.uploading, false);
    assert.ok(result.notices.some(message => message.includes('مشرفي المجموعة')));
  } finally { await page.close(); }
});

test('browser: obsolete render tokens are rejected before DOM work begins', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = { active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 9, messages: [], messageIds: new Set(), messageRenderPromises: new Map() };
      window.__renderCalls = 0;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(
        state, async () => { window.__renderCalls += 1; return true; }
      );
      window.__runRenderState = state;
    }, { source: renderSource });
    const result = await page.evaluate(async () => ({
      rendered: await window.__runRender({ id: 'stale-message' }, 'conversation-1', 8),
      calls: window.__renderCalls
    }));
    assert.equal(result.rendered, false);
    assert.equal(result.calls, 0);
  } finally { await page.close(); }
});

test('browser: same-ID render requests serialize and retry using the newest in-memory message', async () => {
  const page = await newPage();
  try {
    await page.evaluate(({ source }) => {
      const state = window.__renderState = {
        active: { id: 'conversation-1' }, hiddenMessageIdsReady: true, messageLoadVersion: 4,
        messages: [], messageIds: new Set(), messageRenderPromises: new Map()
      };
      let release;
      const gate = new Promise(resolve => { release = resolve; });
      window.__renderCalls = [];
      const internal = async message => {
        window.__renderCalls.push(message.version);
        if (window.__renderCalls.length === 1) { await gate; return false; }
        state.messageIds.add(message.id);
        return true;
      };
      window.__releaseRender = release;
      window.__runRender = new Function('state', 'renderMessageInternal', 'return (' + source + ');')(state, internal);
    }, { source: renderSource });
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'old' }];
      window.__firstRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
    });
    await page.waitForFunction(() => window.__renderCalls.length === 1);
    await page.evaluate(() => {
      window.__renderState.messages = [{ id: 'm1', version: 'new' }];
      window.__secondRender = window.__runRender({ id: 'm1', version: 'old' }, 'conversation-1', 4);
      window.__releaseRender();
    });
    const result = await page.evaluate(async () => ({
      first: await window.__firstRender,
      second: await window.__secondRender,
      calls: window.__renderCalls,
      rendered: window.__renderState.messageIds.has('m1'),
      pending: window.__renderState.messageRenderPromises.size
    }));
    assert.equal(result.first, false);
    assert.equal(result.second, true);
    assert.deepEqual(result.calls, ['old', 'new']);
    assert.equal(result.rendered, true);
    assert.equal(result.pending, 0);
  } finally { await page.close(); }
});



test('browser: cancelled history rollback keeps model and DOM under a newer timeline owner', async () => {
  const page = await newPage();
  try {
    await page.setContent('<!doctype html><html><body><div id="messages"><div class="message" data-message-id="old-1"></div><div class="message" data-message-id="recent-1"></div></div></body></html>');
    const result = await page.evaluate(({ source, timelineStoreSource }) => {
      new Function(timelineStoreSource)();
      const area = document.getElementById('messages');
      const state = {
        active: { id: 'c1' },
        messages: [{ id: 'old-1', conversation_id: 'c1' }, { id: 'recent-1', conversation_id: 'c1' }],
        messageIds: new Set(['old-1', 'recent-1']),
        loadedHistoryIds: new Set(['old-1']),
        messageTimelineRenderOwner: 8,
        messageTimelineCommitVersion: 0
      };
      const messageTimelineStore = window.BizmindMessageTimelineStore.create({ state });
      const rollback = new Function('messageTimelineStore', 'return (' + source + ');')(messageTimelineStore);
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 7,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      const protectedState = {
        model: state.messages.map(message => message.id),
        dom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId),
        ids: [...state.messageIds]
      };
      state.messageTimelineRenderOwner = null;
      rollback(state, 'c1', new Set(['old-1']), new Set(['old-1']), area, 9,
        new Set(), new Map([['old-1', state.messages[0]]]), new Set());
      return {
        protectedState,
        rolledBack: state.messages.map(message => message.id),
        remainingDom: [...area.querySelectorAll('.message')].map(node => node.dataset.messageId)
      };
    }, { source: rollbackSource, timelineStoreSource });
    assert.deepEqual(result.protectedState, {
      model: ['old-1', 'recent-1'],
      dom: ['old-1', 'recent-1'],
      ids: ['old-1', 'recent-1']
    });
    assert.deepEqual(result.rolledBack, ['recent-1']);
    assert.deepEqual(result.remainingDom, ['recent-1']);
  } finally { await page.close(); }
});

test('isolated voice recorder completes two consecutive browser record/send cycles', async () => {
  const page = await browser.newPage();
  await page.setContent([
    '<!doctype html><html><body>',
    '<div class="composer">',
    '<button id="voiceRecordBtn" type="button"></button>',
    '<button id="stickerBtn" type="button"></button>',
    '<button id="attachBtn" type="button"></button>',
    '<textarea id="messageInput"></textarea>',
    '<div id="voiceRecordingControls" class="hidden">',
    '<button id="voicePauseBtn" type="button"></button>',
    '<strong id="voiceRecordingTime"></strong>',
    '<span id="voiceRecordingStatus"></span>',
    '<button id="voiceTrashBtn" type="button"></button>',
    '</div>',
    '<button id="sendBtn" type="button"></button>',
    '</div>',
    '<div id="attachmentPreview"></div>',
    '</body></html>'
  ].join(''));
  await page.addScriptTag({ content: voiceModuleSource });
  await page.evaluate(() => {
    window.__voiceEvents = [];
    window.__voiceSent = [];
    window.__voiceTracks = [];
    window.__voiceContext = {
      active: { id: 'conversation-a', type: 'direct', members: [] },
      user: { id: 'user-a' },
      uploading: false,
      attachment: null,
      groupSettings: null
    };
    class FakeMediaRecorder {
      static isTypeSupported(type) { return type === 'audio/webm;codecs=opus'; }
      constructor(_stream, options) {
        this.mimeType = options?.mimeType || 'audio/webm';
        this.state = 'inactive';
      }
      start(timeslice) {
        this.timeslice = timeslice;
        this.state = 'recording';
        window.__voiceEvents.push('start');
      }
      requestData() {
        window.__voiceEvents.push('requestData');
        this.ondataavailable?.({ data: new Blob(['final-chunk'], { type: 'audio/webm' }) });
      }
      stop() {
        this.state = 'inactive';
        window.__voiceEvents.push('stop');
        queueMicrotask(() => {
          this.ondataavailable?.({ data: new Blob(['stop-chunk'], { type: 'audio/webm' }) });
          this.onstop?.();
        });
      }
      pause() { this.state = 'paused'; }
      resume() { this.state = 'recording'; }
    }
    window.__voiceController = window.BizmindVoiceRecorder.create({
      getContext: () => window.__voiceContext,
      mediaDevices: {
        async getUserMedia() {
          const track = { stopped: false, stop() { this.stopped = true; } };
          window.__voiceTracks.push(track);
          return { getTracks: () => [track] };
        }
      },
      MediaRecorder: FakeMediaRecorder,
      isSecureContext: true,
      setInterval: () => 1,
      clearInterval: () => {},
      toast: message => { window.__voiceToast = message; },
      onRecordingReady: ({ file, duration }) => {
        window.__voiceContext.attachment = file;
        window.__voicePreview = { name: file.name, type: file.type, size: file.size, duration };
      },
      send: async () => {
        const file = window.__voiceContext.attachment;
        window.__voiceSent.push({ name: file?.name, type: file?.type });
        window.__voiceContext.attachment = null;
      },
      elements: {
        composer: document.querySelector('.composer'),
        recordButton: document.getElementById('voiceRecordBtn'),
        controls: document.getElementById('voiceRecordingControls'),
        pauseButton: document.getElementById('voicePauseBtn'),
        trashButton: document.getElementById('voiceTrashBtn'),
        time: document.getElementById('voiceRecordingTime'),
        status: document.getElementById('voiceRecordingStatus'),
        sendButton: document.getElementById('sendBtn')
      }
    });
  });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal(await page.evaluate(() => window.__voiceController.start()), true);
    assert.equal(await page.evaluate(() => window.__voiceController.send()), true);
  }
  const result = await page.evaluate(() => ({
    events: window.__voiceEvents,
    sent: window.__voiceSent,
    preview: window.__voicePreview,
    tracksStopped: window.__voiceTracks.every(track => track.stopped),
    active: window.__voiceController.isActive()
  }));
  assert.deepEqual(result.events, [
    'start','requestData','stop',
    'start','requestData','stop'
  ]);
  assert.equal(result.sent.length, 2);
  assert.ok(result.sent.every(item => item.type === 'audio/webm'));
  assert.equal(result.preview.type, 'audio/webm');
  assert.equal(result.tracksStopped, true);
  assert.equal(result.active, false);
  await page.close();
});

test('browser: a late successful edit completion cannot resurrect a message hard-deleted while the RPC was pending', async () => {
  const page = await newPage();
  try {
    await installSendHarness(page, { text: 'edited body' });
    await page.evaluate(() => {
      const state = window.__state;
      state.messages = [{ id: 'message-1', conversation_id: 'conversation-1', sender_id: 'user-1', content: 'before', edit_revision: 0 }];
      state.messageIds.add('message-1');
      state.messageHardDeletedIds = new Map([['conversation-1', new Set()]]);
      state.editTarget = state.messages[0];
      window.__backend.delayEdit = true;
      window.__editPromise = window.__runSend();
    });
    await page.waitForFunction(() => window.__backend.editCalls.length === 1 && typeof window.__backend.releaseEdit === 'function');
    await page.evaluate(() => {
      const state = window.__state;
      state.messageHardDeletedIds.get('conversation-1').add('message-1');
      state.messages = state.messages.filter(message => message.id !== 'message-1');
      state.messageIds.delete('message-1');
      window.__backend.releaseEdit();
    });
    await page.evaluate(() => window.__editPromise);
    const result = await page.evaluate(() => ({
      edits: window.__backend.editCalls.length,
      messages: window.__state.messages.map(message => message.id),
      ids: [...window.__state.messageIds],
      draft: document.getElementById('messageInput').value,
      uploading: window.__state.uploading
    }));
    assert.equal(result.edits, 1);
    assert.deepEqual(result.messages, []);
    assert.deepEqual(result.ids, []);
    assert.equal(result.draft, 'edited body');
    assert.equal(result.uploading, false);
  } finally { await page.close(); }
});
