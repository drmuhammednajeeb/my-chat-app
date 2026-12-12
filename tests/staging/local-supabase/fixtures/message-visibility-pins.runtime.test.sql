-- TEST ONLY: authenticated two-user integration for per-user message visibility,
-- per-user conversation pins, and the 15-minute author-only secure deletion RPC.
-- All Auth-owned records and conversation changes are rolled back.
BEGIN;
SELECT set_config('app.test.direct_a_id', :'direct_a_id', true);
SELECT set_config('app.test.direct_b_id', :'direct_b_id', true);
SET LOCAL statement_timeout = '30s';
SET LOCAL lock_timeout = '10s';
-- Promote both synthetic members through the real admin RPC, then seed a
-- two-member group as the disposable postgres role. All changes are rolled back.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
SELECT public.admin_set_member_official_number(
  current_setting('app.test.direct_a_id')::uuid, '971001000002');
SELECT public.admin_set_member_official_number(
  current_setting('app.test.direct_b_id')::uuid, '971001000003');
RESET ROLE;
SELECT set_config('request.jwt.claim.sub', '', true);

DO $seed_message_visibility_conversation$
DECLARE
  v_conversation uuid;
  v_user_a uuid := current_setting('app.test.direct_a_id')::uuid;
  v_user_b uuid := current_setting('app.test.direct_b_id')::uuid;
BEGIN
  INSERT INTO public.conversations(type,title,created_by)
  VALUES ('group','Message visibility runtime probe',v_user_a)
  RETURNING id INTO v_conversation;
  INSERT INTO public.conversation_members(conversation_id,user_id,role)
  VALUES (v_conversation,v_user_a,'owner'),(v_conversation,v_user_b,'member');
  PERFORM set_config('app.test.message_visibility_conversation_id',v_conversation::text,true);
END;
$seed_message_visibility_conversation$;

-- The cleanup-path guard now requires every newly linked attachment to
-- reference an existing chat-media object. Seed a synthetic metadata row as
-- the disposable database owner; the enclosing transaction rolls it back.
INSERT INTO storage.objects (bucket_id, name, metadata)
VALUES (
  'chat-media',
  current_setting('app.test.message_visibility_conversation_id') || '/'
    || current_setting('app.test.direct_a_id') || '/runtime-attachment.png',
  '{}'::jsonb
);

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', current_setting('app.test.direct_a_id'), true);

DO $message_visibility_runtime$
DECLARE
  v_user_a uuid := current_setting('app.test.direct_a_id')::uuid;
  v_user_b uuid := current_setting('app.test.direct_b_id')::uuid;
  v_conversation uuid := current_setting('app.test.message_visibility_conversation_id')::uuid;
  v_fresh_message uuid;
  v_expired_message uuid;
  v_deleted public.chat_messages;
  v_content text;
  v_count integer;
  v_rejected boolean;
  v_sqlstate text;
  v_error text;
  v_attachment_path text := v_conversation::text || '/' || v_user_a::text || '/runtime-attachment.png';
