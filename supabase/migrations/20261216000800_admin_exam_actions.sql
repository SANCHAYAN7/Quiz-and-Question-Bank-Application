begin;
create table public.quiz_admin_mark_corrections (
  id bigint generated always as identity primary key,
  college_id uuid not null references public.quiz_colleges(id),
  exam_id uuid not null,
  attempt_id uuid not null,
  actor_id uuid not null,
  previous_score integer not null,
  new_score integer not null,
  reason text not null,
  recorded_at timestamptz not null default now()
);
alter table public.quiz_admin_mark_corrections enable row level security;
revoke all on public.quiz_admin_mark_corrections from public,anon,authenticated;

create function public.quiz_platform_exam_edit(p_action text,p_college_id uuid,p_exam_id uuid,p_data jsonb)
returns jsonb language plpgsql security definer set search_path to ''
as $function$
declare
  exam public.quiz_schedules%rowtype;
  attempt public.quiz_schedule_attempts%rowtype;
  exam_title text;
  opens timestamptz;
  closes timestamptz;
  current_max integer;
  new_score integer;
  reason text;
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  select * into exam from public.quiz_schedules q
    where q.id=p_exam_id and q.college_id=p_college_id for update;
  if not found then raise exception 'Scheduled exam not found in this college.' using errcode='22023'; end if;
  if p_action='reschedule' then
    exam_title:=btrim(p_data->>'title');
    opens:=(p_data->>'opens_at')::timestamptz;
    closes:=(p_data->>'closes_at')::timestamptz;
    if exam.cancelled_at is not null or clock_timestamp()>=exam.closes_at or
      exists(select from public.quiz_schedule_attempts a where a.schedule_id=exam.id) then
      raise exception 'Only an exam with no started attempts can be rescheduled.' using errcode='22023';
    end if;
    if exam_title is null or length(exam_title) not between 1 and 120 or opens is null or closes is null
      or opens<=clock_timestamp() or closes<=opens or closes>opens+interval '3 hours' then
      raise exception 'Enter a name, future start and closing time within three hours.' using errcode='22023';
    end if;
    update public.quiz_schedules q set title=exam_title,opens_at=opens,closes_at=closes where q.id=exam.id;
    delete from public.quiz_schedule_code_checks where schedule_id=exam.id;
    insert into public.quiz_platform_audit(actor_id,college_id,event)
      values(auth.uid(),p_college_id,'admin-reschedule-exam');
  elsif p_action='correct-score' then
    if clock_timestamp()<exam.closes_at or exam.cancelled_at is not null then
      raise exception 'Marks can be corrected after the exam has closed.' using errcode='22023';
    end if;
    select * into attempt from public.quiz_schedule_attempts a
      where a.schedule_id=exam.id and a.attempt_id=(p_data->>'attempt_id')::uuid for update;
    if not found or attempt.submitted_at is null or attempt.score is null or
      (exam.question_sets is not null and attempt.graded_at is null) then
      raise exception 'Only a finalized result can be corrected.' using errcode='22023';
    end if;
    if coalesce(p_data->>'score','') !~ '^[0-9]{1,6}$' then
      raise exception 'Enter a nonnegative whole-number score.' using errcode='22023';
    end if;
    new_score:=(p_data->>'score')::integer;
    current_max:=coalesce(attempt.max_score,jsonb_array_length(exam.questions));
    reason:=btrim(p_data->>'reason');
    if new_score>current_max or reason is null or length(reason) not between 1 and 500 then
      raise exception 'Enter a score within the maximum and a correction reason.' using errcode='22023';
    end if;
    if new_score=attempt.score then return jsonb_build_object('saved',false); end if;
    update public.quiz_schedule_attempts a set score=new_score where a.attempt_id=attempt.attempt_id;
    insert into public.quiz_admin_mark_corrections(college_id,exam_id,attempt_id,actor_id,previous_score,new_score,reason)
      values(p_college_id,exam.id,attempt.attempt_id,auth.uid(),attempt.score,new_score,reason);
    insert into public.quiz_platform_audit(actor_id,college_id,event,subject_user_id)
      values(auth.uid(),p_college_id,'admin-correct-exam-score',attempt.user_id);
  else
    raise exception 'Unknown exam action.' using errcode='22023';
  end if;
  return jsonb_build_object('saved',true);
