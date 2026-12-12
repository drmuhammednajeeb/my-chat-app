-- Read-only post-migration assertions for unlimited per-user message hiding.
do $$
declare
  v_policy record;
  v_delete_definition text;
begin
  select policyname, cmd, with_check
    into v_policy
  from pg_policies
  where schemaname = 'public'
    and tablename = 'user_hidden_messages'
    and policyname = 'Users hide messages for themselves';

  if not found then
    raise exception 'per-user message hiding INSERT policy is missing';
  end if;
  if v_policy.cmd <> 'INSERT' then
    raise exception 'per-user message hiding policy must remain INSERT-only';
  end if;
  if position('auth.uid()' in lower(v_policy.with_check)) = 0
     or position('is_active_member' in lower(v_policy.with_check)) = 0
     or position('is_conversation_member' in lower(v_policy.with_check)) = 0
     or position('m.deleted_at is null' in lower(v_policy.with_check)) = 0 then
    raise exception 'per-user message hiding policy lost an ownership, membership, or live-message guard';
  end if;
  if lower(v_policy.with_check) ~ '(created_at|interval|15 minutes)' then
    raise exception 'per-user message hiding policy must not impose a time limit';
  end if;

  select pg_get_functiondef('public.delete_message_secure(uuid)'::regprocedure)
    into v_delete_definition;
  if position('15 minutes' in lower(v_delete_definition)) = 0 then
    raise exception 'global message deletion must retain its database-enforced 15-minute limit';
  end if;
end;
$$;
