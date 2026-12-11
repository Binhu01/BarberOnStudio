BEGIN;

ALTER TABLE public.subscriptions ADD COLUMN manual_license_amount numeric(10,2)
  CHECK (manual_license_amount BETWEEN 0 AND 99999999);

CREATE FUNCTION public.set_manual_license_terms(
  p_org_id uuid, p_actor uuid, p_request_id uuid, p_reason text,
  p_valid_through date, p_amount numeric
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  previous public.subscriptions%ROWTYPE;
  updated public.subscriptions%ROWTYPE;
  prior public.license_admin_operations%ROWTYPE;
  payload jsonb := jsonb_build_object('valid_through', p_valid_through, 'amount', p_amount);
  reason text := btrim(coalesce(p_reason, ''));
  ends_at timestamptz;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS (
    SELECT FROM public.platform_admins
    WHERE user_id = p_actor AND is_active AND internal_role IN ('super_admin', 'billing_admin')
  ) THEN
    RAISE EXCEPTION 'Administrador de licenças necessário' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR length(reason) NOT BETWEEN 5 AND 1000
    OR p_valid_through IS NULL OR NOT isfinite(p_valid_through)
    OR p_valid_through > current_date + interval '120 months'
    OR p_amount IS NULL OR p_amount NOT BETWEEN 0 AND 99999999 OR p_amount <> round(p_amount, 2) THEN
    RAISE EXCEPTION 'Confira a vigência e o valor da licença' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.organizations WHERE id = p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Empresa não encontrada'; END IF;

  SELECT * INTO prior FROM public.license_admin_operations WHERE request_id = p_request_id;
  IF FOUND THEN
    IF prior.organization_id IS DISTINCT FROM p_org_id OR prior.actor_user_id IS DISTINCT FROM p_actor
      OR prior.operation <> 'set_terms' OR prior.reason <> reason OR prior.payload IS DISTINCT FROM payload THEN
      RAISE EXCEPTION 'Solicitação já utilizada com outros dados';
    END IF;
    RETURN;
  END IF;

  SELECT * INTO previous FROM public.subscriptions WHERE organization_id = p_org_id FOR UPDATE;
  IF NOT FOUND OR previous.billing_provider IS DISTINCT FROM 'manual' OR previous.external_subscription_id IS NOT NULL
    OR previous.license_is_permanent THEN RAISE EXCEPTION 'A empresa precisa ter uma licença manual com prazo definido'; END IF;

  ends_at := ((p_valid_through + time '23:59:59.999') AT TIME ZONE 'America/Sao_Paulo');
  IF ends_at <= now() OR ends_at <= previous.current_period_start THEN RAISE EXCEPTION 'Vigência inválida'; END IF;

  UPDATE public.subscriptions SET current_period_end = ends_at, manual_license_amount = p_amount
  WHERE id = previous.id RETURNING * INTO updated;

  INSERT INTO public.license_admin_operations (
    request_id, organization_id, actor_user_id, operation, reason, payload, before_state, after_state, result
  ) VALUES (
    p_request_id, p_org_id, p_actor, 'set_terms', reason, payload, to_jsonb(previous), to_jsonb(updated),
    jsonb_build_object('subscription_id', previous.id)
  );
  INSERT INTO public.platform_audit_logs (actor_user_id, action, resource_type, resource_id, metadata)
  VALUES (p_actor, 'license_set_terms', 'organization', p_org_id,
    jsonb_build_object('reason', reason, 'request_id', p_request_id, 'valid_through', p_valid_through, 'amount', p_amount));
  INSERT INTO public.subscription_events (organization_id, subscription_id, event_type, previous_status, new_status, source, metadata)
  VALUES (p_org_id, previous.id, 'administrative_set_terms', previous.status, updated.status, 'admin',
    jsonb_build_object('actor', p_actor, 'request_id', p_request_id, 'reason', reason));
END;
$$;

REVOKE ALL ON FUNCTION public.set_manual_license_terms(uuid, uuid, uuid, text, date, numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_manual_license_terms(uuid, uuid, uuid, text, date, numeric) TO service_role;

COMMIT;
