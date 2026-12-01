-- Fence every cleanup batch with a per-claim token and serialize orphan
-- queueing against message attachment-path assignment.
-- Additive migration: no Storage objects or production data are modified here.

BEGIN;

ALTER TABLE app_private.message_cleanup_queue
  ADD COLUMN IF NOT EXISTS claim_token uuid NULL;

-- Lock namespace is shared by orphan queueing and message attachment writes.
-- A transaction-scoped advisory lock prevents the check/insert race.
CREATE OR REPLACE FUNCTION app_private.enqueue_orphan_cleanup_path(p_path text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_inserted integer := 0;
BEGIN
  IF p_path IS NULL OR pg_catalog.btrim(p_path) = '' THEN
    RETURN false;
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_path, 20261201)
  );

  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects o
    WHERE o.bucket_id = 'chat-media'
      AND o.name = p_path
      AND o.created_at < pg_catalog.clock_timestamp() - interval '100 hours'
  ) OR EXISTS (
    SELECT 1
    FROM public.chat_messages m
    WHERE m.attachment_path = p_path
  ) THEN
    RETURN false;
  END IF;

  INSERT INTO app_private.message_cleanup_queue (item_kind, storage_path)
  VALUES ('orphan', p_path)
  ON CONFLICT (storage_path) WHERE storage_path IS NOT NULL DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;
  RETURN v_inserted = 1;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.enqueue_orphan_cleanup_path(text)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.guard_message_attachment_cleanup_path()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.attachment_path IS NOT NULL
     AND (
       TG_OP = 'INSERT'
       OR NEW.attachment_path IS DISTINCT FROM OLD.attachment_path
     ) THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(NEW.attachment_path, 20261201)
    );

    IF EXISTS (
      SELECT 1
      FROM app_private.message_cleanup_queue q
      WHERE q.item_kind = 'orphan'
        AND q.storage_path = NEW.attachment_path
    ) THEN
      RAISE EXCEPTION 'Attachment path is reserved for retention cleanup'
        USING ERRCODE = '55000';
    END IF;

    -- Cleanup may have deleted the object and then released its queue row.
    -- Never allow a message to reference a path that no longer exists.
    IF NOT EXISTS (
      SELECT 1
      FROM storage.objects o
      WHERE o.bucket_id = 'chat-media'
        AND o.name = NEW.attachment_path
    ) THEN
      RAISE EXCEPTION 'Message attachment must exist in chat-media before linking'
        USING ERRCODE = '23503';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.guard_message_attachment_cleanup_path()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS guard_message_attachment_cleanup_path
  ON public.chat_messages;
CREATE TRIGGER guard_message_attachment_cleanup_path
BEFORE INSERT OR UPDATE OF attachment_path ON public.chat_messages
FOR EACH ROW
EXECUTE FUNCTION app_private.guard_message_attachment_cleanup_path();

-- Preserve message enqueueing, but route orphan candidates through the
-- lock-protected helper rather than a race-prone INSERT ... SELECT.
CREATE OR REPLACE FUNCTION app_private.enqueue_expired_chat_messages()
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_message_count bigint := 0;
  v_orphan_count bigint := 0;
  v_path text;
BEGIN
  INSERT INTO app_private.message_cleanup_queue (item_kind, message_id)
  SELECT 'message', m.id
  FROM public.chat_messages m
  JOIN public.conversations c ON c.id = m.conversation_id
  WHERE (
      m.created_at < pg_catalog.clock_timestamp() - interval '100 hours'
      OR (m.expires_at IS NOT NULL AND m.expires_at <= pg_catalog.clock_timestamp())
    )
    AND NOT c.is_official
    AND NOT EXISTS (
      SELECT 1 FROM public.message_pins p WHERE p.message_id = m.id
    )
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS v_message_count = ROW_COUNT;

  FOR v_path IN
    SELECT o.name
    FROM storage.objects o
    WHERE o.bucket_id = 'chat-media'
      AND o.created_at < pg_catalog.clock_timestamp() - interval '100 hours'
      AND NOT EXISTS (
        SELECT 1
        FROM public.chat_messages m
        WHERE m.attachment_path = o.name
      )
      AND NOT EXISTS (
        SELECT 1
        FROM app_private.message_cleanup_queue q
        WHERE q.item_kind = 'orphan'
          AND q.storage_path = o.name
      )
    ORDER BY o.name
  LOOP
    IF app_private.enqueue_orphan_cleanup_path(v_path) THEN
      v_orphan_count := v_orphan_count + 1;
    END IF;
  END LOOP;

  RETURN v_message_count + v_orphan_count;
