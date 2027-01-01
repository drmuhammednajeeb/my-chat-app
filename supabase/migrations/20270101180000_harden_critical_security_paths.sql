-- Critical security hardening: narrow public RPC wrappers, status expiry/deletion,
-- server-derived private-reply previews, and locked SECURITY DEFINER ownership.
-- Forward-only candidate. Production execution requires separate approval.
BEGIN;

-- Strict, read-only eligibility predicate for private channel and quote RLS.
CREATE OR REPLACE FUNCTION app_private.is_active_verified_member()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS p
    JOIN auth.users AS u ON u.id = p.id
    WHERE p.id = (SELECT auth.uid())
      AND p.membership_status = 'active'
      AND p.membership_number_verified IS TRUE
      AND p.membership_number ~ '^971[0-9]{9} Preserve their
-- existing bodies and OIDs/dependencies while making the public API invoker-only.
ALTER FUNCTION public.record_profile_status_view(uuid) SET SCHEMA app_private;
ALTER FUNCTION app_private.record_profile_status_view(uuid) RENAME TO record_profile_status_view_impl;

ALTER FUNCTION public.get_profile_status_viewers(uuid) SET SCHEMA app_private;
ALTER FUNCTION app_private.get_profile_status_viewers(uuid) RENAME TO get_profile_status_viewers_impl;

ALTER FUNCTION public.get_profile_status_audience_candidates() SET SCHEMA app_private;
ALTER FUNCTION app_private.get_profile_status_audience_candidates() RENAME TO get_profile_status_audience_candidates_impl;

ALTER FUNCTION public.create_profile_status(text,text,text,text,uuid[]) SET SCHEMA app_private;
ALTER FUNCTION app_private.create_profile_status(text,text,text,text,uuid[]) RENAME TO create_profile_status_impl;

ALTER FUNCTION public.delete_message_secure(uuid) SET SCHEMA app_private;
ALTER FUNCTION app_private.delete_message_secure(uuid) RENAME TO delete_message_secure_impl;

