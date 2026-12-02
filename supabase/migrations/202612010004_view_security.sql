BEGIN;
DO $$ DECLARE r RECORD; BEGIN
 FOR r IN SELECT c.relname,c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('v','m') LOOP
  IF r.relkind='v' THEN EXECUTE format('ALTER VIEW public.%I SET (security_invoker=true)',r.relname);
  ELSE EXECUTE format('REVOKE ALL ON public.%I FROM anon,authenticated',r.relname); END IF;
 END LOOP;
END; $$;
COMMIT;
