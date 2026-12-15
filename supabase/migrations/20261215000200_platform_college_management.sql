begin;

create table public.quiz_platform_audit (
  id bigint generated always as identity primary key,
  actor_id uuid not null,
  college_id uuid not null references public.quiz_colleges(id),
  event text not null,
  subject_user_id uuid,
  recorded_at timestamptz not null default now()
);
alter table public.quiz_platform_audit enable row level security;
revoke all on public.quiz_platform_audit from public, anon, authenticated;

create function public.quiz_platform_manage(p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare
  actor uuid := auth.uid();
  target auth.users%rowtype;
  college uuid;
  event_name text;
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  if p_action = 'list' then
    return jsonb_build_object(
      'colleges', coalesce((
        select jsonb_agg(to_jsonb(c) order by c.name, c.id) from public.quiz_colleges c
      ), '[]'::jsonb),
      'teachers', coalesce((
        select jsonb_agg(jsonb_build_object(
          'college_id', m.college_id, 'user_id', m.user_id, 'email', u.email, 'active', m.active
        ) order by u.email, m.college_id)
        from public.quiz_college_memberships m join auth.users u on u.id = m.user_id
        where m.role = 'teacher'
      ), '[]'::jsonb));
  elsif p_action = 'create-college' then
    insert into public.quiz_colleges(slug, name)
      values (lower(btrim(p_data->>'slug')), btrim(p_data->>'name')) returning id into college;
    event_name := 'college-created';
  elsif p_action in ('assign-teacher','suspend-teacher','reactivate-teacher') then
    college := (p_data->>'college_id')::uuid;
    if p_action = 'assign-teacher' then
      select * into target from auth.users
      where lower(email) = lower(btrim(p_data->>'email')) and email_confirmed_at is not null
        and (banned_until is null or banned_until <= now());
      if target.id is null or coalesce(target.raw_app_meta_data->>'role','') = 'student'
          or target.id = actor or exists (select from public.quiz_platform_admins where user_id = target.id) then
        raise exception 'Use a verified, active teacher account.' using errcode='22023';
      end if;
      insert into public.quiz_college_memberships(college_id, user_id, role)
        values (college, target.id, 'teacher');
    else
      target.id := (p_data->>'user_id')::uuid;
      update public.quiz_college_memberships
      set active = p_action = 'reactivate-teacher'
      where college_id = college and user_id = target.id and role = 'teacher';
      if not found then raise exception 'Teacher membership not found.' using errcode='22023'; end if;
    end if;
    event_name := p_action;
  else
    raise exception 'Unknown platform management action.' using errcode='22023';
  end if;

  insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
    values (actor,college,event_name,target.id);
  return jsonb_build_object('college_id',college);
exception when unique_violation then
  raise exception 'This college or teacher membership already exists.' using errcode='23505';
end;
$function$;
revoke all on function public.quiz_platform_manage(text,jsonb) from public, anon;
grant execute on function public.quiz_platform_manage(text,jsonb) to authenticated;

commit;