-- Explicit ownership: the privileged implementation and its row-lock helper
-- are owned by the migration administrator, never by an API role.
ALTER FUNCTION app_private.record_profile_status_view_impl(uuid) OWNER TO postgres;
ALTER FUNCTION app_private.get_profile_status_viewers_impl(uuid) OWNER TO postgres;
ALTER FUNCTION app_private.get_profile_status_audience_candidates_impl() OWNER TO postgres;
ALTER FUNCTION app_private.create_profile_status_impl(text,text,text,text,uuid[]) OWNER TO postgres;
ALTER FUNCTION app_private.delete_message_secure_impl(uuid) OWNER TO postgres;
ALTER FUNCTION app_private.lock_active_member() OWNER TO postgres;
ALTER FUNCTION app_private.transfer_group_ownership_impl(uuid,uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION app_private.record_profile_status_view_impl(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.get_profile_status_viewers_impl(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.get_profile_status_audience_candidates_impl() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.create_profile_status_impl(text,text,text,text,uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.delete_message_secure_impl(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.record_profile_status_view_impl(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.get_profile_status_viewers_impl(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.get_profile_status_audience_candidates_impl() TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.create_profile_status_impl(text,text,text,text,uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.delete_message_secure_impl(uuid) TO authenticated;

REVOKE ALL ON FUNCTION app_private.lock_active_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.lock_active_member() TO authenticated;
REVOKE ALL ON FUNCTION app_private.transfer_group_ownership_impl(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.transfer_group_ownership_impl(uuid,uuid) TO authenticated;

-- Public RPC signatures remain stable for the client, but run as invokers.
-- The narrow private implementations retain SECURITY DEFINER only where RLS
-- bypass is required, and every write first serializes against member revocation.
CREATE FUNCTION public.record_profile_status_view(p_status_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'مشاهدة الحالات متاحة للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.record_profile_status_view_impl(p_status_id);
END;
$function$;

CREATE FUNCTION public.get_profile_status_viewers(p_status_id uuid)
RETURNS TABLE (
  viewer_id uuid,
  display_name text,
  username text,
  avatar_url text,
  viewed_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'عرض مشاهدي الحالة متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT v.viewer_id, v.display_name, v.username, v.avatar_url, v.viewed_at
  FROM app_private.get_profile_status_viewers_impl(p_status_id) AS v;
END;
$function$;

CREATE FUNCTION public.get_profile_status_audience_candidates()
RETURNS TABLE (
  user_id uuid,
  display_name text,
  username text,
  avatar_url text
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'اختيار جمهور الحالة متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT c.user_id, c.display_name, c.username, c.avatar_url
  FROM app_private.get_profile_status_audience_candidates_impl() AS c;
END;
$function$;

CREATE FUNCTION public.create_profile_status(
  p_content text,
  p_image_path text,
  p_media_type text,
  p_audience_mode text,
  p_audience_user_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'نشر الحالات متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.create_profile_status_impl(
    p_content, p_image_path, p_media_type, p_audience_mode, p_audience_user_ids
  );
END;
$function$;

CREATE FUNCTION public.delete_message_secure(p_message_id uuid)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'الحذف متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.delete_message_secure_impl(p_message_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.record_profile_status_view(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_profile_status_viewers(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_profile_status_audience_candidates() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_profile_status(text,text,text,text,uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_message_secure(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_profile_status_view(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_profile_status_viewers(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_profile_status_audience_candidates() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_profile_status(text,text,text,text,uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_message_secure(uuid) TO authenticated;

-- Expiry is a database invariant, not caller-supplied data. Direct INSERT and
-- UPDATE are denied; the SECURITY DEFINER creation implementation is the sole
-- insertion path and the trigger recomputes the exact 24-hour expiry.
CREATE OR REPLACE FUNCTION app_private.enforce_profile_status_24h()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
      RAISE EXCEPTION 'لا يمكن إنشاء حالة لمستخدم آخر' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := statement_timestamp();
  ELSE
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'مالك الحالة غير قابل للتغيير' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.expires_at := NEW.created_at + interval '24 hours';
  RETURN NEW;
END;
$function$;
ALTER FUNCTION app_private.enforce_profile_status_24h() OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.enforce_profile_status_24h() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS profile_statuses_enforce_24h ON public.profile_statuses;
CREATE TRIGGER profile_statuses_enforce_24h
BEFORE INSERT OR UPDATE ON public.profile_statuses
FOR EACH ROW EXECUTE FUNCTION app_private.enforce_profile_status_24h();

REVOKE INSERT, UPDATE ON public.profile_statuses FROM authenticated;
GRANT SELECT, DELETE ON public.profile_statuses TO authenticated;

DROP POLICY IF EXISTS "Users delete own profile statuses" ON public.profile_statuses;
CREATE POLICY "Users delete own profile statuses"
ON public.profile_statuses FOR DELETE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND (SELECT app_private.is_active_verified_member())
);

-- The client sends the same preview it displays (plain text, supported sticker,
-- malformed sticker placeholder, attachment-only fallback). The database
-- independently derives that preview from the authoritative source row.
CREATE OR REPLACE FUNCTION app_private.private_reply_quote_preview(
  p_source_message_id uuid,
  p_source_conversation_id uuid,
  p_quoted_sender_id uuid
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  source_row public.chat_messages%ROWTYPE;
  value_text text;
  sticker_emoji text;
  supported_stickers constant text[] := ARRAY[
    '❤️','😍','😂','🤣','🥰','😘','🔥','👏','👍','🙏','🎉','💯',
    '🌹','✨','🤝','💪','🥳','😎','🤩','😭','😮','🙌','💐','⭐'
  ];
  current_prefix constant text := '[[bizmind-sticker:';
  legacy_suffix constant text := ':bizmind-sticker]]';
BEGIN
  SELECT m.* INTO source_row
  FROM public.chat_messages AS m
  WHERE m.id = p_source_message_id
    AND m.conversation_id = p_source_conversation_id
    AND m.sender_id = p_quoted_sender_id;

  IF NOT FOUND OR source_row.deleted_at IS NOT NULL THEN
    RETURN NULL;
  END IF;

  value_text := btrim(coalesce(source_row.content, ''));

  IF left(value_text, char_length(current_prefix)) = current_prefix
     AND right(value_text, 2) = ']]' THEN
    sticker_emoji := substring(
      value_text FROM char_length(current_prefix) + 1
      FOR char_length(value_text) - char_length(current_prefix) - 2
    );
  ELSIF left(value_text, 2) = '[[' AND right(value_text, char_length(legacy_suffix)) = legacy_suffix THEN
    sticker_emoji := substring(
      value_text FROM 3
      FOR char_length(value_text) - 2 - char_length(legacy_suffix)
    );
  END IF;

  IF sticker_emoji = ANY(supported_stickers) THEN
    RETURN 'ملصق ' || sticker_emoji;
  END IF;

  IF (left(value_text, char_length(current_prefix)) = current_prefix AND right(value_text, 2) = ']]')
     OR (left(value_text, 2) = '[[' AND right(value_text, char_length(legacy_suffix)) = legacy_suffix) THEN
    RETURN '[ملصق]';
  END IF;

  RETURN left(
    CASE
      WHEN source_row.content IS NOT NULL AND source_row.content <> '' THEN source_row.content
      WHEN source_row.attachment_path IS NOT NULL THEN 'مرفق'
      ELSE 'رسالة'
    END,
    180
  );
END;
$function$;
ALTER FUNCTION app_private.private_reply_quote_preview(uuid,uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.private_reply_quote_preview(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.private_reply_quote_preview(uuid,uuid,uuid) TO authenticated;

DROP POLICY IF EXISTS "Sender inserts private reply context" ON public.private_reply_contexts;
CREATE POLICY "Sender inserts private reply context"
ON public.private_reply_contexts FOR INSERT TO authenticated
WITH CHECK (
  sender_id = (SELECT auth.uid())
  AND app_private.is_active_verified_member()
  AND app_private.is_conversation_member(direct_conversation_id)
  AND app_private.is_conversation_member(source_conversation_id)
  AND EXISTS (
    SELECT 1 FROM public.conversations dc
    WHERE dc.id = direct_conversation_id AND dc.type = 'direct'
  )
  AND EXISTS (
    SELECT 1 FROM public.conversations sc
    WHERE sc.id = source_conversation_id AND sc.type = 'group'
  )
  AND EXISTS (
    SELECT 1 FROM public.conversation_members recipient
    WHERE recipient.conversation_id = direct_conversation_id
      AND recipient.user_id = quoted_sender_id
  )
  AND EXISTS (
    SELECT 1 FROM public.chat_messages dm
    WHERE dm.id = direct_message_id
      AND dm.conversation_id = direct_conversation_id
      AND dm.sender_id = (SELECT auth.uid())
      AND dm.deleted_at IS NULL
  )
  AND quoted_content = app_private.private_reply_quote_preview(
    source_message_id, source_conversation_id, quoted_sender_id
  )
);

-- Private Realtime authorization. Supabase already enables RLS on
-- realtime.messages; do not ALTER TABLE it (the platform owns that table).
DROP POLICY IF EXISTS "Bizmind private channel readers" ON realtime.messages;
CREATE POLICY "Bizmind private channel readers"
ON realtime.messages FOR SELECT TO authenticated
USING (
  (SELECT app_private.is_active_verified_member())
  AND realtime.messages.extension IN ('broadcast','presence')
  AND CASE
    WHEN (SELECT realtime.topic()) = 'online-users' THEN true
    WHEN split_part((SELECT realtime.topic()),':',1) = 'chat' THEN
      CASE
        WHEN split_part((SELECT realtime.topic()),':',2) ~* ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || chr(36))
        THEN app_private.is_conversation_member(split_part((SELECT realtime.topic()),':',2)::uuid)
        ELSE false
      END
    WHEN split_part((SELECT realtime.topic()),':',1) = 'typing' THEN
      CASE
        WHEN split_part((SELECT realtime.topic()),':',2) ~* ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || chr(36))
        THEN app_private.is_conversation_member(split_part((SELECT realtime.topic()),':',2)::uuid)
        ELSE false
      END
    WHEN split_part((SELECT realtime.topic()),':',1) = 'profile-updates' THEN true
    WHEN split_part((SELECT realtime.topic()),':',1) IN (
      'personal-chat-data','user-notifications','conversation-images','status-workspace'
    ) THEN split_part((SELECT realtime.topic()),':',2) = (SELECT auth.uid())::text
    ELSE false
  END
);

DROP POLICY IF EXISTS "Bizmind private channel senders" ON realtime.messages;
CREATE POLICY "Bizmind private channel senders"
ON realtime.messages FOR INSERT TO authenticated
WITH CHECK (
  (SELECT app_private.is_active_verified_member())
  AND CASE
    WHEN realtime.messages.extension = 'broadcast'
      AND split_part((SELECT realtime.topic()),':',1) = 'typing' THEN
      CASE
        WHEN split_part((SELECT realtime.topic()),':',2) ~* ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || chr(36))
        THEN app_private.is_conversation_member(split_part((SELECT realtime.topic()),':',2)::uuid)
        ELSE false
      END
    WHEN realtime.messages.extension = 'presence' AND (SELECT realtime.topic()) = 'online-users' THEN true
    ELSE false
  END
);

COMMIT;

      AND u.email_confirmed_at IS NOT NULL
  );
$function$;
ALTER FUNCTION app_private.is_active_verified_member() OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.is_active_verified_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.is_active_verified_member() TO authenticated;

-- Keep privileged implementations in the non-exposed schema. Preserve their
-- existing bodies and OIDs/dependencies while making the public API invoker-only.
ALTER FUNCTION public.record_profile_status_view(uuid) SET SCHEMA app_private;
ALTER FUNCTION app_private.record_profile_status_view(uuid) RENAME TO record_profile_status_view_impl;

ALTER FUNCTION public.get_profile_status_viewers(uuid) SET SCHEMA app_private;
ALTER FUNCTION app_private.get_profile_status_viewers(uuid) RENAME TO get_profile_status_viewers_impl;

ALTER FUNCTION public.get_profile_status_audience_candidates() SET SCHEMA app_private;
ALTER FUNCTION app_private.get_profile_status_audience_candidates() RENAME TO get_profile_status_audience_candidates_impl;

ALTER FUNCTION public.create_profile_status(text,text,text,text,uuid[]) SET SCHEMA app_private;
ALTER FUNCTION app_private.create_profile_status(text,text,text,text,uuid[]) RENAME TO create_profile_status_impl;

ALTER FUNCTION public.delete_message_secure(uuid) SET SCHEMA app_private;
ALTER FUNCTION app_private.delete_message_secure(uuid) RENAME TO delete_message_secure_impl;

-- Explicit ownership: the privileged implementation and its row-lock helper
-- are owned by the migration administrator, never by an API role.
ALTER FUNCTION app_private.record_profile_status_view_impl(uuid) OWNER TO postgres;
ALTER FUNCTION app_private.get_profile_status_viewers_impl(uuid) OWNER TO postgres;
ALTER FUNCTION app_private.get_profile_status_audience_candidates_impl() OWNER TO postgres;
ALTER FUNCTION app_private.create_profile_status_impl(text,text,text,text,uuid[]) OWNER TO postgres;
ALTER FUNCTION app_private.delete_message_secure_impl(uuid) OWNER TO postgres;
ALTER FUNCTION app_private.lock_active_member() OWNER TO postgres;
ALTER FUNCTION app_private.transfer_group_ownership_impl(uuid,uuid) OWNER TO postgres;

REVOKE ALL ON FUNCTION app_private.record_profile_status_view_impl(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.get_profile_status_viewers_impl(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.get_profile_status_audience_candidates_impl() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.create_profile_status_impl(text,text,text,text,uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_private.delete_message_secure_impl(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.record_profile_status_view_impl(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.get_profile_status_viewers_impl(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.get_profile_status_audience_candidates_impl() TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.create_profile_status_impl(text,text,text,text,uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION app_private.delete_message_secure_impl(uuid) TO authenticated;

REVOKE ALL ON FUNCTION app_private.lock_active_member() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.lock_active_member() TO authenticated;
REVOKE ALL ON FUNCTION app_private.transfer_group_ownership_impl(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.transfer_group_ownership_impl(uuid,uuid) TO authenticated;

-- Public RPC signatures remain stable for the client, but run as invokers.
-- The narrow private implementations retain SECURITY DEFINER only where RLS
-- bypass is required, and every write first serializes against member revocation.
CREATE FUNCTION public.record_profile_status_view(p_status_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'مشاهدة الحالات متاحة للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.record_profile_status_view_impl(p_status_id);
END;
$function$;

CREATE FUNCTION public.get_profile_status_viewers(p_status_id uuid)
RETURNS TABLE (
  viewer_id uuid,
  display_name text,
  username text,
  avatar_url text,
  viewed_at timestamptz
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'عرض مشاهدي الحالة متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT v.viewer_id, v.display_name, v.username, v.avatar_url, v.viewed_at
  FROM app_private.get_profile_status_viewers_impl(p_status_id) AS v;
END;
$function$;

CREATE FUNCTION public.get_profile_status_audience_candidates()
RETURNS TABLE (
  user_id uuid,
  display_name text,
  username text,
  avatar_url text
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'اختيار جمهور الحالة متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT c.user_id, c.display_name, c.username, c.avatar_url
  FROM app_private.get_profile_status_audience_candidates_impl() AS c;
END;
$function$;

CREATE FUNCTION public.create_profile_status(
  p_content text,
  p_image_path text,
  p_media_type text,
  p_audience_mode text,
  p_audience_user_ids uuid[] DEFAULT '{}'::uuid[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'نشر الحالات متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.create_profile_status_impl(
    p_content, p_image_path, p_media_type, p_audience_mode, p_audience_user_ids
  );
END;
$function$;

CREATE FUNCTION public.delete_message_secure(p_message_id uuid)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF NOT app_private.lock_active_member() THEN
    RAISE EXCEPTION 'الحذف متاح للأعضاء النشطين الموثقين فقط' USING ERRCODE = '42501';
  END IF;
  RETURN app_private.delete_message_secure_impl(p_message_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.record_profile_status_view(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_profile_status_viewers(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_profile_status_audience_candidates() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_profile_status(text,text,text,text,uuid[]) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_message_secure(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_profile_status_view(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_profile_status_viewers(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_profile_status_audience_candidates() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_profile_status(text,text,text,text,uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_message_secure(uuid) TO authenticated;

-- Expiry is a database invariant, not caller-supplied data. Direct INSERT and
-- UPDATE are denied; the SECURITY DEFINER creation implementation is the sole
-- insertion path and the trigger recomputes the exact 24-hour expiry.
CREATE OR REPLACE FUNCTION app_private.enforce_profile_status_24h()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.user_id IS DISTINCT FROM (SELECT auth.uid()) THEN
      RAISE EXCEPTION 'لا يمكن إنشاء حالة لمستخدم آخر' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := statement_timestamp();
  ELSE
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'مالك الحالة غير قابل للتغيير' USING ERRCODE = '42501';
    END IF;
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.expires_at := NEW.created_at + interval '24 hours';
  RETURN NEW;
END;
$function$;
ALTER FUNCTION app_private.enforce_profile_status_24h() OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.enforce_profile_status_24h() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS profile_statuses_enforce_24h ON public.profile_statuses;
CREATE TRIGGER profile_statuses_enforce_24h
BEFORE INSERT OR UPDATE ON public.profile_statuses
FOR EACH ROW EXECUTE FUNCTION app_private.enforce_profile_status_24h();

REVOKE INSERT, UPDATE ON public.profile_statuses FROM authenticated;
GRANT SELECT, DELETE ON public.profile_statuses TO authenticated;

DROP POLICY IF EXISTS "Users delete own profile statuses" ON public.profile_statuses;
CREATE POLICY "Users delete own profile statuses"
ON public.profile_statuses FOR DELETE TO authenticated
USING (
  user_id = (SELECT auth.uid())
  AND (SELECT app_private.is_active_verified_member())
);

-- The client sends the same preview it displays (plain text, supported sticker,
-- malformed sticker placeholder, attachment-only fallback). The database
-- independently derives that preview from the authoritative source row.
CREATE OR REPLACE FUNCTION app_private.private_reply_quote_preview(
  p_source_message_id uuid,
  p_source_conversation_id uuid,
  p_quoted_sender_id uuid
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  source_row public.chat_messages%ROWTYPE;
  value_text text;
  sticker_emoji text;
  supported_stickers constant text[] := ARRAY[
    '❤️','😍','😂','🤣','🥰','😘','🔥','👏','👍','🙏','🎉','💯',
    '🌹','✨','🤝','💪','🥳','😎','🤩','😭','😮','🙌','💐','⭐'
  ];
  current_prefix constant text := '[[bizmind-sticker:';
  legacy_suffix constant text := ':bizmind-sticker]]';
BEGIN
  SELECT m.* INTO source_row
  FROM public.chat_messages AS m
  WHERE m.id = p_source_message_id
    AND m.conversation_id = p_source_conversation_id
    AND m.sender_id = p_quoted_sender_id;

  IF NOT FOUND OR source_row.deleted_at IS NOT NULL THEN
    RETURN NULL;
  END IF;

  value_text := btrim(coalesce(source_row.content, ''));

  IF left(value_text, char_length(current_prefix)) = current_prefix
     AND right(value_text, 2) = ']]' THEN
    sticker_emoji := substring(
      value_text FROM char_length(current_prefix) + 1
      FOR char_length(value_text) - char_length(current_prefix) - 2
    );
  ELSIF left(value_text, 2) = '[[' AND right(value_text, char_length(legacy_suffix)) = legacy_suffix THEN
    sticker_emoji := substring(
      value_text FROM 3
      FOR char_length(value_text) - 2 - char_length(legacy_suffix)
    );
  END IF;

  IF sticker_emoji = ANY(supported_stickers) THEN
    RETURN 'ملصق ' || sticker_emoji;
  END IF;

  IF (left(value_text, char_length(current_prefix)) = current_prefix AND right(value_text, 2) = ']]')
     OR (left(value_text, 2) = '[[' AND right(value_text, char_length(legacy_suffix)) = legacy_suffix) THEN
    RETURN '[ملصق]';
  END IF;

  RETURN left(
    CASE
      WHEN source_row.content IS NOT NULL AND source_row.content <> '' THEN source_row.content
      WHEN source_row.attachment_path IS NOT NULL THEN 'مرفق'
      ELSE 'رسالة'
    END,
    180
  );
END;
$function$;
ALTER FUNCTION app_private.private_reply_quote_preview(uuid,uuid,uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_private.private_reply_quote_preview(uuid,uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.private_reply_quote_preview(uuid,uuid,uuid) TO authenticated;

DROP POLICY IF EXISTS "Sender inserts private reply context" ON public.private_reply_contexts;
CREATE POLICY "Sender inserts private reply context"
ON public.private_reply_contexts FOR INSERT TO authenticated
WITH CHECK (
  sender_id = (SELECT auth.uid())
  AND app_private.is_active_verified_member()
  AND app_private.is_conversation_member(direct_conversation_id)
  AND app_private.is_conversation_member(source_conversation_id)
  AND EXISTS (
    SELECT 1 FROM public.conversations dc
    WHERE dc.id = direct_conversation_id AND dc.type = 'direct'
  )
  AND EXISTS (
    SELECT 1 FROM public.conversations sc
    WHERE sc.id = source_conversation_id AND sc.type = 'group'
  )
  AND EXISTS (
    SELECT 1 FROM public.conversation_members recipient
    WHERE recipient.conversation_id = direct_conversation_id
      AND recipient.user_id = quoted_sender_id
  )
  AND EXISTS (
    SELECT 1 FROM public.chat_messages dm
    WHERE dm.id = direct_message_id
      AND dm.conversation_id = direct_conversation_id
      AND dm.sender_id = (SELECT auth.uid())
      AND dm.deleted_at IS NULL
  )
  AND quoted_content = app_private.private_reply_quote_preview(
    source_message_id, source_conversation_id, quoted_sender_id
  )
);

-- Private Realtime authorization. Supabase already enables RLS on
-- realtime.messages; do not ALTER TABLE it (the platform owns that table).
DROP POLICY IF EXISTS "Bizmind private channel readers" ON realtime.messages;
CREATE POLICY "Bizmind private channel readers"
ON realtime.messages FOR SELECT TO authenticated
USING (
  (SELECT app_private.is_active_verified_member())
  AND realtime.messages.extension IN ('broadcast','presence')
  AND CASE
    WHEN (SELECT realtime.topic()) = 'online-users' THEN true
    WHEN split_part((SELECT realtime.topic()),':',1) = 'chat'
      THEN split_part((SELECT realtime.topic()),':',2) ~* ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || chr(36))
        AND app_private.is_conversation_member(split_part((SELECT realtime.topic()),':',2)::uuid)
    WHEN split_part((SELECT realtime.topic()),':',1) = 'typing'
      THEN split_part((SELECT realtime.topic()),':',2) ~* ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || chr(36))
        AND app_private.is_conversation_member(split_part((SELECT realtime.topic()),':',2)::uuid)
    WHEN split_part((SELECT realtime.topic()),':',1) = 'profile-updates' THEN true
    WHEN split_part((SELECT realtime.topic()),':',1) IN (
      'personal-chat-data','user-notifications','conversation-images','status-workspace'
    ) THEN split_part((SELECT realtime.topic()),':',2) = (SELECT auth.uid())::text
    ELSE false
  END
);

DROP POLICY IF EXISTS "Bizmind private channel senders" ON realtime.messages;
CREATE POLICY "Bizmind private channel senders"
ON realtime.messages FOR INSERT TO authenticated
WITH CHECK (
  (SELECT app_private.is_active_verified_member())
  AND (
    (
      realtime.messages.extension = 'broadcast'
      AND split_part((SELECT realtime.topic()),':',1) = 'typing'
      AND split_part((SELECT realtime.topic()),':',2) ~* ('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || chr(36))
      AND app_private.is_conversation_member(split_part((SELECT realtime.topic()),':',2)::uuid)
    )
    OR (
      realtime.messages.extension = 'presence'
      AND (SELECT realtime.topic()) = 'online-users'
    )
  )
);

COMMIT;
