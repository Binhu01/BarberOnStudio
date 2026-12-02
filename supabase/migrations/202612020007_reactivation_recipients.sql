BEGIN;

-- Population is a server-side transaction. Old rows, including historical
-- duplicates or delivery results, are preserved; new duplicates are not created.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON reactivation_recipients FROM PUBLIC,anon,authenticated;
DO $$ DECLARE policy RECORD; BEGIN
 FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='reactivation_recipients' AND cmd<>'SELECT' LOOP
  EXECUTE format('DROP POLICY %I ON public.reactivation_recipients',policy.policyname);
 END LOOP;
END; $$;
GRANT ALL ON reactivation_recipients TO service_role;
CREATE INDEX IF NOT EXISTS reactivation_recipient_customer ON reactivation_recipients(organization_id,campaign_id,customer_profile_id);

CREATE FUNCTION populate_reactivation_campaign(p_org_id UUID,p_user_id UUID,p_reactivation_campaign_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE campaign reactivation_campaigns%ROWTYPE; inserted INTEGER; total INTEGER;
BEGIN
 IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'loyalty.manage') THEN
  RAISE EXCEPTION 'Permissão negada' USING ERRCODE='42501';
 END IF;
 SELECT * INTO campaign FROM reactivation_campaigns WHERE id=p_reactivation_campaign_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Campanha não encontrada'; END IF;
 IF campaign.status<>'draft' THEN RAISE EXCEPTION 'Apenas campanhas em rascunho podem receber destinatários'; END IF;
 -- The campaign row lock serializes simultaneous population requests. Revoke
 -- direct client writes so every new recipient goes through this check.
 INSERT INTO reactivation_recipients(organization_id,campaign_id,customer_profile_id,phone,email,last_visit_at,days_inactive,status)
 SELECT p_org_id,campaign.id,customer.customer_id,customer.phone,customer.email,customer.last_visit_at,customer.days_inactive,'pending'
 FROM get_inactive_customers(p_org_id,campaign.inactive_days_threshold) customer
 WHERE NOT EXISTS(SELECT 1 FROM reactivation_recipients recipient
  WHERE recipient.organization_id=p_org_id AND recipient.campaign_id=campaign.id AND recipient.customer_profile_id=customer.customer_id);
 GET DIAGNOSTICS inserted=ROW_COUNT;
 SELECT count(DISTINCT customer_profile_id)::INTEGER INTO total FROM reactivation_recipients WHERE organization_id=p_org_id AND campaign_id=campaign.id;
 UPDATE reactivation_campaigns SET target_count=total WHERE id=campaign.id AND organization_id=p_org_id;
 IF inserted>0 THEN
  PERFORM log_audit(p_org_id,p_user_id,'reactivation_recipients_populated','reactivation','reactivation_campaign',campaign.id,jsonb_build_object('count',inserted));
 END IF;
 RETURN inserted;
END; $$;
REVOKE ALL ON FUNCTION populate_reactivation_campaign(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION populate_reactivation_campaign(UUID,UUID,UUID) TO service_role;
COMMIT;
