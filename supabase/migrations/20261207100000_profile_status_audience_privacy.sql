-- Per-status audience selection enforced at the database and private Storage layers.
-- Additive, forward-only migration. Production execution requires separate release approval.
begin;

alter table public.profile_statuses
  add column if not exists audience_mode text not null default 'all';

alter table public.profile_statuses
  drop constraint if exists profile_statuses_audience_mode_check;
alter table public.profile_statuses
  add constraint profile_statuses_audience_mode_check
  check (audience_mode in ('all','selected'));

create table if not exists public.profile_status_audience (
  status_id uuid not null references public.profile_statuses(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default statement_timestamp(),
  constraint profile_status_audience_pkey primary key (status_id, viewer_id)
);
create index if not exists profile_status_audience_viewer_status_idx
  on public.profile_status_audience(viewer_id, status_id);

alter table public.profile_status_audience enable row level security;
revoke all on public.profile_status_audience from public, anon, authenticated;

create or replace function app_private.can_view_profile_status(p_status_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $status_audience$
  select exists (
    select 1
    from public.profile_statuses s
    where s.id = p_status_id
      and s.expires_at > statement_timestamp()
      and (
        s.user_id = (select auth.uid())
        or s.audience_mode = 'all'
        or exists (
          select 1
          from public.profile_status_audience a
          where a.status_id = s.id
            and a.viewer_id = (select auth.uid())
        )
      )
  );
$status_audience$;
revoke all on function app_private.can_view_profile_status(uuid) from public, anon;
grant execute on function app_private.can_view_profile_status(uuid) to authenticated;

-- A caller cannot forge a view event for a selected-only status they cannot read.
create or replace function public.record_profile_status_view(p_status_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $record_status_view$
declare
  v_actor uuid := (select auth.uid());
  v_owner uuid;
  v_now timestamptz := statement_timestamp();
begin
  if v_actor is null then
    raise exception 'يجب تسجيل الدخول لتسجيل مشاهدة الحالة' using errcode = '28000';
  end if;
  if not app_private.is_active_member() then
    raise exception 'مشاهدة الحالات متاحة للأعضاء النشطين فقط' using errcode = '42501';
  end if;
  if not app_private.can_view_profile_status(p_status_id) then
    return false;
  end if;

  select s.user_id into v_owner
  from public.profile_statuses s
  where s.id = p_status_id and s.expires_at > v_now;

  if not found or v_owner = v_actor then
    return false;
  end if;

  insert into public.profile_status_views(status_id, viewer_id, viewed_at)
  values (p_status_id, v_actor, v_now)
  on conflict (status_id, viewer_id)
  do update set viewed_at = excluded.viewed_at;
  return true;
end;
$record_status_view$;
revoke all on function public.record_profile_status_view(uuid) from public, anon, authenticated;
grant execute on function public.record_profile_status_view(uuid) to authenticated;

drop policy if exists "Authenticated users read active profile statuses" on public.profile_statuses;
create policy "Authenticated users read active audience profile statuses"
on public.profile_statuses for select to authenticated
using (
  expires_at > statement_timestamp()
  and (select app_private.is_active_member())
  and app_private.can_view_profile_status(id)
);

-- Status creation is atomic: the status and its selected audience commit together.
-- Direct INSERT is revoked so callers cannot accidentally publish a selected-only
-- status without its audience rows.
revoke insert on public.profile_statuses from authenticated;

create or replace function public.get_profile_status_audience_candidates()
returns table (
  user_id uuid,
  display_name text,
  username text,
  avatar_url text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null then
    raise exception 'يجب تسجيل الدخول لاختيار جمهور الحالة' using errcode = '28000';
  end if;
  if not app_private.is_active_member() then
    raise exception 'اختيار جمهور الحالة متاح للأعضاء النشطين فقط' using errcode = '42501';
  end if;

  return query
  select p.id, p.display_name, p.username, p.avatar_url
  from public.profiles p
  join auth.users u on u.id = p.id
  where p.id <> v_actor
    and p.membership_status = 'active'
    and p.membership_number_verified = true
    and p.membership_number ~ '^971[0-9]{9}$'
    and u.email_confirmed_at is not null
  order by coalesce(nullif(p.display_name,''), p.username), p.id;
end;
$$;

create or replace function public.create_profile_status(
  p_content text,
  p_image_path text,
  p_media_type text,
  p_audience_mode text,
  p_audience_user_ids uuid[] default '{}'::uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_status_id uuid := gen_random_uuid();
  v_ids uuid[] := coalesce(p_audience_user_ids, '{}'::uuid[]);
  v_count integer;
begin
  if v_actor is null then
    raise exception 'يجب تسجيل الدخول لنشر الحالة' using errcode = '28000';
  end if;
  if not app_private.is_active_member() then
    raise exception 'نشر الحالات متاح للأعضاء النشطين فقط' using errcode = '42501';
  end if;

  if p_audience_mode is null or p_audience_mode not in ('all','selected') then
    raise exception 'إعداد جمهور الحالة غير صالح' using errcode = '22023';
  end if;
  if (p_content is null or char_length(btrim(p_content)) = 0) and p_image_path is null then
    raise exception 'يجب إضافة نص أو وسائط للحالة' using errcode = '22023';
  end if;
  if p_content is not null and char_length(btrim(p_content)) > 280 then
    raise exception 'الحد الأقصى لنص الحالة 280 حرفاً' using errcode = '22023';
  end if;
  if p_image_path is null and p_media_type is not null then
    raise exception 'نوع الوسائط لا يجوز تحديده دون ملف' using errcode = '22023';
  end if;
  if p_image_path is not null then
    if p_media_type is null or p_media_type not in ('image','video')
       or left(p_image_path, length(v_actor::text || '/')) <> v_actor::text || '/'
       or p_image_path !~ ('^' || v_actor::text || '/[0-9a-fA-F-]{36}\.(jpg|png|webp|mp4|webm|mov)$')
       or not exists (
         select 1 from storage.objects o
         where o.bucket_id = 'profile-status-media'
           and o.name = p_image_path
       ) then
      raise exception 'ملف الحالة أو مساره غير صالح' using errcode = '22023';
    end if;
    if (p_media_type = 'image' and p_image_path !~* '\.(jpg|png|webp)$')
       or (p_media_type = 'video' and p_image_path !~* '\.(mp4|webm|mov)$') then
      raise exception 'امتداد الملف لا يطابق نوع الوسائط' using errcode = '22023';
    end if;
  end if;

  if p_audience_mode = 'all' and cardinality(v_ids) <> 0 then
    raise exception 'لا ترسل قائمة أشخاص عند اختيار جميع الأعضاء' using errcode = '22023';
  end if;
  if p_audience_mode = 'selected' then
    if cardinality(v_ids) < 1 or cardinality(v_ids) > 500 then
      raise exception 'اختر شخصاً واحداً على الأقل وبحد أقصى 500 شخص' using errcode = '22023';
    end if;
    if exists(select 1 from unnest(v_ids) x where x is null or x = v_actor)
       or (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then
      raise exception 'قائمة الجمهور تحتوي على عضو غير صالح أو مكرر' using errcode = '22023';
    end if;
    select count(*) into v_count
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.id = any(v_ids)
      and p.membership_status = 'active'
      and p.membership_number_verified = true
      and p.membership_number ~ '^971[0-9]{9}$'
      and u.email_confirmed_at is not null;
    if v_count <> cardinality(v_ids) then
      raise exception 'تضم قائمة الجمهور عضواً غير نشط أو غير مؤهل' using errcode = '42501';
    end if;
  end if;

  insert into public.profile_statuses(
    id, user_id, content, image_path, media_type, audience_mode
  ) values (
    v_status_id, v_actor, nullif(btrim(p_content),''), p_image_path, p_media_type, p_audience_mode
  );

  if p_audience_mode = 'selected' then
    insert into public.profile_status_audience(status_id, viewer_id)
    select v_status_id, x from unnest(v_ids) x;
  end if;

  return v_status_id;
end;
$$;

-- Keep private media visibility identical to the parent status audience.
drop policy if exists "Read active profile status media" on storage.objects;
create policy "Read active profile status media"
on storage.objects for select to authenticated
using (
  bucket_id = 'profile-status-media'
  and exists (
    select 1
    from public.profile_statuses s
    where s.image_path = storage.objects.name
      and s.user_id::text = (storage.foldername(storage.objects.name))[1]
      and s.expires_at > statement_timestamp()
      and app_private.can_view_profile_status(s.id)
  )
  and (select app_private.is_active_member())
);

revoke all on function public.get_profile_status_audience_candidates() from public, anon, authenticated;
revoke all on function public.create_profile_status(text,text,text,text,uuid[]) from public, anon, authenticated;
grant execute on function public.get_profile_status_audience_candidates() to authenticated;
grant execute on function public.create_profile_status(text,text,text,text,uuid[]) to authenticated;

commit;
