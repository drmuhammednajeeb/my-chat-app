-- TEST ONLY: rollback-only CRUD/RPC compatibility after the least-privilege overlay.
-- Requires the synthetic active direct-chat identities and the completed RLS overlay.
-- All inserted rows and the direct conversation are rolled back.
BEGIN;
SELECT set_config('app.test.direct_a_id', :'direct_a_id', true);
SELECT set_config('app.test.direct_b_id', :'direct_b_id', true);
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '10s';
-- Seed a synthetic group owned by direct_a with direct_b as an administrator.
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
-- This setup runs as the disposable local postgres role before API role switching.
DO $seed_rpc_group$
DECLARE
  v_group uuid;
  v_user_a uuid := current_setting('app.test.direct_a_id')::uuid;
  v_user_b uuid := current_setting('app.test.direct_b_id')::uuid;
BEGIN
  INSERT INTO public.conversations(type,title,created_by)
  VALUES ('group','Privileged RPC membership probe',v_user_a)
  RETURNING id INTO v_group;
  INSERT INTO public.conversation_members(conversation_id,user_id,role)
  VALUES (v_group,v_user_a,'owner'),(v_group,v_user_b,'admin');
  PERFORM set_config('app.test.rpc_group_id',v_group::text,true);
END;
$seed_rpc_group$;

-- Create a real private channel and bearer invite as an eligible authenticated owner.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
DO $seed_rpc_channel$
DECLARE
  v_channel uuid;
  v_public_channel uuid;
  v_token text;
BEGIN
  v_channel := public.create_private_channel('Privileged RPC membership probe','');
  v_public_channel := public.create_channel('Privileged RPC public channel probe','',true);
  v_token := public.create_channel_invite(v_channel);
  PERFORM set_config('app.test.rpc_channel_id',v_channel::text,true);
  PERFORM set_config('app.test.rpc_public_channel_id',v_public_channel::text,true);
  PERFORM set_config('app.test.rpc_invite_token',v_token,true);
END;
$seed_rpc_channel$;

-- A suspended user must not join by bearer invite or create a private channel.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
UPDATE public.profiles
SET membership_status='suspended'
WHERE id=current_setting('app.test.direct_b_id')::uuid;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_b_id'),true);
DO $inactive_invite_join$
DECLARE
  v_rejected boolean := false;
  v_channel uuid := current_setting('app.test.rpc_channel_id')::uuid;
  v_token text := current_setting('app.test.rpc_invite_token');
BEGIN
  IF app_private.lock_active_member() THEN
    RAISE EXCEPTION 'Suspended member was reported as eligible by lock_active_member';
  END IF;

  BEGIN
    PERFORM public.join_channel_by_invite(v_token);
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended member was allowed to join a channel by invite';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id=v_channel
      AND user_id=current_setting('app.test.direct_b_id')::uuid
  ) THEN
    RAISE EXCEPTION 'Suspended member was inserted into the invited channel';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.join_public_channel(current_setting('app.test.rpc_public_channel_id')::uuid);
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended member was allowed to join a public channel';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id=current_setting('app.test.rpc_public_channel_id')::uuid
      AND user_id=current_setting('app.test.direct_b_id')::uuid
  ) THEN
    RAISE EXCEPTION 'Suspended member was inserted into the public channel';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.create_private_channel('Should be rejected','');
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended member was allowed to create a private channel';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.create_channel('Should be rejected','',true);
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended member was allowed to create a public channel';
  END IF;
END;
$inactive_invite_join$;

-- Restore direct_b and suspend the owner. Invite creation and ownership transfer
-- must both fail before any privileged mutation is made.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
UPDATE public.profiles
SET membership_status='active'
WHERE id=current_setting('app.test.direct_b_id')::uuid;
UPDATE public.profiles
SET membership_status='suspended'
WHERE id=current_setting('app.test.direct_a_id')::uuid;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
DO $inactive_owner_actions$
DECLARE
  v_rejected boolean := false;
  v_channel uuid := current_setting('app.test.rpc_channel_id')::uuid;
  v_group uuid := current_setting('app.test.rpc_group_id')::uuid;
  v_new_owner uuid := current_setting('app.test.direct_b_id')::uuid;
BEGIN
  BEGIN
    PERFORM public.create_channel_invite(v_channel);
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended channel owner was allowed to create an invite';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.transfer_group_ownership(v_group,v_new_owner);
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended group owner was allowed to transfer ownership';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.set_conversation_image(v_group,NULL);
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended group owner was allowed to change the conversation image';
  END IF;
