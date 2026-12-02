BEGIN;

-- Also remove old manually installed public policies whose names differed from
-- migration 027. Public booking data is projected by verified server code.
DO $$ DECLARE item TEXT; policy RECORD; BEGIN
 FOR item IN SELECT unnest(ARRAY['profiles','memberships','organizations','products','barber_services','barbershop_settings','public_bookings','employee_profiles']) LOOP
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon',item);
  FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=item
   AND ('anon'::name=ANY(roles) OR policyname ~* '^(anon_|Public can |Allow public )' OR ('public'::name=ANY(roles) AND
    (coalesce(qual,'') ~* '^\s*\(*\s*true\s*\)*\s*$' OR coalesce(with_check,'') ~* '^\s*\(*\s*true\s*\)*\s*$')))
  LOOP EXECUTE format('DROP POLICY %I ON public.%I',policy.policyname,item); END LOOP;
 END LOOP;
 IF EXISTS(SELECT 1 FROM pg_namespace WHERE nspname='public_api') THEN
  REVOKE ALL ON SCHEMA public_api FROM PUBLIC,anon,authenticated;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public_api FROM PUBLIC,anon,authenticated;
  REVOKE ALL ON ALL TABLES IN SCHEMA public_api FROM PUBLIC,anon,authenticated;
 END IF;
 IF to_regclass('public.public_professionals') IS NOT NULL THEN
  REVOKE ALL ON public_professionals FROM PUBLIC,anon,authenticated;
 END IF;
END; $$;

-- Logs and permission changes have server-verified writers. RLS is not a
-- substitute for revoking the broad table grants inherited from old installs.
DO $$ DECLARE item TEXT; policy RECORD; BEGIN
 FOR item IN SELECT unnest(ARRAY['subscription_events','subscription_payment_events','audit_logs','webhook_events','temporary_reservations','memberships','organization_roles','role_permissions','membership_permissions','invitations','approval_requests','approval_votes','loyalty_cards','loyalty_transactions']) LOOP
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon',item);
  EXECUTE format('REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON public.%I FROM authenticated',item);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated',item);
  EXECUTE format('GRANT ALL ON public.%I TO service_role',item);
  FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=item AND cmd<>'SELECT' LOOP
   EXECUTE format('DROP POLICY %I ON public.%I',policy.policyname,item);
  END LOOP;
 END LOOP;
END; $$;

DO $$ DECLARE item TEXT; policy RECORD; BEGIN
 FOR item IN SELECT unnest(ARRAY['audit_logs','webhook_events','temporary_reservations','loyalty_cards','loyalty_transactions']) LOOP
  FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=item LOOP
   EXECUTE format('DROP POLICY %I ON public.%I',policy.policyname,item);
  END LOOP;
 END LOOP;
END; $$;
CREATE POLICY audit_authorized_read ON audit_logs FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),'audit.view'));
CREATE POLICY webhook_authorized_read ON webhook_events FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),'integrations.view'));
CREATE POLICY reservations_authorized_read ON temporary_reservations FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),'appointments.view'));
CREATE POLICY loyalty_cards_authorized_read ON loyalty_cards FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),'loyalty.view'));
CREATE POLICY loyalty_transactions_authorized_read ON loyalty_transactions FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),'loyalty.view'));

