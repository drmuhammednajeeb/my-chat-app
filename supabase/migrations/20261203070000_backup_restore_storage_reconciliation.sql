-- STABILITY-4.5: durable, reference-aware recovery for backup-created Storage objects.
-- Scope is intentionally limited to profile avatars and conversation documents.
-- chat-media remains owned by the existing 100-hour message cleanup subsystem.

BEGIN;

CREATE TABLE IF NOT EXISTS app_private.backup_restore_sessions (
  restore_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'committed', 'aborted', 'resolved', 'review_required')),
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  last_activity_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  closed_at timestamptz NULL,
  last_error text NULL
);

CREATE TABLE IF NOT EXISTS app_private.backup_restore_objects (
  object_id uuid PRIMARY KEY,
  restore_id uuid NOT NULL
    REFERENCES app_private.backup_restore_sessions(restore_id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  bucket_id text NOT NULL
    CHECK (bucket_id IN ('avatars', 'conversation-documents')),
  object_path text NOT NULL,
  expected_sha256 text NOT NULL
    CHECK (expected_sha256 ~ '^[a-f0-9]{64}$'),
  expected_size_bytes bigint NOT NULL
    CHECK (expected_size_bytes BETWEEN 0 AND 26214400),
  state text NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'deleting', 'deleted', 'retained', 'quarantined')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  available_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  claim_token uuid NULL,
  locked_until timestamptz NULL,
  last_error text NULL,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  UNIQUE (restore_id, bucket_id, object_path)
);

CREATE UNIQUE INDEX IF NOT EXISTS backup_restore_active_object_path_uidx
  ON app_private.backup_restore_objects(bucket_id, object_path)
  WHERE state IN ('pending', 'deleting');

CREATE INDEX IF NOT EXISTS backup_restore_sessions_reconcile_idx
  ON app_private.backup_restore_sessions(status, last_activity_at);

CREATE INDEX IF NOT EXISTS backup_restore_objects_reconcile_idx
  ON app_private.backup_restore_objects(state, available_at, locked_until, created_at);

