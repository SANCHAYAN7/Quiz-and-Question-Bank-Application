begin;
alter table public.quiz_colleges add column profile jsonb not null default '{}'::jsonb;
alter table public.quiz_college_memberships add column profile jsonb not null default '{}'::jsonb;

create function public.quiz_platform_directory(p_action text,p_college_id uuid,p_user_id uuid default null,p_data jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  payload jsonb;
  keys text[];
  student_email text;
  college_name text;
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  if not exists(select from public.quiz_colleges c where c.id=p_college_id) then
    raise exception 'College not found.' using errcode='22023';
  end if;
  if p_action='directory' then
    return jsonb_build_object(
      'college', (select profile from public.quiz_colleges where id=p_college_id),
      'teachers',coalesce((
        select jsonb_agg(jsonb_build_object('uid',m.user_id,'email',u.email,'profile',m.profile) order by u.email)
        from public.quiz_college_memberships m join auth.users u on u.id=m.user_id
        where m.college_id=p_college_id and m.role='teacher'
      ),'[]'),
      'students',coalesce((
        select jsonb_agg(jsonb_build_object('uid',m.user_id,'email',u.email,'full_name',r.full_name,'active',m.active)
                         order by r.full_name nulls last,u.email)
        from public.quiz_college_memberships m join auth.users u on u.id=m.user_id
        left join public.quiz_student_roster r on r.student_id=lower(u.email)
        where m.college_id=p_college_id and m.role='student'
      ),'[]'));
  elsif p_action='student-details' then
    select lower(u.email) into student_email
    from public.quiz_college_memberships m join auth.users u on u.id=m.user_id
    where m.college_id=p_college_id and m.user_id=p_user_id and m.role='student';
    if not found then raise exception 'Student UID was not found in this college.' using errcode='22023'; end if;
    select jsonb_build_object(
      'uid',p_user_id,'email',student_email,
      'roster',(select to_jsonb(r)-'alternate_reset_name' from public.quiz_student_roster r where r.student_id=student_email),
      'profile',(select to_jsonb(p)-array['card_image','profile_photo','live_profile_photo','scanned_card_details','scanned_name','scanned_roll','scanned_date_of_birth'] from public.quiz_student_profiles p where p.student_id=student_email)
    ) into payload;
    insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
      values(auth.uid(),p_college_id,'view-student-details',p_user_id);
    return payload;
  elsif p_action='edit-college' then
    keys:=array['code','address','website','email','phone','principal','exam_contact','affiliation','notes'];
    college_name:=btrim(p_data->>'name');
    if college_name is null or length(college_name) not between 1 and 160 then
      raise exception 'Enter a college name.' using errcode='22023';
    end if;
  elsif p_action='edit-teacher' then
    keys:=array['full_name','employee_id','department','semester','subjects','designation','responsibilities','phone','contact_email','notes'];
  else
    raise exception 'Unknown directory action.' using errcode='22023';
  end if;

  if jsonb_typeof(p_data) is distinct from 'object' or octet_length(p_data::text)>16000 then
    raise exception 'Invalid profile information.' using errcode='22023';
  end if;
  if exists(select 1 from jsonb_each(p_data) j where key=any(keys)
      and (jsonb_typeof(value) is distinct from 'string' or length(value#>>'{}')>1500)) then
    raise exception 'Profile fields must be text up to 1500 characters.' using errcode='22023';
  end if;
  select coalesce(jsonb_object_agg(key,btrim(value#>>'{}')),'{}') into payload
  from jsonb_each(p_data) where key=any(keys);
  if p_action='edit-college' then
    update public.quiz_colleges set name=college_name,profile=profile||payload where id=p_college_id;
  else
    update public.quiz_college_memberships set profile=profile||payload
    where college_id=p_college_id and user_id=p_user_id and role='teacher';
    if not found then raise exception 'Teacher membership was not found in this college.' using errcode='22023'; end if;
  end if;
  insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
    values(auth.uid(),p_college_id,p_action,case when p_action='edit-teacher' then p_user_id end);
  return jsonb_build_object('saved',true);
end;
$function$;
revoke all on function public.quiz_platform_directory(text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.quiz_platform_directory(text,uuid,uuid,jsonb) to authenticated;
commit;
