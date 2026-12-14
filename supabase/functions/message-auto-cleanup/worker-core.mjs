export async function runMessageCleanupBatch(client, { limit = 100 } = {}) {
  const { data: claimed, error: claimError } = await client.rpc(
    "claim_message_cleanup_batch",
    { p_limit: limit }
  );
  if (claimError) throw new Error("claim_message_cleanup_batch failed: " + claimError.message);

  const rows = Array.isArray(claimed) ? claimed : [];
  if (!rows.length) {
    return { claimed: 0, completed: 0, storageObjectsRemoved: 0, retryScheduled: false };
  }

  const queueIds = rows.map(row => Number(row.queue_id));
  if (queueIds.some(id => !Number.isSafeInteger(id) || id <= 0) ||
      new Set(queueIds).size !== queueIds.length) {
    throw new Error("Cleanup claim returned invalid or duplicate queue IDs");
  }

  const claimTokens = [...new Set(rows.map(row => row.claim_token).filter(
    token => typeof token === "string" && token.length > 0
  ))];
  if (claimTokens.length !== 1 || rows.some(row => row.claim_token !== claimTokens[0])) {
    throw new Error("Cleanup claim did not return one consistent claim token");
  }
  const claimToken = claimTokens[0];

  // A reclaimed batch may legitimately mix rows whose Storage deletion was
  // checkpointed by an earlier attempt with rows still awaiting Storage.
  const storagePendingQueueIds = rows
    .filter(row => row.storage_deleted !== true)
    .map(row => Number(row.queue_id));
  const paths = [...new Set(
    rows
      .filter(row => row.storage_deleted !== true && typeof row.attachment_path === "string" && row.attachment_path.length > 0)
      .map(row => row.attachment_path)
  )];

  if (paths.length) {
    const { error: storageError } = await client.storage.from("chat-media").remove(paths);
    if (storageError) {
      // SQL release intentionally resets only processing rows. Already
      // storage_deleted rows retain their checkpoint and must not be counted
      // as failed releases; they will be reclaimed after their lease expires.
      const { data: released, error: releaseError } = await client.rpc("release_message_cleanup_batch", {
        p_queue_ids: storagePendingQueueIds,
        p_error: String(storageError.message || "Storage API removal failed").slice(0, 500),
        p_claim_token: claimToken
      });
      if (releaseError) {
        throw new Error("Storage removal failed and queue release failed: " + releaseError.message);
      }
      if (Number(released) !== storagePendingQueueIds.length) {
        throw new Error("Storage removal failed; active processing claims expired or were replaced before release");
      }
      return {
        claimed: rows.length,
        completed: 0,
        storageObjectsRemoved: 0,
        retryScheduled: true
      };
    }
  }

  const { data: marked, error: markError } = await client.rpc("mark_message_cleanup_storage_deleted", {
    p_queue_ids: queueIds,
    p_claim_token: claimToken
  });
  if (markError) throw new Error("mark_message_cleanup_storage_deleted failed: " + markError.message);
  if (Number(marked) !== queueIds.length) {
    throw new Error("Cleanup claim expired or was replaced before the storage-deleted checkpoint");
  }

  const { data: completed, error: completeError } = await client.rpc("complete_message_cleanup_batch", {
    p_queue_ids: queueIds,
    p_claim_token: claimToken
  });
  if (completeError) throw new Error("complete_message_cleanup_batch failed: " + completeError.message);
  if (Number(completed) !== queueIds.length) {
    throw new Error("Cleanup completion count did not match the claimed batch; operation requires reconciliation");
  }

  return {
    claimed: rows.length,
    completed: Number(completed || 0),
    storageObjectsRemoved: paths.length,
    retryScheduled: false
  };
}
