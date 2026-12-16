begin;
create function public.quiz_platform_student_directory()
returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(d) order by d.full_name,d.student_id) from (
    select r.student_id,r.full_name,r.class_roll,r.makaut_roll,
      u.id as uid,m.college_id,c.name as college_name,m.active as membership_active,
      coalesce(u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now()) and
        u.raw_app_meta_data->>'role'='student',false) as verified_student
    from public.quiz_student_roster r
    left join auth.users u on lower(u.email)=lower(r.student_id)
    left join public.quiz_college_memberships m on m.user_id=u.id and m.role='student'
    left join public.quiz_colleges c on c.id=m.college_id
  ) d),'[]');
end;
$function$;
revoke all on function public.quiz_platform_student_directory() from public,anon;
grant execute on function public.quiz_platform_student_directory() to authenticated;

create table public.quiz_portal_notices (
  portal text primary key check (portal in ('admin','teacher','student')),
  message text not null check (length(message)<=500),
  updated_at timestamptz not null default now()
);
alter table public.quiz_portal_notices enable row level security;
revoke all on public.quiz_portal_notices from public,anon,authenticated;

create function public.quiz_portal_notice(p_portal text)
returns text language sql stable security definer set search_path to ''
as $function$
  select message from public.quiz_portal_notices where portal=p_portal;
$function$;
revoke all on function public.quiz_portal_notice(text) from public;
grant execute on function public.quiz_portal_notice(text) to anon,authenticated;

create function public.quiz_platform_set_portal_notice(p_portal text,p_message text)
returns text language plpgsql security definer set search_path to ''
as $function$
declare
  clean text := btrim(p_message);
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  if p_portal not in ('admin','teacher','student') or clean is null or length(clean)>500 then
    raise exception 'Choose a portal and enter up to 500 characters.' using errcode='22023';
  end if;
  insert into public.quiz_portal_notices(portal,message) values(p_portal,clean)
  on conflict(portal) do update set message=excluded.message,updated_at=now();
  return clean;
end;
$function$;
revoke all on function public.quiz_platform_set_portal_notice(text,text) from public,anon;
grant execute on function public.quiz_platform_set_portal_notice(text,text) to authenticated;
commit;
