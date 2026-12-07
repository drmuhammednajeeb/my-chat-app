import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function runConcurrencyRecoveryChaosE2E({ page, apiCall, accessToken, senderId, conversationId, reopenChat }) {
  const batchId = randomUUID();
  const messages = Array.from({ length: 40 }, (_, index) => ({
    id: randomUUID(),
    conversation_id: conversationId,
    sender_id: senderId,
    content: 'CHAOS-P3-' + batchId + '-' + String(index).padStart(2, '0')
  }));

  console.log('BROWSER_E2E_STEP=deliver 40 concurrent synthetic messages into one active conversation');
  const startedAt = Date.now();
  const responses = await Promise.all(messages.map(message => apiCall('/rest/v1/chat_messages', {
    method: 'POST',
    token: accessToken,
    body: message
  })));
  assert.equal(responses.length, 40, 'Every concurrent insert request must resolve.');
  const elapsedMs = Date.now() - startedAt;

  await page.waitForFunction(
    prefix => {
      const rendered = Array.from(document.querySelectorAll('#messages .message'));
      return rendered.filter(node => node.innerText.includes(prefix)).length === 40;
    },
    'CHAOS-P3-' + batchId,
    { timeout: 45000 }
  );

  const renderedBeforeReload = await page.evaluate(prefix => {
    const nodes = Array.from(document.querySelectorAll('#messages .message'))
      .filter(node => node.innerText.includes(prefix));
    return {
      count: nodes.length,
      unique: new Set(nodes.map(node => node.dataset.messageId).filter(Boolean)).size,
      messageIds: nodes.map(node => node.dataset.messageId).filter(Boolean)
    };
  }, 'CHAOS-P3-' + batchId);
  assert.equal(renderedBeforeReload.count, 40, 'The active timeline must render all 40 concurrent messages.');
  assert.equal(renderedBeforeReload.unique, 40, 'Concurrent delivery must not duplicate message DOM nodes.');
  assert.equal(new Set(renderedBeforeReload.messageIds).size, 40, 'Every rendered stress message must have a distinct ID.');

  const persisted = await page.evaluate(async prefix => {
    const client = eval('supabaseClient');
    const { data, error } = await client.from('chat_messages')
      .select('id,content')
      .like('content', prefix + '%');
    if (error) throw new Error('Could not verify concurrent message persistence: ' + error.message);
    return data || [];
  }, 'CHAOS-P3-' + batchId);
  assert.equal(persisted.length, 40, 'The database must contain exactly 40 stress messages.');
  assert.equal(new Set(persisted.map(row => row.id)).size, 40, 'Persisted stress rows must be unique.');

  console.log('BROWSER_E2E_STEP=reload browser session and verify concurrent history recovery');
  await reopenChat();
  await page.waitForFunction(
    prefix => Array.from(document.querySelectorAll('#messages .message'))
      .filter(node => node.innerText.includes(prefix)).length === 40,
    'CHAOS-P3-' + batchId,
    { timeout: 30000 }
  );
  const afterReload = await page.evaluate(prefix => {
    const nodes = Array.from(document.querySelectorAll('#messages .message'))
      .filter(node => node.innerText.includes(prefix));
    return {
      count: nodes.length,
      ids: nodes.map(node => node.dataset.messageId).filter(Boolean)
    };
  }, 'CHAOS-P3-' + batchId);
  assert.equal(afterReload.count, 40, 'Reloaded history must restore all stress messages exactly once.');
  assert.equal(new Set(afterReload.ids).size, 40, 'Reloaded history must contain no duplicate DOM message IDs.');

  const timelineMetrics = await page.evaluate(() => ({
    renderedMessageNodes: document.querySelectorAll('#messages .message').length,
    trackedMessageIds: eval('state.messageIds?.size') ?? null,
    activeConversation: eval('state.active?.id') || null
  }));
  assert.equal(timelineMetrics.activeConversation, conversationId, 'Reload recovery must remain scoped to the same conversation.');
  assert.ok(timelineMetrics.renderedMessageNodes <= 100, 'The rendered timeline must remain bounded for the tested page window.');
  console.log('MESSAGE_CONCURRENCY_40_UNIQUE=PASSED');
  console.log('MESSAGE_CONCURRENCY_PERSISTENCE=PASSED');
  console.log('MESSAGE_CONCURRENCY_RELOAD_RECOVERY=PASSED');
  console.log('MESSAGE_TIMELINE_BOUNDED_DOM=PASSED');
  console.log('MESSAGE_CONCURRENCY_ELAPSED_MS=' + elapsedMs);
  console.log('MESSAGE_CONCURRENCY_TIMELINE_METRICS=' + JSON.stringify(timelineMetrics));
  return { count: 40, elapsedMs, timelineMetrics, prefix: 'CHAOS-P3-' + batchId };
}
