BEGIN;
ALTER TABLE subscription_plans ALTER COLUMN slug SET DEFAULT ('client-'||gen_random_uuid()::text);
DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='subscription_plans' LOOP EXECUTE format('DROP POLICY %I ON public.subscription_plans',r.policyname); END LOOP; END $$;
CREATE POLICY subscription_catalog_read ON subscription_plans FOR SELECT TO authenticated USING ((organization_id IS NULL AND is_active) OR (organization_id IS NOT NULL AND has_permission(organization_id,auth.uid(),'client_subscriptions.view')));
REVOKE ALL ON subscription_plans FROM anon;
-- An authenticated caller cannot impersonate another actor in audit columns.
DO $$ DECLARE fn RECORD; definition TEXT; guard TEXT; argument TEXT;
BEGIN
 FOR fn IN SELECT oid,proargnames FROM pg_proc WHERE pronamespace='public'::regnamespace AND prosecdef AND prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql') AND proname NOT IN ('has_permission','is_platform_admin') LOOP
  definition:=pg_get_functiondef(fn.oid);guard:='';
  FOREACH argument IN ARRAY coalesce(fn.proargnames,ARRAY[]::text[]) LOOP
   IF argument IN ('p_user_id','p_actor','p_changed_by') THEN guard:=guard||format(' IF auth.role()<>''service_role'' AND %I IS NOT NULL AND %I IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION ''Autor inválido'' USING ERRCODE=''42501''; END IF;',argument,argument); END IF;
  END LOOP;
  IF guard<>'' THEN EXECUTE regexp_replace(definition,'\mBEGIN\M','BEGIN'||guard); END IF;
 END LOOP;
END; $$;
REVOKE ALL ON FUNCTION create_public_calendar_event(UUID,TEXT,TEXT,TIMESTAMPTZ,TIMESTAMPTZ,UUID,UUID,NUMERIC,TEXT,TEXT,UUID) FROM anon,authenticated;
COMMIT;
