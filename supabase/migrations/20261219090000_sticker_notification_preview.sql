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
  v_body text;
  v_parent_sender uuid;
  v_recipient record;
  v_mentioned boolean;
  v_type text;
  v_title text;
  v_sticker_emoji text;
  v_message_preview text;
begin
  select coalesce(p.display_name,p.username,'عضو')
    into v_actor_name
    from public.profiles p
   where p.id=new.sender_id;

  select coalesce(c.title,case when c.type='direct' then 'محادثة خاصة' when c.type='channel' then 'قناة' else 'مجموعة' end)
    into v_conversation_title
    from public.conversations c
   where c.id=new.conversation_id;

  -- Accept only the exact sticker catalog and both supported historical token formats.
  v_sticker_emoji := null;
  if new.content ~ '^\\[\\[bizmind-sticker:(❤️|😍|😂|🤣|🥰|😘|🔥|👏|👍|🙏|🎉|💯|🌹|✨|🤝|💪|🥳|😎|🤩|😭|😮|🙌|💐|⭐)\\]\\]$' then
    v_sticker_emoji := substring(new.content from '^\\[\\[bizmind-sticker:([^]]+)\\]\\]$');
  elsif new.content ~ '^\\[\\[(❤️|😍|😂|🤣|🥰|😘|🔥|👏|👍|🙏|🎉|💯|🌹|✨|🤝|💪|🥳|😎|🤩|😭|😮|🙌|💐|⭐):bizmind-sticker\\]\\]$' then
    v_sticker_emoji := substring(new.content from '^\\[\\[([^]]+):bizmind-sticker\\]\\]$');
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
