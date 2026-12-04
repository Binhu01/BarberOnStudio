BEGIN;

-- A campaign has no point reward until its award is explicitly configured.
ALTER TABLE reactivation_campaigns ADD COLUMN reward_points INTEGER CHECK (reward_points BETWEEN 1 AND 1000000);

-- Agenda writes already go through verified server actions and RPCs.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON calendar_events FROM PUBLIC,anon,authenticated;
GRANT INSERT,UPDATE,DELETE ON calendar_events TO service_role;
DROP POLICY IF EXISTS audit_calendar_events_insert ON calendar_events;
DROP POLICY IF EXISTS audit_calendar_events_update ON calendar_events;
DROP POLICY IF EXISTS audit_calendar_events_delete ON calendar_events;

DO $$
DECLARE definition TEXT; original TEXT;
BEGIN
  SELECT pg_get_functiondef('create_appointment_with_conflict_check(uuid,text,uuid,uuid,uuid,timestamptz,timestamptz,numeric,text,uuid,text)'::regprocedure) INTO original;
  definition:=replace(original,'  -- Criar o agendamento',$sql$
  IF p_service_id IS NOT NULL THEN
    SELECT s.price INTO p_total_price FROM barber_services s
      WHERE s.id=p_service_id AND s.organization_id=p_org_id AND s.is_active
      FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Serviço ativo não encontrado'; END IF;
  END IF;

  -- Criar o agendamento$sql$);
  IF definition=original THEN RAISE EXCEPTION 'Definição inesperada de agendamento'; END IF;
  EXECUTE definition;

  SELECT replace(pg_get_functiondef('complete_comanda(uuid,uuid,uuid,numeric,jsonb,text)'::regprocedure),chr(13),'') INTO original;
  definition:=replace(original,' FOR line IN SELECT value FROM jsonb_array_elements(p_payments) LOOP' || chr(10) || '  method:=',$sql$
 IF jsonb_array_length(p_payments)>0 AND NOT has_permission(p_org_id,p_user_id,'payments.register_inbound') THEN
  RAISE EXCEPTION 'Permissão negada: payments.register_inbound' USING ERRCODE='42501';
 END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
  method:=$sql$);
  IF definition=original THEN RAISE EXCEPTION 'Definição inesperada de lançamento de comanda'; END IF;
  EXECUTE definition;

  SELECT pg_get_functiondef('apply_saas_payment_event(text,uuid,text,numeric,text,text,timestamptz)'::regprocedure) INTO original;
  definition:=replace(original,'  SELECT * INTO version FROM subscription_plan_versions WHERE id=sub.plan_version_id;', $sql$
  IF sub.billing_provider IS DISTINCT FROM 'mercadopago' THEN RETURN; END IF;
  SELECT * INTO version FROM subscription_plan_versions WHERE id=sub.plan_version_id;$sql$);
  IF definition=original THEN RAISE EXCEPTION 'Definição inesperada do evento de pagamento'; END IF;
  EXECUTE definition;

  SELECT pg_get_functiondef('apply_saas_preapproval_event(text,text,text,text)'::regprocedure) INTO original;
  definition:=replace(original,'  IF NOT FOUND THEN RAISE EXCEPTION ''Assinatura não encontrada''; END IF;', $sql$
  IF NOT FOUND THEN
    -- Referências antigas de uma licença manual podem ter sido limpas na conversão.
    IF p_source='admin' THEN RAISE EXCEPTION 'Assinatura não encontrada'; END IF;
    RETURN;
  END IF;
  IF sub.billing_provider IS DISTINCT FROM 'mercadopago' THEN RETURN; END IF;$sql$);
  IF definition=original THEN RAISE EXCEPTION 'Definição inesperada do evento de assinatura'; END IF;
  EXECUTE definition;

  SELECT replace(pg_get_functiondef('mutate_loyalty_points(uuid,uuid,uuid,uuid,text,integer,text,text,uuid)'::regprocedure),chr(13),'') INTO original;
  definition:=replace(original,$previous$ IF p_reference_type='campaign' AND NOT EXISTS(SELECT 1 FROM reactivation_campaigns WHERE id=p_reference_id AND organization_id=p_org_id) THEN
  RAISE EXCEPTION 'Campanha não encontrada';
 END IF;$previous$,$sql$ IF p_reference_type='bonus' THEN RAISE EXCEPTION 'Bônus precisa de uma campanha configurada'; END IF;
 IF p_reference_type='campaign' THEN
  PERFORM 1 FROM reactivation_campaigns c WHERE c.id=p_reference_id AND c.organization_id=p_org_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campanha não encontrada'; END IF;
  IF NOT EXISTS (SELECT 1 FROM reactivation_campaigns c
    JOIN reactivation_recipients r ON r.campaign_id=c.id AND r.organization_id=c.organization_id
    WHERE c.id=p_reference_id AND c.organization_id=p_org_id AND c.status IN ('sending','completed')
      AND c.reward_points=p_points AND r.customer_profile_id=card.customer_profile_id
      AND r.status IN ('sent','delivered','responded','converted')) THEN
    RAISE EXCEPTION 'Cliente ou pontuação não elegível para o bônus da campanha';
  END IF;
 END IF;$sql$);
  IF definition=original THEN RAISE EXCEPTION 'Definição inesperada de alteração de pontos'; END IF;
  EXECUTE definition;
END; $$;

COMMIT;
