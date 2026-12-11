create table public.quiz_college_cohorts (
  id uuid primary key default gen_random_uuid(),
  academic_year integer not null check (academic_year between 2000 and 2200),
  department text not null check (length(department) between 1 and 80),
  semester integer not null check (semester between 1 and 20),
  section text not null check (length(section) between 1 and 30)
);
create unique index quiz_college_cohorts_identity on public.quiz_college_cohorts
  (academic_year, lower(department), semester, lower(section));
create table public.quiz_college_subjects (
  id uuid primary key default gen_random_uuid(),
  cohort_id uuid not null references public.quiz_college_cohorts(id),
  code text not null check (length(code) between 1 and 30),
  name text not null check (length(name) between 1 and 120),
  unique (cohort_id, code)
);
alter table public.quiz_college_cohorts enable row level security;
alter table public.quiz_college_subjects enable row level security;
revoke all on public.quiz_college_cohorts, public.quiz_college_subjects from public, anon, authenticated;

create function public.quiz_college_setup(p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  account auth.users%rowtype;
  created_id uuid;
begin
  select * into account from auth.users where id=auth.uid();
  if lower(account.email) is distinct from 'sanchayan.b1@gmail.com' or
     account.email_confirmed_at is null or account.banned_until > now() then
    raise exception 'A teacher account is required.' using errcode='42501';
  end if;
  if coalesce(public.quiz_teacher_mfa_required(account.id),true) and coalesce(auth.jwt()->>'aal','') <> 'aal2' then
    raise exception 'Complete teacher MFA first.' using errcode='42501';
  end if;
  if p_action='list' then
    return jsonb_build_object(
      'cohorts',coalesce((select jsonb_agg(to_jsonb(c) order by academic_year desc,department,semester,section) from public.quiz_college_cohorts c),'[]'::jsonb),
      'subjects',coalesce((select jsonb_agg(to_jsonb(s) order by code) from public.quiz_college_subjects s),'[]'::jsonb));
  elsif p_action='create-cohort' then
    insert into public.quiz_college_cohorts(academic_year,department,semester,section)
      values ((p_data->>'academic_year')::integer,btrim(p_data->>'department'),(p_data->>'semester')::integer,btrim(p_data->>'section'))
      returning id into created_id;
  elsif p_action='create-subject' then
    insert into public.quiz_college_subjects(cohort_id,code,name)
      values ((p_data->>'cohort_id')::uuid,upper(btrim(p_data->>'code')),btrim(p_data->>'name'))
      returning id into created_id;
  else
    raise exception 'Unknown college setup action.' using errcode='22023';
  end if;
  return jsonb_build_object('id',created_id);
exception when unique_violation then
  raise exception 'This batch or subject already exists.' using errcode='23505';
end;
$function$;
revoke all on function public.quiz_college_setup(text,jsonb) from public, anon;
grant execute on function public.quiz_college_setup(text,jsonb) to authenticated;
