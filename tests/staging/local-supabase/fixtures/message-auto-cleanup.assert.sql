-- Disposable-local postconditions for the 100-hour message/media cleanup migration.
DO $assert$
DECLARE
  v_reply_delete_action "char";
  v_notification_delete_action "char";
  v_purge_definition text;
  v_config_definition text;
  v_claim_acl boolean;
  v_queue_rls boolean;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='public' AND table_name='conversations'
      AND column_name='is_official' AND is_nullable='NO'
  ) THEN
    RAISE EXCEPTION 'conversations.is_official is missing or nullable';
  END IF;

  IF to_regclass('app_private.message_cleanup_queue') IS NULL THEN
    RAISE EXCEPTION 'private message cleanup queue is missing';
  END IF;

  SELECT c.confdeltype INTO v_reply_delete_action
  FROM pg_catalog.pg_constraint c
  WHERE c.conrelid='public.chat_messages'::regclass
    AND c.conname='chat_messages_reply_to_fkey';

  IF v_reply_delete_action IS DISTINCT FROM 'n' THEN
    RAISE EXCEPTION 'reply_to must remain SET NULL to preserve separately authored newer replies';
  END IF;

  SELECT c.confdeltype INTO v_notification_delete_action
  FROM pg_catalog.pg_constraint c
  WHERE c.conrelid='public.user_notifications'::regclass
    AND c.conname='user_notifications_message_id_fkey';

  IF v_notification_delete_action IS DISTINCT FROM 'c' THEN
    RAISE EXCEPTION 'message notifications must cascade with their parent message';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid='public.message_reactions'::regclass
      AND conname='message_reactions_message_id_fkey'
      AND confdeltype='c'
  ) THEN
    RAISE EXCEPTION 'message reaction cascade is missing';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    WHERE c.contype='f'
      AND c.confrelid='public.chat_messages'::regclass
      AND c.conname <> 'chat_messages_reply_to_fkey'
      AND c.confdeltype <> 'c'
  ) THEN
    RAISE EXCEPTION 'a child table referencing chat_messages does not cascade on delete';
  END IF;

  SELECT c.relrowsecurity INTO v_queue_rls
  FROM pg_catalog.pg_class c
  WHERE c.oid='app_private.message_cleanup_queue'::regclass;

  IF NOT v_queue_rls THEN
    RAISE EXCEPTION 'private cleanup queue must have RLS enabled';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='app_private' AND table_name='message_cleanup_queue'
      AND column_name='claim_token' AND data_type='uuid'
  ) THEN
    RAISE EXCEPTION 'cleanup queue claim_token UUID fencing column is missing';
  END IF;

  -- Every public worker RPC is service-role-only; neither browser role nor
  -- PUBLIC may invoke queue mutation or claim operations.
  IF has_function_privilege('anon','public.claim_message_cleanup_batch(integer)','EXECUTE')
     OR has_function_privilege('authenticated','public.claim_message_cleanup_batch(integer)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.claim_message_cleanup_batch(integer)','EXECUTE')
     OR has_function_privilege('anon','public.mark_message_cleanup_storage_deleted(bigint[],uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.mark_message_cleanup_storage_deleted(bigint[],uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.mark_message_cleanup_storage_deleted(bigint[],uuid)','EXECUTE')
     OR has_function_privilege('anon','public.release_message_cleanup_batch(bigint[],text,uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.release_message_cleanup_batch(bigint[],text,uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.release_message_cleanup_batch(bigint[],text,uuid)','EXECUTE')
     OR has_function_privilege('anon','public.complete_message_cleanup_batch(bigint[],uuid)','EXECUTE')
     OR has_function_privilege('authenticated','public.complete_message_cleanup_batch(bigint[],uuid)','EXECUTE')
     OR NOT has_function_privilege('service_role','public.complete_message_cleanup_batch(bigint[],uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'cleanup worker RPC ACLs must deny anon/authenticated and grant service_role only';
  END IF;

  IF has_function_privilege('service_role','app_private.claim_message_cleanup_batch(integer)','EXECUTE')
     OR has_function_privilege('service_role','app_private.mark_message_cleanup_storage_deleted(bigint[],uuid)','EXECUTE')
     OR has_function_privilege('service_role','app_private.release_message_cleanup_batch(bigint[],text,uuid)','EXECUTE')
     OR has_function_privilege('service_role','app_private.complete_message_cleanup_batch(bigint[],uuid)','EXECUTE')
     OR has_function_privilege('service_role','app_private.enqueue_orphan_cleanup_path(text)','EXECUTE')
     OR has_function_privilege('service_role','app_private.guard_message_attachment_cleanup_path()','EXECUTE') THEN
    RAISE EXCEPTION 'private cleanup implementation functions must not be directly executable by service_role';
  END IF;

  SELECT pg_catalog.pg_get_functiondef('app_private.purge_expired_chat_messages()'::regprocedure)
  INTO v_purge_definition;

  IF position('enqueue_expired_chat_messages' in v_purge_definition) = 0
     OR position('DELETE FROM PUBLIC.CHAT_MESSAGES' in upper(v_purge_definition)) > 0
     OR position('DELETE FROM STORAGE.OBJECTS' in upper(v_purge_definition)) > 0 THEN
    RAISE EXCEPTION 'legacy purge function still performs destructive SQL deletes';
  END IF;

  SELECT has_function_privilege('authenticated','public.claim_message_cleanup_batch(integer)','EXECUTE')
  INTO v_claim_acl;

  IF v_claim_acl THEN
    RAISE EXCEPTION 'authenticated must not execute the cleanup worker RPC';
  END IF;

  IF NOT has_function_privilege('service_role','public.claim_message_cleanup_batch(integer)','EXECUTE') THEN
    RAISE EXCEPTION 'service_role must execute the cleanup worker RPC';
  END IF;
  SELECT pg_catalog.pg_get_functiondef('app_private.configure_message_auto_cleanup(text)'::regprocedure)
  INTO v_config_definition;

  IF position('session_user <> ''postgres''' IN v_config_definition) = 0
     OR position('timeout_milliseconds := 10000' IN v_config_definition) = 0
     OR position('message_cleanup_backend_key' IN v_config_definition) = 0 THEN
    RAISE EXCEPTION 'cleanup scheduler must remain owner-only, Vault-backed, and use a 10-second HTTP timeout';
  END IF;
END;
$assert$;
