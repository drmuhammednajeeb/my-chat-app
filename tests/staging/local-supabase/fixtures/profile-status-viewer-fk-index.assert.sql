-- Read-only postcondition for profile_status_views.viewer_id FK coverage.
-- Disposable local Supabase replay only.
DO $assert$
DECLARE
  viewer_attnum smallint;
BEGIN
  IF current_database() <> 'postgres'
     OR current_user <> 'postgres'
     OR current_setting('app.test_only_local_replay', true) <> 'enabled' THEN
    RAISE EXCEPTION 'viewer FK index assertion requires guarded disposable local replay';
  END IF;

  SELECT a.attnum::smallint
  INTO viewer_attnum
  FROM pg_attribute a
  WHERE a.attrelid = 'public.profile_status_views'::regclass
    AND a.attname = 'viewer_id'
    AND NOT a.attisdropped;

  IF viewer_attnum IS NULL THEN
    RAISE EXCEPTION 'profile_status_views.viewer_id column is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_index i
    JOIN pg_class idx ON idx.oid = i.indexrelid
    WHERE i.indrelid = 'public.profile_status_views'::regclass
      AND i.indisvalid
      AND i.indisready
      AND i.indpred IS NULL
      AND i.indexprs IS NULL
      AND i.indnkeyatts = 1
      AND i.indkey[0] = viewer_attnum
      AND idx.relname = 'profile_status_views_viewer_id_idx'
  ) THEN
    RAISE EXCEPTION 'profile_status_views.viewer_id covering index is missing or invalid';
  END IF;
END;
$assert$;
