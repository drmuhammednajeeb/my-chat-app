-- TEST ONLY: critical security paths 9/10/11/13.
-- Synthetic Auth identities and all database rows are rolled back.
BEGIN;
SELECT set_config('app.test.critical_user_a', :'direct_a_id', true);
SELECT set_config('app.test.critical_user_b', :'direct_b_id', true);
SELECT set_config('app.test.critical_user_suspended', :'direct_suspended_id', true);
SELECT set_config('app.test.critical_user_unverified', :'direct_unverified_id', true);
SELECT set_config('app.test.critical_user_unconfirmed', :'direct_unconfirmed_id', true);
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '10s';

-- Reuse the already-promoted synthetic identities from the direct-chat runtime fixture.
SELECT set_config('request.jwt.claim.sub', '', true);

DO $seed_critical_conversations$
DECLARE
  v_a uuid := current_setting('app.test.critical_user_a')::uuid;
  v_b uuid := current_setting('app.test.critical_user_b')::uuid;
  v_group uuid;
  v_direct uuid;
BEGIN
  INSERT INTO public.conversations(type,title,created_by)
  VALUES ('group','Critical security runtime group',v_a)
  RETURNING id INTO v_group;
  INSERT INTO public.conversation_members(conversation_id,user_id,role)
  VALUES (v_group,v_a,'owner'),(v_group,v_b,'member'),
         (v_group,current_setting('app.test.critical_user_unverified')::uuid,'admin');

  INSERT INTO public.conversations(type,title,created_by)
  VALUES ('direct',NULL,v_a)
  RETURNING id INTO v_direct;
  INSERT INTO public.conversation_members(conversation_id,user_id,role)
  VALUES (v_direct,v_a,'member'),(v_direct,v_b,'member');

  PERFORM set_config('app.test.critical_group_id',v_group::text,true);
  PERFORM set_config('app.test.critical_direct_id',v_direct::text,true);
END;
$seed_critical_conversations$;

-- The attachment-path guard requires a real chat-media object.
INSERT INTO storage.objects(bucket_id,name,metadata)
VALUES (
  'chat-media',
  current_setting('app.test.critical_group_id') || '/'
    || current_setting('app.test.critical_user_b') || '/quote-only.png',
  '{}'::jsonb
);

-- Seed authoritative group source messages as their actual sender.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.critical_user_b'),true);
INSERT INTO public.chat_messages(conversation_id,sender_id,content)
VALUES (
  current_setting('app.test.critical_group_id')::uuid,
  current_setting('app.test.critical_user_b')::uuid,
  'Authoritative source quote'
);
INSERT INTO public.chat_messages(conversation_id,sender_id,content)
VALUES (
  current_setting('app.test.critical_group_id')::uuid,
  current_setting('app.test.critical_user_b')::uuid,
  '[[bizmind-sticker:❤️]]'
);
INSERT INTO public.chat_messages(conversation_id,sender_id,content)
VALUES (
  current_setting('app.test.critical_group_id')::uuid,
  current_setting('app.test.critical_user_b')::uuid,
  '[[😎:bizmind-sticker]]'
);
INSERT INTO public.chat_messages(conversation_id,sender_id,content)
VALUES (
  current_setting('app.test.critical_group_id')::uuid,
  current_setting('app.test.critical_user_b')::uuid,
  repeat('😀',181)
);
INSERT INTO public.chat_messages(conversation_id,sender_id,content,attachment_path)
VALUES (
  current_setting('app.test.critical_group_id')::uuid,
  current_setting('app.test.critical_user_b')::uuid,
  '',
  current_setting('app.test.critical_group_id') || '/' ||
    current_setting('app.test.critical_user_b') || '/quote-only.png'
);
RESET ROLE;

-- Authenticated probes cover private RPC wrappers, expiry, deletion ownership,
-- and server-derived private-reply previews.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.critical_user_a'),true);

DO $critical_security_runtime$
DECLARE
  v_a uuid := current_setting('app.test.critical_user_a')::uuid;
  v_b uuid := current_setting('app.test.critical_user_b')::uuid;
  v_group uuid := current_setting('app.test.critical_group_id')::uuid;
  v_direct uuid := current_setting('app.test.critical_direct_id')::uuid;
  v_source_plain uuid;
  v_source_sticker uuid;
  v_source_legacy uuid;
  v_source_attachment uuid;
  v_source_long uuid;
  v_direct_message uuid;
  v_status_a uuid;
  v_status_b uuid;
  v_expiry timestamptz;
  v_count integer;
  v_rejected boolean;
  v_security_definer boolean;
  v_function_owner text;
