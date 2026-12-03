BEGIN;
-- Keep every existing SQL enforcement path on the same effective limits.
-- Fail rather than silently editing a function whose installed contract drifted.
DO $$ DECLARE signature TEXT; definition TEXT; modified TEXT; item TEXT[]; BEGIN
 FOREACH signature IN ARRAY ARRAY['enforce_subscription_record_limit()','enforce_premium_feature()','ai_quota_available(uuid)'] LOOP
  SELECT pg_get_functiondef(signature::regprocedure) INTO definition;
  modified:=definition;
  FOREACH item SLICE 1 IN ARRAY ARRAY[
   ['FROM plan_entitlements WHERE plan_version_id=plan AND feature_key=feature AND is_enabled','FROM effective_organization_entitlement(org,feature) WHERE is_enabled'],
   ['FROM plan_entitlements WHERE plan_version_id=plan AND feature_key=''team.owners'' AND is_enabled','FROM effective_organization_entitlement(org,''team.owners'') WHERE is_enabled'],
   ['FROM plan_entitlements WHERE plan_version_id=current_subscription_plan(NEW.organization_id) AND feature_key=feature AND is_enabled','FROM effective_organization_entitlement(NEW.organization_id,feature) WHERE is_enabled'],
   ['FROM plan_entitlements WHERE plan_version_id=current_subscription_plan(p_org_id) AND feature_key=''ai.assistant'' AND is_enabled','FROM effective_organization_entitlement(p_org_id,''ai.assistant'') WHERE is_enabled'],
   ['FROM plan_entitlements WHERE plan_version_id=current_subscription_plan(p_org_id) AND feature_key=''ai.assistant''','FROM effective_organization_entitlement(p_org_id,''ai.assistant'')']
  ] LOOP modified:=replace(modified,item[1],item[2]); END LOOP;
  IF modified=definition OR modified ~ 'FROM plan_entitlements' THEN RAISE EXCEPTION 'Revisar contrato instalado de % antes de migrar',signature; END IF;
  EXECUTE modified;
 END LOOP;
END; $$;
COMMIT;
