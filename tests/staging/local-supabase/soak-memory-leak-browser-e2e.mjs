import assert from 'node:assert/strict';

const METRIC = 'JSHeapUsedSize';

async function readHeapUsedBytes(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const value = metrics.find(metric => metric.name === METRIC)?.value;
  assert.equal(typeof value, 'number', 'Chromium must expose JSHeapUsedSize for memory soak measurements.');
  return Math.round(value);
}

export async function runSoakMemoryLeakBrowserE2E({
  page,
  apiCall,
  accessToken,
  senderId,
  conversationId,
  batches = 10,
  messagesPerBatch = 100
}) {
  assert.ok(page, 'A live authenticated browser page is required.');
  assert.ok(accessToken, 'A synthetic local access token is required.');
  assert.ok(senderId, 'A synthetic sender identity is required.');
  assert.ok(conversationId, 'A local conversation is required.');
  assert.equal(Number.isInteger(batches) && batches > 0, true);
  assert.equal(Number.isInteger(messagesPerBatch) && messagesPerBatch > 0, true);

  await page.waitForFunction(
    () => eval('state.realtimeStatus') === 'SUBSCRIBED'
      && eval('state.active?.id') !== null,
    null,
    { timeout: 30000 }
  );

  const baseline = await page.evaluate(() => {
    const client = eval('supabaseClient');
    return {
      activeConversation: eval('state.active?.id'),
      appChannel: eval('state.channel'),
      appTopic: eval('state.channel')?.topic || null,
      topics: client.getChannels().map(channel => channel.topic).sort(),
      subscriptionCount: client.getChannels().length
    };
  });
  assert.equal(baseline.activeConversation, conversationId, 'Soak must run in the intended synthetic conversation.');
  assert.ok(baseline.appChannel, 'The application Realtime channel must exist before the soak.');
  assert.ok(baseline.subscriptionCount > 0, 'At least one Realtime channel must exist before the soak.');

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.evaluate(() => window.gc?.());
  const heapStart = await readHeapUsedBytes(cdp);
  const heapSamples = [{ batch: 0, usedBytes: heapStart }];
  const prefix = 'PHASE6_SOAK_' + Date.now() + '_' + Math.random().toString(36).slice(2, 9) + '_';
  const total = batches * messagesPerBatch;
  const insertedContents = [];

  for (let batch = 0; batch < batches; batch += 1) {
    const rows = Array.from({ length: messagesPerBatch }, (_, offset) => {
      const sequence = batch * messagesPerBatch + offset + 1;
      const content = prefix + String(sequence).padStart(4, '0');
      insertedContents.push(content);
      return { conversation_id: conversationId, sender_id: senderId, content };
    });

    await apiCall('/rest/v1/chat_messages', {
      method: 'POST',
      token: accessToken,
      body: rows
    });

    const expected = (batch + 1) * messagesPerBatch;
    await page.waitForFunction(
      ({ prefix: expectedPrefix, expectedCount }) => Array.from(document.querySelectorAll('#messages .message'))
        .filter(node => node.innerText.includes(expectedPrefix)).length === expectedCount,
      { prefix, expectedCount: expected },
      { timeout: 90000 }
    );

    const checkpoint = await page.evaluate(() => {
      const client = eval('supabaseClient');
      const nodes = Array.from(document.querySelectorAll('#messages .message'));
      const soakNodes = nodes.filter(node => node.innerText.includes(window.__BIZMIND_PHASE6_SOAK_PREFIX__ || '__unset__'));
      return {
        realtimeStatus: eval('state.realtimeStatus'),
        activeConversation: eval('state.active?.id'),
        appChannelStable: eval('state.channel') === window.__BIZMIND_PHASE6_SOAK_APP_CHANNEL__,
        topics: client.getChannels().map(channel => channel.topic).sort(),
        subscriptionCount: client.getChannels().length,
        messageIds: soakNodes.map(node => node.dataset.messageId).filter(Boolean)
      };
    }).catch(() => null);

    // Capture the app's live channel identity without retaining the page's message nodes.
    if (batch === 0) {
      await page.evaluate(({ expectedPrefix, channel }) => {
        window.__BIZMIND_PHASE6_SOAK_PREFIX__ = expectedPrefix;
        window.__BIZMIND_PHASE6_SOAK_APP_CHANNEL__ = channel;
      }, { expectedPrefix: prefix, channel: undefined }).catch(() => {});
    }

    const live = await page.evaluate(() => {
      const client = eval('supabaseClient');
      return {
        realtimeStatus: eval('state.realtimeStatus'),
        activeConversation: eval('state.active?.id'),
        appTopic: eval('state.channel')?.topic || null,
        topics: client.getChannels().map(channel => channel.topic).sort(),
        subscriptionCount: client.getChannels().length,
        appChannelStable: eval('state.channel') === window.__BIZMIND_PHASE6_SOAK_BASE_CHANNEL__
      };
    });

    if (batch === 0) {
      await page.evaluate(() => { window.__BIZMIND_PHASE6_SOAK_BASE_CHANNEL__ = eval('state.channel'); });
    }

    assert.equal(live.realtimeStatus, 'SUBSCRIBED', 'Realtime must remain subscribed throughout the soak.');
    assert.equal(live.activeConversation, conversationId, 'The active conversation must not drift during the soak.');
    assert.equal(live.appTopic, baseline.appTopic, 'The application channel topic must remain stable.');
    assert.equal(live.subscriptionCount, baseline.subscriptionCount, 'Realtime subscription count must not grow during message load.');
    assert.deepEqual(live.topics, baseline.topics, 'No duplicate or leaked Realtime channel topics may appear.');
    if (batch > 0) assert.equal(live.appChannelStable, true, 'The application Realtime channel object must remain stable.');

    await page.evaluate(() => window.gc?.());
    heapSamples.push({ batch: batch + 1, usedBytes: await readHeapUsedBytes(cdp) });
    console.log('PHASE6_SOAK_BATCH=' + (batch + 1) + '/' + batches + ':PASSED');
  }

  const finalState = await page.evaluate(expectedPrefix => {
    const nodes = Array.from(document.querySelectorAll('#messages .message'))
      .filter(node => node.innerText.includes(expectedPrefix));
    const client = eval('supabaseClient');
    return {
      count: nodes.length,
      ids: nodes.map(node => node.dataset.messageId).filter(Boolean),
      realtimeStatus: eval('state.realtimeStatus'),
      activeConversation: eval('state.active?.id'),
      subscriptionCount: client.getChannels().length,
      topics: client.getChannels().map(channel => channel.topic).sort()
    };
  }, prefix);

  assert.equal(finalState.count, total, 'Every soak message must remain rendered exactly once.');
  assert.equal(finalState.ids.length, total, 'Every rendered soak message must expose a persisted ID.');
  assert.equal(new Set(finalState.ids).size, total, 'Soak message DOM IDs must be unique.');
  assert.equal(finalState.realtimeStatus, 'SUBSCRIBED');
  assert.equal(finalState.activeConversation, conversationId);
  assert.equal(finalState.subscriptionCount, baseline.subscriptionCount);
  assert.deepEqual(finalState.topics, baseline.topics);

  const heapEnd = heapSamples.at(-1).usedBytes;
  const heapGrowthBytes = heapEnd - heapStart;
  const maxHeapGrowthBytes = 192 * 1024 * 1024;
  assert.ok(heapGrowthBytes <= maxHeapGrowthBytes,
    'Post-GC JavaScript heap growth exceeded the 192 MiB soak budget: ' + heapGrowthBytes);

  await cdp.detach();
  console.log('SOAK_MESSAGE_VOLUME=' + total + ':PASSED');
  console.log('SOAK_MESSAGE_DOM_ID_UNIQUENESS=PASSED');
  console.log('SOAK_REALTIME_SUBSCRIPTION_STABILITY=PASSED');
  console.log('SOAK_POST_GC_HEAP_GROWTH_BYTES=' + heapGrowthBytes);
  console.log('SOAK_POST_GC_HEAP_BUDGET_BYTES=' + maxHeapGrowthBytes);
  console.log('SOAK_MEMORY_LEAK_RESULT=PASSED');

  return { total, heapStart, heapEnd, heapGrowthBytes, heapSamples, subscriptionCount: finalState.subscriptionCount };
}
