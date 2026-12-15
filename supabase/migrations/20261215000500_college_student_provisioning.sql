begin;
create function public.quiz_enroll_created_college_student()
returns trigger language plpgsql security definer set search_path to ''
as $function$
declare
  enrollment jsonb := new.raw_app_meta_data->'quiz_college_enrollment';
  actor uuid;
  college uuid;
begin
  if enrollment is null then return new; end if;
  actor := (enrollment->>'actor_id')::uuid;
  college := (enrollment->>'college_id')::uuid;
  if new.raw_app_meta_data->>'role' is distinct from 'student' or new.email is null
    or not exists (
      select from public.quiz_college_memberships m join auth.users u on u.id=m.user_id
      where m.college_id=college and m.user_id=actor and m.role='teacher' and m.active
        and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
    ) then
    raise exception 'An active college teacher must provision this student.' using errcode='42501';
  end if;
  insert into public.quiz_student_roster(student_id,full_name,class_roll,makaut_roll)
    values(lower(new.email), enrollment->>'name', enrollment->>'roll', enrollment->>'university_roll');
  insert into public.quiz_college_memberships(college_id,user_id,role) values(college,new.id,'student');
  insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
    values(actor,college,'create-student',new.id);
  return new;
end;
$function$;
revoke all on function public.quiz_enroll_created_college_student() from public,anon,authenticated;
create trigger quiz_enroll_created_college_student after insert on auth.users
  for each row when (new.raw_app_meta_data ? 'quiz_college_enrollment')
  execute function public.quiz_enroll_created_college_student();
commit;
