-- Run ONLY against an empty, disposable replay database.
-- Requires an explicit local replay marker and no existing auth or exam data.
-- Uses synthetic accounts and rolls every fixture mutation back.
BEGIN;
DO $flow$
DECLARE
  college_a constant uuid := '10000000-0000-4000-8000-000000000001';
  college_b constant uuid := '10000000-0000-4000-8000-000000000002';
  instructor constant uuid := '20000000-0000-4000-8000-000000000001';
  student constant uuid := '20000000-0000-4000-8000-000000000002';
  outsider constant uuid := '20000000-0000-4000-8000-000000000003';
  attempt constant uuid := '30000000-0000-4000-8000-000000000001';
  other_attempt constant uuid := '30000000-0000-4000-8000-000000000002';
  schedule_id uuid;
  cancelled_id uuid;
  create_data jsonb;
  join_data jsonb;
  response jsonb;
  resumed jsonb;
BEGIN
  IF current_setting('quiznexa.replay_fixture',true) IS DISTINCT FROM 'isolated'
    OR EXISTS (SELECT 1 FROM auth.users)
    OR EXISTS (SELECT 1 FROM public.quiz_schedules)
    OR EXISTS (SELECT 1 FROM public.quiz_student_roster) THEN
    RAISE EXCEPTION 'Refusing to run outside an explicitly marked empty replay database';
  END IF;
  INSERT INTO auth.users(id,email,email_confirmed_at,raw_app_meta_data)
  VALUES (instructor,'fixture-teacher@example.invalid',now(),'{}'),
         (student,'fixturestudent900001@quiznexa.ai',now(),'{"role":"student"}'),
         (outsider,'fixturestudent900002@quiznexa.ai',now(),'{"role":"student"}');
  INSERT INTO public.quiz_colleges(id,slug,name)
  VALUES (college_a,'fixture-a','Fixture College A'),(college_b,'fixture-b','Fixture College B');
  INSERT INTO public.quiz_college_memberships(college_id,user_id,role)
  VALUES (college_a,instructor,'teacher'),(college_a,student,'student'),(college_b,outsider,'student');
  INSERT INTO public.quiz_student_roster(student_id,full_name,class_roll)
  VALUES ('fixturestudent900001@quiznexa.ai','Fixture Student A','900001'),
         ('fixturestudent900002@quiznexa.ai','Fixture Student B','900002');

  create_data:=jsonb_build_object('college_id',college_a,'title','Synthetic exam','code','1234',
    'opens_at',now()+interval '5 minutes','closes_at',now()+interval '1 hour',
    'questions','[{"subject":"Math","difficulty":"Easy","prompt":"2 + 2?","a":"2","b":"3","c":"4","d":"5","correct":3}]'::jsonb);

  SET LOCAL ROLE authenticated;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',instructor,'aal','aal1','role','authenticated')::text,true);
  BEGIN
    PERFORM public.quiz_scheduled_exam('create',create_data);
    RAISE EXCEPTION 'Expected teacher MFA to be required';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',instructor,'aal','aal2','role','authenticated')::text,true);
  response:=public.quiz_scheduled_exam('create',create_data);
  schedule_id:=(response->>'id')::uuid;
  IF schedule_id IS NULL THEN RAISE EXCEPTION 'Teacher create did not return an exam ID'; END IF;
  cancelled_id:=(public.quiz_scheduled_exam('create',create_data||'{"title":"Synthetic cancelled exam"}'::jsonb)->>'id')::uuid;
  PERFORM public.quiz_scheduled_exam('cancel',jsonb_build_object('schedule_id',cancelled_id));
  response:=public.quiz_scheduled_exam('list','{}');
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(response) e WHERE e->>'id'=cancelled_id::text AND e->>'state'='cancelled') THEN
    RAISE EXCEPTION 'Cancellation did not persist in the list';
  END IF;

  -- Other college has no access to either schedule, including by guessed ID.
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',outsider,'aal','aal1','role','authenticated')::text,true);
  IF public.quiz_scheduled_exam('list','{}') <> '[]'::jsonb THEN
    RAISE EXCEPTION 'Cross-college exam list leak';
  END IF;
  BEGIN
    PERFORM public.quiz_scheduled_exam('gate',jsonb_build_object('schedule_id',schedule_id,'code','1234','attempt_id',attempt));
    RAISE EXCEPTION 'Cross-college gate unexpectedly succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Scheduled exam not found.' THEN RAISE; END IF;
  END;

  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',student,'aal','aal1','role','authenticated')::text,true);
  response:=public.quiz_scheduled_exam('list','{}');
  IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(response) e WHERE e->>'id'=schedule_id::text AND e->>'state'='upcoming')
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(response) e WHERE e ? 'questions' OR e ? 'code_hash') THEN
    RAISE EXCEPTION 'Student list missing schedule or leaking protected questions/code';
  END IF;
  BEGIN
    PERFORM public.quiz_scheduled_exam('results',jsonb_build_object('schedule_id',schedule_id));
    RAISE EXCEPTION 'Student unexpectedly obtained results';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  join_data:=jsonb_build_object('schedule_id',schedule_id,'attempt_id',attempt,'code','1234');
  BEGIN
    PERFORM public.quiz_scheduled_exam('gate',join_data);
    RAISE EXCEPTION 'Upcoming exam unexpectedly accepted the code';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This exam is outside its scheduled time.' THEN RAISE; END IF;
  END;

  -- Advance only the disposable test schedule; do not bypass the RPC time gate
  -- in the application. The real device/ID scanner is not being tested here.
  RESET ROLE;
  UPDATE public.quiz_schedules SET opens_at=now()-interval '1 minute' WHERE id=schedule_id;
  SET LOCAL ROLE authenticated;
  response:=public.quiz_scheduled_exam('gate',join_data||'{"code":"0000"}');
  IF response->>'error' IS DISTINCT FROM 'Incorrect exam code.' THEN
    RAISE EXCEPTION 'Wrong code was not rejected';
  END IF;
  IF public.quiz_scheduled_exam('gate',join_data) <> '{"ok":true}'::jsonb THEN
    RAISE EXCEPTION 'Correct code was not accepted';
  END IF;
  BEGIN
    PERFORM public.quiz_scheduled_exam('start',join_data);
    RAISE EXCEPTION 'Start unexpectedly bypassed the identity check';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Scan your student ID again before starting.' THEN RAISE; END IF;
  END;
  RESET ROLE;
  INSERT INTO public.quiz_exam_identity_checks(attempt_id,user_id) VALUES (attempt,student);
  SET LOCAL ROLE authenticated;
  response:=public.quiz_scheduled_exam('start',join_data);
  IF jsonb_array_length(response->'questions') IS DISTINCT FROM 1
    OR response->'questions'->0->>'prompt' IS DISTINCT FROM '2 + 2?'
    OR response->'questions'->0 ? 'correct' THEN
    RAISE EXCEPTION 'Question load failed or correct answer was exposed';
  END IF;
  resumed:=public.quiz_scheduled_exam('start',join_data);
  IF resumed->'questions' IS DISTINCT FROM response->'questions' THEN
    RAISE EXCEPTION 'Same-attempt recovery returned different questions';
  END IF;
  BEGIN
    PERFORM public.quiz_scheduled_exam('start',join_data||jsonb_build_object('attempt_id',other_attempt));
    RAISE EXCEPTION 'Different attempt unexpectedly succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'This exam is already started. Continue in the original tab.' THEN RAISE; END IF;
  END;
  PERFORM public.quiz_scheduled_exam('draft',join_data||'{"answers":[3],"revision":2}');
  PERFORM public.quiz_scheduled_exam('draft',join_data||'{"answers":[1],"revision":1}');
  RESET ROLE;
  IF NOT EXISTS(SELECT 1 FROM public.quiz_schedule_attempts a
      WHERE a.attempt_id=attempt AND a.draft_revision=2 AND a.answers='[3]'::jsonb) THEN
    RAISE EXCEPTION 'Stale draft overwrote the newer answer';
  END IF;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.quiz_scheduled_exam('submit',join_data||'{"answers":[3]}');
    RAISE EXCEPTION 'Submission without explicit consent unexpectedly succeeded';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'Use the Submit button in the current version.' THEN RAISE; END IF;
  END;
  response:=public.quiz_scheduled_exam('submit',join_data||'{"answers":[3],"explicit":true}');
  IF response <> '{"ok":true}'::jsonb THEN RAISE EXCEPTION 'Student submission failed or exposed a score'; END IF;
  BEGIN
    PERFORM public.quiz_scheduled_exam('start',join_data);
    RAISE EXCEPTION 'Submitted exam unexpectedly started again';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'You already submitted this exam.' THEN RAISE; END IF;
  END;
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',instructor,'aal','aal2','role','authenticated')::text,true);
  response:=public.quiz_scheduled_exam('results',jsonb_build_object('schedule_id',schedule_id));
  IF jsonb_array_length(response) IS DISTINCT FROM 1
    OR response->0->>'score' IS DISTINCT FROM '1' OR response->0->>'total' IS DISTINCT FROM '1' THEN
    RAISE EXCEPTION 'Teacher result did not reflect the submitted answer';
  END IF;
  RESET ROLE;
  RAISE NOTICE 'Synthetic scheduled exam flow passed';
END
$flow$;
ROLLBACK;
