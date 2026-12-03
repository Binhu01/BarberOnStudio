BEGIN;
ALTER TABLE subscriptions ADD COLUMN license_is_permanent BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE subscriptions ADD CONSTRAINT permanent_license_is_explicit CHECK(
 NOT license_is_permanent OR (billing_provider='manual' AND external_subscription_id IS NULL AND current_period_end IS NULL)
);

CREATE TABLE organization_entitlement_overrides (
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 feature_key TEXT NOT NULL,
 is_enabled BOOLEAN NOT NULL,
 limit_value INTEGER CHECK(limit_value>=0),
 expires_at TIMESTAMPTZ,
 updated_by UUID NOT NULL REFERENCES profiles(id),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(organization_id,feature_key)
);
CREATE TABLE license_admin_operations (
 request_id UUID PRIMARY KEY,
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
 actor_user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE RESTRICT,
 operation TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 5 AND 1000),
 payload JSONB NOT NULL,
 before_state JSONB,
 after_state JSONB,
 result JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON license_admin_operations(organization_id,created_at DESC);
CREATE TABLE license_external_payments (
 id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
 request_id UUID NOT NULL UNIQUE REFERENCES license_admin_operations(request_id) DEFERRABLE INITIALLY DEFERRED,
 amount NUMERIC(14,2) NOT NULL CHECK(amount>0),
 paid_at TIMESTAMPTZ NOT NULL,
 reference TEXT CHECK(length(reference)<=200),
 recorded_by UUID NOT NULL REFERENCES profiles(id),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE organization_entitlement_overrides ENABLE ROW LEVEL SECURITY;
ALTER TABLE license_admin_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE license_external_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON organization_entitlement_overrides,license_admin_operations,license_external_payments FROM PUBLIC,anon,authenticated;
GRANT ALL ON organization_entitlement_overrides TO service_role;
GRANT SELECT,INSERT ON license_admin_operations,license_external_payments TO service_role;
-- All administrative mutations go through server-verified, audited operations.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON subscriptions,subscription_plans,subscription_plan_versions,plan_entitlements,platform_audit_logs FROM authenticated;

CREATE OR REPLACE FUNCTION current_subscription_plan(p_org_id UUID)
RETURNS UUID LANGUAGE sql SECURITY DEFINER STABLE SET search_path=public AS $$
 SELECT s.plan_version_id FROM subscriptions s JOIN subscription_plan_versions v ON v.id=s.plan_version_id
 WHERE s.organization_id=p_org_id AND s.current_period_start IS NOT NULL AND s.current_period_start<=now()
 AND CASE s.status
  WHEN 'active' THEN (s.license_is_permanent AND s.billing_provider='manual' AND s.external_subscription_id IS NULL) OR s.current_period_end>now()
  WHEN 'trialing' THEN s.trial_end IS NOT NULL AND s.current_period_end IS NOT NULL AND least(s.trial_end,s.current_period_end)>now()
  WHEN 'grace_period' THEN s.current_period_end+make_interval(days=>v.grace_period_days)>now()
  ELSE false END LIMIT 1
$$;
CREATE FUNCTION effective_organization_entitlement(p_org_id UUID,p_feature_key TEXT)
RETURNS TABLE(is_enabled BOOLEAN,limit_value INTEGER,limit_unit TEXT)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT CASE WHEN o.organization_id IS NOT NULL THEN o.is_enabled ELSE e.is_enabled END,
  CASE WHEN o.organization_id IS NOT NULL THEN o.limit_value ELSE e.limit_value END,e.limit_unit
 FROM plan_entitlements e LEFT JOIN organization_entitlement_overrides o
 ON o.organization_id=p_org_id AND o.feature_key=e.feature_key AND (o.expires_at IS NULL OR o.expires_at>now())
 WHERE e.plan_version_id=current_subscription_plan(p_org_id) AND e.feature_key=p_feature_key
$$;
CREATE OR REPLACE FUNCTION check_entitlement(p_org_id UUID,p_feature_key TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' AND (auth.uid() IS NULL OR NOT is_member_of(p_org_id)) THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT e.is_enabled FROM effective_organization_entitlement(p_org_id,p_feature_key) e),false);
END; $$;
CREATE OR REPLACE FUNCTION get_entitlement_limit(p_org_id UUID,p_feature_key TEXT)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' AND (auth.uid() IS NULL OR NOT is_member_of(p_org_id)) THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
 RETURN coalesce((SELECT e.limit_value FROM effective_organization_entitlement(p_org_id,p_feature_key) e WHERE e.is_enabled),0);
END; $$;
CREATE OR REPLACE FUNCTION assert_subscription_feature(p_org_id UUID,p_feature_key TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF NOT coalesce((SELECT e.is_enabled FROM effective_organization_entitlement(p_org_id,p_feature_key) e),false) THEN
  RAISE EXCEPTION 'Recurso indisponível no plano vigente: %',p_feature_key USING ERRCODE='42501';
 END IF;
END; $$;
REVOKE ALL ON FUNCTION effective_organization_entitlement(UUID,TEXT) FROM PUBLIC,anon,authenticated;

-- Preserve the existing audited record, plan, status and exact period. Only
-- explicitly marked manual recoveries/onboarding without a provider ID qualify.
WITH recognized AS (
 UPDATE subscriptions s SET billing_provider='manual'
 WHERE s.billing_provider<>'manual' AND s.external_subscription_id IS NULL AND EXISTS(
  SELECT 1 FROM subscription_events e WHERE e.subscription_id=s.id AND
  (e.metadata->>'administrative_recovery'='true' OR e.metadata->>'manual_monthly'='true' OR e.metadata->>'billing'='manual_monthly')
 ) RETURNING s.id,s.organization_id,s.status
) INSERT INTO subscription_events(organization_id,subscription_id,event_type,new_status,source,metadata)
 SELECT organization_id,id,'manual_license_recognized',status,'system','{"period_preserved":true,"migration":"202612020012"}' FROM recognized;

CREATE FUNCTION administer_organization_license(p_org_id UUID,p_actor UUID,p_request_id UUID,p_operation TEXT,p_reason TEXT,p_payload JSONB DEFAULT '{}')
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
 sub subscriptions%ROWTYPE; prior license_admin_operations%ROWTYPE; before_state JSONB; after_state JSONB; result JSONB;
 plan UUID; finish TIMESTAMPTZ; permanent BOOLEAN; months INTEGER; feature TEXT; cap INTEGER;
 owners BIGINT; members BIGINT; reactivated INTEGER:=0; payment UUID; previous_override JSONB;
BEGIN
 IF auth.role()<>'service_role' OR NOT EXISTS(SELECT 1 FROM platform_admins WHERE user_id=p_actor AND is_active AND internal_role IN ('super_admin','billing_admin')) THEN
  RAISE EXCEPTION 'Administrador de licenças necessário' USING ERRCODE='42501';
 END IF;
 IF p_request_id IS NULL OR p_operation IS NULL OR p_operation NOT IN ('grant','renew','pause','reactivate','override','clear_override','payment')
  OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 1000 OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object'
  OR octet_length(p_payload::text)>10000 THEN RAISE EXCEPTION 'Operação administrativa inválida'; END IF;
 PERFORM 1 FROM organizations WHERE id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Empresa não encontrada'; END IF;
 SELECT * INTO prior FROM license_admin_operations WHERE request_id=p_request_id;
 IF FOUND THEN
  IF prior.organization_id IS DISTINCT FROM p_org_id OR prior.actor_user_id IS DISTINCT FROM p_actor OR prior.operation IS DISTINCT FROM p_operation
   OR prior.reason IS DISTINCT FROM trim(p_reason) OR prior.payload IS DISTINCT FROM p_payload THEN RAISE EXCEPTION 'Solicitação já utilizada com outros dados'; END IF;
  RETURN prior.result;
 END IF;
 SELECT * INTO sub FROM subscriptions WHERE organization_id=p_org_id FOR UPDATE;
 before_state:=CASE WHEN sub.id IS NULL THEN NULL ELSE to_jsonb(sub) END;
 IF sub.external_subscription_id IS NOT NULL THEN RAISE EXCEPTION 'Assinatura de provedor exige reconciliação específica'; END IF;
 IF p_operation='grant' THEN
  plan:=(p_payload->>'plan_version_id')::UUID;
  permanent:=coalesce((p_payload->>'permanent')::BOOLEAN,false);
  finish:=(p_payload->>'ends_at')::TIMESTAMPTZ;
  IF NOT EXISTS(SELECT 1 FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id
   WHERE v.id=plan AND p.organization_id IS NULL AND p.is_active AND v.published_at IS NOT NULL AND v.valid_until IS NULL) THEN RAISE EXCEPTION 'Plano publicado não encontrado'; END IF;
  IF (permanent AND finish IS NOT NULL) OR (NOT permanent AND (finish IS NULL OR finish<=now())) THEN RAISE EXCEPTION 'Vigência inválida'; END IF;
  INSERT INTO subscriptions(organization_id,plan_version_id,billing_provider,status,current_period_start,current_period_end,license_is_permanent)
   VALUES(p_org_id,plan,'manual','active',now(),finish,permanent)
  ON CONFLICT(organization_id) DO UPDATE SET plan_version_id=EXCLUDED.plan_version_id,billing_provider='manual',status='active',
   current_period_start=EXCLUDED.current_period_start,current_period_end=EXCLUDED.current_period_end,license_is_permanent=EXCLUDED.license_is_permanent,
   trial_start=NULL,trial_end=NULL,cancel_at_period_end=false,canceled_at=NULL;
 ELSIF p_operation IN ('renew','pause','reactivate') THEN
  IF sub.id IS NULL OR sub.billing_provider<>'manual' THEN RAISE EXCEPTION 'Licença administrativa não encontrada'; END IF;
  IF p_operation='renew' THEN
   months:=(p_payload->>'months')::INTEGER;
   IF months IS NULL OR months NOT BETWEEN 1 AND 120 OR sub.license_is_permanent THEN RAISE EXCEPTION 'Renovação inválida'; END IF;
   UPDATE subscriptions SET status='active',current_period_start=least(coalesce(current_period_start,now()),now()),
    current_period_end=greatest(coalesce(current_period_end,now()),now())+make_interval(months=>months),cancel_at_period_end=false,canceled_at=NULL WHERE id=sub.id;
  ELSIF p_operation='pause' THEN UPDATE subscriptions SET status='paused' WHERE id=sub.id;
  ELSE
   IF NOT sub.license_is_permanent AND (sub.current_period_end IS NULL OR sub.current_period_end<=now()) THEN RAISE EXCEPTION 'Renove a licença vencida antes de reativar'; END IF;
   UPDATE subscriptions SET status='active',cancel_at_period_end=false,canceled_at=NULL WHERE id=sub.id;
  END IF;
 ELSIF p_operation IN ('override','clear_override') THEN
  feature:=p_payload->>'feature_key';
  IF sub.id IS NULL OR NOT EXISTS(SELECT 1 FROM plan_entitlements WHERE plan_version_id=sub.plan_version_id AND feature_key=feature) THEN RAISE EXCEPTION 'Recurso não encontrado no plano'; END IF;
  SELECT to_jsonb(o) INTO previous_override FROM organization_entitlement_overrides o WHERE organization_id=p_org_id AND feature_key=feature;
  IF p_operation='clear_override' THEN DELETE FROM organization_entitlement_overrides WHERE organization_id=p_org_id AND feature_key=feature;
  ELSE
   finish:=(p_payload->>'expires_at')::TIMESTAMPTZ;
   IF jsonb_typeof(p_payload->'is_enabled') IS DISTINCT FROM 'boolean' OR (finish IS NOT NULL AND finish<=now()) THEN RAISE EXCEPTION 'Exceção inválida'; END IF;
   cap:=(p_payload->>'limit_value')::INTEGER;
   INSERT INTO organization_entitlement_overrides(organization_id,feature_key,is_enabled,limit_value,expires_at,updated_by)
   VALUES(p_org_id,feature,(p_payload->>'is_enabled')::BOOLEAN,cap,finish,p_actor)
   ON CONFLICT(organization_id,feature_key) DO UPDATE SET is_enabled=EXCLUDED.is_enabled,limit_value=EXCLUDED.limit_value,
    expires_at=EXCLUDED.expires_at,updated_by=p_actor,updated_at=now();
  END IF;
  before_state:=jsonb_build_object('subscription',before_state,'override',previous_override);
 ELSIF p_operation='payment' THEN
  IF p_payload->'confirmed' IS DISTINCT FROM 'true'::jsonb OR (p_payload->>'paid_at')::TIMESTAMPTZ>now() OR p_payload->>'paid_at' IS NULL THEN RAISE EXCEPTION 'Confirme um pagamento externo já realizado'; END IF;
  INSERT INTO license_external_payments(organization_id,request_id,amount,paid_at,reference,recorded_by)
  VALUES(p_org_id,p_request_id,(p_payload->>'amount')::NUMERIC,(p_payload->>'paid_at')::TIMESTAMPTZ,nullif(trim(p_payload->>'reference'),''),p_actor) RETURNING id INTO payment;
 END IF;
 IF coalesce((p_payload->>'reactivate_owners')::BOOLEAN,false) THEN
  IF p_operation NOT IN ('grant','renew','reactivate') OR current_subscription_plan(p_org_id) IS NULL THEN RAISE EXCEPTION 'Licença vigente necessária para recuperar proprietários'; END IF;
  -- License first, memberships second. Existing triggers enforce both limits.
  UPDATE memberships SET status='active' WHERE organization_id=p_org_id AND role='OWNER' AND status='suspended';
  GET DIAGNOSTICS reactivated=ROW_COUNT;
 END IF;
 IF current_subscription_plan(p_org_id) IS NOT NULL AND p_operation IN ('grant','renew','reactivate','override','clear_override') THEN
  SELECT count(*) FILTER(WHERE role='OWNER'),count(*) INTO owners,members FROM memberships WHERE organization_id=p_org_id AND status='active';
  SELECT e.limit_value INTO cap FROM effective_organization_entitlement(p_org_id,'team.owners') e WHERE e.is_enabled;
  IF owners>0 AND (NOT FOUND OR (coalesce(cap,0)>0 AND owners>cap)) THEN RAISE EXCEPTION 'A licença deve preservar os proprietários existentes'; END IF;
  SELECT e.limit_value INTO cap FROM effective_organization_entitlement(p_org_id,'team.users') e WHERE e.is_enabled;
  IF members>0 AND (NOT FOUND OR (coalesce(cap,0)>0 AND members>cap)) THEN RAISE EXCEPTION 'A licença deve comportar os membros ativos existentes'; END IF;
 END IF;
 SELECT to_jsonb(s) INTO after_state FROM subscriptions s WHERE organization_id=p_org_id;
 IF p_operation IN ('override','clear_override') THEN after_state:=jsonb_build_object('subscription',after_state,'override',
  (SELECT to_jsonb(o) FROM organization_entitlement_overrides o WHERE organization_id=p_org_id AND feature_key=feature)); END IF;
 result:=jsonb_build_object('subscription_id',(SELECT id FROM subscriptions WHERE organization_id=p_org_id),'reactivated_owners',reactivated,'payment_id',payment,'request_id',p_request_id);
 INSERT INTO license_admin_operations(request_id,organization_id,actor_user_id,operation,reason,payload,before_state,after_state,result)
 VALUES(p_request_id,p_org_id,p_actor,p_operation,trim(p_reason),p_payload,before_state,after_state,result);
 INSERT INTO platform_audit_logs(actor_user_id,action,resource_type,resource_id,metadata)
 VALUES(p_actor,'license_'||p_operation,'organization',p_org_id,jsonb_build_object('reason',trim(p_reason),'request_id',p_request_id,'before',before_state,'after',after_state,'reactivated_owners',reactivated,'external_payment_id',payment));
 IF p_operation IN ('grant','renew','pause','reactivate') THEN
  INSERT INTO subscription_events(organization_id,subscription_id,event_type,previous_status,new_status,source,metadata)
  SELECT p_org_id,s.id,'administrative_'||p_operation,sub.status,s.status,'admin',jsonb_build_object('actor',p_actor,'request_id',p_request_id,'reason',trim(p_reason)) FROM subscriptions s WHERE organization_id=p_org_id;
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION administer_organization_license(UUID,UUID,UUID,TEXT,TEXT,JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION administer_organization_license(UUID,UUID,UUID,TEXT,TEXT,JSONB) TO service_role;
COMMIT;
