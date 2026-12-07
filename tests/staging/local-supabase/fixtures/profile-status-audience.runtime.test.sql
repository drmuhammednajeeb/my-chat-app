-- TEST ONLY: audience enforcement for status rows and private Storage.
-- Synthetic identities are provisioned by the disposable local replay runner.
-- All database and Storage metadata changes are rolled back.
begin;
select set_config('app.test.status_audience_owner', :'direct_a_id', true);
select set_config('app.test.status_audience_selected', :'direct_b_id', true);
select set_config('app.test.status_audience_excluded', :'direct_suspended_id', true);
set local statement_timeout = '30s';
set local lock_timeout = '10s';

-- The runner provisions valid official membership numbers and verified profiles; reactivate the third account for an excluded-but-active viewer probe.
set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select public.admin_update_membership_status(current_setting('app.test.status_audience_selected')::uuid,'active');
select public.admin_update_membership_status(current_setting('app.test.status_audience_excluded')::uuid,'active');
reset role;

do $verify_audience_members$
declare
  v_count integer;
begin
  select count(*) into v_count
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id = any(array[
    current_setting('app.test.status_audience_owner')::uuid,
    current_setting('app.test.status_audience_selected')::uuid,
    current_setting('app.test.status_audience_excluded')::uuid
  ])
    and p.membership_status = 'active'
    and p.membership_number_verified = true
    and u.email_confirmed_at is not null;
  if v_count <> 3 then
    raise exception 'Audience runtime requires three active verified synthetic members; found %', v_count;
  end if;
end
$verify_audience_members$;

-- Seed a synthetic private media object so the RPC validates the real Storage path.
insert into storage.objects(bucket_id,name,metadata)
values (
 'profile-status-media',
 current_setting('app.test.status_audience_owner') || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png',
 '{}'::jsonb
);

set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('app.test.status_audience_owner'),true);

do $create_audience_statuses$
declare
  v_all uuid;
  v_selected uuid;
  v_candidates integer;
  v_rejected boolean := false;
begin
  select count(*) into v_candidates from public.get_profile_status_audience_candidates();
  if v_candidates < 2 then
    raise exception 'Audience picker must list the other eligible active members';
  end if;

  v_all := public.create_profile_status(
    'Visible to every active member',null,null,'all','{}'::uuid[]
  );
  v_selected := public.create_profile_status(
    'Visible only to the selected member',
    current_setting('app.test.status_audience_owner') || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png',
    'image',
    'selected',
    array[current_setting('app.test.status_audience_selected')::uuid]
  );

  begin
    insert into public.profile_statuses(user_id,content,audience_mode)
    values(current_setting('app.test.status_audience_owner')::uuid,'Direct insert must be denied','selected');
  exception when insufficient_privilege then
    v_rejected := true;
  end;
  if not v_rejected then
    raise exception 'Direct status INSERT bypassed the atomic audience RPC';
  end if;

  perform set_config('app.test.status_audience_all_id',v_all::text,true);
  perform set_config('app.test.status_audience_selected_id',v_selected::text,true);
end
$create_audience_statuses$;

-- Selected recipient can read the selected-only status and its metadata.
select set_config('request.jwt.claim.sub',current_setting('app.test.status_audience_selected'),true);
do $selected_recipient$
declare
  v_selected uuid := current_setting('app.test.status_audience_selected_id')::uuid;
  v_all uuid := current_setting('app.test.status_audience_all_id')::uuid;
  v_count integer;
begin
  select count(*) into v_count from public.profile_statuses where id=v_selected;
  if v_count <> 1 then raise exception 'Selected recipient cannot read their status'; end if;
  if not public.record_profile_status_view(v_selected) then
    raise exception 'Selected recipient could not record a view of an allowed status';
  end if;
  select count(*) into v_count from public.profile_statuses where id=v_all;
  if v_count <> 1 then raise exception 'All-members status is not visible to active members'; end if;
  select count(*) into v_count from storage.objects
  where bucket_id='profile-status-media'
    and name=current_setting('app.test.status_audience_owner') || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
  if v_count <> 1 then raise exception 'Selected recipient cannot read selected status media'; end if;
end
$selected_recipient$;

-- A different active member cannot read selected-only status rows or their private media.
select set_config('request.jwt.claim.sub',current_setting('app.test.status_audience_excluded'),true);
do $excluded_recipient$
declare
  v_selected uuid := current_setting('app.test.status_audience_selected_id')::uuid;
  v_all uuid := current_setting('app.test.status_audience_all_id')::uuid;
  v_count integer;
begin
  select count(*) into v_count from public.profile_statuses where id=v_selected;
  if v_count <> 0 then raise exception 'An excluded member can read a selected-only status'; end if;
  if public.record_profile_status_view(v_selected) then
    raise exception 'An excluded member forged a view event for a hidden status';
  end if;
  select count(*) into v_count from public.profile_statuses where id=v_all;
  if v_count <> 1 then raise exception 'All-members status is hidden from an active member'; end if;
  select count(*) into v_count from storage.objects
  where bucket_id='profile-status-media'
    and name=current_setting('app.test.status_audience_owner') || '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
  if v_count <> 0 then raise exception 'An excluded member can read selected status media'; end if;
end
$excluded_recipient$;

-- Owner always retains access to own selected status and can see audience via their authoring UI.
select set_config('request.jwt.claim.sub',current_setting('app.test.status_audience_owner'),true);
do $owner_access$
declare
  v_selected uuid := current_setting('app.test.status_audience_selected_id')::uuid;
  v_count integer;
begin
  select count(*) into v_count from public.profile_statuses where id=v_selected;
  if v_count <> 1 then raise exception 'Status owner lost access to their own selected status'; end if;
  select count(*) into v_count from public.get_profile_status_viewers(v_selected)
  where viewer_id = current_setting('app.test.status_audience_selected')::uuid;
  if v_count <> 1 then raise exception 'Status owner cannot see the allowed viewer in the owner-only viewer list'; end if;
end
$owner_access$;

reset role;
do $audience_acl$
declare
  v_candidates oid := 'public.get_profile_status_audience_candidates()'::regprocedure;
  v_create oid := 'public.create_profile_status(text,text,text,text,uuid[])'::regprocedure;
begin
  if not has_function_privilege('authenticated',v_candidates,'EXECUTE')
     or not has_function_privilege('authenticated',v_create,'EXECUTE')
     or has_function_privilege('anon',v_candidates,'EXECUTE')
     or has_function_privilege('anon',v_create,'EXECUTE')
     or has_table_privilege('authenticated','public.profile_status_audience','SELECT')
     or has_table_privilege('authenticated','public.profile_status_audience','INSERT')
     or has_table_privilege('authenticated','public.profile_statuses','INSERT') then
    raise exception 'Status audience RPC or table ACL is broader than intended';
  end if;
end
$audience_acl$;
rollback;