END;
$function$;

-- Drop public wrappers before changing private function signatures/return type.
DROP FUNCTION IF EXISTS public.claim_message_cleanup_batch(integer);
DROP FUNCTION IF EXISTS public.mark_message_cleanup_storage_deleted(bigint[]);
DROP FUNCTION IF EXISTS public.release_message_cleanup_batch(bigint[], text);
DROP FUNCTION IF EXISTS public.complete_message_cleanup_batch(bigint[]);

DROP FUNCTION IF EXISTS app_private.claim_message_cleanup_batch(integer);
DROP FUNCTION IF EXISTS app_private.mark_message_cleanup_storage_deleted(bigint[]);
DROP FUNCTION IF EXISTS app_private.release_message_cleanup_batch(bigint[], text);
DROP FUNCTION IF EXISTS app_private.complete_message_cleanup_batch(bigint[]);

CREATE FUNCTION app_private.claim_message_cleanup_batch(p_limit integer DEFAULT 100)
RETURNS TABLE (
  queue_id bigint,
  item_kind text,
  message_id uuid,
  attachment_path text,
  storage_deleted boolean,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_claim_token uuid := pg_catalog.gen_random_uuid();
BEGIN
  RETURN QUERY
  WITH candidates AS MATERIALIZED (
    SELECT q.id, q.item_kind, q.message_id, q.storage_path, q.status
    FROM app_private.message_cleanup_queue q
    LEFT JOIN public.chat_messages m ON m.id = q.message_id
    LEFT JOIN public.conversations c ON c.id = m.conversation_id
    WHERE (
        q.status = 'pending'
        OR (
          q.status IN ('processing', 'storage_deleted')
          AND (q.locked_until IS NULL OR q.locked_until <= pg_catalog.clock_timestamp())
        )
      )
      AND (
        (
          q.item_kind = 'message'
          AND m.id IS NOT NULL
          AND c.id IS NOT NULL
          AND NOT c.is_official
          AND (
            m.created_at < pg_catalog.clock_timestamp() - interval '100 hours'
            OR (m.expires_at IS NOT NULL AND m.expires_at <= pg_catalog.clock_timestamp())
          )
          AND NOT EXISTS (
            SELECT 1 FROM public.message_pins p WHERE p.message_id = m.id
          )
        )
        OR
        (
          q.item_kind = 'orphan'
          AND q.storage_path IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM public.chat_messages m2
            WHERE m2.attachment_path = q.storage_path
          )
        )
      )
    ORDER BY q.queued_at, q.id
    FOR UPDATE OF q SKIP LOCKED
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 250)
  ),
  updated AS (
    UPDATE app_private.message_cleanup_queue q
    SET status = CASE
          WHEN candidates.status = 'storage_deleted' THEN 'storage_deleted'
          ELSE 'processing'
        END,
        attempts = CASE
          WHEN candidates.status = 'storage_deleted' THEN q.attempts
          ELSE q.attempts + 1
        END,
        locked_until = pg_catalog.clock_timestamp() + interval '10 minutes',
        claim_token = v_claim_token,
        last_error = CASE
          WHEN candidates.status = 'storage_deleted' THEN q.last_error
          ELSE NULL
        END,
        updated_at = pg_catalog.clock_timestamp()
    FROM candidates
    WHERE q.id = candidates.id
    RETURNING q.id, q.item_kind, q.message_id, q.storage_path, q.status, q.claim_token
  )
  SELECT
    updated.id,
    updated.item_kind,
    updated.message_id,
    CASE
      WHEN updated.item_kind = 'message' THEN m.attachment_path
      ELSE updated.storage_path
    END,
    updated.status = 'storage_deleted',
    updated.claim_token
  FROM updated
  LEFT JOIN public.chat_messages m ON m.id = updated.message_id
  ORDER BY updated.id;
END;
$function$;

