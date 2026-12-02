BEGIN;

-- Notifications and provider payments have different identities. Keep a stable
-- payment state so a second notification cannot apply the same transition twice.
CREATE TABLE saas_provider_payments (
  id TEXT PRIMARY KEY,
  organization_id UUID NOT NULL REFERENCES organizations(id),
  subscription_id UUID NOT NULL REFERENCES subscriptions(id),
  amount NUMERIC(14,2) NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL,
  paid_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE saas_provider_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON saas_provider_payments FROM PUBLIC, anon, authenticated;
GRANT ALL ON saas_provider_payments TO service_role;

INSERT INTO saas_provider_payments(id,organization_id,subscription_id,amount,currency,status,paid_at)
SELECT DISTINCT ON (external_payment_id) external_payment_id,organization_id,subscription_id,coalesce(amount,0),coalesce(currency,'BRL'),status,paid_at
FROM subscription_payment_events
ORDER BY external_payment_id,(status IN ('refunded','charged_back')) DESC,created_at DESC,id DESC;

CREATE OR REPLACE FUNCTION apply_saas_payment_event(
  p_event_id TEXT,p_org_id UUID,p_payment_id TEXT,p_amount NUMERIC,
  p_currency TEXT,p_status TEXT,p_paid_at TIMESTAMPTZ
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE
  sub subscriptions%ROWTYPE;
  version subscription_plan_versions%ROWTYPE;
  previous saas_provider_payments%ROWTYPE;
  paid_at TIMESTAMPTZ;
  period_end TIMESTAMPTZ;
  expected_amount NUMERIC;
  changed BOOLEAN := false;
BEGIN
  IF coalesce(p_event_id,'')='' OR coalesce(p_payment_id,'')='' OR p_amount IS NULL OR p_amount<=0
     OR p_status IS NULL OR p_status NOT IN ('pending','in_process','authorized','approved','rejected','cancelled','refunded','charged_back') THEN
    RAISE EXCEPTION 'Evento de pagamento inválido';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('saas-payment:'||p_payment_id,0));
  SELECT * INTO sub FROM subscriptions WHERE organization_id=p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assinatura não encontrada'; END IF;
  SELECT * INTO version FROM subscription_plan_versions WHERE id=sub.plan_version_id;
  IF p_currency IS DISTINCT FROM version.currency THEN RAISE EXCEPTION 'Pagamento não corresponde ao plano'; END IF;
  SELECT * INTO previous FROM saas_provider_payments WHERE id=p_payment_id FOR UPDATE;
  IF FOUND AND (previous.organization_id<>p_org_id OR previous.subscription_id<>sub.id
      OR previous.currency<>p_currency OR previous.amount<>p_amount) THEN
    RAISE EXCEPTION 'Pagamento não corresponde à assinatura original';
  END IF;

  INSERT INTO billing_webhook_events(event_id,resource_id,event_type)
    VALUES(p_event_id,p_payment_id,'payment') ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN; END IF;
  IF previous.id IS NOT NULL AND (previous.status=p_status
      OR previous.status IN ('refunded','charged_back')) THEN RETURN; END IF;

  paid_at:=coalesce(p_paid_at,previous.paid_at);
  IF p_status='approved' AND paid_at IS NULL THEN RAISE EXCEPTION 'Pagamento aprovado sem data de aprovação'; END IF;
  period_end:=paid_at+CASE WHEN sub.billing_interval='annual' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END;
  IF p_status='approved' AND (sub.current_period_end IS NULL OR period_end>=sub.current_period_end) THEN
    expected_amount:=CASE WHEN sub.billing_interval='annual' THEN version.annual_price ELSE version.monthly_price END;
    IF abs(p_amount-expected_amount)>0.005 THEN RAISE EXCEPTION 'Pagamento não corresponde ao plano'; END IF;
    UPDATE subscriptions SET status='active',current_period_start=paid_at,current_period_end=period_end,updated_at=now() WHERE id=sub.id;
    changed:=true;
  ELSIF p_status='rejected' AND (sub.current_period_end IS NULL OR sub.current_period_end<=now()) THEN
    UPDATE subscriptions SET status='past_due',updated_at=now() WHERE id=sub.id;
    changed:=true;
  ELSIF p_status IN ('refunded','charged_back') AND
      (sub.current_period_start IS NULL OR paid_at>=sub.current_period_start) THEN
    UPDATE subscriptions SET status='paused',updated_at=now() WHERE id=sub.id;
    changed:=true;
  END IF;

  INSERT INTO saas_provider_payments(id,organization_id,subscription_id,amount,currency,status,paid_at)
    VALUES(p_payment_id,p_org_id,sub.id,p_amount,p_currency,p_status,paid_at)
    ON CONFLICT(id) DO UPDATE SET status=excluded.status,paid_at=excluded.paid_at,updated_at=now();
  INSERT INTO subscription_payment_events(organization_id,subscription_id,external_payment_id,event_id,amount,currency,status,paid_at)
    VALUES(p_org_id,sub.id,p_payment_id,p_event_id,p_amount,p_currency,p_status,paid_at);
  INSERT INTO subscription_events(organization_id,subscription_id,event_type,previous_status,new_status,source,metadata)
    SELECT p_org_id,sub.id,'payment_'||p_status,sub.status,status,'webhook',
      jsonb_build_object('payment_id',p_payment_id,'subscription_changed',changed)
    FROM subscriptions WHERE id=sub.id;
END; $$;

-- Reconciliation and webhook handling share the same transactional state map.
DROP FUNCTION apply_saas_preapproval_event(TEXT,TEXT,TEXT);
CREATE FUNCTION apply_saas_preapproval_event(
  p_event_id TEXT,p_external_id TEXT,p_status TEXT,p_source TEXT DEFAULT 'webhook'
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sub subscriptions%ROWTYPE; state TEXT;
BEGIN
  IF p_source NOT IN ('webhook','admin') THEN RAISE EXCEPTION 'Origem inválida'; END IF;
  SELECT * INTO sub FROM subscriptions WHERE external_subscription_id=p_external_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assinatura não encontrada'; END IF;
  state:=CASE p_status WHEN 'authorized' THEN 'active' WHEN 'pending' THEN 'incomplete' WHEN 'paused' THEN 'paused' WHEN 'cancelled' THEN 'canceled' END;
  IF state IS NULL THEN RAISE EXCEPTION 'Estado desconhecido'; END IF;
  INSERT INTO billing_webhook_events(event_id,resource_id,event_type) VALUES(p_event_id,p_external_id,'preapproval') ON CONFLICT DO NOTHING;
  IF NOT FOUND OR sub.status=state THEN RETURN; END IF;
  UPDATE subscriptions SET status=state,updated_at=now() WHERE id=sub.id;
  INSERT INTO subscription_events(organization_id,subscription_id,event_type,previous_status,new_status,source)
    VALUES(sub.organization_id,sub.id,'subscription_'||p_status,sub.status,state,p_source);
END; $$;
REVOKE ALL ON FUNCTION apply_saas_preapproval_event(TEXT,TEXT,TEXT,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION apply_saas_preapproval_event(TEXT,TEXT,TEXT,TEXT) TO service_role;
COMMIT;
