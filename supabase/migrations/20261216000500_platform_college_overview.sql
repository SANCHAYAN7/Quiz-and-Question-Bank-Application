begin;
create function public.quiz_platform_college_overview(p_college_id uuid, p_exam_id uuid default null)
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
      select a.student_id,s.full_name,a.score,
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
