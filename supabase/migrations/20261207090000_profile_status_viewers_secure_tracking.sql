-- Track distinct viewers for active profile statuses without exposing the view log table.
-- Forward-only source: local disposable replay first; production execution requires separate approval.
begin;

create table if not exists public.profile_status_views (
  status_id uuid not null references public.profile_statuses(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  viewed_at timestamptz not null default statement_timestamp(),
  constraint profile_status_views_pkey primary key (status_id, viewer_id)
);

create index if not exists profile_status_views_status_viewed_idx
  on public.profile_status_views(status_id, viewed_at desc);

alter table public.profile_status_views enable row level security;
revoke all on public.profile_status_views from public, anon, authenticated;

create or replace function public.record_profile_status_view(p_status_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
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

  select s.user_id
    into v_owner
  from public.profile_statuses s
  where s.id = p_status_id
    and s.expires_at > v_now;

  if not found then
    return false;
  end if;
  if v_owner = v_actor then
    return false;
  end if;

  insert into public.profile_status_views(status_id, viewer_id, viewed_at)
  values (p_status_id, v_actor, v_now)
  on conflict (status_id, viewer_id)
  do update set viewed_at = excluded.viewed_at;

  return true;
end;
$$;

create or replace function public.get_profile_status_viewers(p_status_id uuid)
returns table (
  viewer_id uuid,
  display_name text,
  username text,
  avatar_url text,
  viewed_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_owner uuid;
  v_now timestamptz := statement_timestamp();
begin
  if v_actor is null then
    raise exception 'يجب تسجيل الدخول لعرض مشاهدي الحالة' using errcode = '28000';
  end if;
  if not app_private.is_active_member() then
    raise exception 'عرض مشاهدي الحالة متاح للأعضاء النشطين فقط' using errcode = '42501';
  end if;

  select s.user_id
    into v_owner
  from public.profile_statuses s
  where s.id = p_status_id
    and s.expires_at > v_now;

  if not found or v_owner is distinct from v_actor then
    raise exception 'قائمة المشاهدين متاحة لصاحب الحالة النشطة فقط' using errcode = '42501';
  end if;

  return query
  select v.viewer_id, p.display_name, p.username, p.avatar_url, v.viewed_at
  from public.profile_status_views v
  join public.profiles p on p.id = v.viewer_id
  where v.status_id = p_status_id
  order by v.viewed_at desc, v.viewer_id;
end;
$$;

revoke all on function public.record_profile_status_view(uuid) from public, anon, authenticated;
revoke all on function public.get_profile_status_viewers(uuid) from public, anon, authenticated;
grant execute on function public.record_profile_status_view(uuid) to authenticated;
grant execute on function public.get_profile_status_viewers(uuid) to authenticated;

commit;