BEGIN
  IF NOT app_private.is_active_verified_member() THEN
    RAISE EXCEPTION 'synthetic test user must satisfy strict verified membership';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('app.test.critical_user_unverified'),true);
  IF app_private.is_active_verified_member() THEN
    RAISE EXCEPTION 'unverified synthetic member passed strict eligibility';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('app.test.critical_user_unconfirmed'),true);
  IF app_private.is_active_verified_member() THEN
    RAISE EXCEPTION 'unconfirmed synthetic member passed strict eligibility';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('app.test.critical_user_suspended'),true);
  IF app_private.is_active_verified_member() THEN
    RAISE EXCEPTION 'suspended synthetic member passed strict eligibility';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',v_a::text,true);
  IF NOT app_private.can_manage_conversation(v_group) THEN
    RAISE EXCEPTION 'eligible group owner was denied group management';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',current_setting('app.test.critical_user_unverified'),true);
  IF app_private.can_manage_conversation(v_group) THEN
    RAISE EXCEPTION 'unverified group administrator passed management eligibility';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',v_a::text,true);

  -- All five public RPC entry points are invoker wrappers; their private
  -- implementations remain SECURITY DEFINER and owned by postgres.
  SELECT p.prosecdef, pg_get_userbyid(p.proowner)
    INTO v_security_definer, v_function_owner
  FROM pg_proc p WHERE p.oid='public.create_profile_status(text,text,text,text,uuid[])'::regprocedure;
  IF v_security_definer OR v_function_owner <> 'postgres' THEN
    RAISE EXCEPTION 'public.create_profile_status must be a postgres-owned SECURITY INVOKER wrapper';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid='app_private.create_profile_status_impl(text,text,text,text,uuid[])'::regprocedure) THEN
    RAISE EXCEPTION 'private create_profile_status implementation must remain SECURITY DEFINER';
  END IF;
  IF (SELECT prosecdef FROM pg_proc WHERE oid='public.delete_message_secure(uuid)'::regprocedure) THEN
    RAISE EXCEPTION 'public.delete_message_secure must be SECURITY INVOKER';
  END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid='app_private.delete_message_secure_impl(uuid)'::regprocedure) THEN
    RAISE EXCEPTION 'private delete_message implementation must remain SECURITY DEFINER';
  END IF;
  IF has_function_privilege('anon','app_private.is_active_verified_member()','EXECUTE')
     OR NOT has_function_privilege('authenticated','app_private.is_active_verified_member()','EXECUTE')
     OR has_function_privilege('anon','public.create_profile_status(text,text,text,text,uuid[])','EXECUTE')
     OR has_function_privilege('anon','app_private.create_profile_status_impl(text,text,text,text,uuid[])','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.create_profile_status(text,text,text,text,uuid[])','EXECUTE')
     OR NOT has_function_privilege('authenticated','app_private.create_profile_status_impl(text,text,text,text,uuid[])','EXECUTE') THEN
    RAISE EXCEPTION 'Status RPC execute ACL is broader or narrower than intended';
  END IF;

  SELECT p.prosecdef, pg_get_userbyid(p.proowner)
    INTO v_security_definer, v_function_owner
  FROM pg_proc p WHERE p.oid='app_private.transfer_group_ownership_impl(uuid,uuid)'::regprocedure;
  IF NOT v_security_definer OR v_function_owner <> 'postgres' THEN
    RAISE EXCEPTION 'Ownership transfer implementation must be postgres-owned SECURITY DEFINER';
  END IF;
  IF position('FOR SHARE OF p, u' IN pg_get_functiondef('app_private.transfer_group_ownership_impl(uuid,uuid)'::regprocedure)) = 0
     OR position('FOR UPDATE' IN pg_get_functiondef('app_private.transfer_group_ownership_impl(uuid,uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'Ownership transfer must lock caller/target membership and owner/member rows';
  END IF;

  -- Status expiry is server-derived and direct INSERT/UPDATE are unavailable.
  v_status_a := public.create_profile_status('Expiry invariant probe',NULL,NULL,'all','{}'::uuid[]);
  IF NOT EXISTS (
    SELECT 1 FROM public.profile_statuses
    WHERE id=v_status_a AND expires_at = created_at + interval '24 hours'
  ) THEN
    RAISE EXCEPTION 'Profile status expiry is not exactly 24 hours from server created_at';
  END IF;
  IF has_table_privilege('authenticated','public.profile_statuses','INSERT')
     OR has_table_privilege('authenticated','public.profile_statuses','UPDATE') THEN
    RAISE EXCEPTION 'Authenticated clients retain direct INSERT or UPDATE on profile_statuses';
  END IF;
  v_rejected := false;
  BEGIN
    INSERT INTO public.profile_statuses(user_id,content)
    VALUES(v_a,'Forged expiry insert');
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Direct profile status INSERT was not denied';
  END IF;
  v_rejected := false;
  BEGIN
    UPDATE public.profile_statuses SET expires_at = now() + interval '90 days'
    WHERE id=v_status_a;
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Direct profile status expiry UPDATE was not denied';
  END IF;

  -- A cannot delete B's status; B can delete only their own status.
  PERFORM set_config('request.jwt.claim.sub',v_b::text,true);
  v_status_b := public.create_profile_status('Other owner status',NULL,NULL,'all','{}'::uuid[]);
  PERFORM set_config('request.jwt.claim.sub',v_a::text,true);
  DELETE FROM public.profile_statuses WHERE id=v_status_b;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 OR NOT EXISTS(SELECT 1 FROM public.profile_statuses WHERE id=v_status_b) THEN
    RAISE EXCEPTION 'A member deleted another member profile status';
  END IF;
  DELETE FROM public.profile_statuses WHERE id=v_status_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Status owner could not delete their own status';
  END IF;

  -- Resolve source messages and validate that client-supplied quoted_content
  -- exactly matches the database-computed preview.
  SELECT id INTO STRICT v_source_plain FROM public.chat_messages
  WHERE conversation_id=v_group AND sender_id=v_b AND content='Authoritative source quote';
  SELECT id INTO STRICT v_source_sticker FROM public.chat_messages
  WHERE conversation_id=v_group AND sender_id=v_b AND content='[[bizmind-sticker:❤️]]';
  SELECT id INTO STRICT v_source_legacy FROM public.chat_messages
  WHERE conversation_id=v_group AND sender_id=v_b AND content='[[😎:bizmind-sticker]]';
  SELECT id INTO STRICT v_source_attachment FROM public.chat_messages
  WHERE conversation_id=v_group AND sender_id=v_b AND attachment_path IS NOT NULL;
  SELECT id INTO STRICT v_source_long FROM public.chat_messages
  WHERE conversation_id=v_group AND sender_id=v_b AND content=repeat('😀',181);

  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES(v_direct,v_a,'Private reply')
  RETURNING id INTO v_direct_message;
  INSERT INTO public.private_reply_contexts(
    direct_message_id,direct_conversation_id,sender_id,source_conversation_id,
    source_message_id,quoted_content,quoted_sender_id
  ) VALUES (
    v_direct_message,v_direct,v_a,v_group,v_source_plain,
    'Authoritative source quote',v_b
  );

  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES(v_direct,v_a,'Sticker reply')
  RETURNING id INTO v_direct_message;
  INSERT INTO public.private_reply_contexts(
    direct_message_id,direct_conversation_id,sender_id,source_conversation_id,
    source_message_id,quoted_content,quoted_sender_id
  ) VALUES (
    v_direct_message,v_direct,v_a,v_group,v_source_sticker,'ملصق ❤️',v_b
  );

  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES(v_direct,v_a,'Legacy sticker reply')
  RETURNING id INTO v_direct_message;
  INSERT INTO public.private_reply_contexts(
    direct_message_id,direct_conversation_id,sender_id,source_conversation_id,
    source_message_id,quoted_content,quoted_sender_id
  ) VALUES (
    v_direct_message,v_direct,v_a,v_group,v_source_legacy,'ملصق 😎',v_b
  );

  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES(v_direct,v_a,'Attachment reply')
  RETURNING id INTO v_direct_message;
  INSERT INTO public.private_reply_contexts(
    direct_message_id,direct_conversation_id,sender_id,source_conversation_id,
    source_message_id,quoted_content,quoted_sender_id
  ) VALUES (
    v_direct_message,v_direct,v_a,v_group,v_source_attachment,'مرفق',v_b
  );

  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES(v_direct,v_a,'Long Unicode reply')
  RETURNING id INTO v_direct_message;
  INSERT INTO public.private_reply_contexts(
    direct_message_id,direct_conversation_id,sender_id,source_conversation_id,
    source_message_id,quoted_content,quoted_sender_id
  ) VALUES (
    v_direct_message,v_direct,v_a,v_group,v_source_long,repeat('😀',180),v_b
  );

  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES(v_direct,v_a,'Forged quote reply')
  RETURNING id INTO v_direct_message;
  v_rejected := false;
  BEGIN
    INSERT INTO public.private_reply_contexts(
      direct_message_id,direct_conversation_id,sender_id,source_conversation_id,
      source_message_id,quoted_content,quoted_sender_id
    ) VALUES (
      v_direct_message,v_direct,v_a,v_group,v_source_plain,'Forged client quote',v_b
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Forged quoted_content was accepted by private reply context RLS';
  END IF;

  IF has_table_privilege('authenticated','public.private_reply_contexts','UPDATE')
     OR has_table_privilege('authenticated','public.private_reply_contexts','DELETE') THEN
    RAISE EXCEPTION 'Authenticated users must not mutate or delete private reply contexts';
  END IF;
END;
$critical_security_runtime$;

RESET ROLE;
ROLLBACK;
