-- Render sticker notifications as human-readable message events.
-- This forward-only replacement preserves recipient selection, event keys, and notification ACLs.
create or replace function app_private.notify_chat_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor_name text;
  v_conversation_title text;
  v_parent_sender uuid;
  v_recipient record;
  v_mentioned boolean;
  v_type text;
  v_title text;
  v_sticker_emoji text;
  v_message_preview text;
  v_sticker_prefix constant text := '[[bizmind-sticker:';
  v_legacy_sticker_suffix constant text := ':bizmind-sticker]]';
begin
  select coalesce(p.display_name,p.username,'عضو')
    into v_actor_name
    from public.profiles p
   where p.id=new.sender_id;

  select coalesce(c.title,case when c.type='direct' then 'محادثة خاصة' when c.type='channel' then 'قناة' else 'مجموعة' end)
    into v_conversation_title
    from public.conversations c
   where c.id=new.conversation_id;

  -- Decode only exact, supported sticker tokens; never expose the internal token in notifications.
  v_sticker_emoji := null;
  if left(new.content,char_length(v_sticker_prefix))=v_sticker_prefix
     and right(new.content,2)=']]'
  then
    v_sticker_emoji := substring(
      new.content
      from char_length(v_sticker_prefix)+1
      for char_length(new.content)-char_length(v_sticker_prefix)-2
    );
  elsif left(new.content,2)='[['
     and right(new.content,char_length(v_legacy_sticker_suffix))=v_legacy_sticker_suffix
  then
    v_sticker_emoji := substring(
      new.content
      from 3
      for char_length(new.content)-2-char_length(v_legacy_sticker_suffix)
    );
  end if;

  if v_sticker_emoji not in ('❤️','😍','😂','🤣','🥰','😘','🔥','👏','👍','🙏','🎉','💯','🌹','✨','🤝','💪','🥳','😎','🤩','😭','😮','🙌','💐','⭐') then
    v_sticker_emoji := null;
  end if;

  if v_sticker_emoji is not null then
    v_message_preview := 'ملصق ' || v_sticker_emoji;
  else
    v_message_preview := left(
      coalesce(nullif(btrim(new.content),''),case when new.attachment_path is not null then 'أرسل مرفقاً' else 'رسالة جديدة' end),
      180
    );
  end if;

  if new.reply_to is not null then
    select m.sender_id into v_parent_sender
      from public.chat_messages m
     where m.id=new.reply_to
       and m.conversation_id=new.conversation_id
       and m.deleted_at is null;
  end if;

  for v_recipient in
    select cm.user_id
      from public.conversation_members cm
     where cm.conversation_id=new.conversation_id
       and cm.user_id<>new.sender_id
  loop
    select exists(
      select 1
        from regexp_matches(coalesce(new.content,''),'@([A-Za-z0-9_]{3,24})','g') as mention(parts)
        join public.profiles p on lower(p.username)=lower(mention.parts[1])
       where p.id=v_recipient.user_id
    ) into v_mentioned;

    if v_mentioned then
      v_type:='mention';
      v_title:=v_actor_name||' أشار إليك';
    elsif v_parent_sender=v_recipient.user_id then
      v_type:='reply';
      v_title:=v_actor_name||' رد على رسالتك';
    elsif v_sticker_emoji is not null then
      v_type:='message';
      v_title:='ملصق من '||v_actor_name;
    else
      v_type:='message';
      v_title:='رسالة جديدة من '||v_actor_name;
    end if;

    perform app_private.insert_user_notification(
      v_recipient.user_id,
      new.sender_id,
      new.conversation_id,
      new.id,
      v_type,
      v_title,
      v_conversation_title||' · '||v_message_preview,
      'message:'||new.id::text||':'||v_type
    );
  end loop;

  return new;
end;
$$;