end;
$function$;
revoke all on function public.quiz_platform_exam_edit(text,uuid,uuid,jsonb) from public,anon;
grant execute on function public.quiz_platform_exam_edit(text,uuid,uuid,jsonb) to authenticated;

create or replace function public.quiz_platform_college_overview(p_college_id uuid, p_exam_id uuid default null)
returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare
  response jsonb;
begin
  if (public.quiz_college_access()->>'platform_admin') is distinct from 'true' then
    raise exception 'A verified platform admin session is required.' using errcode='42501';
  end if;
  if not exists(select from public.quiz_colleges c where c.id=p_college_id) then
    raise exception 'College not found.' using errcode='22023';
  end if;

  if p_exam_id is not null then
    if not exists(select from public.quiz_schedules q where q.id=p_exam_id and q.college_id=p_college_id) then
      raise exception 'Scheduled exam not found in this college.' using errcode='22023';
    end if;
    select jsonb_build_object('results',coalesce(jsonb_agg(to_jsonb(r) order by r.submitted_at desc nulls last,r.student_id),'[]')) into response
    from (
      select a.attempt_id,a.student_id,s.full_name,a.score,
        coalesce(a.max_score,jsonb_array_length(q.questions)) as maximum,
        a.submitted_at, a.graded_at,
        case when a.submitted_at is null then 'draft'
             when q.question_sets is not null and a.graded_at is null then 'pending'
             else 'graded' end as status
      from public.quiz_schedule_attempts a
      join public.quiz_schedules q on q.id=a.schedule_id
      left join public.quiz_student_roster s on s.student_id=a.student_id
      where q.id=p_exam_id and q.college_id=p_college_id
        and (a.submitted_at is not null or (a.draft_revision is not null and now()>=q.closes_at))
    ) r;
    insert into public.quiz_platform_audit(actor_id,college_id,event)
      values(auth.uid(),p_college_id,'view-college-exam-results');
    return response;
  end if;

  return jsonb_build_object(
    'teachers',coalesce((
      select jsonb_agg(jsonb_build_object(
        'email',u.email,'active',m.active and (u.banned_until is null or u.banned_until<=now()),
        'email_verified',u.email_confirmed_at is not null,'created_at',u.created_at,'last_sign_in_at',u.last_sign_in_at
      ) order by u.email)
      from public.quiz_college_memberships m join auth.users u on u.id=m.user_id
      where m.college_id=p_college_id and m.role='teacher'
    ),'[]'),
    'student_count',(select count(*) from public.quiz_college_memberships m where m.college_id=p_college_id and m.role='student'),
    'exams',coalesce((
      select jsonb_agg(to_jsonb(q) order by q.opens_at desc) from (
        select id,title,opens_at,closes_at,cancelled_at
        from public.quiz_schedules where college_id=p_college_id order by opens_at desc, id limit 100
      ) q
    ),'[]'),
    'activity',coalesce((
      select jsonb_agg(to_jsonb(a) order by a.recorded_at desc) from (
        select e.event,e.recorded_at,u.email as actor_email,t.email as subject_email
        from public.quiz_platform_audit e
        left join auth.users u on u.id=e.actor_id
        left join auth.users t on t.id=e.subject_user_id
        where e.college_id=p_college_id order by e.recorded_at desc,e.id desc limit 30
      ) a
    ),'[]')
  );
end;
$function$;
revoke all on function public.quiz_platform_college_overview(uuid,uuid) from public,anon;
grant execute on function public.quiz_platform_college_overview(uuid,uuid) to authenticated;
commit;