BEGIN
  INSERT INTO public.chat_messages(conversation_id,sender_id,content,attachment_path,attachment_type)
  VALUES(v_conversation,v_user_a,'Message visibility runtime probe',v_attachment_path,'image/png')
  RETURNING id INTO v_fresh_message;

  INSERT INTO public.chat_messages(conversation_id,sender_id,content,created_at)
  VALUES(v_conversation,v_user_a,'Expired message runtime probe',clock_timestamp()-interval '16 minutes')
  RETURNING id INTO v_expired_message;

  -- A hides one message and pins the conversation for A only.
  INSERT INTO public.user_hidden_messages(user_id,conversation_id,message_id)
  VALUES(v_user_a,v_conversation,v_fresh_message);
  INSERT INTO public.user_conversation_pins(user_id,conversation_id)
  VALUES(v_user_a,v_conversation);

  -- The preview RPC must omit A's hidden latest message under A's RLS context.
  SELECT count(*) INTO v_count
  FROM public.get_latest_visible_conversation_messages(ARRAY[v_conversation])
  WHERE id=v_fresh_message;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'Conversation preview exposed a message hidden by the current user';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.user_hidden_messages
    WHERE user_id=v_user_a AND message_id=v_fresh_message
  ) THEN
    RAISE EXCEPTION 'User A cannot read their own hidden-message state';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_conversation_pins
    WHERE user_id=v_user_a AND conversation_id=v_conversation
  ) THEN
    RAISE EXCEPTION 'User A cannot read their own pinned conversation';
  END IF;

  -- Hiding for the current user is not time-limited, even for old messages.
  INSERT INTO public.user_hidden_messages(user_id,conversation_id,message_id)
  VALUES(v_user_a,v_conversation,v_expired_message);
  IF NOT EXISTS (
    SELECT 1 FROM public.user_hidden_messages
    WHERE user_id=v_user_a AND message_id=v_expired_message
  ) THEN
    RAISE EXCEPTION 'User A could not hide an older message for their own account';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.user_hidden_messages
    WHERE user_id=v_user_a AND message_id=v_expired_message
  ) THEN
    RAISE EXCEPTION 'User A cannot read their own old-message hide state';
  END IF;

  -- B cannot see or remove A's private state, but can still see the underlying message.
  PERFORM set_config('request.jwt.claim.sub',v_user_b::text,true);
  -- A's private hide record must not suppress the message in B's preview.
  SELECT count(*) INTO v_count
  FROM public.get_latest_visible_conversation_messages(ARRAY[v_conversation])
  WHERE id=v_fresh_message;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'Conversation preview incorrectly hid A message from User B';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_hidden_messages WHERE message_id=v_expired_message) THEN
    RAISE EXCEPTION 'User B can see User A old-message hide state';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_messages
    WHERE id=v_expired_message AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'User A hiding an older message removed the underlying message for User B';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_hidden_messages WHERE message_id=v_fresh_message) THEN
    RAISE EXCEPTION 'User B can see User A hidden-message state';
  END IF;
  IF EXISTS (SELECT 1 FROM public.user_conversation_pins WHERE conversation_id=v_conversation) THEN
    RAISE EXCEPTION 'User B can see User A pinned-conversation state';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_messages
    WHERE id=v_fresh_message AND content='Message visibility runtime probe' AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Hiding a message for A incorrectly hid it for B';
  END IF;

  DELETE FROM public.user_hidden_messages
  WHERE user_id=v_user_a AND message_id=v_fresh_message;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'User B removed User A hidden-message state';
  END IF;
  DELETE FROM public.user_conversation_pins
  WHERE user_id=v_user_a AND conversation_id=v_conversation;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'User B removed User A pinned-conversation state';
  END IF;

  -- B can independently hide the older message in their own account.
  INSERT INTO public.user_hidden_messages(user_id,conversation_id,message_id)
  VALUES(v_user_b,v_conversation,v_expired_message);
  IF NOT EXISTS (
    SELECT 1 FROM public.user_hidden_messages
    WHERE user_id=v_user_b AND message_id=v_expired_message
  ) THEN
    RAISE EXCEPTION 'User B could not independently hide the older message';
  END IF;

  -- B can create their own independent visibility and pin records.
  INSERT INTO public.user_hidden_messages(user_id,conversation_id,message_id)
  VALUES(v_user_b,v_conversation,v_fresh_message);
  INSERT INTO public.user_conversation_pins(user_id,conversation_id)
  VALUES(v_user_b,v_conversation);
  IF NOT EXISTS (
    SELECT 1 FROM public.user_hidden_messages
    WHERE user_id=v_user_b AND message_id=v_fresh_message
  ) OR NOT EXISTS (
    SELECT 1 FROM public.user_conversation_pins
    WHERE user_id=v_user_b AND conversation_id=v_conversation
  ) THEN
    RAISE EXCEPTION 'User B cannot create independent per-user message state';
  END IF;

  -- A non-author cannot delete A's message for everyone.
  v_rejected := false;
  BEGIN
    PERFORM public.delete_message_secure(v_fresh_message);
  EXCEPTION WHEN OTHERS THEN
    v_rejected := true;
  END;
  IF NOT v_rejected OR EXISTS (
    SELECT 1 FROM public.chat_messages WHERE id=v_fresh_message AND deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'User B deleted User A message for everyone';
  END IF;

  -- Direct table UPDATE must not bypass the secure delete RPC.
  v_rejected := false;
  BEGIN
    UPDATE public.chat_messages
    SET deleted_at=clock_timestamp(),content='تم حذف الرسالة'
    WHERE id=v_fresh_message;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    v_rejected := v_count = 0;
  EXCEPTION WHEN OTHERS THEN
    v_rejected := true;
  END;
  IF NOT v_rejected OR EXISTS (
    SELECT 1 FROM public.chat_messages WHERE id=v_fresh_message AND deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Direct message UPDATE bypassed secure deletion';
  END IF;

  -- Return to A and prove the message owner cannot bypass the secure RPC.
  -- The owner passes the UPDATE RLS policy; the trigger itself must reject the write.
  PERFORM set_config('request.jwt.claim.sub',v_user_a::text,true);
  v_rejected := false;
  v_sqlstate := null;
  v_error := null;
  BEGIN
    UPDATE public.chat_messages
    SET deleted_at=clock_timestamp(),content='تم حذف الرسالة'
    WHERE id=v_fresh_message;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_count = 0 THEN
      RAISE EXCEPTION 'Owner direct UPDATE did not reach the message row; RLS may have hidden it';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_sqlstate = RETURNED_SQLSTATE, v_error = MESSAGE_TEXT;
    v_rejected := v_sqlstate = 'P0001'
      AND v_error LIKE 'Message content can only change through secure edit or delete operations%';
  END;
  IF NOT v_rejected OR EXISTS (
    SELECT 1 FROM public.chat_messages WHERE id=v_fresh_message AND deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Message owner bypassed secure deletion with a direct UPDATE (SQLSTATE %, error %)',v_sqlstate,v_error;
  END IF;

  -- The authorized RPC must tombstone the message and detach its media path.
  v_deleted := public.delete_message_secure(v_fresh_message);
  IF v_deleted.id IS DISTINCT FROM v_fresh_message
     OR v_deleted.deleted_at IS NULL
     OR v_deleted.content IS DISTINCT FROM 'تم حذف الرسالة'
     OR v_deleted.attachment_path IS NOT NULL
     OR v_deleted.attachment_type IS NOT NULL THEN
    RAISE EXCEPTION 'Author secure deletion did not return the expected media-free tombstone';
  END IF;
  PERFORM set_config('app.test.message_visibility_attachment_path',v_attachment_path,true);
  IF EXISTS (
    SELECT 1 FROM public.chat_messages
    WHERE id=v_fresh_message AND attachment_path=v_attachment_path
  ) THEN
    RAISE EXCEPTION 'Deleted message still references its private attachment';
  END IF;

  -- Both edit and global deletion must reject a message older than 15 minutes.
  v_rejected := false;
  BEGIN
    PERFORM public.delete_message_secure(v_expired_message);
  EXCEPTION WHEN OTHERS THEN
    v_rejected := true;
  END;
  IF NOT v_rejected OR EXISTS (
    SELECT 1 FROM public.chat_messages WHERE id=v_expired_message AND deleted_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Secure delete accepted a message outside the 15-minute window';
  END IF;

  v_rejected := false;
  BEGIN
    PERFORM public.edit_message_secure(v_expired_message,'Expired message edited',0);
  EXCEPTION WHEN OTHERS THEN
    v_rejected := true;
  END;
  SELECT content INTO v_content FROM public.chat_messages WHERE id=v_expired_message;
  IF NOT v_rejected OR v_content IS DISTINCT FROM 'Expired message runtime probe' THEN
    RAISE EXCEPTION 'Secure edit accepted a message outside the 15-minute window';
  END IF;

  -- Each participant can still read only their own hidden/pin state after deletion.
  IF NOT EXISTS (
    SELECT 1 FROM public.user_hidden_messages
    WHERE user_id=v_user_a AND message_id=v_fresh_message
  ) OR NOT EXISTS (
    SELECT 1 FROM public.user_conversation_pins
    WHERE user_id=v_user_a AND conversation_id=v_conversation
  ) THEN
    RAISE EXCEPTION 'User A hidden/pin state changed unexpectedly after deletion';
  END IF;

  PERFORM set_config('request.jwt.claim.sub',v_user_b::text,true);
  IF NOT EXISTS (
    SELECT 1 FROM public.user_hidden_messages
    WHERE user_id=v_user_b AND message_id=v_fresh_message
  ) OR NOT EXISTS (
    SELECT 1 FROM public.user_conversation_pins
    WHERE user_id=v_user_b AND conversation_id=v_conversation
  ) THEN
    RAISE EXCEPTION 'User B hidden/pin state changed unexpectedly after deletion';
  END IF;

END;
$message_visibility_runtime$;

-- Inspect the private queue as the disposable database owner, never as an API role.
RESET ROLE;
DO $assert_deleted_attachment_queued$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM app_private.message_cleanup_queue
    WHERE item_kind='orphan'
      AND storage_path=current_setting('app.test.message_visibility_attachment_path')
      AND status='pending'
  ) THEN
    RAISE EXCEPTION 'Deleted message attachment was not queued for retryable Storage cleanup';
  END IF;
END;
$assert_deleted_attachment_queued$;

-- Continue authorization probes as the authenticated synthetic member.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);

-- A suspended member must not invoke the SECURITY DEFINER delete path.
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
DO $seed_suspended_member_delete_probe$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES (
    current_setting('app.test.message_visibility_conversation_id')::uuid,
    current_setting('app.test.direct_a_id')::uuid,
    'Suspended member secure-delete probe'
  ) RETURNING id INTO v_id;
  PERFORM set_config('app.test.suspended_delete_message_id',v_id::text,true);
END;
$seed_suspended_member_delete_probe$;

RESET ROLE;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
UPDATE public.profiles
SET membership_status='suspended'
WHERE id=current_setting('app.test.direct_a_id')::uuid;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
DO $suspended_member_delete_denied$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.delete_message_secure(current_setting('app.test.suspended_delete_message_id')::uuid);
  EXCEPTION WHEN OTHERS THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Suspended member executed secure delete';
  END IF;
END;
$suspended_member_delete_denied$;

RESET ROLE;
DO $assert_suspended_member_delete_unchanged$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_messages
    WHERE id=current_setting('app.test.suspended_delete_message_id')::uuid
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Suspended member changed the message despite authorization denial';
  END IF;
END;
$assert_suspended_member_delete_unchanged$;
SELECT set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',true);
UPDATE public.profiles
SET membership_status='active'
WHERE id=current_setting('app.test.direct_a_id')::uuid;

-- A user whose conversation_members row has been removed must also be denied.
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
DO $seed_removed_member_delete_probe$
DECLARE
  v_id uuid;
BEGIN
  INSERT INTO public.chat_messages(conversation_id,sender_id,content)
  VALUES (
    current_setting('app.test.message_visibility_conversation_id')::uuid,
    current_setting('app.test.direct_a_id')::uuid,
    'Removed member secure-delete probe'
  ) RETURNING id INTO v_id;
  PERFORM set_config('app.test.removed_member_delete_message_id',v_id::text,true);
END;
$seed_removed_member_delete_probe$;

RESET ROLE;
DELETE FROM public.conversation_members
WHERE conversation_id=current_setting('app.test.message_visibility_conversation_id')::uuid
  AND user_id=current_setting('app.test.direct_a_id')::uuid;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('app.test.direct_a_id'),true);
DO $removed_member_delete_denied$
DECLARE
  v_rejected boolean := false;
BEGIN
  BEGIN
    PERFORM public.delete_message_secure(current_setting('app.test.removed_member_delete_message_id')::uuid);
  EXCEPTION WHEN OTHERS THEN
    v_rejected := true;
  END;
  IF NOT v_rejected THEN
    RAISE EXCEPTION 'Removed conversation member executed secure delete';
  END IF;
END;
$removed_member_delete_denied$;

RESET ROLE;
DO $assert_removed_member_delete_unchanged$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.chat_messages
    WHERE id=current_setting('app.test.removed_member_delete_message_id')::uuid
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Removed member changed the message despite authorization denial';
  END IF;
END;
$assert_removed_member_delete_unchanged$;

ROLLBACK;
