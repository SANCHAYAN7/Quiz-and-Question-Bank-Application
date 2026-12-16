begin;
create function public.quiz_platform_edit_student(p_college_id uuid,p_user_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  student_email text;
  birth_date date;
  profile_fields text[] := array['department','semester','section','address','student_phone',
    'father_name','father_phone','guardian_name','guardian_phone','date_of_birth'];
  roster_fields text[] := array['full_name','class_roll','makaut_roll','college_email'];
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  select lower(u.email) into student_email
  from public.quiz_college_memberships m join auth.users u on u.id=m.user_id
  where m.college_id=p_college_id and m.user_id=p_user_id and m.role='student'
  for update of m;
  if student_email is null then raise exception 'Student UID was not found in this college.' using errcode='22023'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16000 then
    raise exception 'Invalid student details.' using errcode='22023';
  end if;
  if exists(select from jsonb_each(p_data) j where j.key=any(profile_fields||roster_fields)
      and (jsonb_typeof(j.value) is distinct from 'string' or length(j.value#>>'{}')>1500)) then
    raise exception 'Student fields must be text up to 1500 characters.' using errcode='22023';
  end if;
  if (p_data ? 'full_name' and length(btrim(p_data->>'full_name')) not between 1 and 120)
    or (p_data ? 'class_roll' and length(btrim(p_data->>'class_roll')) not between 1 and 40)
    or (p_data ? 'makaut_roll' and length(btrim(p_data->>'makaut_roll'))>50)
    or (p_data ? 'college_email' and length(btrim(p_data->>'college_email'))>254) then
    raise exception 'Check the student name, rolls and email.' using errcode='22023';
  end if;
  if coalesce(p_data->>'date_of_birth','')<>'' then
    if p_data->>'date_of_birth' !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Enter the date of birth as YYYY-MM-DD.' using errcode='22023';
    end if;
    birth_date:=(p_data->>'date_of_birth')::date;
    if birth_date>current_date then raise exception 'Date of birth cannot be in the future.' using errcode='22023'; end if;
  end if;

  update public.quiz_student_roster r set
    full_name=coalesce(btrim(p_data->>'full_name'),r.full_name),
    class_roll=coalesce(btrim(p_data->>'class_roll'),r.class_roll),
    makaut_roll=case when p_data ? 'makaut_roll' then nullif(btrim(p_data->>'makaut_roll'),'') else r.makaut_roll end,
    college_email=case when p_data ? 'college_email' then nullif(btrim(p_data->>'college_email'),'') else r.college_email end
    where r.student_id=student_email;
  if not found then raise exception 'The student has no roster entry.' using errcode='22023'; end if;
  if p_data ?| profile_fields then
    insert into public.quiz_student_profiles(student_id) values(student_email) on conflict(student_id) do nothing;
    update public.quiz_student_profiles p set
      department=coalesce(btrim(p_data->>'department'),p.department),
      semester=coalesce(btrim(p_data->>'semester'),p.semester),
      section=coalesce(btrim(p_data->>'section'),p.section),
      address=coalesce(btrim(p_data->>'address'),p.address),
      student_phone=coalesce(btrim(p_data->>'student_phone'),p.student_phone),
      father_name=coalesce(btrim(p_data->>'father_name'),p.father_name),
      father_phone=coalesce(btrim(p_data->>'father_phone'),p.father_phone),
      guardian_name=coalesce(btrim(p_data->>'guardian_name'),p.guardian_name),
      guardian_phone=coalesce(btrim(p_data->>'guardian_phone'),p.guardian_phone),
      date_of_birth=case when p_data ? 'date_of_birth' then birth_date else p.date_of_birth end
    where p.student_id=student_email;
  end if;
  insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
    values(auth.uid(),p_college_id,'edit-student-profile',p_user_id);
  return jsonb_build_object('saved',true);
end;
$function$;
revoke all on function public.quiz_platform_edit_student(uuid,uuid,jsonb) from public,anon;
grant execute on function public.quiz_platform_edit_student(uuid,uuid,jsonb) to authenticated;
commit;
