begin;

create unique index quiz_college_single_student_membership
  on public.quiz_college_memberships (user_id) where role='student';

create function public.quiz_college_roster(p_action text, p_college_id uuid, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare
  actor uuid := auth.uid();
  subject_id uuid;
  caller jsonb := public.quiz_college_access();
begin
  if coalesce(auth.jwt()->>'aal','') <> 'aal2'
    or (caller->>'platform_admin' is distinct from 'true' and not exists (
      select from jsonb_array_elements(caller->'memberships') m
      where m->>'college_id'=p_college_id::text and m->>'role'='teacher'
    )) then
    raise exception 'This college roster is restricted.' using errcode='42501';
  end if;

  if p_action='list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id',m.user_id,'email',u.email,'active',m.active,
        'name',r.full_name,'university_roll',r.makaut_roll
      ) order by r.full_name nulls last,u.email)
      from public.quiz_college_memberships m
      join auth.users u on u.id=m.user_id
      left join public.quiz_student_roster r on r.student_id=lower(u.email)
      where m.college_id=p_college_id and m.role='student'
    ),'[]'::jsonb);
  elsif p_action='assign-student' then
    select u.id into subject_id
    from auth.users u
    join public.quiz_student_roster r on r.student_id=lower(u.email)
    where lower(u.email)=lower(btrim(p_data->>'email'))
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
      and u.raw_app_meta_data->>'role'='student';
    if subject_id is null or exists (select from public.quiz_platform_admins a where a.user_id=subject_id)
      or exists (select from public.quiz_college_memberships m where m.user_id=subject_id and m.role='teacher') then
      raise exception 'Use a verified Quiznexa student account.' using errcode='22023';
    end if;
    -- Only a platform admin may claim an existing legacy account for its first college.
    -- A teacher can manage students already assigned to their own college.
    if caller->>'platform_admin' is distinct from 'true' then
      raise exception 'Ask the platform admin to assign this existing student.' using errcode='42501';
    end if;
    insert into public.quiz_college_memberships(college_id,user_id,role)
      values (p_college_id,subject_id,'student');
  elsif p_action in ('suspend-student','reactivate-student') then
    subject_id := (p_data->>'user_id')::uuid;
    update public.quiz_college_memberships m set active=(p_action='reactivate-student')
      where m.college_id=p_college_id and m.user_id=subject_id and m.role='student';
    if not found then raise exception 'Student membership not found.' using errcode='22023'; end if;
  else
    raise exception 'Unknown college roster action.' using errcode='22023';
  end if;
  insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
    values (actor,p_college_id,p_action,subject_id);
  return jsonb_build_object('user_id',subject_id);
exception when unique_violation then
  raise exception 'This student already has a college membership.' using errcode='23505';
end;
$function$;

revoke all on function public.quiz_college_roster(text,uuid,jsonb) from public,anon;
grant execute on function public.quiz_college_roster(text,uuid,jsonb) to authenticated;

commit;
