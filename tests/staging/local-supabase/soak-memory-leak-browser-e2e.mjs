import assert from 'node:assert/strict';

const HEAP_METRIC = 'JSHeapUsedSize';

async function readHeapUsedBytes(cdp) {
  const { metrics } = await cdp.send('Performance.getMetrics');
  const value = metrics.find(metric => metric.name === HEAP_METRIC)?.value;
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
  assert.ok(Number.isInteger(batches) && batches > 0);
  assert.ok(Number.isInteger(messagesPerBatch) && messagesPerBatch > 0);

  await page.waitForFunction(
    () => eval('state.realtimeStatus') === 'SUBSCRIBED'
      && eval('state.active?.id') !== null,
    null,
    { timeout: 30000 }
  );

  const baseline = await page.evaluate(() => {
    const client = eval('supabaseClient');
    const channel = eval('state.channel');
    return {
      activeConversation: eval('state.active?.id'),
      baselineDomMessageCount: document.querySelectorAll('#messages .message').length,
      appTopic: channel?.topic || null,
      topics: client.getChannels().map(item => item.topic).sort(),
      subscriptionCount: client.getChannels().length
    };
  });
  assert.equal(baseline.activeConversation, conversationId, 'Soak must run in the intended synthetic conversation.');
  assert.ok(baseline.appTopic, 'The application Realtime channel must exist before the soak.');
  assert.ok(baseline.subscriptionCount > 0, 'At least one Realtime channel must exist before the soak.');

  const prefix = 'PHASE6SOAK-' + Date.now() + '_' + Math.random().toString(36).slice(2, 9) + '_';
  await page.evaluate(expectedPrefix => {
    window.__BIZMIND_PHASE6_SOAK_PREFIX__ = expectedPrefix;
    window.__BIZMIND_PHASE6_SOAK_BASE_CHANNEL__ = eval('state.channel');
  }, prefix);

  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Performance.enable');
    assert.equal(await page.evaluate(() => typeof window.gc), 'function', 'Chromium must expose forced GC for comparable post-GC heap samples.');
    await page.evaluate(() => window.gc());
    const heapStart = await readHeapUsedBytes(cdp);
    const heapSamples = [{ batch: 0, usedBytes: heapStart }];
    const total = batches * messagesPerBatch;

    for (let batch = 0; batch < batches; batch += 1) {
      const rows = Array.from({ length: messagesPerBatch }, (_, offset) => {
        const sequence = batch * messagesPerBatch + offset + 1;
        return {
          conversation_id: conversationId,
          sender_id: senderId,
          content: prefix + String(sequence).padStart(4, '0')
        };
      });

      await apiCall('/rest/v1/chat_messages', {
        method: 'POST',
        token: accessToken,
        body: rows
      });

      const latestContent = rows.at(-1).content;
      await page.waitForFunction(
        expected => Array.from(document.querySelectorAll('#messages .message'))
          .filter(node => node.innerText.includes(expected)).length === 1,
        latestContent,
        { timeout: 90000 }
      );

      const live = await page.evaluate(() => {
        const client = eval('supabaseClient');
        return {
          realtimeStatus: eval('state.realtimeStatus'),
          activeConversation: eval('state.active?.id'),
          appTopic: eval('state.channel')?.topic || null,
          appChannelStable: eval('state.channel') === window.__BIZMIND_PHASE6_SOAK_BASE_CHANNEL__,
          topics: client.getChannels().map(item => item.topic).sort(),
          subscriptionCount: client.getChannels().length
        };
      });

      assert.equal(live.realtimeStatus, 'SUBSCRIBED', 'Realtime must remain subscribed throughout the soak.');
      assert.equal(live.activeConversation, conversationId, 'The active conversation must not drift during the soak.');
      assert.equal(live.appTopic, baseline.appTopic, 'The application channel topic must remain stable.');
      assert.equal(live.appChannelStable, true, 'The application Realtime channel object must remain stable.');
      assert.equal(live.subscriptionCount, baseline.subscriptionCount, 'Realtime subscription count must not grow during message load.');
      assert.deepEqual(live.topics, baseline.topics, 'No duplicate or leaked Realtime channel topics may appear.');

      await page.evaluate(() => window.gc?.());
      heapSamples.push({ batch: batch + 1, usedBytes: await readHeapUsedBytes(cdp) });
      console.log('PHASE6_SOAK_BATCH=' + (batch + 1) + '/' + batches + ':PASSED');
    }

    const finalState = await page.evaluate(expectedPrefix => {
      const nodes = Array.from(document.querySelectorAll('#messages .message'));
      const soakNodes = nodes.filter(node => node.innerText.includes(expectedPrefix));
      const client = eval('supabaseClient');
      return {
        renderedCount: soakNodes.length,
        renderedIds: soakNodes.map(node => node.dataset.messageId).filter(Boolean),
        totalDomMessages: nodes.length,
        realtimeStatus: eval('state.realtimeStatus'),
        activeConversation: eval('state.active?.id'),
        subscriptionCount: client.getChannels().length,
        topics: client.getChannels().map(item => item.topic).sort()
      };
    }, prefix);

    const query = new URLSearchParams({
      select: 'id,content',
      conversation_id: 'eq.' + conversationId,
      content: 'like.' + prefix + '%'
    });
    const persistedRows = await apiCall('/rest/v1/chat_messages?' + query.toString(), { token: accessToken });
    assert.equal(persistedRows.length, total, 'All soak messages must be persisted in disposable local Supabase.');
    assert.equal(new Set(persistedRows.map(row => row.id)).size, total, 'Persisted soak message IDs must be unique.');
    assert.equal(new Set(persistedRows.map(row => row.content)).size, total, 'Persisted soak message content must be unique.');
    console.log('SOAK_FINAL_RENDER_METRICS=' + JSON.stringify({ baselineDomMessageCount: baseline.baselineDomMessageCount, renderedSoakMessages: finalState.renderedCount, totalDomMessages: finalState.totalDomMessages }));
    assert.equal(finalState.renderedCount, total, 'The active timeline must render every soak message exactly once.');
    assert.equal(finalState.totalDomMessages, baseline.baselineDomMessageCount + total,
      'The DOM must grow only by the 1,000 inserted soak messages, with no duplicate message nodes.');
    assert.equal(new Set(finalState.renderedIds).size, finalState.renderedIds.length, 'Rendered soak message DOM IDs must be unique.');
    assert.equal(finalState.realtimeStatus, 'SUBSCRIBED');
    assert.equal(finalState.activeConversation, conversationId);
    assert.equal(finalState.subscriptionCount, baseline.subscriptionCount);
    assert.deepEqual(finalState.topics, baseline.topics);

    const heapEnd = heapSamples.at(-1).usedBytes;
    const heapGrowthBytes = heapEnd - heapStart;
    const maxHeapGrowthBytes = 192 * 1024 * 1024;
    assert.ok(heapGrowthBytes <= maxHeapGrowthBytes,
      'Post-GC JavaScript heap growth exceeded the 192 MiB soak budget: ' + heapGrowthBytes);

    console.log('SOAK_MESSAGE_VOLUME=' + total + ':PASSED');
    console.log('SOAK_MESSAGE_DOM_ID_UNIQUENESS=PASSED');
    console.log('SOAK_REALTIME_SUBSCRIPTION_STABILITY=PASSED');
    console.log('SOAK_POST_GC_HEAP_GROWTH_BYTES=' + heapGrowthBytes);
    console.log('SOAK_POST_GC_HEAP_BUDGET_BYTES=' + maxHeapGrowthBytes);
    console.log('SOAK_MEMORY_LEAK_RESULT=PASSED');
    return { total, heapStart, heapEnd, heapGrowthBytes, heapSamples, subscriptionCount: finalState.subscriptionCount };
  } finally {
    await cdp.detach();
  }
}
