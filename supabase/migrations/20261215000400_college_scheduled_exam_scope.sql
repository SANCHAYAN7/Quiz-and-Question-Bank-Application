begin;
alter table public.quiz_schedules add column college_id uuid references public.quiz_colleges(id);
create index quiz_schedules_college_opens on public.quiz_schedules(college_id, opens_at desc);

CREATE OR REPLACE FUNCTION public.quiz_scheduled_exam(p_action text, p_data jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare 
 account auth.users%rowtype;
 schedule public.quiz_schedules%rowtype;
 participation public.quiz_schedule_attempts%rowtype;
 gate public.quiz_schedule_code_checks%rowtype;
 is_teacher boolean;
 legacy_teacher boolean;
 teacher_colleges uuid[];
 student_college uuid;
 student_active boolean;
 target_college uuid;
 email text;
 exam_id uuid;
 new_open timestamptz;
 new_close timestamptz;
 new_title text;
 attempt uuid;
 items jsonb;
 answer_list jsonb;
 result jsonb;
 points integer;
 sets jsonb;
 question_set jsonb;
 question_index integer;
 grades jsonb;
 case_results jsonb; awarded jsonb:='[]'::jsonb; item jsonb; cases jsonb; outcomes jsonb; mark integer; idx integer;
begin
 select * into account from auth.users where id=auth.uid();
 if account.email_confirmed_at is null or account.banned_until > now() then
   raise exception 'Sign in with an active account.' using errcode='42501';
 end if;
 email := lower(account.email);
 legacy_teacher := email='sanchayan.b1@gmail.com';
 select coalesce(array_agg(m.college_id),'{}') into teacher_colleges
 from public.quiz_college_memberships m where m.user_id=account.id and m.role='teacher' and m.active;
 is_teacher := legacy_teacher or cardinality(teacher_colleges)>0;
 if not is_teacher then
   select m.college_id,m.active into student_college,student_active
   from public.quiz_college_memberships m where m.user_id=account.id and m.role='student';
 end if;
 if is_teacher then
   if (not legacy_teacher or cardinality(teacher_colleges)>0 or coalesce(public.quiz_teacher_mfa_required(account.id),true)) and coalesce(auth.jwt()->>'aal','') <> 'aal2' then
     raise exception 'Complete teacher MFA first.' using errcode='42501';
   end if;
   if p_action='accept-draft' then
     attempt:=(p_data->>'attempt_id')::uuid;
     select * into participation from public.quiz_schedule_attempts where attempt_id=attempt for update;
     select * into schedule from public.quiz_schedules where id=participation.schedule_id;
     if schedule.id is null or not coalesce(((schedule.college_id is null and legacy_teacher) or schedule.college_id=any(teacher_colleges)),false) then
       raise exception 'Scheduled exam not found.';
     end if;
     if schedule.id is null or clock_timestamp()<schedule.closes_at or participation.draft_revision is null then
       raise exception 'No expired draft is available.';
     end if;
     if participation.submitted_at is not null then return '{"ok":true}'; end if;
     p_data:=jsonb_build_object('answers',participation.answers);
   elsif p_action in ('reschedule','cancel','duplicate') then
     select * into schedule from public.quiz_schedules where id=(p_data->>'schedule_id')::uuid for update;
     if schedule.id is null or not coalesce(((schedule.college_id is null and legacy_teacher) or schedule.college_id=any(teacher_colleges)),false) then
       raise exception 'Scheduled exam not found.';
     end if;
     if p_action<>'duplicate' and (schedule.cancelled_at is not null or clock_timestamp()>=schedule.closes_at
         or exists(select 1 from public.quiz_schedule_attempts a where a.schedule_id=schedule.id)) then
       raise exception 'This exam can no longer be edited. Schedule a new copy instead.';
     end if;
     if p_action='cancel' then
       update public.quiz_schedules set cancelled_at=clock_timestamp() where id=schedule.id;
       return jsonb_build_object('id',schedule.id);
     end if;
     new_title:=btrim(p_data->>'title');
     new_open:=(p_data->>'opens_at')::timestamptz;
     new_close:=(p_data->>'closes_at')::timestamptz;
     if new_title is null or length(new_title) not between 1 and 120 then raise exception 'Enter an exam name.'; end if;
     if new_open is null or new_close is null or new_open<=clock_timestamp()
         or new_close<=new_open or new_close>new_open+interval '3 hours' then
       raise exception 'Choose a future opening time and a closing time within 3 hours.';
     end if;
     if p_action='duplicate' or coalesce(p_data->>'code','')<>'' then
       if coalesce(p_data->>'code','') !~ '^[0-9]{4}$' then raise exception 'Enter exactly 4 digits for the exam code.'; end if;
       schedule.code_hash:=extensions.crypt(p_data->>'code',extensions.gen_salt('bf'));
     end if;
     if p_action='duplicate' then
       insert into public.quiz_schedules(title,opens_at,closes_at,code_hash,questions,question_sets,college_id)
         values(new_title,new_open,new_close,schedule.code_hash,schedule.questions,schedule.question_sets,schedule.college_id)
         returning id into exam_id;
     else
       update public.quiz_schedules set title=new_title,opens_at=new_open,closes_at=new_close,code_hash=schedule.code_hash
         where id=schedule.id returning id into exam_id;
       delete from public.quiz_schedule_code_checks where schedule_id=schedule.id;
     end if;
     return jsonb_build_object('id',exam_id);
   elsif p_action in ('create','create-custom') then
     target_college:=nullif(p_data->>'college_id','')::uuid;
     if not coalesce((target_college is null and legacy_teacher) or target_college=any(teacher_colleges),false) then
       raise exception 'Choose a college you teach in.' using errcode='42501';
     end if;
     items := p_data->'questions';
     if coalesce(p_data->>'code','') !~ '^[0-9]{4}$' then
       raise exception 'Enter exactly 4 digits for the exam code.';
     end if;
     if coalesce(length(btrim(p_data->>'title')),0) not between 1 and 120 then
       raise exception 'Enter an exam name of up to 120 characters.';
     end if;
     if p_data->>'opens_at' is null or p_data->>'closes_at' is null then
       raise exception 'Choose the opening and closing time in IST.';
     end if;
     if (p_data->>'opens_at')::timestamptz <= now() then
       raise exception 'Choose an opening time later than the current time in IST.';
     end if;
     if (p_data->>'closes_at')::timestamptz <= (p_data->>'opens_at')::timestamptz or
        (p_data->>'closes_at')::timestamptz > (p_data->>'opens_at')::timestamptz + interval '3 hours' then
       raise exception 'The closing time must be after opening and within 3 hours.';
     end if;
     if p_action='create-custom' then
       sets := p_data->'sets';
       if jsonb_typeof(sets) is distinct from 'array' or octet_length(sets::text)>300000 then raise exception 'Invalid question sets.'; end if;
       if jsonb_array_length(sets) not between 1 and 10 then raise exception 'Use between 1 and 10 sets.'; end if;
       for question_set in select value from jsonb_array_elements(sets) loop
         if coalesce(length(btrim(question_set->>'label')),0) not between 1 and 40 or
            jsonb_typeof(question_set->'questions') is distinct from 'array' then raise exception 'Each set needs a name and questions.'; end if;
         if jsonb_array_length(question_set->'questions') not between 1 and 30 or exists(
           select 1 from jsonb_array_elements(question_set->'questions') q
           where coalesce(q->>'type','') not in ('mcq','short','coding')
              or coalesce(length(btrim(q->>'prompt')),0) not between 1 and 4000
              or coalesce(q->>'marks','') !~ '^(100|[1-9][0-9]?)$'
              or coalesce(length(q->>'language'),0)>60 or coalesce(length(q->>'rubric'),0)>4000
              or (q->>'type'='mcq' and (coalesce(q->>'correct','') !~ '^[1-4]$' or exists (
                select 1 from unnest(array['a','b','c','d']) f(key) where coalesce(length(btrim(q->>f.key)),0) not between 1 and 1000
              )))
         ) then raise exception 'Check each question type, prompt, marks and answer.'; end if;
         for item in select value from jsonb_array_elements(question_set->'questions') loop
           cases:=item->'test_cases';
           if cases is not null then
             if item->>'type'<>'coding' or jsonb_typeof(cases) is distinct from 'array' then raise exception 'Test cases require a coding question.'; end if;
             if jsonb_array_length(cases) not between 1 and 10 or exists(
               select 1 from jsonb_array_elements(cases) tc where jsonb_typeof(tc->'input') is distinct from 'string'
                or jsonb_typeof(tc->'output') is distinct from 'string' or length(tc->>'input')>2000 or length(tc->>'output')>2000
             ) then raise exception 'Use 1–10 valid input and expected output pairs.'; end if;
           end if;
         end loop;
       end loop;
       if (select count(distinct lower(btrim(q->>'label'))) from jsonb_array_elements(sets) q)<>jsonb_array_length(sets) then
         raise exception 'Each question set needs a different name.';
       end if;
       items := sets->0->'questions';
     else
     if jsonb_typeof(items) is distinct from 'array' or length(items::text) > 400000 then
       raise exception 'Upload a valid question CSV.';
     end if;
     if jsonb_array_length(items) not between 1 and 100 or exists (
       select 1 from jsonb_array_elements(items) q
       where coalesce(q->>'correct','') !~ '^[1-4]$'
          or coalesce(q->>'difficulty','') not in ('Easy','Medium','Hard')
          or exists(select 1 from unnest(array['subject','prompt','a','b','c','d']) as f(key)
               where jsonb_typeof(q->f.key) is distinct from 'string' or length(btrim(q->>f.key)) not between 1 and 4000)
     ) then raise exception 'Upload 1–100 valid questions with a correct answer for each.'; end if;
     end if;
     insert into public.quiz_schedules(title,opens_at,closes_at,code_hash,questions,question_sets,college_id)
       values(btrim(p_data->>'title'),(p_data->>'opens_at')::timestamptz,(p_data->>'closes_at')::timestamptz,
         extensions.crypt(p_data->>'code',extensions.gen_salt('bf')),items,sets,target_college) returning id into exam_id;
     return jsonb_build_object('id',exam_id);
   elsif p_action in ('submission','grade') then
     attempt:=(p_data->>'attempt_id')::uuid;
     select * into participation from public.quiz_schedule_attempts where attempt_id=attempt for update;
     select * into schedule from public.quiz_schedules where id=participation.schedule_id;
     if schedule.id is null or not coalesce(((schedule.college_id is null and legacy_teacher) or schedule.college_id=any(teacher_colleges)),false) then
       raise exception 'Scheduled exam not found.';
     end if;
     if participation.submitted_at is null and (p_action='grade' or schedule.id is null
       or clock_timestamp()<schedule.closes_at or participation.draft_revision is null) then
       raise exception 'Submission not found.';
     end if;
     if schedule.question_sets is null then
       if p_action='grade' or participation.draft_revision is null then raise exception 'This exam uses automatic scoring.'; end if;
       return jsonb_build_object('questions',schedule.questions,'answers',participation.answers);
     end if;
     question_set:=schedule.question_sets->participation.set_index;
     items:=question_set->'questions';
     if p_action='grade' then
       grades:=p_data->'grades';
       if jsonb_typeof(grades) is distinct from 'array' then raise exception 'Invalid grades.'; end if;
       if jsonb_array_length(grades)<>jsonb_array_length(items) then raise exception 'Enter a mark for every written question.'; end if;
       case_results:=coalesce(p_data->'case_results','[]'::jsonb);
       if jsonb_typeof(case_results) is distinct from 'array' then raise exception 'Invalid test results.'; end if;
       points:=0; idx:=0;
       for item in select value from jsonb_array_elements(items) loop
         cases:=item->'test_cases';
         if item->>'type'='mcq' then
           mark:=case when item->>'correct'=participation.answers->>idx then (item->>'marks')::int else 0 end;
         elsif cases is not null then
           outcomes:=case_results->idx;
           if jsonb_typeof(outcomes) is distinct from 'array' then raise exception 'Mark every coding test case.'; end if;
           if jsonb_array_length(outcomes)<>jsonb_array_length(cases) or exists(select 1 from jsonb_array_elements(outcomes) v where jsonb_typeof(v)<>'boolean') then
             raise exception 'Mark every coding test case as pass or fail.';
           end if;
           select round((item->>'marks')::numeric*count(*)/jsonb_array_length(cases))::int into mark
             from jsonb_array_elements(outcomes) v where v='true'::jsonb;
         else
           if coalesce(grades->>idx,'') !~ '^(100|[1-9][0-9]?|0)$' then raise exception 'Enter whole-number marks for each written answer.'; end if;
           mark:=(grades->>idx)::int;
           if mark>(item->>'marks')::int then raise exception 'A mark exceeds the question maximum.'; end if;
         end if;
         awarded:=awarded||jsonb_build_array(mark); points:=points+mark; idx:=idx+1;
       end loop;
       update public.quiz_schedule_attempts set score=points,manual_marks=awarded,coding_case_results=case_results,graded_at=now() where attempt_id=attempt;
       return jsonb_build_object('score',points);
     end if;
     return jsonb_build_object('set',question_set->>'label','questions',items,'answers',participation.answers,'grades',participation.manual_marks,'case_results',participation.coding_case_results);
   elsif p_action='results' then
     select coalesce(jsonb_agg(to_jsonb(r) order by r.submitted_at desc),'[]') into result from
       (select a.student_id,s.full_name,a.score,coalesce(a.max_score,jsonb_array_length(q.questions)) as total,a.submitted_at,
       a.attempt_id,(q.question_sets->a.set_index->>'label') as set_label,
       (q.question_sets is not null and a.graded_at is null) as needs_grading, a.submitted_at is null as pending_draft
       from public.quiz_schedule_attempts a join public.quiz_student_roster s using(student_id)
       join public.quiz_schedules q on q.id=a.schedule_id
       where a.schedule_id=(p_data->>'schedule_id')::uuid
       and ((q.college_id is null and legacy_teacher) or q.college_id=any(teacher_colleges))
       and (a.submitted_at is not null or (a.draft_revision is not null and clock_timestamp()>=q.closes_at))) r;
     return result;
   end if;
 elsif account.raw_app_meta_data->>'role' is distinct from 'student' or
   not exists(select 1 from public.quiz_student_roster where student_id=email) then
   raise exception 'Use a registered student account.' using errcode='42501';
 end if;
 if p_action='list' then
   select coalesce(jsonb_agg(to_jsonb(l) order by l.opens_at desc),'[]') into result from
     (select q.id,q.title,q.opens_at,q.closes_at,jsonb_array_length(q.questions) as total,coalesce(jsonb_array_length(q.question_sets),0) as set_count,
       a.submitted_at, (a.attempt_id is not null) as started,
       case when is_teacher then q.cancelled_at is null and now()<q.closes_at
         and not exists(select 1 from public.quiz_schedule_attempts t where t.schedule_id=q.id) else false end as manageable,
       case when q.cancelled_at is not null then 'cancelled' when now()<q.opens_at then 'upcoming' when now()<q.closes_at then 'open' else 'closed' end as state
       from public.quiz_schedules q left join public.quiz_schedule_attempts a on a.schedule_id=q.id and a.user_id=account.id
       where (is_teacher and ((q.college_id is null and legacy_teacher) or q.college_id=any(teacher_colleges)))
         or (not is_teacher and q.closes_at > now()-interval '1 day'
           and q.college_id is not distinct from student_college and coalesce(student_active,true))
       order by q.opens_at desc limit 100) l;
   return result;
 end if;
 if not (is_teacher and p_action='accept-draft') then
 if is_teacher or p_action is null or p_action not in ('gate','start','submit','draft') then
   raise exception 'This action is not allowed.' using errcode='42501';
 end if;
 exam_id := (p_data->>'schedule_id')::uuid;
 attempt := (p_data->>'attempt_id')::uuid;
 select * into schedule from public.quiz_schedules where id=exam_id for share;
 if not found then raise exception 'Scheduled exam not found.'; end if;
 if schedule.college_id is distinct from student_college or student_active is false then
   raise exception 'Scheduled exam not found.';
 end if;
 if schedule.cancelled_at is not null then raise exception 'This exam was cancelled.'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account.id::text||exam_id::text,0));
 select * into participation from public.quiz_schedule_attempts where schedule_id=exam_id and user_id=account.id for update;
 end if;
 if schedule.question_sets is not null then
   question_index:=coalesce(participation.set_index,((pg_catalog.hashtextextended(account.id::text||exam_id::text,0)%jsonb_array_length(schedule.question_sets)+jsonb_array_length(schedule.question_sets))%jsonb_array_length(schedule.question_sets))::int);
   question_set:=schedule.question_sets->question_index;
   items:=question_set->'questions';
 else items:=schedule.questions;
 end if;
 if p_action in ('submit','draft','accept-draft') then
   if participation.attempt_id is distinct from attempt or attempt is null then raise exception 'Exam attempt not found.'; end if;
   if participation.submitted_at is not null then return '{"ok":true}'; end if;
   if p_action<>'accept-draft' and clock_timestamp()>=schedule.closes_at then
     raise exception 'The submission window has ended.';
   end if;
   if p_action='submit' and p_data->'explicit' is distinct from 'true'::jsonb then
     raise exception 'Use the Submit button in the current version.';
   end if;
   answer_list := p_data->'answers';
   if jsonb_typeof(answer_list) is distinct from 'array' then raise exception 'Invalid exam answers.'; end if;
   if schedule.question_sets is not null then
     if jsonb_array_length(answer_list)<>jsonb_array_length(items) or octet_length(answer_list::text)>48000 or exists(
       select 1 from jsonb_array_elements(items) with ordinality q(item,n)
       where (q.item->>'type'='mcq' and coalesce(answer_list->>(q.n::int-1),'') !~ '^[0-4]$') or
        (q.item->>'type'<>'mcq' and (jsonb_typeof(answer_list->(q.n::int-1)) not in ('string','number')
          or coalesce(length(answer_list->>(q.n::int-1)),0)>1500))
     ) then raise exception 'Invalid exam answers.'; end if;
     if p_action='draft' then
       if coalesce(p_data->>'revision','') !~ '^[0-9]{1,15}$' then raise exception 'Invalid draft revision.'; end if;
       update public.quiz_schedule_attempts set answers=answer_list,draft_revision=(p_data->>'revision')::bigint
         where attempt_id=attempt and coalesce(draft_revision,0)<(p_data->>'revision')::bigint;
       return '{"ok":true}';
     end if;
     select coalesce(sum((q.item->>'marks')::int),0) into points from jsonb_array_elements(items) q(item);
     update public.quiz_schedule_attempts set max_score=points, answers=answer_list, submitted_at=now(),
       score=(select coalesce(sum((q.item->>'marks')::int),0) from jsonb_array_elements(items) with ordinality q(item,n)
         where q.item->>'type'='mcq' and q.item->>'correct'=answer_list->>(q.n::int-1)),
       graded_at=case when not exists(select 1 from jsonb_array_elements(items) q(item) where q.item->>'type'<>'mcq') then now() end
       where attempt_id=attempt;
     return '{"ok":true}';
   end if;
   if jsonb_array_length(answer_list) <> jsonb_array_length(schedule.questions) or exists(
      select 1 from jsonb_array_elements_text(answer_list) v where coalesce(v,'') !~ '^[0-4]$'
   ) then raise exception 'Invalid exam answers.'; end if;
   if p_action='draft' then
       if coalesce(p_data->>'revision','') !~ '^[0-9]{1,15}$' then raise exception 'Invalid draft revision.'; end if;
       update public.quiz_schedule_attempts set answers=answer_list,draft_revision=(p_data->>'revision')::bigint
         where attempt_id=attempt and coalesce(draft_revision,0)<(p_data->>'revision')::bigint;
       return '{"ok":true}';
     end if;
   select count(*) into points from jsonb_array_elements(schedule.questions) with ordinality q(item,position)
      where q.item->>'correct'=answer_list->>(q.position::integer-1);
   update public.quiz_schedule_attempts set score=points,submitted_at=now()
     where schedule_id=exam_id and user_id=account.id;
   return '{"ok":true}';
 end if;
 if clock_timestamp()<schedule.opens_at or clock_timestamp()>=schedule.closes_at then raise exception 'This exam is outside its scheduled time.'; end if;
 if participation.submitted_at is not null then raise exception 'You already submitted this exam.'; end if;
 if participation.attempt_id is not null and participation.attempt_id is distinct from attempt then
   raise exception 'This exam is already started. Continue in the original tab.';
 end if;
 select * into gate from public.quiz_schedule_code_checks where user_id=account.id and schedule_id=exam_id;
 if gate.window_at > now()-interval '5 minutes' and gate.failures>=5 then
   return jsonb_build_object('error','Too many incorrect codes. Try again in five minutes.');
 end if;
 if coalesce(length(p_data->>'code'),0) not between 4 and 24
    or extensions.crypt(p_data->>'code',schedule.code_hash) is distinct from schedule.code_hash then
   insert into public.quiz_schedule_code_checks(user_id,schedule_id,failures) values(account.id,exam_id,1)
   on conflict(user_id,schedule_id) do update set
      failures=case when quiz_schedule_code_checks.window_at<=now()-interval '5 minutes' then 1 else quiz_schedule_code_checks.failures+1 end,
      window_at=case when quiz_schedule_code_checks.window_at<=now()-interval '5 minutes' then now() else quiz_schedule_code_checks.window_at end;
   return jsonb_build_object('error','Incorrect exam code.');
 end if;
 delete from public.quiz_schedule_code_checks where user_id=account.id and schedule_id=exam_id;
 if p_action='gate' then return '{"ok":true}'; end if;
 if participation.attempt_id is null then
   update public.quiz_exam_identity_checks set started_at=now() where attempt_id=attempt and user_id=account.id
      and started_at is null and verified_at>now()-interval '15 minutes';
   if not found then raise exception 'Scan your student ID again before starting.'; end if;
   insert into public.quiz_schedule_attempts(schedule_id,user_id,attempt_id,student_id,set_index) values(exam_id,account.id,attempt,email,question_index);
 end if;
 select jsonb_agg(jsonb_build_object('id',n,'subject',q->>'subject','difficulty',q->>'difficulty',
      'prompt',q->>'prompt','type',q->>'type','marks',q->'marks','language',q->>'language','a',q->>'a','b',q->>'b','c',q->>'c','d',q->>'d') order by n)
 into items from jsonb_array_elements(items) with ordinality as t(q,n);
 return jsonb_build_object('questions',items,'set_label',question_set->>'label','closes_at',schedule.closes_at,'server_time',clock_timestamp());
end;
$function$;
commit;
