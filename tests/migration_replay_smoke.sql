-- Run only against a clean disposable database, never against production.
DO $$
DECLARE
  relation_name text;
  relation_oid oid;
BEGIN
  IF current_setting('server_version_num')::integer / 10000 <> 17 THEN
    RAISE EXCEPTION 'Expected PostgreSQL 17';
  END IF;
  FOREACH relation_name IN ARRAY ARRAY[
    'quiz_questions','quiz_schedules','quiz_schedule_attempts',
    'quiz_student_roster','quiz_security_settings'
  ] LOOP
    relation_oid := to_regclass('public.' || relation_name);
    IF relation_oid IS NULL OR NOT EXISTS (
      SELECT 1 FROM pg_class WHERE oid=relation_oid AND relrowsecurity
    ) THEN
      RAISE EXCEPTION 'Missing protected table: %',relation_name;
    END IF;
    IF has_table_privilege('anon', relation_oid, 'SELECT')
       OR has_table_privilege('authenticated', relation_oid, 'SELECT') THEN
      RAISE EXCEPTION 'Unexpected direct client SELECT grant: %',relation_name;
    END IF;
  END LOOP;
  IF to_regclass('public.quiz_results') IS NULL OR
      NOT EXISTS (SELECT 1 FROM pg_class WHERE oid='public.quiz_results'::regclass AND relrowsecurity)
      OR has_table_privilege('anon','public.quiz_results','SELECT') THEN
    RAISE EXCEPTION 'Results table must have RLS and deny anonymous reads';
  END IF;
  IF to_regprocedure('public.quiz_scheduled_exam(text,jsonb)') IS NULL
     OR has_function_privilege('anon','public.quiz_scheduled_exam(text,jsonb)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.quiz_scheduled_exam(text,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'Scheduled exam RPC grants differ from expected';
  END IF;
  IF EXISTS (SELECT 1 FROM public.quiz_questions)
     OR EXISTS (SELECT 1 FROM public.quiz_student_roster)
     OR EXISTS (SELECT 1 FROM public.quiz_security_settings) THEN
    RAISE EXCEPTION 'A private seed unexpectedly entered the replay database';
  END IF;
END
$$;