END;
$inactive_owner_actions$;

RESET ROLE;
DO $assert_roles_after_inactive_owner$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id=current_setting('app.test.rpc_group_id')::uuid
      AND user_id=current_setting('app.test.direct_a_id')::uuid
      AND role='owner'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id=current_setting('app.test.rpc_group_id')::uuid
      AND user_id=current_setting('app.test.direct_b_id')::uuid
      AND role='admin'
  ) THEN
    RAISE EXCEPTION 'Rejected ownership transfer changed group roles';
  END IF;
END;
$assert_roles_after_inactive_owner$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
UPDATE public.profiles
SET membership_status='active'
WHERE id=current_setting('app.test.direct_a_id')::uuid;

-- An active owner must not transfer ownership to a suspended administrator.
RESET ROLE;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
UPDATE public.profiles
SET membership_status='suspended'
WHERE id=current_setting('app.test.direct_b_id')::uuid;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
DO $inactive_new_owner$
DECLARE
  v_rejected boolean := false;
  v_group uuid := current_setting('app.test.rpc_group_id')::uuid;
  v_new_owner uuid := current_setting('app.test.direct_b_id')::uuid;
BEGIN
  BEGIN
    PERFORM public.transfer_group_ownership(v_group,v_new_owner);
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Active group owner was allowed to transfer ownership to a suspended administrator';
  END IF;
END;
$inactive_new_owner$;

RESET ROLE;
DO $assert_roles_after_inactive_target$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id=current_setting('app.test.rpc_group_id')::uuid
      AND user_id=current_setting('app.test.direct_a_id')::uuid
      AND role='owner'
  ) OR NOT EXISTS (
    SELECT 1 FROM public.conversation_members
    WHERE conversation_id=current_setting('app.test.rpc_group_id')::uuid
      AND user_id=current_setting('app.test.direct_b_id')::uuid
      AND role='admin'
  ) THEN
    RAISE EXCEPTION 'Rejected transfer to inactive administrator changed group roles';
  END IF;
END;
$assert_roles_after_inactive_target$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
UPDATE public.profiles
SET membership_status='active'
WHERE id=current_setting('app.test.direct_b_id')::uuid;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);

DO $crud_compatibility$
DECLARE
  v_user_a uuid := current_setting('app.test.direct_a_id')::uuid;
  v_user_b uuid := current_setting('app.test.direct_b_id')::uuid;
  v_conversation uuid;
  v_message uuid;
  v_list uuid;
  v_count integer;
  v_rejected boolean;
