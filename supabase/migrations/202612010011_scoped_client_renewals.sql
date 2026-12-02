BEGIN;
ALTER TABLE subscription_history DROP CONSTRAINT subscription_history_event_type_check;
ALTER TABLE subscription_history ADD CONSTRAINT subscription_history_event_type_check CHECK (
  event_type IN ('created','renewed','paused','resumed','cancelled','expired','payment_received','service_used','plan_changed')
);
-- The scheduled service may process all organizations. A dashboard request must
-- always provide its verified tenant and may not run a global renewal batch.
DO $$ DECLARE name TEXT; definition TEXT; BEGIN
  FOREACH name IN ARRAY ARRAY['process_subscription_renewals','process_subscription_renewals_enhanced'] LOOP
    definition:=pg_get_functiondef(to_regprocedure(name||'()'));
    definition:=replace(definition,'FUNCTION public.'||name||'()','FUNCTION public.'||name||'(p_org_id uuid DEFAULT NULL)');
    IF position('p_org_id uuid DEFAULT NULL' IN definition)=0 THEN RAISE EXCEPTION 'Assinatura inesperada para %',name; END IF;
    definition:=replace(definition,'WHERE cs.status IN', 'WHERE (p_org_id IS NULL OR cs.organization_id=p_org_id) AND cs.status IN');
    IF position('cs.organization_id=p_org_id' IN definition)=0 THEN RAISE EXCEPTION 'Consulta inesperada para %',name; END IF;
    EXECUTE 'DROP FUNCTION '||quote_ident(name)||'()';
    EXECUTE definition;
    EXECUTE 'REVOKE ALL ON FUNCTION '||quote_ident(name)||'(uuid) FROM PUBLIC,anon,authenticated';
    EXECUTE 'GRANT EXECUTE ON FUNCTION '||quote_ident(name)||'(uuid) TO service_role';
  END LOOP;
END; $$;

CREATE OR REPLACE FUNCTION generate_subscription_receivable(p_subscription_id UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sub RECORD; receipt UUID; due DATE;
BEGIN
  SELECT cs.*,p.price,p.name AS plan_name,c.name AS customer_name INTO sub
    FROM client_subscriptions cs JOIN subscription_plans p ON p.id=cs.subscription_plan_id
    JOIN customers c ON c.id=cs.customer_profile_id AND c.organization_id=cs.organization_id
    WHERE cs.id=p_subscription_id FOR UPDATE OF cs;
  IF NOT FOUND THEN RAISE EXCEPTION 'Assinatura não encontrada'; END IF;
  due:=coalesce(sub.next_billing_date,sub.current_period_end);
  SELECT id INTO receipt FROM receivables
    WHERE id=sub.linked_receivable_id AND organization_id=sub.organization_id AND due_date=due;
  IF FOUND THEN RETURN receipt; END IF;
  INSERT INTO receivables(organization_id,customer_id,description,original_amount,issue_date,due_date,status)
    VALUES(sub.organization_id,sub.customer_profile_id,'Assinatura: '||sub.plan_name||' — '||sub.customer_name,coalesce(sub.price,0),CURRENT_DATE,due,'open')
    RETURNING id INTO receipt;
  UPDATE client_subscriptions SET linked_receivable_id=receipt,updated_at=now() WHERE id=sub.id;
  RETURN receipt;
END; $$;

DO $$ DECLARE definition TEXT; BEGIN
  definition:=pg_get_functiondef('process_subscription_renewals_enhanced(uuid)'::regprocedure);
  definition:=replace(definition,'AND cs.current_period_end <= CURRENT_DATE','AND cs.current_period_end < CURRENT_DATE FOR UPDATE OF cs SKIP LOCKED');
  IF position('FOR UPDATE OF cs SKIP LOCKED' IN definition)=0 THEN RAISE EXCEPTION 'Consulta de renovação inesperada'; END IF;
  EXECUTE definition;
END; $$;
-- Both entry points use the same renewal, history and receivable transaction.
CREATE OR REPLACE FUNCTION process_subscription_renewals(p_org_id UUID DEFAULT NULL)
RETURNS TABLE(renewed_count INT,expired_count INT) LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  SELECT renewed_count,expired_count FROM process_subscription_renewals_enhanced(p_org_id)
$$;
COMMIT;
