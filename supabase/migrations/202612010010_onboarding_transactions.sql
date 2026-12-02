BEGIN;
CREATE FUNCTION create_organization_with_owner(p_user_id UUID,p_name TEXT,p_slug TEXT)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE org_id UUID;
BEGIN
  IF NOT EXISTS(SELECT 1 FROM profiles WHERE id=p_user_id) THEN RAISE EXCEPTION 'Usuário não encontrado'; END IF;
  INSERT INTO organizations(name,slug,created_by) VALUES(p_name,p_slug,p_user_id) RETURNING id INTO org_id;
  INSERT INTO memberships(organization_id,user_id,role,status) VALUES(org_id,p_user_id,'OWNER','active');
  RETURN org_id;
END; $$;

CREATE FUNCTION activate_initial_subscription(p_org_id UUID,p_user_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE existing subscriptions%ROWTYPE; plan_version UUID; subscription_id UUID;
BEGIN
  PERFORM 1 FROM organizations WHERE id=p_org_id AND created_by=p_user_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND role='OWNER' AND status='active') THEN
    RAISE EXCEPTION 'Ativação não autorizada';
  END IF;
  SELECT * INTO existing FROM subscriptions WHERE organization_id=p_org_id FOR UPDATE;
  IF FOUND THEN RETURN jsonb_build_object('subscriptionId',existing.id,'alreadyExisted',true); END IF;
  SELECT v.id INTO plan_version FROM subscription_plan_versions v JOIN subscription_plans p ON p.id=v.plan_id
    WHERE p.organization_id IS NULL AND p.slug='pro' AND p.is_active AND v.published_at IS NOT NULL AND v.valid_until IS NULL
    ORDER BY v.version DESC LIMIT 1;
  IF plan_version IS NULL THEN RAISE EXCEPTION 'Plano PRO não configurado'; END IF;
  INSERT INTO subscriptions(organization_id,plan_version_id,status,billing_interval,current_period_start,current_period_end)
    VALUES(p_org_id,plan_version,'active','monthly',now(),now()+interval '1 month') RETURNING id INTO subscription_id;
  INSERT INTO subscription_events(organization_id,subscription_id,event_type,new_status,source,metadata)
    VALUES(p_org_id,subscription_id,'subscription_activated','active','user','{"billing":"manual_monthly","source":"onboarding"}');
  RETURN jsonb_build_object('subscriptionId',subscription_id,'alreadyExisted',false);
END; $$;
REVOKE ALL ON FUNCTION create_organization_with_owner(UUID,TEXT,TEXT),activate_initial_subscription(UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION create_organization_with_owner(UUID,TEXT,TEXT),activate_initial_subscription(UUID,UUID) TO service_role;
COMMIT;
