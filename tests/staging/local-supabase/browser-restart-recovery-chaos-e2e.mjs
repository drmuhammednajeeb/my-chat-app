import assert from 'node:assert/strict';

export async function runBrowserRestartRecoveryE2E({ page, conversationId, expectedPrefix }) {
  await page.waitForFunction(
    expectedConversation => eval('state.active?.id') === expectedConversation
      && document.getElementById('connectionState')?.textContent?.trim() === 'متصل',
    conversationId,
    { timeout: 45000 }
  );

  const recovered = await page.evaluate(async prefix => {
    const nodes = Array.from(document.querySelectorAll('#messages .message'))
      .filter(node => node.innerText.includes(prefix));
    const client = eval('supabaseClient');
    const { data, error } = await client.from('chat_messages')
      .select('id,content')
      .like('content', prefix + '%');
    if (error) throw new Error('Could not verify restart recovery persistence: ' + error.message);
    return {
      renderedCount: nodes.length,
      renderedIds: nodes.map(node => node.dataset.messageId).filter(Boolean),
      persistedCount: (data || []).length,
      persistedIds: (data || []).map(row => row.id),
      activeConversation: eval('state.active?.id'),
      userId: eval('state.user?.id'),
      realtimeStatus: eval('state.realtimeStatus')
    };
  }, expectedPrefix);

  assert.equal(recovered.activeConversation, conversationId, 'Restart recovery must restore the same active conversation.');
  assert.ok(recovered.userId, 'Restart recovery must restore the authenticated user session.');
  assert.equal(recovered.realtimeStatus, 'SUBSCRIBED', 'Realtime must resubscribe after browser process restart.');
  assert.equal(recovered.renderedCount, 40, 'All 40 phase 3 messages must remain visible after browser process restart.');
  assert.equal(new Set(recovered.renderedIds).size, 40, 'Restarted timeline must not duplicate message DOM IDs.');
  assert.equal(recovered.persistedCount, 40, 'All 40 stress messages must remain persisted after browser process restart.');
  assert.equal(new Set(recovered.persistedIds).size, 40, 'Persisted stress message IDs must remain unique.');

  console.log('BROWSER_PROCESS_RESTART_SESSION_RECOVERY=PASSED');
  console.log('BROWSER_PROCESS_RESTART_REALTIME_RESUBSCRIBE=PASSED');
  console.log('BROWSER_PROCESS_RESTART_MESSAGE_RECOVERY=PASSED');
  return recovered;
}
