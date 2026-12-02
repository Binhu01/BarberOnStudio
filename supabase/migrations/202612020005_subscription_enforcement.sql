BEGIN;

-- Entitlements depend on both status and time, even when the expiry cron is late.
CREATE FUNCTION current_subscription_plan(p_org_id UUID)
RETURNS UUID LANGUAGE sql SECURITY DEFINER STABLE SET search_path=public AS $$
 SELECT s.plan_version_id
 FROM subscriptions s JOIN subscription_plan_versions v ON v.id=s.plan_version_id
 WHERE s.organization_id=p_org_id
   AND s.current_period_start IS NOT NULL AND s.current_period_start<=now()
   AND CASE s.status
     WHEN 'active' THEN s.current_period_end>now()
     WHEN 'trialing' THEN least(s.trial_end,s.current_period_end)>now()
     WHEN 'grace_period' THEN s.current_period_end+make_interval(days=>v.grace_period_days)>now()
     ELSE false END
 LIMIT 1
$$;

CREATE OR REPLACE FUNCTION check_entitlement(p_org_id UUID,p_feature_key TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' AND (auth.uid() IS NULL OR NOT is_member_of(p_org_id)) THEN
   RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
 RETURN EXISTS(SELECT 1 FROM plan_entitlements
   WHERE plan_version_id=current_subscription_plan(p_org_id)
     AND feature_key=p_feature_key AND is_enabled);
END; $$;

CREATE OR REPLACE FUNCTION get_entitlement_limit(p_org_id UUID,p_feature_key TEXT)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=public AS $$
DECLARE value INT;
BEGIN
 IF auth.role()<>'service_role' AND (auth.uid() IS NULL OR NOT is_member_of(p_org_id)) THEN
   RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
 END IF;
 SELECT limit_value INTO value FROM plan_entitlements
 WHERE plan_version_id=current_subscription_plan(p_org_id) AND feature_key=p_feature_key AND is_enabled;
 RETURN coalesce(value,0);
END; $$;

CREATE FUNCTION assert_subscription_feature(p_org_id UUID,p_feature_key TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM plan_entitlements
   WHERE plan_version_id=current_subscription_plan(p_org_id) AND feature_key=p_feature_key AND is_enabled) THEN
   RAISE EXCEPTION 'Recurso indisponível no plano vigente: %',p_feature_key USING ERRCODE='42501';
 END IF;
END; $$;

-- Run for service-role writes as well as Data API writes. Locking the tenant
-- serializes count-and-insert across every path, including reactivation.
CREATE FUNCTION enforce_subscription_record_limit()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
 data JSONB:=to_jsonb(NEW); previous JSONB;
 org UUID:=NEW.organization_id; feature TEXT:=TG_ARGV[0]; mode TEXT:=TG_ARGV[1];
 cap INT; used BIGINT; predicate TEXT:=''; plan UUID;
 old_active BOOLEAN:=false; new_active BOOLEAN:=true; month_start TIMESTAMPTZ;
BEGIN
 PERFORM 1 FROM organizations WHERE id=org FOR UPDATE;
 IF TG_OP='UPDATE' THEN
   previous:=to_jsonb(OLD);
   IF OLD.organization_id IS DISTINCT FROM org OR (mode='month' AND OLD.created_at IS DISTINCT FROM NEW.created_at) THEN
     RAISE EXCEPTION 'Organização e data de criação são imutáveis';
   END IF;
 END IF;

 -- Only the built-in organization bootstrap may create its default warehouse.
 IF TG_TABLE_NAME='warehouses' AND TG_OP='INSERT' AND pg_trigger_depth()>1
   AND coalesce((data->>'is_default')::BOOLEAN,false)
   AND NOT EXISTS(SELECT 1 FROM subscriptions WHERE organization_id=org)
   AND NOT EXISTS(SELECT 1 FROM warehouses WHERE organization_id=org) THEN RETURN NEW; END IF;
 -- Onboarding must create its first owner before activating the initial plan.
 IF TG_TABLE_NAME='memberships' AND TG_OP='INSERT' AND data->>'role'='OWNER'
   AND EXISTS(SELECT 1 FROM organizations WHERE id=org AND created_by=(data->>'user_id')::UUID)
   AND NOT EXISTS(SELECT 1 FROM memberships WHERE organization_id=org)
   AND NOT EXISTS(SELECT 1 FROM subscriptions WHERE organization_id=org) THEN RETURN NEW; END IF;

 IF mode='unarchived' THEN
   new_active:=data->>'archived_at' IS NULL;
   old_active:=TG_OP='UPDATE' AND previous->>'archived_at' IS NULL;
   predicate:=' AND archived_at IS NULL';
 ELSIF mode='active' THEN
   new_active:=coalesce((data->>'is_active')::BOOLEAN,false);
   old_active:=TG_OP='UPDATE' AND coalesce((previous->>'is_active')::BOOLEAN,false);
   predicate:=' AND is_active';
 ELSIF mode='members' THEN
   new_active:=data->>'status'='active';
   old_active:=TG_OP='UPDATE' AND previous->>'status'='active';
   predicate:=' AND status=''active''';
 ELSIF mode='month' THEN
   old_active:=TG_OP='UPDATE';
   month_start:=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
   IF TG_OP='INSERT' AND (NEW.created_at<month_start OR NEW.created_at>=month_start+interval '1 month') THEN
     RAISE EXCEPTION 'Data de criação fora do período atual';
   END IF;
   predicate:=' AND created_at>=date_trunc(''month'',now() AT TIME ZONE ''UTC'') AT TIME ZONE ''UTC'' AND created_at<(date_trunc(''month'',now() AT TIME ZONE ''UTC'') AT TIME ZONE ''UTC'')+interval ''1 month''';
 ELSE old_active:=TG_OP='UPDATE';
 END IF;
 -- Archiving/deactivation remains available after expiry and on a downgrade.
 IF NOT new_active THEN RETURN NEW; END IF;
 PERFORM assert_subscription_feature(org,feature);
 plan:=current_subscription_plan(org);
 SELECT limit_value INTO cap FROM plan_entitlements WHERE plan_version_id=plan AND feature_key=feature AND is_enabled;
 IF coalesce(cap,0)>0 AND (TG_OP='INSERT' OR NOT old_active) THEN
   EXECUTE format('SELECT count(*) FROM public.%I WHERE organization_id=$1 AND id<>$2%s',TG_TABLE_NAME,predicate)
     INTO used USING org,NEW.id;
   IF used>=cap THEN RAISE EXCEPTION 'Limite do plano atingido para %: %',feature,cap USING ERRCODE='23514'; END IF;
 END IF;
 IF TG_TABLE_NAME='memberships' AND data->>'role'='OWNER' THEN
   SELECT limit_value INTO cap FROM plan_entitlements WHERE plan_version_id=plan AND feature_key='team.owners' AND is_enabled;
   IF NOT FOUND THEN RAISE EXCEPTION 'Proprietários indisponíveis no plano vigente'; END IF;
   IF coalesce(cap,0)>0 THEN
     SELECT count(*) INTO used FROM memberships WHERE organization_id=org AND status='active' AND role='OWNER' AND id<>NEW.id;
     IF used>=cap THEN RAISE EXCEPTION 'Limite de proprietários atingido' USING ERRCODE='23514'; END IF;
   END IF;
 END IF;
 RETURN NEW;
END; $$;

DO $$ DECLARE item TEXT[]; BEGIN
 FOREACH item SLICE 1 IN ARRAY ARRAY[
   ['customers','crm.customers','unarchived'],['leads','crm.leads','unarchived'],
   ['products','inventory.products','unarchived'],['warehouses','inventory.warehouses','active'],
   ['orders','sales.orders','month'],['receivables','finance.receivables','all'],
   ['payables','finance.payables','all'],['memberships','team.users','members'],
   ['automation_rules','automations.rules','active']
 ] LOOP
   EXECUTE format('CREATE TRIGGER subscription_record_limit BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION enforce_subscription_record_limit(%L,%L)',item[1],item[2],item[3]);
 END LOOP;
END; $$;

CREATE FUNCTION enforce_premium_feature()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE feature TEXT:=TG_ARGV[0]; data JSONB:=to_jsonb(NEW); cap INT; used BIGINT;
BEGIN
 IF TG_TABLE_NAME='ai_settings' AND NOT (data->>'is_enabled')::BOOLEAN THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='integration_connections' THEN
   IF NOT NEW.is_active THEN RETURN NEW; END IF;
   feature:=CASE WHEN NEW.provider='whatsapp_meta' THEN 'integrations.whatsapp' WHEN NEW.provider='instagram' THEN 'integrations.instagram' ELSE NULL END;
   IF feature IS NULL THEN RETURN NEW; END IF;
 END IF;
 PERFORM 1 FROM organizations WHERE id=NEW.organization_id FOR UPDATE;
 PERFORM assert_subscription_feature(NEW.organization_id,feature);
 IF TG_TABLE_NAME='integration_connections' THEN
   SELECT limit_value INTO cap FROM plan_entitlements WHERE plan_version_id=current_subscription_plan(NEW.organization_id) AND feature_key=feature AND is_enabled;
   SELECT count(*) INTO used FROM integration_connections WHERE organization_id=NEW.organization_id AND provider=NEW.provider AND is_active AND id<>NEW.id;
   IF coalesce(cap,0)>0 AND used>=cap THEN RAISE EXCEPTION 'Limite de conexões do plano atingido' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER premium_feature BEFORE INSERT OR UPDATE ON ai_settings FOR EACH ROW EXECUTE FUNCTION enforce_premium_feature('ai.assistant');
CREATE TRIGGER premium_feature BEFORE INSERT OR UPDATE ON ai_conversations FOR EACH ROW EXECUTE FUNCTION enforce_premium_feature('ai.assistant');
CREATE TRIGGER premium_feature BEFORE INSERT OR UPDATE ON ai_messages FOR EACH ROW EXECUTE FUNCTION enforce_premium_feature('ai.assistant');
CREATE TRIGGER premium_feature BEFORE INSERT OR UPDATE ON ai_insights FOR EACH ROW EXECUTE FUNCTION enforce_premium_feature('ai.assistant');
CREATE TRIGGER premium_feature BEFORE INSERT OR UPDATE ON whatsapp_config FOR EACH ROW EXECUTE FUNCTION enforce_premium_feature('integrations.whatsapp');
CREATE TRIGGER premium_feature BEFORE INSERT OR UPDATE ON integration_connections FOR EACH ROW EXECUTE FUNCTION enforce_premium_feature('');

-- Reserve budget before contacting a paid provider. Usage logs alone cannot
-- enforce concurrency or stop replaying the same chat message.
CREATE TABLE ai_request_reservations (
 id UUID PRIMARY KEY,
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 user_id UUID NOT NULL REFERENCES profiles(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON ai_request_reservations(organization_id,created_at);
ALTER TABLE ai_request_reservations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ai_request_reservations FROM PUBLIC,anon,authenticated;
GRANT ALL ON ai_request_reservations TO service_role;

CREATE FUNCTION ai_quota_available(p_org_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=public AS $$
DECLARE settings ai_settings%ROWTYPE; cap INT; daily BIGINT; monthly BIGINT; day_start TIMESTAMPTZ;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM plan_entitlements WHERE plan_version_id=current_subscription_plan(p_org_id) AND feature_key='ai.assistant' AND is_enabled) THEN RETURN false; END IF;
 SELECT * INTO settings FROM ai_settings WHERE organization_id=p_org_id;
 IF NOT FOUND OR NOT settings.is_enabled OR settings.daily_limit<=0 OR settings.usage_limit_monthly<=0 THEN RETURN false; END IF;
 SELECT limit_value INTO cap FROM plan_entitlements WHERE plan_version_id=current_subscription_plan(p_org_id) AND feature_key='ai.assistant';
 day_start:=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
 SELECT count(*) FILTER(WHERE created_at>=day_start),count(*) INTO daily,monthly FROM ai_request_reservations
 WHERE organization_id=p_org_id AND created_at>=date_trunc('month',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
 RETURN daily<least(settings.daily_limit,coalesce(nullif(cap,0),settings.daily_limit)) AND monthly<settings.usage_limit_monthly;
END; $$;

CREATE OR REPLACE FUNCTION check_ai_quota(p_org_id UUID,p_user_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' AND p_user_id IS DISTINCT FROM auth.uid() THEN RETURN false; END IF;
 IF NOT has_permission(p_org_id,p_user_id,'ai.view') OR NOT has_permission(p_org_id,p_user_id,'ai.manage') THEN RETURN false; END IF;
 RETURN ai_quota_available(p_org_id);
END; $$;

CREATE FUNCTION consume_ai_quota(p_org_id UUID,p_user_id UUID,p_request_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF p_request_id IS NULL OR NOT EXISTS(SELECT 1 FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND status='active') THEN RETURN false; END IF;
 IF NOT has_permission(p_org_id,p_user_id,'ai.view') OR NOT has_permission(p_org_id,p_user_id,'ai.manage') THEN RETURN false; END IF;
 PERFORM 1 FROM organizations WHERE id=p_org_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM ai_request_reservations WHERE id=p_request_id) OR NOT ai_quota_available(p_org_id) THEN RETURN false; END IF;
 INSERT INTO ai_request_reservations(id,organization_id,user_id) VALUES(p_request_id,p_org_id,p_user_id);
 RETURN true;
END; $$;

REVOKE ALL ON FUNCTION current_subscription_plan(UUID),assert_subscription_feature(UUID,TEXT),enforce_subscription_record_limit(),enforce_premium_feature(),ai_quota_available(UUID),consume_ai_quota(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION consume_ai_quota(UUID,UUID,UUID) TO service_role;
REVOKE ALL ON FUNCTION check_entitlement(UUID,TEXT),get_entitlement_limit(UUID,TEXT),check_ai_quota(UUID,UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION check_entitlement(UUID,TEXT),get_entitlement_limit(UUID,TEXT),check_ai_quota(UUID,UUID) TO authenticated,service_role;
COMMIT;
