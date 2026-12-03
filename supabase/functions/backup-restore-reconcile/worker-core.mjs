function isMissingStorageObject(error) {
  const status = String(error?.statusCode ?? error?.status ?? error?.status_code ?? "");
  return status === "404" || /\bobject\s+(?:was\s+)?(?:not found|does not exist)\b|\bobject_not_found\b/i.test(String(error?.message || ""));
}

function bytesToHex(bytes) {
  return Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return bytesToHex(new Uint8Array(digest));
}

async function complete(client, item, outcome, error = null) {
  const { data, error: rpcError } = await client.rpc(
    "complete_backup_restore_reconciliation",
    {
      p_object_id: item.object_id,
      p_claim_token: item.claim_token,
      p_outcome: outcome,
      p_error: error ? String(error).slice(0, 500) : null
    }
  );
  if (rpcError) throw new Error("complete_backup_restore_reconciliation failed: " + rpcError.message);
  if (data !== true && data !== 1 && data !== "1") {
    throw new Error("Backup restore reconciliation claim expired or was replaced before checkpoint");
  }
}

export async function runBackupRestoreReconciliationBatch(client, { limit = 50 } = {}) {
  const { data: claimed, error: claimError } = await client.rpc(
    "claim_backup_restore_reconciliation_batch",
    { p_limit: limit }
  );
  if (claimError) throw new Error("claim_backup_restore_reconciliation_batch failed: " + claimError.message);

  const rows = Array.isArray(claimed) ? claimed : [];
  if (!rows.length) {
    return { claimed: 0, deleted: 0, missing: 0, retained: 0, quarantined: 0, retryScheduled: 0 };
  }

  const ids = rows.map(row => row.object_id);
  if (ids.some(id => typeof id !== "string" || !id)
    || new Set(ids).size !== ids.length) {
    throw new Error("Restore reconciliation claim returned invalid or duplicate object IDs");
  }

  const allowedBuckets = new Set(["avatars", "conversation-documents"]);
  const tokens = new Set();
  for (const row of rows) {
    if (!allowedBuckets.has(row.bucket_id)
      || typeof row.object_path !== "string"
      || !row.object_path
      || !/^[a-f0-9]{64}$/.test(row.expected_sha256 || "")
      || !Number.isSafeInteger(Number(row.expected_size_bytes))
      || Number(row.expected_size_bytes) < 0
      || typeof row.claim_token !== "string"
      || !row.claim_token) {
      throw new Error("Restore reconciliation claim contains an invalid object descriptor");
    }
    if (tokens.has(row.claim_token)) {
      throw new Error("Restore reconciliation returned a duplicate claim token");
    }
    tokens.add(row.claim_token);
  }

  const result = {
    claimed: rows.length,
    deleted: 0,
    missing: 0,
    retained: 0,
    quarantined: 0,
    retryScheduled: 0
  };

  for (const row of rows) {
    try {
      const { data: blob, error: downloadError } = await client.storage
        .from(row.bucket_id)
        .download(row.object_path);

      if (downloadError) {
        if (isMissingStorageObject(downloadError)) {
          await complete(client, row, "missing");
          result.missing++;
        } else {
          await complete(client, row, "retry", downloadError.message);
          result.retryScheduled++;
        }
        continue;
      }

      if (!blob || typeof blob.arrayBuffer !== "function") {
        await complete(client, row, "retry", "Storage download returned no verifiable binary body");
        result.retryScheduled++;
        continue;
      }

      const bytes = new Uint8Array(await blob.arrayBuffer());
      const digest = await sha256Hex(bytes);
      if (bytes.byteLength !== Number(row.expected_size_bytes) || digest !== row.expected_sha256) {
        await complete(
          client,
          row,
          "quarantined",
          "Storage object byte length or SHA-256 does not match the restore journal"
        );
        result.quarantined++;
        continue;
      }

      const { error: removeError } = await client.storage
        .from(row.bucket_id)
        .remove([row.object_path]);

      if (removeError) {
        if (isMissingStorageObject(removeError)) {
          await complete(client, row, "missing");
          result.missing++;
        } else {
          await complete(client, row, "retry", removeError.message);
          result.retryScheduled++;
        }
        continue;
      }

      await complete(client, row, "deleted");
      result.deleted++;
    } catch (error) {
      // A failed checkpoint is not followed by a second, unfenced mutation.
      if (/claim expired or was replaced/.test(String(error?.message || ""))) throw error;
      await complete(client, row, "retry", error?.message || "Unknown reconciliation failure");
      result.retryScheduled++;
    }
  }

  return result;
}
