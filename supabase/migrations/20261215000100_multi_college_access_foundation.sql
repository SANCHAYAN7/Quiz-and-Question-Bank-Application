begin;

create table public.quiz_platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.quiz_colleges (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(slug) <= 80),
  name text not null check (length(btrim(name)) between 1 and 160),
  created_at timestamptz not null default now()
);

create table public.quiz_college_memberships (
  college_id uuid not null references public.quiz_colleges(id),
  user_id uuid not null references auth.users(id),
  role text not null check (role in ('teacher', 'student')),
  active boolean not null default true,
  primary key (college_id, user_id)
);
create index quiz_college_memberships_user on public.quiz_college_memberships (user_id);

alter table public.quiz_platform_admins enable row level security;
alter table public.quiz_colleges enable row level security;
alter table public.quiz_college_memberships enable row level security;
revoke all on public.quiz_platform_admins, public.quiz_colleges, public.quiz_college_memberships
  from public, anon, authenticated;

create function public.quiz_college_access()
returns jsonb
language sql stable security definer set search_path to ''
as $function$
  select jsonb_build_object(
    'platform_admin_enrolled', exists (
      select from public.quiz_platform_admins a where a.user_id = u.id
    ),
    'platform_admin', coalesce(auth.jwt()->>'aal' = 'aal2', false) and exists (
      select from public.quiz_platform_admins a where a.user_id = u.id
    ),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object('college_id', c.id, 'college_name', c.name, 'role', m.role)
                        order by c.name, c.id)
      from public.quiz_college_memberships m
      join public.quiz_colleges c on c.id = m.college_id
      where m.user_id = u.id and m.active
    ), '[]'::jsonb)
  )
  from auth.users u
  where u.id = auth.uid()
    and u.email_confirmed_at is not null
    and (u.banned_until is null or u.banned_until <= now())
$function$;
revoke all on function public.quiz_college_access() from public, anon;
grant execute on function public.quiz_college_access() to authenticated;

commit;
