BEGIN;
-- Application mutations go through session-verified server actions. The Data API
-- exposes only membership helpers, read RPCs and the token-bound invitation flow.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
DO $$ DECLARE fn RECORD; BEGIN
 FOR fn IN SELECT oid::regprocedure AS signature FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN (
 'is_member_of','has_permission','require_permission','is_platform_admin','accept_invitation',
 'check_entitlement','get_entitlement_limit','check_ai_quota','get_ai_usage_stats','record_ai_usage','get_dashboard_kpis'
 ) LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',fn.signature); END LOOP;
END; $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
-- Subscription feature visibility depends on membership, independently of order editing.
DO $$ DECLARE fn RECORD; definition TEXT; BEGIN
 FOR fn IN SELECT oid FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('check_entitlement','get_entitlement_limit') LOOP
  definition:=replace(pg_get_functiondef(fn.oid),
   'PERFORM assert_org_permission(p_org_id,''orders.edit'');',
   'IF auth.role()<>''service_role'' AND (auth.uid() IS NULL OR NOT is_member_of(p_org_id)) THEN RAISE EXCEPTION ''Acesso negado'' USING ERRCODE=''42501''; END IF;');
  EXECUTE definition;
 END LOOP;
END; $$;
-- A boolean permission lookup must not enumerate another user's access.
DO $$ DECLARE definition TEXT; BEGIN
 SELECT pg_get_functiondef(oid) INTO definition FROM pg_proc WHERE oid='has_permission(uuid,uuid,text)'::regprocedure;
 definition:=regexp_replace(definition,'\mBEGIN\M','BEGIN IF auth.role()<>''service_role'' AND p_user_id IS DISTINCT FROM auth.uid() THEN RETURN false; END IF;');
 EXECUTE definition;
END; $$;
CREATE OR REPLACE FUNCTION is_platform_admin(p_user_id UUID) RETURNS BOOLEAN LANGUAGE sql SECURITY DEFINER STABLE SET search_path=public AS $$
 SELECT (auth.role()='service_role' OR p_user_id=auth.uid()) AND EXISTS(SELECT 1 FROM platform_admins WHERE user_id=p_user_id AND is_active)
$$;
DO $$ DECLARE p RECORD; BEGIN FOR p IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='barber_commissions' LOOP EXECUTE format('DROP POLICY %I ON barber_commissions',p.policyname); END LOOP; END $$;
CREATE POLICY commissions_read ON barber_commissions FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),'cash.view'));
COMMIT;
