begin;
alter table public.quiz_platform_audit add column details jsonb not null default '{}'::jsonb;
create index quiz_platform_audit_college_time_idx on public.quiz_platform_audit (college_id,recorded_at desc,id desc);

create function public.quiz_log_teacher_exam_activity()
returns trigger language plpgsql security definer set search_path to ''
as $function$
declare
  actor uuid := auth.uid();
  college uuid;
  description jsonb;
  action_name text;
  student uuid;
begin
  if actor is null then return new; end if;
  if tg_table_name='quiz_schedules' then
    college:=new.college_id;
    description:=jsonb_build_object('exam_id',new.id,'exam_title',new.title);
    if tg_op='INSERT' then
      action_name:='teacher-created-exam';
      description:=description||jsonb_build_object('opens_at',new.opens_at,'closes_at',new.closes_at);
    elsif old.cancelled_at is distinct from new.cancelled_at and new.cancelled_at is not null then
      action_name:='teacher-cancelled-exam';
    elsif (old.title,old.opens_at,old.closes_at,old.code_hash,old.questions,old.question_sets)
       is distinct from (new.title,new.opens_at,new.closes_at,new.code_hash,new.questions,new.question_sets) then
      action_name:='teacher-edited-exam';
      description:=description||jsonb_build_object(
        'previous_title',old.title,'previous_opens_at',old.opens_at,'previous_closes_at',old.closes_at,
        'opens_at',new.opens_at,'closes_at',new.closes_at,
        'access_code_changed',old.code_hash is distinct from new.code_hash,
        'questions_changed',(old.questions,old.question_sets) is distinct from (new.questions,new.question_sets));
    else
      return new;
    end if;
  else
    if (old.score,old.submitted_at,old.graded_at,old.manual_marks,old.coding_case_results)
       is not distinct from (new.score,new.submitted_at,new.graded_at,new.manual_marks,new.coding_case_results) then
      return new;
    end if;
    select q.college_id,jsonb_build_object('exam_id',q.id,'exam_title',q.title,
      'attempt_id',new.attempt_id,'previous_score',old.score,'score',new.score)
      into college,description from public.quiz_schedules q where q.id=new.schedule_id;
    student:=new.user_id;
    action_name:=case when old.submitted_at is null and new.submitted_at is not null
      then 'teacher-accepted-exam-draft' else 'teacher-graded-exam' end;
  end if;
  if college is not null and exists (
    select from public.quiz_college_memberships m
    where m.college_id=college and m.user_id=actor and m.role='teacher' and m.active
  ) then
    insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id,details)
      values(actor,college,action_name,student,description);
  end if;
  return new;
end;
$function$;
revoke all on function public.quiz_log_teacher_exam_activity() from public,anon,authenticated;
create trigger quiz_teacher_schedule_audit after insert or update on public.quiz_schedules
  for each row execute function public.quiz_log_teacher_exam_activity();
create trigger quiz_teacher_attempt_audit after update of score,submitted_at,graded_at,manual_marks,coding_case_results on public.quiz_schedule_attempts
  for each row execute function public.quiz_log_teacher_exam_activity();

create function public.quiz_log_teacher_sign_in()
returns trigger language plpgsql security definer set search_path to ''
as $function$
begin
  insert into public.quiz_platform_audit(actor_id,college_id,event,recorded_at)
    select new.id,m.college_id,'teacher-signed-in',new.last_sign_in_at
    from public.quiz_college_memberships m where m.user_id=new.id and m.role='teacher' and m.active;
  return new;
end;
$function$;
revoke all on function public.quiz_log_teacher_sign_in() from public,anon,authenticated;
create trigger quiz_teacher_sign_in_audit after update of last_sign_in_at on auth.users
  for each row when (new.last_sign_in_at is not null and old.last_sign_in_at is distinct from new.last_sign_in_at)
  execute function public.quiz_log_teacher_sign_in();

create function public.quiz_platform_college_activity(p_college_id uuid,p_day date,p_teacher_id uuid default null,p_before_id bigint default null)
returns jsonb language plpgsql stable security definer set search_path to ''
as $function$
declare
  starts timestamptz;
  ends timestamptz;
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  if p_day is null then raise exception 'Choose an activity date.' using errcode='22023'; end if;
  if p_teacher_id is not null and not exists(select from public.quiz_college_memberships m
      where m.college_id=p_college_id and m.role='teacher' and m.user_id=p_teacher_id) then
    raise exception 'Teacher not found in this college.' using errcode='22023';
  end if;
  starts:=p_day::timestamp at time zone 'Asia/Kolkata';
  ends:=(p_day+1)::timestamp at time zone 'Asia/Kolkata';
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.id desc) from (
    select e.id,e.event,e.recorded_at,e.details,u.email as actor_email,t.email as subject_email
    from public.quiz_platform_audit e
    left join auth.users u on u.id=e.actor_id
    left join auth.users t on t.id=e.subject_user_id
    where e.college_id=p_college_id and e.recorded_at>=starts and e.recorded_at<ends
    and (p_teacher_id is null or e.actor_id=p_teacher_id)
    and (p_before_id is null or e.id<p_before_id)
    order by e.id desc limit 100
  ) r),'[]');
end;
$function$;
revoke all on function public.quiz_platform_college_activity(uuid,date,uuid,bigint) from public,anon;
grant execute on function public.quiz_platform_college_activity(uuid,date,uuid,bigint) to authenticated;
commit;