REVOKE ALL ON TABLE app_private.backup_restore_sessions
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE app_private.backup_restore_objects
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.backup_restore_profile_avatar_path(p_url text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $function$
  SELECT CASE
    WHEN p_url IS NULL THEN NULL
    ELSE pg_catalog.substring(p_url, '/storage/v1/object/public/avatars/([^?]+)')
  END;
$function$;

CREATE OR REPLACE FUNCTION app_private.backup_restore_lock_path(p_bucket text, p_path text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF p_bucket IS NULL OR p_path IS NULL OR p_path = '' THEN
    RAISE EXCEPTION 'Storage bucket and path are required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_bucket || ':' || p_path, 20261203)
  );
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.backup_restore_path_is_referenced(
  p_bucket text,
  p_path text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT CASE p_bucket
    WHEN 'avatars' THEN EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE app_private.backup_restore_profile_avatar_path(p.avatar_url) = p_path
    )
    WHEN 'conversation-documents' THEN EXISTS (
      SELECT 1
      FROM public.conversation_documents d
      WHERE d.storage_path = p_path
    )
    ELSE true
  END;
$function$;

CREATE OR REPLACE FUNCTION app_private.prepare_backup_restore_reconciliation(
  p_restore_id uuid,
  p_objects jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_item record;
  v_session_user_id uuid;
  v_session_status text;
  v_count integer := 0;
  v_inserted integer;
  v_object_exists boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_restore_id IS NULL OR p_objects IS NULL THEN
    RAISE EXCEPTION 'Restore journal payload is required'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.jsonb_typeof(p_objects) <> 'array' THEN
    RAISE EXCEPTION 'Restore journal payload must be a JSON array'
      USING ERRCODE = '22023';
  END IF;
  IF pg_catalog.jsonb_array_length(p_objects) = 0
     OR pg_catalog.jsonb_array_length(p_objects) > 1000 THEN
    RAISE EXCEPTION 'Restore journal payload must contain between 1 and 1000 objects'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO app_private.backup_restore_sessions(restore_id, user_id, status)
  VALUES (p_restore_id, v_user_id, 'active')
  ON CONFLICT (restore_id) DO NOTHING;

  SELECT s.user_id, s.status
    INTO v_session_user_id, v_session_status
  FROM app_private.backup_restore_sessions s
  WHERE s.restore_id = p_restore_id
  FOR UPDATE;

  IF v_session_user_id IS DISTINCT FROM v_user_id OR v_session_status <> 'active' THEN
    RAISE EXCEPTION 'Restore journal does not belong to the active account/session'
      USING ERRCODE = '42501';
  END IF;

  FOR v_item IN
    SELECT *
    FROM pg_catalog.jsonb_to_recordset(p_objects) AS x(
      object_id uuid,
      bucket_id text,
      object_path text,
      expected_sha256 text,
      expected_size_bytes bigint,
      conversation_id uuid
    )
  LOOP
    IF v_item.object_id IS NULL
       OR v_item.bucket_id IS NULL
       OR v_item.bucket_id NOT IN ('avatars', 'conversation-documents')
       OR v_item.object_path IS NULL
       OR v_item.object_path = ''
       OR pg_catalog.char_length(v_item.object_path) > 1024
       OR pg_catalog.right(v_item.object_path, 1) = '/'
       OR pg_catalog.left(v_item.object_path, 1) = '/'
       OR pg_catalog.strpos(v_item.object_path, pg_catalog.chr(92)) > 0
       OR pg_catalog.strpos(v_item.object_path, '..') > 0
       OR pg_catalog.strpos(v_item.object_path, '//') > 0
       OR v_item.expected_sha256 IS NULL
       OR v_item.expected_sha256 !~ '^[a-f0-9]{64}$'
       OR v_item.expected_size_bytes IS NULL
       OR v_item.expected_size_bytes < 0
       OR v_item.expected_size_bytes > 26214400 THEN
      RAISE EXCEPTION 'Restore journal object descriptor is invalid'
        USING ERRCODE = '22023';
    END IF;

    IF v_item.bucket_id = 'avatars' THEN
      IF v_item.object_path NOT LIKE v_user_id::text || '/%'
         OR v_item.expected_size_bytes > 3145728
         OR v_item.conversation_id IS NOT NULL THEN
        RAISE EXCEPTION 'Profile avatar path or size is outside the authenticated account scope'
          USING ERRCODE = '42501';
      END IF;
    ELSE
      IF v_item.conversation_id IS NULL
         OR v_item.object_path NOT LIKE v_item.conversation_id::text || '/' || v_user_id::text || '/%'
         OR NOT EXISTS (
           SELECT 1
           FROM public.conversation_members cm
           WHERE cm.conversation_id = v_item.conversation_id
             AND cm.user_id = v_user_id
         ) THEN
        RAISE EXCEPTION 'Conversation document path is outside the authenticated membership scope'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    -- Lock stale journal rows before taking the shared path lock (worker uses the same order).
    PERFORM 1
    FROM app_private.backup_restore_objects o
    JOIN app_private.backup_restore_sessions s ON s.restore_id = o.restore_id
    WHERE o.user_id = v_user_id
      AND o.bucket_id = v_item.bucket_id
      AND o.object_path = v_item.object_path
      AND o.state = 'pending'
      AND s.user_id = v_user_id
      AND (
        s.status = 'committed'
        OR (s.status = 'aborted' AND s.closed_at <= pg_catalog.clock_timestamp() - interval '15 minutes')
        OR (s.status = 'active' AND s.last_activity_at <= pg_catalog.clock_timestamp() - interval '2 hours')
      )
      AND NOT EXISTS (
        SELECT 1 FROM storage.objects so
        WHERE so.bucket_id = o.bucket_id AND so.name = o.object_path
      )
    FOR UPDATE OF o, s;

    PERFORM app_private.backup_restore_lock_path(v_item.bucket_id, v_item.object_path);

    IF EXISTS (
      SELECT 1 FROM app_private.backup_restore_objects o
      WHERE o.bucket_id = v_item.bucket_id
        AND o.object_path = v_item.object_path
        AND o.state = 'deleting'
    ) THEN
      RAISE EXCEPTION 'Storage path is currently being reconciled; retry after the cleanup lease completes'
        USING ERRCODE = '55000';
    END IF;

    v_object_exists := EXISTS (
      SELECT 1 FROM storage.objects so
      WHERE so.bucket_id = v_item.bucket_id
        AND so.name = v_item.object_path
    );

    -- Permit an immediate retry after a provably stale session whose object never reached Storage.
    -- A late upload carrying the retired journal marker is rejected by the Storage write trigger.
    UPDATE app_private.backup_restore_objects o
    SET state = 'deleted',
        claim_token = NULL,
        locked_until = NULL,
        last_error = 'Retired during a retry because the stale journal object is absent from Storage',
        updated_at = pg_catalog.clock_timestamp()
    FROM app_private.backup_restore_sessions s
    WHERE o.restore_id = s.restore_id
      AND o.user_id = v_user_id
      AND o.bucket_id = v_item.bucket_id
      AND o.object_path = v_item.object_path
      AND o.state = 'pending'
      AND s.user_id = v_user_id
      AND (
        s.status = 'committed'
        OR (s.status = 'aborted' AND s.closed_at <= pg_catalog.clock_timestamp() - interval '15 minutes')
        OR (s.status = 'active' AND s.last_activity_at <= pg_catalog.clock_timestamp() - interval '2 hours')
      )
      AND NOT EXISTS (
        SELECT 1
        FROM storage.objects so
        WHERE so.bucket_id = o.bucket_id
          AND so.name = o.object_path
      );

    UPDATE app_private.backup_restore_sessions s
    SET status = CASE
          WHEN EXISTS (
            SELECT 1 FROM app_private.backup_restore_objects q
            WHERE q.restore_id = s.restore_id AND q.state = 'quarantined'
          ) THEN 'review_required'
          ELSE 'resolved'
        END,
        closed_at = COALESCE(s.closed_at, pg_catalog.clock_timestamp()),
        last_activity_at = pg_catalog.clock_timestamp()
    WHERE s.user_id = v_user_id
      AND s.status IN ('active', 'committed', 'aborted')
      AND EXISTS (
        SELECT 1 FROM app_private.backup_restore_objects o
        WHERE o.restore_id = s.restore_id
          AND o.bucket_id = v_item.bucket_id
          AND o.object_path = v_item.object_path
          AND o.state = 'deleted'
      )
      AND NOT EXISTS (
        SELECT 1 FROM app_private.backup_restore_objects o
        WHERE o.restore_id = s.restore_id
          AND o.state IN ('pending', 'deleting')
      );

    INSERT INTO app_private.backup_restore_objects(
      object_id, restore_id, user_id, bucket_id, object_path,
      expected_sha256, expected_size_bytes, state
    )
    VALUES (
      v_item.object_id, p_restore_id, v_user_id, v_item.bucket_id, v_item.object_path,
      v_item.expected_sha256, v_item.expected_size_bytes,
      CASE WHEN v_object_exists THEN 'retained' ELSE 'pending' END
    )
    ON CONFLICT (restore_id, bucket_id, object_path) DO NOTHING;

    GET DIAGNOSTICS v_inserted = ROW_COUNT;

    IF v_inserted = 0 AND NOT EXISTS (
      SELECT 1
      FROM app_private.backup_restore_objects o
      WHERE o.restore_id = p_restore_id
        AND o.bucket_id = v_item.bucket_id
        AND o.object_path = v_item.object_path
        AND o.object_id = v_item.object_id
        AND o.user_id = v_user_id
        AND o.expected_sha256 = v_item.expected_sha256
        AND o.expected_size_bytes = v_item.expected_size_bytes
        AND o.state IN ('pending', 'deleting', 'deleted', 'retained', 'quarantined')
    ) THEN
      RAISE EXCEPTION 'Restore journal retry does not match the original object descriptor'
        USING ERRCODE = '22023';
    END IF;

    v_count := v_count + 1;
  END LOOP;

  UPDATE app_private.backup_restore_sessions
  SET last_activity_at = pg_catalog.clock_timestamp()
  WHERE restore_id = p_restore_id;

  RETURN v_count;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.touch_backup_restore_reconciliation(p_restore_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_updated integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  UPDATE app_private.backup_restore_sessions
  SET last_activity_at = pg_catalog.clock_timestamp()
  WHERE restore_id = p_restore_id
    AND user_id = v_user_id
    AND status = 'active';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.finish_backup_restore_reconciliation(
  p_restore_id uuid,
  p_status text,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_updated integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_status NOT IN ('committed', 'aborted') THEN
    RAISE EXCEPTION 'Invalid restore journal terminal state'
      USING ERRCODE = '22023';
  END IF;

  UPDATE app_private.backup_restore_sessions
  SET status = p_status,
      closed_at = pg_catalog.clock_timestamp(),
      last_activity_at = pg_catalog.clock_timestamp(),
      last_error = pg_catalog.left(COALESCE(p_error, ''), 500)
  WHERE restore_id = p_restore_id
    AND user_id = v_user_id
    AND (status = 'active' OR status = p_status);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.retain_backup_restore_object(
  p_restore_id uuid,
  p_object_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_object record;
  v_metadata jsonb;
  v_updated integer;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;

  SELECT o.bucket_id, o.object_path, o.state, o.user_id
    INTO v_object
  FROM app_private.backup_restore_objects o
  WHERE o.restore_id = p_restore_id
    AND o.object_id = p_object_id
  FOR UPDATE;

  IF NOT FOUND OR v_object.user_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Restore journal object does not belong to the authenticated account'
      USING ERRCODE = '42501';
  END IF;
  IF v_object.state NOT IN ('pending', 'retained') THEN
    RAISE EXCEPTION 'Restore journal object is no longer eligible for upload-conflict resolution'
      USING ERRCODE = '55000';
  END IF;

  PERFORM app_private.backup_restore_lock_path(v_object.bucket_id, v_object.object_path);

  SELECT o.user_metadata
    INTO v_metadata
  FROM storage.objects o
  WHERE o.bucket_id = v_object.bucket_id
    AND o.name = v_object.object_path;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Storage object disappeared during restore conflict resolution'
      USING ERRCODE = 'P0002';
  END IF;

  IF COALESCE(v_metadata->>'bizmind_restore_id', '') = p_restore_id::text
     AND COALESCE(v_metadata->>'bizmind_restore_object_id', '') = p_object_id::text THEN
    RETURN false;
  END IF;

  UPDATE app_private.backup_restore_objects
  SET state = 'retained',
      claim_token = NULL,
      locked_until = NULL,
      last_error = NULL,
      updated_at = pg_catalog.clock_timestamp()
  WHERE object_id = p_object_id
    AND state = 'pending';

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated = 1 OR v_object.state = 'retained';
END;
$function$;

REVOKE ALL ON FUNCTION app_private.retain_backup_restore_object(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.claim_backup_restore_reconciliation_batch(
  p_limit integer DEFAULT 50
)
RETURNS TABLE (
  object_id uuid,
  restore_id uuid,
  bucket_id text,
  object_path text,
  expected_sha256 text,
  expected_size_bytes bigint,
  claim_token uuid
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_row record;
  v_metadata jsonb;
  v_token uuid;
  v_referenced boolean;
BEGIN
  FOR v_row IN
    SELECT o.object_id, o.restore_id, o.user_id, o.bucket_id, o.object_path,
           o.expected_sha256, o.expected_size_bytes, o.state
    FROM app_private.backup_restore_objects o
    JOIN app_private.backup_restore_sessions s ON s.restore_id = o.restore_id
    WHERE (
        (o.state = 'pending' AND o.available_at <= pg_catalog.clock_timestamp())
        OR (o.state = 'deleting' AND o.locked_until <= pg_catalog.clock_timestamp())
      )
      AND (
        s.status = 'committed'
        OR (s.status = 'aborted' AND s.closed_at <= pg_catalog.clock_timestamp() - interval '15 minutes')
        OR (s.status = 'active' AND s.last_activity_at <= pg_catalog.clock_timestamp() - interval '2 hours')
      )
      AND NOT EXISTS (
        SELECT 1
        FROM app_private.backup_restore_objects lease_o
        JOIN app_private.backup_restore_sessions lease_s ON lease_s.restore_id = lease_o.restore_id
        WHERE lease_o.bucket_id = o.bucket_id
          AND lease_o.object_path = o.object_path
          AND lease_o.object_id <> o.object_id
          AND lease_s.status = 'active'
          AND lease_s.last_activity_at > pg_catalog.clock_timestamp() - interval '2 hours'
      )
    ORDER BY o.created_at, o.object_id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 100)
    FOR UPDATE OF o, s SKIP LOCKED
  LOOP
    UPDATE app_private.backup_restore_sessions AS session_row
    SET status = 'aborted',
        closed_at = COALESCE(session_row.closed_at, pg_catalog.clock_timestamp() - interval '15 minutes')
    WHERE session_row.restore_id = v_row.restore_id
      AND session_row.status = 'active'
      AND session_row.last_activity_at <= pg_catalog.clock_timestamp() - interval '2 hours';

    PERFORM app_private.backup_restore_lock_path(v_row.bucket_id, v_row.object_path);

    IF EXISTS (
      SELECT 1
      FROM app_private.backup_restore_objects lease_o
      JOIN app_private.backup_restore_sessions lease_s ON lease_s.restore_id = lease_o.restore_id
      WHERE lease_o.bucket_id = v_row.bucket_id
        AND lease_o.object_path = v_row.object_path
        AND lease_o.object_id <> v_row.object_id
        AND lease_s.status = 'active'
        AND lease_s.last_activity_at > pg_catalog.clock_timestamp() - interval '2 hours'
    ) THEN
      CONTINUE;
    END IF;

    SELECT o.user_metadata
      INTO v_metadata
    FROM storage.objects o
    WHERE o.bucket_id = v_row.bucket_id
      AND o.name = v_row.object_path;

    IF NOT FOUND THEN
      v_referenced := app_private.backup_restore_path_is_referenced(v_row.bucket_id, v_row.object_path);
      UPDATE app_private.backup_restore_objects
      SET state = CASE WHEN v_referenced THEN 'quarantined' ELSE 'deleted' END,
          claim_token = NULL,
          locked_until = NULL,
          last_error = CASE
            WHEN v_referenced THEN 'A database row references a Storage object that is already missing'
            ELSE NULL
          END,
          updated_at = pg_catalog.clock_timestamp()
      WHERE backup_restore_objects.object_id = v_row.object_id;
      CONTINUE;
    END IF;

    IF app_private.backup_restore_path_is_referenced(v_row.bucket_id, v_row.object_path) THEN
      UPDATE app_private.backup_restore_objects
      SET state = 'retained',
          claim_token = NULL,
          locked_until = NULL,
          last_error = NULL,
          updated_at = pg_catalog.clock_timestamp()
      WHERE backup_restore_objects.object_id = v_row.object_id;
      CONTINUE;
    END IF;

    IF COALESCE(v_metadata->>'bizmind_restore_id', '') <> v_row.restore_id::text
       OR COALESCE(v_metadata->>'bizmind_restore_object_id', '') <> v_row.object_id::text
       OR COALESCE(v_metadata->>'bizmind_restore_sha256', '') <> v_row.expected_sha256 THEN
      UPDATE app_private.backup_restore_objects
      SET state = 'quarantined',
          claim_token = NULL,
          locked_until = NULL,
          last_error = 'Storage user-metadata provenance marker does not match the restore journal',
          updated_at = pg_catalog.clock_timestamp()
      WHERE backup_restore_objects.object_id = v_row.object_id;
      CONTINUE;
    END IF;

    v_token := pg_catalog.gen_random_uuid();
    UPDATE app_private.backup_restore_objects
    SET state = 'deleting',
        attempts = attempts + 1,
        claim_token = v_token,
        locked_until = pg_catalog.clock_timestamp() + interval '15 minutes',
        last_error = NULL,
        updated_at = pg_catalog.clock_timestamp()
    WHERE backup_restore_objects.object_id = v_row.object_id;

    object_id := v_row.object_id;
    restore_id := v_row.restore_id;
    bucket_id := v_row.bucket_id;
    object_path := v_row.object_path;
    expected_sha256 := v_row.expected_sha256;
    expected_size_bytes := v_row.expected_size_bytes;
    claim_token := v_token;
    RETURN NEXT;
  END LOOP;

  UPDATE app_private.backup_restore_sessions s
  SET status = CASE
        WHEN EXISTS (
          SELECT 1 FROM app_private.backup_restore_objects o
          WHERE o.restore_id = s.restore_id AND o.state = 'quarantined'
        ) THEN 'review_required'
        ELSE 'resolved'
      END,
      last_activity_at = pg_catalog.clock_timestamp()
  WHERE s.status IN ('committed', 'aborted')
    AND NOT EXISTS (
      SELECT 1 FROM app_private.backup_restore_objects o
      WHERE o.restore_id = s.restore_id AND o.state IN ('pending', 'deleting')
    );

  RETURN;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.complete_backup_restore_reconciliation(
  p_object_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_restore_id uuid;
  v_bucket_id text;
  v_object_path text;
  v_updated integer;
BEGIN
  IF p_outcome NOT IN ('deleted', 'missing', 'retry', 'quarantined') THEN
    RAISE EXCEPTION 'Invalid backup restore reconciliation outcome'
      USING ERRCODE = '22023';
  END IF;

  UPDATE app_private.backup_restore_objects
  SET state = CASE
        WHEN p_outcome IN ('deleted', 'missing') THEN 'deleted'
        WHEN p_outcome = 'retry' THEN 'pending'
        ELSE 'quarantined'
      END,
      available_at = CASE
        WHEN p_outcome = 'retry' THEN pg_catalog.clock_timestamp() + interval '5 minutes'
        ELSE available_at
      END,
      claim_token = NULL,
      locked_until = NULL,
      last_error = CASE
        WHEN p_outcome IN ('retry', 'quarantined') THEN pg_catalog.left(COALESCE(p_error, 'Reconciliation requires review'), 500)
        ELSE NULL
      END,
      updated_at = pg_catalog.clock_timestamp()
  WHERE object_id = p_object_id
    AND state = 'deleting'
    AND claim_token = p_claim_token
    AND locked_until > pg_catalog.clock_timestamp()
  RETURNING restore_id, bucket_id, object_path INTO v_restore_id, v_bucket_id, v_object_path;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  IF v_updated <> 1 THEN
    RETURN false;
  END IF;

  IF p_outcome IN ('deleted', 'missing') THEN
    UPDATE app_private.backup_restore_objects
    SET state = 'deleted',
        claim_token = NULL,
        locked_until = NULL,
        last_error = NULL,
        updated_at = pg_catalog.clock_timestamp()
    WHERE bucket_id = v_bucket_id
      AND object_path = v_object_path
      AND state = 'retained';
  END IF;

  UPDATE app_private.backup_restore_sessions s
  SET status = CASE
        WHEN EXISTS (
          SELECT 1 FROM app_private.backup_restore_objects o
          WHERE o.restore_id = v_restore_id AND o.state = 'quarantined'
        ) THEN 'review_required'
        WHEN NOT EXISTS (
          SELECT 1 FROM app_private.backup_restore_objects o
          WHERE o.restore_id = v_restore_id AND o.state IN ('pending', 'deleting')
        ) THEN 'resolved'
        ELSE s.status
      END,
      last_activity_at = pg_catalog.clock_timestamp()
  WHERE s.restore_id = v_restore_id
    AND s.status IN ('committed', 'aborted', 'review_required');

  RETURN true;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.guard_backup_restore_reference_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_bucket text;
  v_path text;
BEGIN
  IF TG_TABLE_NAME = 'profiles' THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.avatar_url IS NOT DISTINCT FROM OLD.avatar_url THEN
        RETURN NEW;
      END IF;
    END IF;
    v_bucket := 'avatars';
    v_path := app_private.backup_restore_profile_avatar_path(NEW.avatar_url);
  ELSIF TG_TABLE_NAME = 'conversation_documents' THEN
    IF TG_OP = 'UPDATE' THEN
      IF NEW.storage_path IS NOT DISTINCT FROM OLD.storage_path THEN
        RETURN NEW;
      END IF;
    END IF;
    v_bucket := 'conversation-documents';
    v_path := NEW.storage_path;
  ELSE
    RETURN NEW;
  END IF;

  IF v_path IS NULL OR v_path = '' THEN
    RETURN NEW;
  END IF;

  PERFORM app_private.backup_restore_lock_path(v_bucket, v_path);

  IF EXISTS (
    SELECT 1
    FROM app_private.backup_restore_objects o
    WHERE o.bucket_id = v_bucket
      AND o.object_path = v_path
      AND o.state = 'deleting'
  ) THEN
    RAISE EXCEPTION 'Storage path is reserved for backup restore reconciliation'
      USING ERRCODE = '55000';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM storage.objects o
    WHERE o.bucket_id = v_bucket
      AND o.name = v_path
  ) THEN
    RAISE EXCEPTION 'A profile avatar or conversation document must exist in Storage before it can be referenced'
      USING ERRCODE = '55000';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION app_private.guard_backup_restore_storage_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_restore_id_text text := NEW.user_metadata->>'bizmind_restore_id';
  v_object_id_text text := NEW.user_metadata->>'bizmind_restore_object_id';
  v_sha256 text := NEW.user_metadata->>'bizmind_restore_sha256';
  v_restore_id uuid;
  v_object_id uuid;
  v_journal_state text;
BEGIN
  IF NEW.bucket_id NOT IN ('avatars', 'conversation-documents') THEN
    RETURN NEW;
  END IF;

  PERFORM app_private.backup_restore_lock_path(NEW.bucket_id, NEW.name);

  IF EXISTS (
    SELECT 1
    FROM app_private.backup_restore_objects o
    WHERE o.bucket_id = NEW.bucket_id
      AND o.object_path = NEW.name
      AND o.state = 'deleting'
  ) THEN
    RAISE EXCEPTION 'Storage path is reserved for backup restore reconciliation'
      USING ERRCODE = '55000';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM app_private.backup_restore_objects active_o
    JOIN app_private.backup_restore_sessions active_s ON active_s.restore_id = active_o.restore_id
    WHERE active_o.bucket_id = NEW.bucket_id
      AND active_o.object_path = NEW.name
      AND active_s.status = 'active'
      AND active_s.last_activity_at > pg_catalog.clock_timestamp() - interval '2 hours'
  ) AND NOT EXISTS (
    SELECT 1
    FROM app_private.backup_restore_objects active_o
    JOIN app_private.backup_restore_sessions active_s ON active_s.restore_id = active_o.restore_id
    WHERE active_o.bucket_id = NEW.bucket_id
      AND active_o.object_path = NEW.name
      AND active_o.state = 'pending'
      AND active_s.status = 'active'
      AND active_s.last_activity_at > pg_catalog.clock_timestamp() - interval '2 hours'
      AND active_o.restore_id::text = COALESCE(v_restore_id_text, '')
      AND active_o.object_id::text = COALESCE(v_object_id_text, '')
      AND active_o.expected_sha256 = COALESCE(v_sha256, '')
  ) THEN
    RAISE EXCEPTION 'Storage path is reserved by an active backup restore session'
      USING ERRCODE = '55000';
  END IF;

  IF v_restore_id_text IS NOT NULL OR v_object_id_text IS NOT NULL OR v_sha256 IS NOT NULL THEN
    BEGIN
      v_restore_id := v_restore_id_text::uuid;
      v_object_id := v_object_id_text::uuid;
    EXCEPTION WHEN invalid_text_representation THEN
      RAISE EXCEPTION 'Backup restore Storage provenance metadata is malformed'
        USING ERRCODE = '22023';
    END;

    IF v_restore_id IS NULL OR v_object_id IS NULL OR v_sha256 IS NULL THEN
      RAISE EXCEPTION 'Storage restore provenance metadata is incomplete'
        USING ERRCODE = '22023';
    END IF;

    SELECT o.state INTO v_journal_state
    FROM app_private.backup_restore_objects o
    WHERE o.restore_id = v_restore_id
      AND o.object_id = v_object_id
      AND o.bucket_id = NEW.bucket_id
      AND o.object_path = NEW.name
      AND (
        (o.state = 'pending' AND o.expected_sha256 = v_sha256)
        OR o.state IN ('retained', 'quarantined')
      );

    IF v_journal_state IS NULL THEN
      RAISE EXCEPTION 'Storage restore provenance does not match an eligible journal object'
        USING ERRCODE = '55000';
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.backup_restore_profile_avatar_path(text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.backup_restore_lock_path(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.backup_restore_path_is_referenced(text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.prepare_backup_restore_reconciliation(uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.touch_backup_restore_reconciliation(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.finish_backup_restore_reconciliation(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.claim_backup_restore_reconciliation_batch(integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.complete_backup_restore_reconciliation(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.guard_backup_restore_reference_write()
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_private.guard_backup_restore_storage_write()
  FROM PUBLIC, anon, authenticated, service_role;

DROP TRIGGER IF EXISTS guard_backup_restore_profile_avatar_reference ON public.profiles;
CREATE TRIGGER guard_backup_restore_profile_avatar_reference
BEFORE INSERT OR UPDATE OF avatar_url ON public.profiles
FOR EACH ROW
EXECUTE FUNCTION app_private.guard_backup_restore_reference_write();

DROP TRIGGER IF EXISTS guard_backup_restore_document_reference ON public.conversation_documents;
CREATE TRIGGER guard_backup_restore_document_reference
BEFORE INSERT OR UPDATE OF storage_path ON public.conversation_documents
FOR EACH ROW
EXECUTE FUNCTION app_private.guard_backup_restore_reference_write();

DROP TRIGGER IF EXISTS guard_backup_restore_storage_write ON storage.objects;
CREATE TRIGGER guard_backup_restore_storage_write
BEFORE INSERT OR UPDATE ON storage.objects
FOR EACH ROW
EXECUTE FUNCTION app_private.guard_backup_restore_storage_write();

CREATE OR REPLACE FUNCTION public.backup_restore_retain_object(
  p_restore_id uuid,
  p_object_id uuid
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.retain_backup_restore_object(p_restore_id, p_object_id);
$function$;

CREATE OR REPLACE FUNCTION public.backup_restore_prepare(
  p_restore_id uuid,
  p_objects jsonb
)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.prepare_backup_restore_reconciliation(p_restore_id, p_objects);
$function$;

CREATE OR REPLACE FUNCTION public.backup_restore_touch(p_restore_id uuid)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.touch_backup_restore_reconciliation(p_restore_id);
$function$;

CREATE OR REPLACE FUNCTION public.backup_restore_finish(
  p_restore_id uuid,
  p_status text,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.finish_backup_restore_reconciliation(p_restore_id, p_status, p_error);
$function$;

CREATE OR REPLACE FUNCTION public.claim_backup_restore_reconciliation_batch(p_limit integer DEFAULT 50)
RETURNS TABLE (
  object_id uuid,
  restore_id uuid,
  bucket_id text,
  object_path text,
  expected_sha256 text,
  expected_size_bytes bigint,
  claim_token uuid
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT * FROM app_private.claim_backup_restore_reconciliation_batch(p_limit);
$function$;

CREATE OR REPLACE FUNCTION public.complete_backup_restore_reconciliation(
  p_object_id uuid,
  p_claim_token uuid,
  p_outcome text,
  p_error text DEFAULT NULL
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT app_private.complete_backup_restore_reconciliation(
    p_object_id, p_claim_token, p_outcome, p_error
  );
$function$;

REVOKE ALL ON FUNCTION public.backup_restore_retain_object(uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.backup_restore_prepare(uuid, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.backup_restore_touch(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.backup_restore_finish(uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.claim_backup_restore_reconciliation_batch(integer)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.complete_backup_restore_reconciliation(uuid, uuid, text, text)
  FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.backup_restore_retain_object(uuid, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_prepare(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_touch(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_finish(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_backup_restore_reconciliation_batch(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_backup_restore_reconciliation(uuid, uuid, text, text) TO service_role;

-- Scheduling is deliberately separate from migration application. It reuses the
-- already-provisioned Vault-backed internal token and backend key.
CREATE OR REPLACE FUNCTION app_private.configure_backup_restore_reconciliation(p_project_url text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_project_url text := pg_catalog.rtrim(pg_catalog.btrim(p_project_url), '/');
  v_backend_key text;
  v_token text;
  v_job_id bigint;
  v_old_job_id bigint;
BEGIN
  IF session_user <> 'postgres' THEN
    RAISE EXCEPTION 'Backup restore reconciliation scheduling requires the database owner'
      USING ERRCODE = '42501';
  END IF;

  IF v_project_url IS NULL OR v_project_url NOT IN (
    'https://lvkeohpuucuklagvwpnq.supabase.co',
    'http://127.0.0.1:54321',
    'http://kong:8000'
  ) THEN
    RAISE EXCEPTION 'Unexpected Supabase project URL for backup restore reconciliation'
      USING ERRCODE = '22023';
  END IF;

  SELECT s.decrypted_secret INTO v_backend_key
  FROM vault.decrypted_secrets s
  WHERE s.name = 'message_cleanup_backend_key';

  SELECT s.decrypted_secret INTO v_token
  FROM vault.decrypted_secrets s
  WHERE s.name = 'message_cleanup_token';

  IF v_backend_key IS NULL OR v_backend_key !~ '^sb_secret_[A-Za-z0-9_-]+$'
     OR v_token IS NULL OR v_token = '' THEN
    RAISE EXCEPTION 'Existing message cleanup Vault credentials are required before scheduling restore reconciliation'
      USING ERRCODE = '22023';
  END IF;

  PERFORM app_private.set_message_cleanup_vault_secret(
    'backup_restore_reconciliation_project_url',
    v_project_url,
    'Dedicated project URL used by the Vault-backed backup restore reconciliation worker'
  );

  FOR v_old_job_id IN
    SELECT j.jobid FROM cron.job j
    WHERE j.jobname = 'backup-restore-reconciliation-worker'
  LOOP
    PERFORM cron.unschedule(v_old_job_id);
  END LOOP;

  v_job_id := cron.schedule(
    'backup-restore-reconciliation-worker',
    '*/10 * * * *',
    $command$
      SELECT net.http_post(
        url := (
          SELECT s.decrypted_secret
          FROM vault.decrypted_secrets s
          WHERE s.name = 'backup_restore_reconciliation_project_url'
        ) || '/functions/v1/backup-restore-reconcile',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', (
            SELECT s.decrypted_secret
            FROM vault.decrypted_secrets s
            WHERE s.name = 'message_cleanup_backend_key'
          ),
          'x-auto-cleanup-token', (
            SELECT s.decrypted_secret
            FROM vault.decrypted_secrets s
            WHERE s.name = 'message_cleanup_token'
          )
        ),
        body := jsonb_build_object('triggered_at', pg_catalog.clock_timestamp()),
        timeout_milliseconds := 10000
      );
    $command$
  );

  RETURN v_job_id;
END;
$function$;

REVOKE ALL ON FUNCTION app_private.configure_backup_restore_reconciliation(text)
  FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON TABLE app_private.backup_restore_sessions IS
  'Private per-account journal for crash recovery of backup-restored avatars and conversation documents.';
COMMENT ON TABLE app_private.backup_restore_objects IS
  'Private object-level journal. Only Storage objects with matching restore user_metadata and no database reference may be removed.';
COMMENT ON FUNCTION app_private.configure_backup_restore_reconciliation(text) IS
  'Owner-only explicit scheduler setup. Reuses existing message-cleanup Vault credentials; never called by this migration.';

COMMIT;
