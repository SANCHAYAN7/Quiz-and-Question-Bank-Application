begin;
create function public.quiz_verify_mapped_student_login(
  p_teacher_id uuid,p_college_id uuid,p_login text,p_recipient text,p_password text
) returns boolean language sql stable security definer set search_path to ''
as $function$
  select exists(
    select from auth.users u
    join public.quiz_college_memberships m on m.user_id=u.id and m.role='student' and m.active
    join public.quiz_student_roster r on lower(r.student_id)=lower(u.email)
    where m.college_id=p_college_id and lower(u.email)=lower(p_login) and lower(r.college_email)=lower(p_recipient)
      and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<=now())
      and u.raw_app_meta_data->>'role'='student'
      and octet_length(p_password) between 6 and 72
      and case when u.encrypted_password like '$2%' then
        extensions.crypt(p_password,u.encrypted_password)=u.encrypted_password else false end
      and exists(select from public.quiz_college_memberships teacher
        where teacher.college_id=p_college_id and teacher.user_id=p_teacher_id
          and teacher.role='teacher' and teacher.active)
  );
$function$;
revoke all on function public.quiz_verify_mapped_student_login(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.quiz_verify_mapped_student_login(uuid,uuid,text,text,text) to service_role;
commit;
