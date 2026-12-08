import assert from 'node:assert/strict';

export async function runBrowserRestartRecoveryE2E({ page, conversationId, expectedPrefix }) {
  await page.waitForFunction(
    expectedConversation => eval('state.active?.id') === expectedConversation
      && document.getElementById('connectionState')?.textContent?.trim() === 'متصل',
    conversationId,
    { timeout: 45000 }
  );

  const recovered = await page.evaluate(async prefix => {
    const client = eval('supabaseClient');
    const renderedNodes = Array.from(document.querySelectorAll('#messages .message'));
    const renderedIds = renderedNodes.map(node => node.dataset.messageId).filter(Boolean);
    const phase3RowsResult = await client.from('chat_messages')
      .select('id,content')
      .like('content', prefix + '%');
    if (phase3RowsResult.error) {
      throw new Error('Could not verify restart recovery persistence: ' + phase3RowsResult.error.message);
    }

    // The soak inserted 1,000 newer rows after the phase 3 batch. Initial chat
    // loading deliberately restores only the newest 50 rows, so phase 3 rows
    // must be verified as durable in the database, not required in the DOM.
    const latestRowsResult = await client.from('chat_messages')
      .select('id,content')
      .eq('conversation_id', eval('state.active?.id'))
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(50);
    if (latestRowsResult.error) {
      throw new Error('Could not verify newest timeline window after restart: ' + latestRowsResult.error.message);
    }

    const renderedIdSet = new Set(renderedIds);
    const latestRows = latestRowsResult.data || [];
    return {
      renderedPhase3Count: renderedNodes.filter(node => node.innerText.includes(prefix)).length,
      renderedIds,
      persistedCount: (phase3RowsResult.data || []).length,
      persistedIds: (phase3RowsResult.data || []).map(row => row.id),
      latestWindowCount: latestRows.length,
      latestWindowRenderedCount: latestRows.filter(row => renderedIdSet.has(row.id)).length,
      latestWindowIds: latestRows.map(row => row.id),
      activeConversation: eval('state.active?.id'),
      userId: eval('state.user?.id'),
      realtimeStatus: eval('state.realtimeStatus')
    };
  }, expectedPrefix);

  assert.equal(recovered.activeConversation, conversationId, 'Restart recovery must restore the same active conversation.');
  assert.ok(recovered.userId, 'Restart recovery must restore the authenticated user session.');
  assert.equal(recovered.realtimeStatus, 'SUBSCRIBED', 'Realtime must resubscribe after browser process restart.');
  assert.equal(recovered.persistedCount, 40, 'All 40 phase 3 stress messages must remain persisted after browser process restart.');
  assert.equal(new Set(recovered.persistedIds).size, 40, 'Persisted stress message IDs must remain unique.');
  assert.equal(recovered.latestWindowCount, 50, 'Restart must load the newest 50-message conversation window.');
  assert.equal(recovered.latestWindowRenderedCount, 50, 'Every message in the newest persisted window must render after restart.');
  assert.equal(new Set(recovered.latestWindowIds).size, 50, 'Newest persisted message window must contain unique IDs.');

  console.log('BROWSER_PROCESS_RESTART_SESSION_RECOVERY=PASSED');
  console.log('BROWSER_PROCESS_RESTART_REALTIME_RESUBSCRIBE=PASSED');
  console.log('BROWSER_PROCESS_RESTART_MESSAGE_PERSISTENCE=PASSED');
  console.log('BROWSER_PROCESS_RESTART_LATEST_WINDOW_RENDER=PASSED');
  return recovered;
}