BEGIN
  -- Two-account user-directory RLS contract: active authenticated members may
  -- discover each other's public directory profiles, while the directory query
  -- excludes the current viewer. This is discoverability, not private-row isolation.
  SELECT count(*) INTO v_count
  FROM public.profiles
  WHERE id <> v_user_a AND id = v_user_b;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Account A could not discover Account B through the authenticated directory policy';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.profiles
  WHERE id <> v_user_a AND id = v_user_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Account A directory query included its own profile';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',v_user_b::text,true);
  SELECT count(*) INTO v_count
  FROM public.profiles
  WHERE id <> v_user_b AND id = v_user_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Account B could not discover Account A through the authenticated directory policy';
  END IF;
  SELECT count(*) INTO v_count
  FROM public.profiles
  WHERE id <> v_user_b AND id = v_user_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Account B directory query included its own profile';
  END IF;
  PERFORM set_config('request.jwt.claim.sub',v_user_a::text,true);

  -- Real RPC path: create/reuse a direct conversation for two eligible synthetic users.
  v_conversation := public.get_or_create_direct_conversation(v_user_b);
  IF v_conversation IS NULL THEN
    RAISE EXCEPTION 'Direct conversation RPC returned NULL';
  END IF;

  -- Real message INSERT path, including SECURITY DEFINER triggers.
  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES(v_conversation,v_user_a,'RLS runtime CRUD probe')
  RETURNING id INTO v_message;

  -- Chat list create/read/update/delete path.
  INSERT INTO public.chat_lists(user_id,name)
  VALUES(v_user_a,'RLS Runtime Probe')
  RETURNING id INTO v_list;

  IF NOT EXISTS (
    SELECT 1 FROM public.chat_lists WHERE id=v_list AND user_id=v_user_a
  ) THEN
    RAISE EXCEPTION 'Owner cannot read own chat list after overlay';
  END IF;

  UPDATE public.chat_lists SET name='RLS Runtime Probe Updated'
  WHERE id=v_list AND user_id=v_user_a;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Owner cannot update own chat list after overlay';
  END IF;

  -- The UI uses ON CONFLICT upsert for chat_list_items; UPDATE privilege is required.
  INSERT INTO public.chat_list_items(user_id,list_id,conversation_id)
  VALUES(v_user_a,v_list,v_conversation)
  ON CONFLICT(user_id,list_id,conversation_id)
  DO UPDATE SET created_at=EXCLUDED.created_at;
  INSERT INTO public.chat_list_items(user_id,list_id,conversation_id)
  VALUES(v_user_a,v_list,v_conversation)
  ON CONFLICT(user_id,list_id,conversation_id)
  DO UPDATE SET created_at=EXCLUDED.created_at;

  -- The UI uses ON CONFLICT upsert for user_message_stars; UPDATE must remain granted.
  INSERT INTO public.user_message_stars(user_id,conversation_id,message_id)
  VALUES(v_user_a,v_conversation,v_message)
  ON CONFLICT(user_id,message_id)
  DO UPDATE SET created_at=EXCLUDED.created_at;
  INSERT INTO public.user_message_stars(user_id,conversation_id,message_id)
  VALUES(v_user_a,v_conversation,v_message)
  ON CONFLICT(user_id,message_id)
  DO UPDATE SET created_at=EXCLUDED.created_at;

  -- The invoker RPC must still append its policy-gated audit row and update the message.
  PERFORM public.edit_message_secure(v_message,'RLS runtime CRUD probe edited',0);
  IF NOT EXISTS (
    SELECT 1 FROM public.message_edit_history
    WHERE message_id=v_message AND editor_id=v_user_a AND revision_number=1
  ) THEN
    RAISE EXCEPTION 'edit_message_secure did not persist its audit row';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_messages
    WHERE id=v_message AND content='RLS runtime CRUD probe edited' AND edit_revision=1
  ) THEN
    RAISE EXCEPTION 'edit_message_secure did not update the message';
  END IF;

  -- The same audit table must reject direct INSERT without the secure-edit guard.
  v_rejected := false;
  BEGIN
    INSERT INTO public.message_edit_history(
      message_id,editor_id,old_content,new_content,revision_number,edited_at
    ) VALUES(
      v_message,v_user_a,'forged old','forged new',99,now()
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Direct message_edit_history INSERT bypassed the secure-edit guard';
  END IF;

  -- A second active member must not read or mutate the first user's private chat list.
  PERFORM set_config('request.jwt.claim.sub',v_user_b::text,true);
  IF EXISTS (SELECT 1 FROM public.chat_lists WHERE id=v_list) THEN
    RAISE EXCEPTION 'Cross-user chat list read was not isolated';
  END IF;
  UPDATE public.chat_lists SET name='cross-user mutation' WHERE id=v_list;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Cross-user chat list update was not isolated';
  END IF;

  v_rejected := false;
  BEGIN
    INSERT INTO public.chat_lists(user_id,name)
    VALUES(v_user_a,'cross-user insert attempt');
  EXCEPTION WHEN insufficient_privilege THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Cross-user chat list INSERT was accepted';
  END IF;

  -- A conversation member may read the message, but not another author's edit history.
  IF EXISTS (
    SELECT 1 FROM public.message_edit_history WHERE message_id=v_message
  ) THEN
    RAISE EXCEPTION 'Non-author can read another member edit history';
  END IF;

  -- Return to the owner and verify normal DELETE paths still work.
  PERFORM set_config('request.jwt.claim.sub',v_user_a::text,true);
  DELETE FROM public.chat_list_items
  WHERE user_id=v_user_a AND list_id=v_list AND conversation_id=v_conversation;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Owner cannot delete own chat list item after overlay';
  END IF;

  DELETE FROM public.user_message_stars
  WHERE user_id=v_user_a AND message_id=v_message;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Owner cannot remove own starred message after overlay';
  END IF;

  DELETE FROM public.chat_lists WHERE id=v_list;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Owner cannot delete own chat list after overlay';
  END IF;
END
$crud_compatibility$;

RESET ROLE;
ROLLBACK;
