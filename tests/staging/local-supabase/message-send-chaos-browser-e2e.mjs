import assert from 'node:assert/strict';

const waitForIdle = page => page.waitForFunction(
  () => typeof state !== 'undefined' && state.uploading === false,
  null,
  { timeout: 20000 }
);

async function countByContent(page, conversationId, content) {
  return page.evaluate(async ({ conversationId, content }) => {
    const client = eval('supabaseClient');
    const { data, error } = await client.from('chat_messages')
      .select('id,attachment_path,attachment_type')
      .eq('conversation_id', conversationId)
      .eq('content', content);
    if (error) throw new Error('Could not verify chaos message rows: ' + error.message);
    return data || [];
  }, { conversationId, content });
}

export async function runMessageSendChaosE2E({ page, conversationId }) {
  const results = [];

  // A rejected POST before commit must retain the draft and its original id.
  const retryText = 'CHAOS-P2-RETRY-' + crypto.randomUUID();
  let rejectedPosts = 0;
  const rejectBeforeCommit = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    rejectedPosts += 1;
    if (rejectedPosts === 1) {
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ code: 'CHAOS_NETWORK_DROP', message: 'Injected pre-commit network failure' })
      });
    }
    return route.continue();
  };
  await page.route('**/rest/v1/chat_messages**', rejectBeforeCommit);
  await page.locator('#messageInput').fill(retryText);
  await page.locator('#sendBtn').click();
  await waitForIdle(page);
  const firstAttempt = await page.evaluate(({ conversationId }) => {
    const input = document.getElementById('messageInput');
    const pending = eval('state.pendingMessageSends');
    const userId = eval('state.user.id');
    const item = pending?.get(conversationId + ':' + userId);
    return { draft: input?.value, pendingId: item?.id || null };
  }, { conversationId });
  assert.equal(firstAttempt.draft, retryText, 'A failed send must retain the exact draft.');
  assert.ok(firstAttempt.pendingId, 'A failed send must retain its stable idempotency key.');
  assert.deepEqual(await countByContent(page, conversationId, retryText), [], 'A pre-commit failure must not create a row.');
  await page.locator('#sendBtn').click();
  await page.locator('#messages .message').filter({ hasText: retryText }).waitFor({ state: 'visible', timeout: 20000 });
  await page.unroute('**/rest/v1/chat_messages**', rejectBeforeCommit);
  const retryRows = await countByContent(page, conversationId, retryText);
  assert.equal(rejectedPosts, 2, 'Retry must issue exactly one additional insert request.');
  assert.equal(retryRows.length, 1, 'Retry must persist exactly one message.');
  assert.equal(retryRows[0].id, firstAttempt.pendingId, 'Retry must reuse the original message id.');
  results.push('MESSAGE_SEND_PRECOMMIT_FAILURE_RETRY=PASSED');

  // The server commits, but the client sees a 503. Read-after-write must confirm
  // the existing row instead of retrying with a new id or duplicating the message.
  const uncertainText = 'CHAOS-P2-UNCERTAIN-' + crypto.randomUUID();
  let committedThenMasked = 0;
  const maskCommittedResponse = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    committedThenMasked += 1;
    const committed = await route.fetch();
    assert.ok(committed.ok(), 'The injected ambiguous-commit fixture must commit successfully upstream.');
    return route.fulfill({
      status: 503,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'CHAOS_RESPONSE_LOST', message: 'Injected response loss after database commit' })
    });
  };
  await page.route('**/rest/v1/chat_messages**', maskCommittedResponse);
  await page.locator('#messageInput').fill(uncertainText);
  await page.locator('#sendBtn').click();
  await page.locator('#messages .message').filter({ hasText: uncertainText }).waitFor({ state: 'visible', timeout: 20000 });
  await page.unroute('**/rest/v1/chat_messages**', maskCommittedResponse);
  const uncertainRows = await countByContent(page, conversationId, uncertainText);
  assert.equal(committedThenMasked, 1, 'Ambiguous commit must issue only one INSERT.');
  assert.equal(uncertainRows.length, 1, 'Read-after-write verification must resolve the committed message exactly once.');
  const uncertainDraft = await page.locator('#messageInput').inputValue();
  assert.equal(uncertainDraft, '', 'A server-confirmed message must clear the exact submitted draft.');
  results.push('MESSAGE_SEND_AMBIGUOUS_COMMIT_NO_DUPLICATE=PASSED');

  // A failed attachment upload must not create a message row or discard the
  // selected file; retry uploads the file and commits one linked message.
  const attachmentText = 'CHAOS-P2-UPLOAD-' + crypto.randomUUID();
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ0QAAAAASUVORK5CYII=', 'base64');
  let uploadAttempts = 0;
  const rejectFirstUpload = async route => {
    if (route.request().method() !== 'POST') return route.continue();
    uploadAttempts += 1;
    if (uploadAttempts === 1) {
      return route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: '503', error: 'Injected storage outage' })
      });
    }
    return route.continue();
  };
  await page.route('**/storage/v1/object/chat-media/**', rejectFirstUpload);
  await page.locator('#messageInput').fill(attachmentText);
  await page.locator('#fileInput').setInputFiles({
    name: 'chaos-p2-pixel.png',
    mimeType: 'image/png',
    buffer: png
  });
  await page.locator('#sendBtn').click();
  await waitForIdle(page);
  const uploadFailureState = await page.evaluate(() => ({
    draft: document.getElementById('messageInput')?.value,
    attachmentRetained: !!eval('state.attachment'),
    attachmentSize: eval('state.attachment?.size') || 0
  }));
  assert.equal(uploadFailureState.draft, attachmentText, 'Upload failure must retain the message text.');
  assert.equal(uploadFailureState.attachmentRetained, true, 'Upload failure must retain the selected attachment.');
  assert.equal(uploadFailureState.attachmentSize, png.length, 'Retained attachment must be the original file.');
  assert.deepEqual(await countByContent(page, conversationId, attachmentText), [], 'A failed upload must not create a dangling message row.');
  await page.locator('#sendBtn').click();
  await page.locator('#messages .message').filter({ hasText: attachmentText }).waitFor({ state: 'visible', timeout: 20000 });
  await page.unroute('**/storage/v1/object/chat-media/**', rejectFirstUpload);
  const attachmentRows = await countByContent(page, conversationId, attachmentText);
  assert.equal(uploadAttempts, 2, 'Attachment retry must perform one failed and one successful upload.');
  assert.equal(attachmentRows.length, 1, 'Attachment retry must persist exactly one message.');
  assert.ok(attachmentRows[0].attachment_path, 'Successful retry must link the uploaded object.');
  assert.equal(attachmentRows[0].attachment_type, 'image/png');
  results.push('MESSAGE_ATTACHMENT_UPLOAD_FAILURE_RETRY=PASSED');

  console.log('MESSAGE_SEND_CHAOS_RESULTS=' + JSON.stringify(results));
  return results;
}
