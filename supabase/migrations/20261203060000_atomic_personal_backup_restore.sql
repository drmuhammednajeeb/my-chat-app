-- STABILITY-4.4: apply the complete relational restore in one PostgreSQL transaction.
-- SECURITY INVOKER is intentional: caller identity and existing table RLS policies remain active.
BEGIN;

CREATE OR REPLACE FUNCTION public.backup_restore_atomic(p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := (SELECT auth.uid());
  v_row record;
  v_existing_id uuid;
  v_new_id uuid;
  v_restored jsonb := '{}'::jsonb;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '28000';
  END IF;
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR pg_column_size(p_payload) > 33554432 THEN
    RAISE EXCEPTION 'Restore payload is invalid or too large' USING ERRCODE = '22023';
  END IF;

  -- Validate all sections before performing any write.
  IF EXISTS (
    SELECT 1 FROM unnest(ARRAY[
      'user_chat_preferences','user_conversation_settings','user_classification_rules',
      'user_conversation_classifications','user_conversation_labels',
      'user_conversation_label_items','private_conversation_notes',
      'user_message_stars','chat_lists','chat_list_items','documents'
    ]) AS section(name)
    WHERE p_payload ? section.name
      AND jsonb_typeof(p_payload->section.name) <> 'array'
  ) THEN
    RAISE EXCEPTION 'Restore section must be an array' USING ERRCODE = '22023';
  END IF;

  -- The settings patch uses the existing narrowly scoped, RLS-respecting RPC.
  IF jsonb_typeof(p_payload->'settings_patch') = 'object'
     AND p_payload->'settings_patch' <> '{}'::jsonb THEN
    PERFORM public.patch_my_user_settings(p_payload->'settings_patch');
  END IF;

  -- Profile changes are restricted to the authenticated account and approved fields.
  IF jsonb_typeof(p_payload->'profile') = 'object' THEN
    UPDATE public.profiles
       SET display_name = CASE WHEN p_payload->'profile' ? 'display_name'
                               THEN left(p_payload->'profile'->>'display_name', 48)
                               ELSE display_name END,
           bio = CASE WHEN p_payload->'profile' ? 'bio'
                      THEN left(coalesce(p_payload->'profile'->>'bio',''), 160)
                      ELSE bio END,
           avatar_url = CASE WHEN p_payload->'profile' ? 'avatar_url'
                             THEN p_payload->'profile'->>'avatar_url'
                             ELSE avatar_url END
     WHERE id = v_user_id;
    v_restored := v_restored || jsonb_build_object('profile', 1);
  END IF;

  INSERT INTO public.user_chat_preferences
    (user_id,conversation_id,theme,cleared_before,is_shortcut,created_at,updated_at,is_archived)
  SELECT v_user_id,x.conversation_id,x.theme,x.cleared_before,x.is_shortcut,
         x.created_at,x.updated_at,x.is_archived
    FROM jsonb_to_recordset(coalesce(p_payload->'user_chat_preferences','[]'::jsonb))
      AS x(conversation_id uuid,theme text,cleared_before timestamptz,is_shortcut boolean,
           created_at timestamptz,updated_at timestamptz,is_archived boolean)
   WHERE EXISTS (SELECT 1 FROM public.conversations c
                  JOIN public.conversation_members cm ON cm.conversation_id=c.id
                 WHERE c.id=x.conversation_id AND c.type='direct' AND cm.user_id=v_user_id)
  ON CONFLICT (user_id,conversation_id) DO UPDATE SET
    theme=EXCLUDED.theme,cleared_before=EXCLUDED.cleared_before,
    is_shortcut=EXCLUDED.is_shortcut,updated_at=EXCLUDED.updated_at,
    is_archived=EXCLUDED.is_archived;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('user_chat_preferences',v_existing_id);

  INSERT INTO public.user_conversation_settings
    (user_id,conversation_id,is_muted,notification_tone,updated_at,is_favorite)
  SELECT v_user_id,x.conversation_id,x.is_muted,x.notification_tone,x.updated_at,x.is_favorite
    FROM jsonb_to_recordset(coalesce(p_payload->'user_conversation_settings','[]'::jsonb))
      AS x(conversation_id uuid,is_muted boolean,notification_tone text,
           updated_at timestamptz,is_favorite boolean)
   WHERE EXISTS (SELECT 1 FROM public.conversation_members cm
                  WHERE cm.conversation_id=x.conversation_id AND cm.user_id=v_user_id)
  ON CONFLICT (user_id,conversation_id) DO UPDATE SET
    is_muted=EXCLUDED.is_muted,notification_tone=EXCLUDED.notification_tone,
    updated_at=EXCLUDED.updated_at,is_favorite=EXCLUDED.is_favorite;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('user_conversation_settings',v_existing_id);

  INSERT INTO public.user_classification_rules
    (id,user_id,name,enabled,priority,conditions,action,created_at,updated_at)
  SELECT x.id,v_user_id,x.name,x.enabled,x.priority,x.conditions,x.action,x.created_at,x.updated_at
    FROM jsonb_to_recordset(coalesce(p_payload->'user_classification_rules','[]'::jsonb))
      AS x(id uuid,name text,enabled boolean,priority integer,conditions jsonb,action jsonb,
           created_at timestamptz,updated_at timestamptz)
  ON CONFLICT (id) DO UPDATE SET
    name=EXCLUDED.name,enabled=EXCLUDED.enabled,priority=EXCLUDED.priority,
    conditions=EXCLUDED.conditions,action=EXCLUDED.action,updated_at=EXCLUDED.updated_at
  WHERE public.user_classification_rules.user_id=v_user_id;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('user_classification_rules',v_existing_id);

  INSERT INTO public.user_conversation_classifications
    (user_id,conversation_id,category,source,updated_at)
  SELECT v_user_id,x.conversation_id,x.category,x.source,x.updated_at
    FROM jsonb_to_recordset(coalesce(p_payload->'user_conversation_classifications','[]'::jsonb))
      AS x(conversation_id uuid,category text,source text,updated_at timestamptz)
   WHERE EXISTS (SELECT 1 FROM public.conversation_members cm
                  WHERE cm.conversation_id=x.conversation_id AND cm.user_id=v_user_id)
  ON CONFLICT (user_id,conversation_id) DO UPDATE SET
    category=EXCLUDED.category,source=EXCLUDED.source,updated_at=EXCLUDED.updated_at;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('user_conversation_classifications',v_existing_id);

  -- Keep the historical label IDs mapped to the destination account's existing
  -- same-name labels. The temporary map exists only for this RPC transaction.
  CREATE TEMP TABLE restore_label_map(old_id uuid PRIMARY KEY,new_id uuid NOT NULL) ON COMMIT DROP;
  FOR v_row IN
    SELECT * FROM jsonb_to_recordset(coalesce(p_payload->'user_conversation_labels','[]'::jsonb))
      AS x(id uuid,name text,color text,icon text,created_at timestamptz,updated_at timestamptz)
  LOOP
    SELECT l.id INTO v_existing_id FROM public.user_conversation_labels l
     WHERE l.user_id=v_user_id AND l.name=v_row.name LIMIT 1;
    IF v_existing_id IS NULL THEN
      INSERT INTO public.user_conversation_labels(id,user_id,name,color,icon,created_at,updated_at)
      VALUES (coalesce(v_row.id,gen_random_uuid()),v_user_id,v_row.name,v_row.color,
              coalesce(v_row.icon,'tag'),coalesce(v_row.created_at,now()),coalesce(v_row.updated_at,now()))
      ON CONFLICT (user_id,name) DO NOTHING
      RETURNING id INTO v_existing_id;
      IF v_existing_id IS NULL THEN
        SELECT l.id INTO v_existing_id FROM public.user_conversation_labels l
         WHERE l.user_id=v_user_id AND l.name=v_row.name LIMIT 1;
      END IF;
    END IF;
    INSERT INTO pg_temp.restore_label_map(old_id,new_id)
    VALUES(v_row.id,v_existing_id) ON CONFLICT(old_id) DO UPDATE SET new_id=EXCLUDED.new_id;
    v_existing_id := NULL;
  END LOOP;

  INSERT INTO public.user_conversation_label_items(user_id,label_id,conversation_id,created_at)
  SELECT v_user_id,m.new_id,x.conversation_id,x.created_at
    FROM jsonb_to_recordset(coalesce(p_payload->'user_conversation_label_items','[]'::jsonb))
      AS x(label_id uuid,conversation_id uuid,created_at timestamptz)
    JOIN pg_temp.restore_label_map m ON m.old_id=x.label_id
   WHERE EXISTS (SELECT 1 FROM public.conversation_members cm
                  WHERE cm.conversation_id=x.conversation_id AND cm.user_id=v_user_id)
  ON CONFLICT (user_id,label_id,conversation_id) DO NOTHING;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('user_conversation_label_items',v_existing_id);

  INSERT INTO public.private_conversation_notes
    (id,user_id,conversation_id,note,order_status,financial_amount,currency,
     follow_up_at,responsible_user_id,created_at,updated_at)
  SELECT x.id,v_user_id,x.conversation_id,x.note,x.order_status,x.financial_amount,x.currency,
         x.follow_up_at,
         CASE WHEN x.responsible_user_id IS NOT NULL AND EXISTS (
           SELECT 1 FROM public.conversation_members cm
            WHERE cm.conversation_id=x.conversation_id AND cm.user_id=x.responsible_user_id
         ) THEN x.responsible_user_id ELSE NULL END,
         x.created_at,x.updated_at
    FROM jsonb_to_recordset(coalesce(p_payload->'private_conversation_notes','[]'::jsonb))
      AS x(id uuid,conversation_id uuid,note text,order_status text,financial_amount numeric,
           currency text,follow_up_at timestamptz,responsible_user_id uuid,
           created_at timestamptz,updated_at timestamptz)
   WHERE EXISTS (SELECT 1 FROM public.conversation_members cm
                  WHERE cm.conversation_id=x.conversation_id AND cm.user_id=v_user_id)
  ON CONFLICT (id) DO UPDATE SET
    note=EXCLUDED.note,order_status=EXCLUDED.order_status,financial_amount=EXCLUDED.financial_amount,
    currency=EXCLUDED.currency,follow_up_at=EXCLUDED.follow_up_at,
    responsible_user_id=EXCLUDED.responsible_user_id,updated_at=EXCLUDED.updated_at
  WHERE public.private_conversation_notes.user_id=v_user_id;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('private_conversation_notes',v_existing_id);

  INSERT INTO public.user_message_stars(user_id,message_id,created_at)
  SELECT v_user_id,x.message_id,x.created_at
    FROM jsonb_to_recordset(coalesce(p_payload->'user_message_stars','[]'::jsonb))
      AS x(message_id uuid,created_at timestamptz)
    JOIN public.chat_messages m ON m.id=x.message_id AND m.deleted_at IS NULL
   WHERE EXISTS (SELECT 1 FROM public.conversation_members cm
                  WHERE cm.conversation_id=m.conversation_id AND cm.user_id=v_user_id)
  ON CONFLICT (user_id,message_id) DO NOTHING;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('user_message_stars',v_existing_id);

  -- Match destination lists by name before creating them; remap child rows safely.
  CREATE TEMP TABLE restore_list_map(old_id uuid PRIMARY KEY,new_id uuid NOT NULL) ON COMMIT DROP;
  FOR v_row IN
    SELECT * FROM jsonb_to_recordset(coalesce(p_payload->'chat_lists','[]'::jsonb))
      AS x(id uuid,name text,sort_order integer,created_at timestamptz,
           updated_at timestamptz,folder_type text,color text)
  LOOP
    SELECT l.id INTO v_existing_id FROM public.chat_lists l
     WHERE l.user_id=v_user_id AND l.name=v_row.name LIMIT 1;
    IF v_existing_id IS NULL THEN
      INSERT INTO public.chat_lists(id,user_id,name,sort_order,created_at,updated_at,folder_type,color)
      VALUES(coalesce(v_row.id,gen_random_uuid()),v_user_id,v_row.name,coalesce(v_row.sort_order,0),
             coalesce(v_row.created_at,now()),coalesce(v_row.updated_at,now()),
             coalesce(v_row.folder_type,'custom'),coalesce(v_row.color,'#64748b'))
      ON CONFLICT (id) DO NOTHING RETURNING id INTO v_existing_id;
      IF v_existing_id IS NULL THEN
        SELECT l.id INTO v_existing_id FROM public.chat_lists l
         WHERE l.user_id=v_user_id AND l.name=v_row.name LIMIT 1;
      END IF;
    END IF;
    INSERT INTO pg_temp.restore_list_map(old_id,new_id)
    VALUES(v_row.id,v_existing_id) ON CONFLICT(old_id) DO UPDATE SET new_id=EXCLUDED.new_id;
    v_existing_id := NULL;
  END LOOP;

  INSERT INTO public.chat_list_items(user_id,list_id,conversation_id,created_at)
  SELECT v_user_id,m.new_id,x.conversation_id,x.created_at
    FROM jsonb_to_recordset(coalesce(p_payload->'chat_list_items','[]'::jsonb))
      AS x(list_id uuid,conversation_id uuid,created_at timestamptz)
    JOIN pg_temp.restore_list_map m ON m.old_id=x.list_id
   WHERE EXISTS (SELECT 1 FROM public.conversation_members cm
                  WHERE cm.conversation_id=x.conversation_id AND cm.user_id=v_user_id)
  ON CONFLICT (user_id,list_id,conversation_id) DO NOTHING;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('chat_list_items',v_existing_id);

  -- Documents are registered only after their binary objects have been uploaded
  -- and verified by the caller. RLS still checks owner and conversation membership.
  INSERT INTO public.conversation_documents
    (id,owner_id,conversation_id,storage_path,file_name,mime_type,size_bytes,
     visibility,created_at,shared_at)
  SELECT x.id,v_user_id,x.conversation_id,x.storage_path,x.file_name,x.mime_type,
         x.size_bytes,x.visibility,x.created_at,x.shared_at
    FROM jsonb_to_recordset(coalesce(p_payload->'documents','[]'::jsonb))
      AS x(id uuid,conversation_id uuid,storage_path text,file_name text,mime_type text,
           size_bytes bigint,visibility text,created_at timestamptz,shared_at timestamptz)
   WHERE x.storage_path LIKE x.conversation_id::text || '/' || v_user_id::text || '/%'
     AND EXISTS (SELECT 1 FROM public.conversation_members cm
                  WHERE cm.conversation_id=x.conversation_id AND cm.user_id=v_user_id)
  ON CONFLICT (id) DO NOTHING;
  GET DIAGNOSTICS v_existing_id = ROW_COUNT;
  v_restored := v_restored || jsonb_build_object('documents',v_existing_id);

  RETURN v_restored;
END;
$function$;

REVOKE ALL ON FUNCTION public.backup_restore_atomic(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.backup_restore_atomic(jsonb) TO authenticated;

COMMIT;
