import assert from 'node:assert/strict';

export async function runRealtimeNetworkPartitionChaosE2E({
  page,
  apiCall,
  accessToken,
  senderId,
  conversationId
}) {
  assert.ok(page, 'A live authenticated browser page is required.');
  assert.ok(accessToken, 'A synthetic local access token is required.');
  assert.ok(senderId, 'A synthetic sender identity is required.');
  assert.ok(conversationId, 'A local conversation is required.');

  await page.waitForFunction(
    () => eval('state.realtimeStatus') === 'SUBSCRIBED'
      && window.__BIZMIND_E2E_REALTIME_OBSERVER__?.status === 'SUBSCRIBED'
      && window.__BIZMIND_E2E_FILTERED_OBSERVER__?.status === 'SUBSCRIBED',
    null,
    { timeout: 30000 }
  );

  const baseline = await page.evaluate(() => {
    const client = eval('supabaseClient');
    const observer = window.__BIZMIND_E2E_REALTIME_OBSERVER__;
    let event = observer.event;
    window.__BIZMIND_PHASE5_EVENT_COUNTER__ = { count: 0 };
    Object.defineProperty(observer, 'event', {
      configurable: true,
      get: () => event,
      set: value => {
        event = value;
        window.__BIZMIND_PHASE5_EVENT_COUNTER__.count += 1;
      }
    });
    window.__BIZMIND_PHASE5_APP_CHANNEL__ = eval('state.channel');
    window.__BIZMIND_PHASE5_UNFILTERED_CHANNEL__ = window.__BIZMIND_E2E_REALTIME_CHANNEL__;
    window.__BIZMIND_PHASE5_FILTERED_CHANNEL__ = window.__BIZMIND_E2E_FILTERED_CHANNEL__;
    return {
      topics: client.getChannels().map(channel => channel.topic).sort(),
      appTopic: eval('state.channel')?.topic || null,
      observerTopic: window.__BIZMIND_E2E_REALTIME_CHANNEL__?.topic || null,
      filteredTopic: window.__BIZMIND_E2E_FILTERED_CHANNEL__?.topic || null
    };
  });
  assert.ok(baseline.appTopic, 'The application Realtime channel must exist before partitioning.');
  assert.ok(baseline.observerTopic, 'The unfiltered diagnostic Realtime channel must exist.');
  assert.ok(baseline.filteredTopic, 'The filtered diagnostic Realtime channel must exist.');

  const recoveredMessages = [];
  for (let cycle = 1; cycle <= 3; cycle += 1) {
    const content = 'Realtime network recovery ' + cycle + ' ' + Date.now() + ' ' + Math.random().toString(36).slice(2, 9);
    console.log('REALTIME_PARTITION_CYCLE=' + cycle + ':OFFLINE');

    await page.context().setOffline(true);
    await page.waitForFunction(
      () => navigator.onLine === false && eval('state.realtimeStatus') !== 'SUBSCRIBED',
      null,
      { timeout: 25000 }
    );

    const rowsBeforeReconnect = await apiCall('/rest/v1/chat_messages', {
      method: 'POST',
      token: accessToken,
      body: { conversation_id: conversationId, sender_id: senderId, content }
    });
    assert.ok(rowsBeforeReconnect, 'The server-side insert must complete while the browser is offline.');

    await page.evaluate(() => {
      window.__BIZMIND_E2E_REALTIME_OBSERVER__.event = null;
      window.__BIZMIND_PHASE5_EVENT_COUNTER__.count = 0;
    });
    console.log('REALTIME_PARTITION_CYCLE=' + cycle + ':RESTORE_NETWORK');
    await page.context().setOffline(false);

    await page.waitForFunction(
      () => navigator.onLine === true
        && eval('state.realtimeStatus') === 'SUBSCRIBED'
        && window.__BIZMIND_E2E_REALTIME_OBSERVER__?.status === 'SUBSCRIBED'
        && window.__BIZMIND_E2E_FILTERED_OBSERVER__?.status === 'SUBSCRIBED',
      null,
      { timeout: 45000 }
    );
    await page.waitForFunction(
      expected => window.__BIZMIND_E2E_REALTIME_OBSERVER__?.event?.conversationId === expected,
      conversationId,
      { timeout: 30000 }
    );

    const query = new URLSearchParams({
      select: 'id,content',
      conversation_id: 'eq.' + conversationId,
      content: 'eq.' + content
    });
    const persisted = await apiCall('/rest/v1/chat_messages?' + query.toString(), { token: accessToken });
    assert.equal(persisted.length, 1, 'The offline-period message must persist exactly once.');
    const eventId = await page.evaluate(() => window.__BIZMIND_E2E_REALTIME_OBSERVER__?.event?.id || null);
    assert.equal(eventId, persisted[0].id, 'The recovered Realtime event must identify the persisted row.');

    const messageNode = page.locator('#messages .message').filter({ hasText: content });
    await messageNode.waitFor({ state: 'visible', timeout: 30000 });
    assert.equal(await messageNode.count(), 1, 'The recovered message must render exactly once.');
    const afterReconnect = await page.evaluate(() => {
      const client = eval('supabaseClient');
      return {
        status: eval('state.realtimeStatus'),
        appChannelStable: eval('state.channel') === window.__BIZMIND_PHASE5_APP_CHANNEL__,
        observerChannelStable: window.__BIZMIND_E2E_REALTIME_CHANNEL__ === window.__BIZMIND_PHASE5_UNFILTERED_CHANNEL__,
        filteredChannelStable: window.__BIZMIND_E2E_FILTERED_CHANNEL__ === window.__BIZMIND_PHASE5_FILTERED_CHANNEL__,
        topics: client.getChannels().map(channel => channel.topic).sort(),
        observerEventCount: window.__BIZMIND_PHASE5_EVENT_COUNTER__.count,
        receivedConversation: eval('state.diagnostics.lastRealtimeReceivedConversationId')
      };
    });
    assert.equal(afterReconnect.status, 'SUBSCRIBED', 'The application channel must be subscribed after recovery.');
    assert.equal(afterReconnect.appChannelStable, true, 'Reconnect must reuse the existing application channel.');
    assert.equal(afterReconnect.observerChannelStable, true, 'Reconnect must reuse the existing unfiltered observer channel.');
    assert.equal(afterReconnect.filteredChannelStable, true, 'Reconnect must reuse the existing filtered observer channel.');
    assert.deepEqual(afterReconnect.topics, baseline.topics, 'Reconnect must not leak or duplicate Realtime channel subscriptions.');
    assert.equal(afterReconnect.observerEventCount, 1, 'One database insert must produce exactly one observer delivery.');
    assert.equal(afterReconnect.receivedConversation, conversationId, 'The application must recover the active conversation event.');
    recoveredMessages.push({ id: persisted[0].id, content });
    console.log('REALTIME_PARTITION_CYCLE=' + cycle + ':RECOVERED');
  }

  console.log('REALTIME_NETWORK_PARTITION_DETECTION=PASSED');
  console.log('REALTIME_NETWORK_RECONNECT=PASSED');
  console.log('REALTIME_MESSAGE_GAP_RECOVERY=PASSED');
  console.log('REALTIME_NO_DUPLICATE_DELIVERY=PASSED');
  console.log('REALTIME_SUBSCRIPTION_COUNT_STABLE=PASSED');
  console.log('REALTIME_NETWORK_PARTITION_RESULT=PASSED');
  return { recoveredMessages, channelTopics: baseline.topics };
}
