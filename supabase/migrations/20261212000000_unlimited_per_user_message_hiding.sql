-- Allow users to hide their own view of any existing, non-deleted message.
-- Global deletion remains author-only and database-enforced within 15 minutes.
-- Preserve active-membership, conversation-membership, and per-user ownership boundaries.

drop policy if exists "Users hide messages for themselves" on public.user_hidden_messages;

create policy "Users hide messages for themselves"
  on public.user_hidden_messages for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select app_private.is_active_member())
    and app_private.is_conversation_member(conversation_id)
    and exists (
      select 1
      from public.chat_messages m
      where m.id = message_id
        and m.conversation_id = user_hidden_messages.conversation_id
        and m.deleted_at is null
    )
  );

comment on policy "Users hide messages for themselves" on public.user_hidden_messages is
  'Allows an active conversation member to hide any non-deleted message from their own account, without a time limit.';