-- A request can be retried without issuing points twice. A campaign/bonus source
-- can reward each customer once, including when that customer has several cards.
ALTER TABLE loyalty_transactions ADD COLUMN request_id UUID;
ALTER TABLE loyalty_transactions ADD COLUMN request_payload JSONB;
ALTER TABLE loyalty_transactions ADD COLUMN reward_customer_id UUID REFERENCES customers(id);
CREATE UNIQUE INDEX loyalty_request_once ON loyalty_transactions(organization_id,request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX loyalty_reward_once ON loyalty_transactions(organization_id,reward_customer_id,reference_type,reference_id)
 WHERE transaction_type='earn_bonus' AND reference_type IN ('bonus','campaign') AND reference_id IS NOT NULL;

CREATE FUNCTION mutate_loyalty_points(
 p_org_id UUID,p_user_id UUID,p_card_id UUID,p_request_id UUID,p_kind TEXT,p_points INTEGER,
 p_description TEXT DEFAULT NULL,p_reference_type TEXT DEFAULT 'manual',p_reference_id UUID DEFAULT NULL
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE card loyalty_cards%ROWTYPE; program loyalty_programs%ROWTYPE; previous loyalty_transactions%ROWTYPE;
 payload JSONB; result UUID; balance INTEGER; actor UUID; kind TEXT;
BEGIN
 IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'loyalty.manage') THEN
  RAISE EXCEPTION 'Permissão negada' USING ERRCODE='42501';
 END IF;
 IF p_request_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('add','redeem') OR p_points IS NULL OR p_points NOT BETWEEN 1 AND 1000000
  OR p_reference_type IS NULL OR p_reference_type NOT IN ('manual','bonus','campaign') OR length(coalesce(p_description,''))>500
  OR (p_kind='redeem' AND p_reference_type<>'manual') OR (p_reference_type<>'manual' AND p_reference_id IS NULL)
  OR (p_reference_type='manual' AND p_reference_id IS NOT NULL) THEN RAISE EXCEPTION 'Solicitação de pontos inválida'; END IF;
 payload:=jsonb_build_object('card',p_card_id,'actor',p_user_id,'kind',p_kind,'points',p_points,'description',p_description,'reference_type',p_reference_type,'reference_id',p_reference_id);
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||p_request_id::text,0));
 SELECT * INTO previous FROM loyalty_transactions WHERE organization_id=p_org_id AND request_id=p_request_id;
 IF FOUND THEN
  IF previous.request_payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Solicitação já utilizada com outros dados'; END IF;
  RETURN previous.id;
 END IF;
 SELECT * INTO card FROM loyalty_cards WHERE id=p_card_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Cartão não encontrado'; END IF;
 SELECT * INTO program FROM loyalty_programs WHERE id=card.loyalty_program_id AND organization_id=p_org_id FOR SHARE;
 IF NOT FOUND OR NOT program.is_active OR card.card_status<>'active' THEN RAISE EXCEPTION 'Cartão ou programa inativo'; END IF;
 IF p_reference_type='campaign' AND NOT EXISTS(SELECT 1 FROM reactivation_campaigns WHERE id=p_reference_id AND organization_id=p_org_id) THEN
  RAISE EXCEPTION 'Campanha não encontrada';
 END IF;
 IF p_reference_type<>'manual' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||card.customer_profile_id::text||p_reference_type||p_reference_id::text,0));
  SELECT * INTO previous FROM loyalty_transactions WHERE organization_id=p_org_id AND reward_customer_id=card.customer_profile_id
   AND reference_type=p_reference_type AND reference_id=p_reference_id AND transaction_type='earn_bonus';
  IF FOUND THEN RAISE EXCEPTION 'Bônus já utilizado por este cliente'; END IF;
 END IF;
 IF p_kind='redeem' AND card.current_points<p_points THEN RAISE EXCEPTION 'Saldo insuficiente'; END IF;
 IF p_kind='add' AND (card.current_points::bigint+p_points>2147483647 OR card.lifetime_points::bigint+p_points>2147483647) THEN
  RAISE EXCEPTION 'Limite de pontos excedido';
 END IF;
 balance:=card.current_points+CASE WHEN p_kind='add' THEN p_points ELSE -p_points END;
 kind:=CASE WHEN p_kind='redeem' THEN 'redeem' WHEN p_reference_type IN ('bonus','campaign') THEN 'earn_bonus' ELSE 'adjustment' END;
 SELECT id INTO actor FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND status='active';
 UPDATE loyalty_cards SET current_points=balance,lifetime_points=lifetime_points+CASE WHEN p_kind='add' THEN p_points ELSE 0 END,updated_at=now()
  WHERE id=card.id AND organization_id=p_org_id;
 INSERT INTO loyalty_transactions(organization_id,loyalty_card_id,transaction_type,points_change,balance_after,reference_id,reference_type,description,created_by,request_id,request_payload,reward_customer_id)
 VALUES(p_org_id,card.id,kind,CASE WHEN p_kind='add' THEN p_points ELSE -p_points END,balance,p_reference_id,p_reference_type,p_description,actor,p_request_id,payload,card.customer_profile_id)
 RETURNING id INTO result;
 PERFORM log_audit(p_org_id,p_user_id,CASE WHEN p_kind='add' THEN 'loyalty_points_added' ELSE 'loyalty_points_redeemed' END,'loyalty','loyalty_card',card.id,jsonb_build_object('points',p_points,'request_id',p_request_id));
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION mutate_loyalty_points(UUID,UUID,UUID,UUID,TEXT,INTEGER,TEXT,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION mutate_loyalty_points(UUID,UUID,UUID,UUID,TEXT,INTEGER,TEXT,TEXT,UUID) TO service_role;
-- Retire non-idempotent entry points, including privileged direct RPC callers.
REVOKE ALL ON FUNCTION add_loyalty_points(UUID,INTEGER,TEXT,TEXT,UUID,TEXT),redeem_loyalty_points(UUID,INTEGER,TEXT,UUID) FROM PUBLIC,anon,authenticated,service_role;

-- This entry point is used only by order cancellation, matching server actions.
DO $$ DECLARE definition TEXT; BEGIN
 SELECT pg_get_functiondef('release_stock_for_order(uuid)'::regprocedure) INTO definition;
 definition:=replace(definition,'''inventory.adjust''','''orders.delete''');
 EXECUTE definition;
END; $$;
COMMIT;
