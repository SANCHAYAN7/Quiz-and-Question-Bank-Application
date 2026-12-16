begin;
create function public.quiz_platform_bulk_assign_students(p_college_id uuid,p_student_ids uuid[])
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  expected integer := cardinality(p_student_ids);
  created integer;
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  if expected is null or expected not between 1 and 100
    or expected<>(select count(distinct uid) from unnest(p_student_ids) uid) then
    raise exception 'Select between 1 and 100 different students.' using errcode='22023';
  end if;
  if not exists(select from public.quiz_colleges c where c.id=p_college_id) then
    raise exception 'College not found.' using errcode='22023';
  end if;
  if exists(
    select from public.quiz_schedule_attempts a join public.quiz_schedules q on q.id=a.schedule_id
    where a.user_id=any(p_student_ids) and a.submitted_at is null and q.college_id is null
      and q.cancelled_at is null and q.closes_at>clock_timestamp()
  ) then
    raise exception 'A selected student still has an open attempt in the previous workspace.' using errcode='22023';
  end if;
  with saved as (
    insert into public.quiz_college_memberships(college_id,user_id,role)
    select p_college_id,u.id,'student' from auth.users u
    where u.id=any(p_student_ids)
      and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
      and u.raw_app_meta_data->>'role'='student'
      and exists(select from public.quiz_student_roster r where lower(r.student_id)=lower(u.email))
      and not exists(select from public.quiz_platform_admins a where a.user_id=u.id)
      and not exists(select from public.quiz_college_memberships m where m.user_id=u.id)
    returning user_id
  ), audited as (
    insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
    select auth.uid(),p_college_id,'bulk-assign-student',user_id from saved returning id
  )
  select count(*) into created from audited;
  if created<>expected then
    raise exception 'A selected account is no longer eligible. Refresh the student list and try again.' using errcode='22023';
  end if;
  return jsonb_build_object('assigned',created);
exception when unique_violation then
  raise exception 'A student was assigned by another request. Refresh the list and try again.' using errcode='23505';
end;
$function$;
revoke all on function public.quiz_platform_bulk_assign_students(uuid,uuid[]) from public,anon;
grant execute on function public.quiz_platform_bulk_assign_students(uuid,uuid[]) to authenticated;

create table public.quiz_site_settings (
  singleton boolean primary key default true check(singleton),
  support_email text not null default '' check(length(support_email)<=254),
  exam_duration_minutes integer not null default 20 check(exam_duration_minutes between 1 and 180),
  exam_lead_minutes integer not null default 5 check(exam_lead_minutes between 1 and 1440)
);
alter table public.quiz_site_settings enable row level security;
revoke all on public.quiz_site_settings from public,anon,authenticated;
insert into public.quiz_site_settings default values;

create function public.quiz_read_site_settings()
returns jsonb language sql stable security definer set search_path to ''
as $function$
  select to_jsonb(s)-'singleton' from public.quiz_site_settings s where singleton;
$function$;
revoke all on function public.quiz_read_site_settings() from public;
grant execute on function public.quiz_read_site_settings() to anon,authenticated;

create function public.quiz_platform_save_site_settings(p_support_email text,p_exam_duration_minutes integer,p_exam_lead_minutes integer)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  address text := btrim(p_support_email);
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  if address is null or length(address)>254 or (address<>'' and address !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$')
    or p_exam_duration_minutes is null or p_exam_duration_minutes not between 1 and 180
    or p_exam_lead_minutes is null or p_exam_lead_minutes not between 1 and 1440 then
    raise exception 'Check the contact email and scheduling defaults.' using errcode='22023';
  end if;
  update public.quiz_site_settings set support_email=address,exam_duration_minutes=p_exam_duration_minutes,
    exam_lead_minutes=p_exam_lead_minutes where singleton;
  return public.quiz_read_site_settings();
end;
$function$;
revoke all on function public.quiz_platform_save_site_settings(text,integer,integer) from public,anon;
grant execute on function public.quiz_platform_save_site_settings(text,integer,integer) to authenticated;
commit;
