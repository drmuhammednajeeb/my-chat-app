-- TEST ONLY: verify status-view tracking, distinct viewer identity, and owner-only disclosure.
-- All synthetic status and view rows are rolled back.
begin;
select set_config('app.test.status_owner_id', :'direct_a_id', true);
select set_config('app.test.status_viewer_id', :'direct_b_id', true);
set local statement_timeout = '20s';
set local lock_timeout = '10s';

set local role authenticated;
select set_config('request.jwt.claim.sub', current_setting('app.test.status_owner_id'), true);

do $seed_status$
declare
  v_status uuid;
  v_recorded boolean;
begin
  insert into public.profile_statuses(user_id, content)
  values (current_setting('app.test.status_owner_id')::uuid, 'Status viewer privacy probe')
  returning id into v_status;
  perform set_config('app.test.status_view_id', v_status::text, true);

  v_recorded := public.record_profile_status_view(v_status);
  if v_recorded then
    raise exception 'Status owner was incorrectly recorded as a viewer';
  end if;
end
$seed_status$;

select set_config('request.jwt.claim.sub', current_setting('app.test.status_viewer_id'), true);

do $record_distinct_viewer$
declare
  v_status uuid := current_setting('app.test.status_view_id')::uuid;
  v_first boolean;
  v_second boolean;
  v_rejected boolean := false;
begin
  v_first := public.record_profile_status_view(v_status);
  v_second := public.record_profile_status_view(v_status);
  if not v_first or not v_second then
    raise exception 'An eligible non-owner view was not recorded';
  end if;

  begin
    perform * from public.get_profile_status_viewers(v_status);
  exception when insufficient_privilege then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'A non-owner was allowed to enumerate status viewers';
  end if;

  v_rejected := false;
  begin
    perform * from public.profile_status_views;
  exception when insufficient_privilege then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Authenticated role can read the private status-view table directly';
  end if;
end
$record_distinct_viewer$;

select set_config('request.jwt.claim.sub', current_setting('app.test.status_owner_id'), true);

do $owner_reads_viewers$
declare
  v_status uuid := current_setting('app.test.status_view_id')::uuid;
  v_count integer;
  v_viewer uuid;
begin
  select count(*), (array_agg(viewer_id))[1]
    into v_count, v_viewer
  from public.get_profile_status_viewers(v_status);

  if v_count <> 1
     or v_viewer is distinct from current_setting('app.test.status_viewer_id')::uuid then
    raise exception 'Status owner must see exactly one distinct viewer after repeated views';
  end if;
end
$owner_reads_viewers$;

reset role;

do $status_view_acl$
declare
  v_record oid := 'public.record_profile_status_view(uuid)'::regprocedure;
  v_list oid := 'public.get_profile_status_viewers(uuid)'::regprocedure;
begin
  if not has_function_privilege('authenticated', v_record, 'EXECUTE')
     or not has_function_privilege('authenticated', v_list, 'EXECUTE')
     or has_function_privilege('anon', v_record, 'EXECUTE')
     or has_function_privilege('anon', v_list, 'EXECUTE')
     or has_table_privilege('authenticated', 'public.profile_status_views', 'SELECT')
     or has_table_privilege('authenticated', 'public.profile_status_views', 'INSERT')
     or has_table_privilege('anon', 'public.profile_status_views', 'SELECT') then
    raise exception 'Status-view RPC or table ACL is broader than intended';
  end if;
end
$status_view_acl$;

rollback;
