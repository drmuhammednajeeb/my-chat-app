-- TEST-ONLY: disposable local Supabase post-migration catalog and ACL assertions.
-- Never apply this fixture to a hosted or production database.
DO $assert$
DECLARE
  v_config text[];
  v_storage_guard text;
BEGIN
  IF pg_catalog.to_regclass('app_private.backup_restore_sessions') IS NULL
     OR pg_catalog.to_regclass('app_private.backup_restore_objects') IS NULL THEN
    RAISE EXCEPTION 'Backup restore journal tables are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = 'public.profiles'::regclass
      AND t.tgname = 'guard_backup_restore_profile_avatar_reference'
      AND NOT t.tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = 'public.conversation_documents'::regclass
      AND t.tgname = 'guard_backup_restore_document_reference'
      AND NOT t.tgisinternal
  ) OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = 'storage.objects'::regclass
      AND t.tgname = 'guard_backup_restore_storage_write'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'Backup restore path-fencing triggers are incomplete';
  END IF;

  SELECT pg_catalog.pg_get_functiondef(
    'app_private.guard_backup_restore_storage_write()'::regprocedure
  ) INTO v_storage_guard;
  IF pg_catalog.strpos(v_storage_guard, 'o.state = ''pending''') = 0
     OR pg_catalog.strpos(v_storage_guard, 'o.expected_sha256 = v_sha256') = 0
     OR pg_catalog.strpos(v_storage_guard, 'o.state IN (''retained'', ''quarantined'')') > 0 THEN
    RAISE EXCEPTION 'Storage provenance must authorize writes only for pending journal objects with an exact digest';
  END IF;

  IF has_table_privilege('anon', 'app_private.backup_restore_sessions', 'SELECT')
     OR has_table_privilege('authenticated', 'app_private.backup_restore_sessions', 'SELECT')
     OR has_table_privilege('service_role', 'app_private.backup_restore_objects', 'SELECT') THEN
    RAISE EXCEPTION 'Private backup restore journal tables are directly accessible';
  END IF;

  IF has_function_privilege('anon', 'public.backup_restore_prepare(uuid,jsonb)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.backup_restore_prepare(uuid,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.backup_restore_prepare(uuid,jsonb)', 'EXECUTE')
     OR has_function_privilege('service_role', 'public.backup_restore_retain_object(uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.backup_restore_retain_object(uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.claim_backup_restore_reconciliation_batch(integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.claim_backup_restore_reconciliation_batch(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.complete_backup_restore_reconciliation(uuid,uuid,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.complete_backup_restore_reconciliation(uuid,uuid,text,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Backup restore journal RPC ACL boundary is incorrect';
  END IF;

  SELECT p.proconfig INTO v_config
  FROM pg_catalog.pg_proc p
  WHERE p.oid = 'public.backup_restore_prepare(uuid,jsonb)'::regprocedure;
  IF v_config IS NULL OR NOT ('search_path=""' = ANY(v_config)) THEN
    RAISE EXCEPTION 'Authenticated restore journal RPC must pin an empty search_path';
  END IF;

  IF has_function_privilege('anon', 'app_private.configure_backup_restore_reconciliation(text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'app_private.configure_backup_restore_reconciliation(text)', 'EXECUTE')
     OR has_function_privilege('service_role', 'app_private.configure_backup_restore_reconciliation(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Backup restore scheduler configuration must remain owner-only';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    WHERE p.oid IN (
      'public.backup_restore_prepare(uuid,jsonb)'::regprocedure,
      'public.backup_restore_touch(uuid)'::regprocedure,
      'public.backup_restore_finish(uuid,text,text)'::regprocedure,
      'public.backup_restore_retain_object(uuid,uuid)'::regprocedure,
      'public.backup_restore_retain_object(uuid,uuid)'::regprocedure,
      'public.claim_backup_restore_reconciliation_batch(integer)'::regprocedure,
      'public.complete_backup_restore_reconciliation(uuid,uuid,text,text)'::regprocedure
    )
      AND NOT p.prosecdef
  ) THEN
    RAISE EXCEPTION 'Backup restore journal RPCs must use their reviewed SECURITY DEFINER wrappers';
  END IF;
END;
$assert$;

-- The existing message cleanup subsystem remains separate and retains its
-- 100-hour policy. No new queue or DELETE against storage.objects is introduced.
DO $scope$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_proc p
    WHERE p.oid = 'app_private.enqueue_expired_chat_messages()'::regprocedure
  ) THEN
    RAISE EXCEPTION 'Existing message cleanup subsystem is missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger t
    WHERE t.tgrelid = 'storage.objects'::regclass
      AND t.tgname = 'guard_backup_restore_storage_write'
  ) THEN
    RAISE EXCEPTION 'Restore Storage write fence is missing';
  END IF;
END;
$scope$;