CREATE FUNCTION app_private.mark_message_cleanup_storage_deleted(
  p_queue_ids bigint[],
  p_claim_token uuid
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated bigint;
BEGIN
  UPDATE app_private.message_cleanup_queue
  SET status = 'storage_deleted',
      last_error = NULL,
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = ANY(COALESCE(p_queue_ids, ARRAY[]::bigint[]))
    AND claim_token = p_claim_token
    AND locked_until > pg_catalog.clock_timestamp()
    AND status IN ('processing', 'storage_deleted');

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;

CREATE FUNCTION app_private.release_message_cleanup_batch(
  p_queue_ids bigint[],
  p_error text,
  p_claim_token uuid
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_updated bigint;
BEGIN
  UPDATE app_private.message_cleanup_queue
  SET status = 'pending',
      locked_until = NULL,
      claim_token = NULL,
      last_error = pg_catalog.left(
        COALESCE(p_error, 'Storage API deletion failed'), 500
      ),
      updated_at = pg_catalog.clock_timestamp()
  WHERE id = ANY(COALESCE(p_queue_ids, ARRAY[]::bigint[]))
    AND claim_token = p_claim_token
    AND locked_until > pg_catalog.clock_timestamp()
    AND status = 'processing';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;

CREATE FUNCTION app_private.complete_message_cleanup_batch(
  p_queue_ids bigint[],
  p_claim_token uuid
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_messages_deleted bigint := 0;
  v_orphans_deleted bigint := 0;
BEGIN
  WITH ready AS MATERIALIZED (
    SELECT q.id, q.item_kind, q.message_id
    FROM app_private.message_cleanup_queue q
    WHERE q.id = ANY(COALESCE(p_queue_ids, ARRAY[]::bigint[]))
      AND q.claim_token = p_claim_token
      AND q.locked_until > pg_catalog.clock_timestamp()
      AND q.status = 'storage_deleted'
    FOR UPDATE
  ),
  deleted_messages AS (
    DELETE FROM public.chat_messages m
    USING ready r, public.conversations c
    WHERE r.item_kind = 'message'
      AND m.id = r.message_id
      AND c.id = m.conversation_id
      AND NOT c.is_official
      AND (
        m.created_at < pg_catalog.clock_timestamp() - interval '100 hours'
        OR (m.expires_at IS NOT NULL AND m.expires_at <= pg_catalog.clock_timestamp())
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.message_pins p WHERE p.message_id = m.id
      )
    RETURNING m.id
  ),
  deleted_orphans AS (
    DELETE FROM app_private.message_cleanup_queue q
    USING ready r
    WHERE q.id = r.id
      AND r.item_kind = 'orphan'
    RETURNING q.id
  )
  SELECT
    (SELECT pg_catalog.count(*) FROM deleted_messages),
    (SELECT pg_catalog.count(*) FROM deleted_orphans)
  INTO v_messages_deleted, v_orphans_deleted;

  RETURN v_messages_deleted + v_orphans_deleted;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.claim_message_cleanup_batch(integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.mark_message_cleanup_storage_deleted(bigint[], uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.release_message_cleanup_batch(bigint[], text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.complete_message_cleanup_batch(bigint[], uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.claim_message_cleanup_batch(p_limit integer DEFAULT 100)
RETURNS TABLE (
  queue_id bigint,
  item_kind text,
  message_id uuid,
  attachment_path text,
  storage_deleted boolean,
  claim_token uuid
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT * FROM app_private.claim_message_cleanup_batch(p_limit);
$function$;

CREATE FUNCTION public.mark_message_cleanup_storage_deleted(
  p_queue_ids bigint[],
  p_claim_token uuid
)
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.mark_message_cleanup_storage_deleted(p_queue_ids, p_claim_token);
$function$;

CREATE FUNCTION public.release_message_cleanup_batch(
  p_queue_ids bigint[],
  p_error text,
  p_claim_token uuid
)
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.release_message_cleanup_batch(p_queue_ids, p_error, p_claim_token);
$function$;

CREATE FUNCTION public.complete_message_cleanup_batch(
  p_queue_ids bigint[],
  p_claim_token uuid
)
RETURNS bigint
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.complete_message_cleanup_batch(p_queue_ids, p_claim_token);
$function$;

REVOKE ALL ON FUNCTION public.claim_message_cleanup_batch(integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.mark_message_cleanup_storage_deleted(bigint[], uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.release_message_cleanup_batch(bigint[], text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.complete_message_cleanup_batch(bigint[], uuid)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.claim_message_cleanup_batch(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_message_cleanup_storage_deleted(bigint[], uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_message_cleanup_batch(bigint[], text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_message_cleanup_batch(bigint[], uuid) TO service_role;

COMMIT;
