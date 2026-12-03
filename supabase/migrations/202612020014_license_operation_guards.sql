BEGIN;
CREATE FUNCTION get_organization_entitlements(p_org_id UUID)
RETURNS TABLE(feature_key TEXT,is_enabled BOOLEAN,limit_value INTEGER,limit_unit TEXT)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' AND (auth.uid() IS NULL OR NOT is_member_of(p_org_id)) THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT e.feature_key,effective.is_enabled,effective.limit_value,effective.limit_unit
 FROM plan_entitlements e CROSS JOIN LATERAL effective_organization_entitlement(p_org_id,e.feature_key) effective
 WHERE e.plan_version_id=current_subscription_plan(p_org_id) ORDER BY e.feature_key;
END; $$;
REVOKE ALL ON FUNCTION get_organization_entitlements(UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION get_organization_entitlements(UUID) TO authenticated,service_role;
CREATE FUNCTION list_platform_license_snapshots(p_actor UUID)
RETURNS TABLE(id UUID,name TEXT,slug TEXT,subscription_id UUID,status TEXT,billing_provider TEXT,current_period_end TIMESTAMPTZ,license_is_permanent BOOLEAN,is_valid BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' OR NOT EXISTS(SELECT 1 FROM platform_admins WHERE user_id=p_actor AND is_active) THEN
  RAISE EXCEPTION 'Acesso administrativo negado' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT o.id,o.name,o.slug,s.id,s.status,s.billing_provider,s.current_period_end,s.license_is_permanent,
  current_subscription_plan(o.id) IS NOT NULL FROM organizations o LEFT JOIN subscriptions s ON s.organization_id=o.id ORDER BY o.name,o.id;
END; $$;
CREATE FUNCTION organization_license_snapshot(p_org_id UUID,p_user_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' OR NOT (
  EXISTS(SELECT 1 FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND status='active') OR
  EXISTS(SELECT 1 FROM platform_admins WHERE user_id=p_user_id AND is_active)
 ) THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
 RETURN jsonb_build_object('valid',current_subscription_plan(p_org_id) IS NOT NULL,
  'subscription',(SELECT jsonb_build_object('status',status,'permanent',license_is_permanent,'ends_at',current_period_end,'provider',billing_provider) FROM subscriptions WHERE organization_id=p_org_id));
END; $$;
CREATE FUNCTION public_booking_is_available(p_org_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
 SELECT current_subscription_plan(p_org_id) IS NOT NULL AND EXISTS(SELECT 1 FROM barbershop_settings
  WHERE organization_id=p_org_id AND booking_enabled AND allow_online_booking AND public_slug IS NOT NULL)
$$;
REVOKE ALL ON FUNCTION organization_license_snapshot(UUID,UUID),public_booking_is_available(UUID),list_platform_license_snapshots(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION organization_license_snapshot(UUID,UUID),public_booking_is_available(UUID),list_platform_license_snapshots(UUID) TO service_role;

CREATE FUNCTION enforce_operating_license()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF current_subscription_plan(NEW.organization_id) IS NOT NULL THEN RETURN NEW; END IF;
 -- An expired shop must still be able to cancel an existing appointment, but
 -- cannot smuggle unrelated appointment edits into that cancellation.
 IF TG_TABLE_NAME='calendar_events' AND TG_OP='UPDATE' AND to_jsonb(NEW)->>'status'='cancelled' AND
  (to_jsonb(NEW)-ARRAY['status','cancelled_at','cancellation_reason','updated_at'])=
  (to_jsonb(OLD)-ARRAY['status','cancelled_at','cancellation_reason','updated_at']) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)->>'is_active')='false' AND
  (to_jsonb(NEW)-ARRAY['is_active','updated_at'])=(to_jsonb(OLD)-ARRAY['is_active','updated_at']) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Licença da empresa indisponível. Solicite regularização ao responsável pela plataforma.' USING ERRCODE='42501';
END; $$;
DO $$ DECLARE item TEXT; BEGIN
 FOREACH item IN ARRAY ARRAY['calendar_events','barber_services','barber_schedules','recurring_appointments'] LOOP
  EXECUTE format('CREATE TRIGGER operating_license BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION enforce_operating_license()',item);
 END LOOP;
END; $$;
REVOKE ALL ON FUNCTION enforce_operating_license() FROM PUBLIC,anon,authenticated;
COMMIT;
