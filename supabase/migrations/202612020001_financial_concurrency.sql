BEGIN;

-- Every ledger writer takes the same account lock as account archiving.
CREATE FUNCTION guard_active_ledger_account() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM id FROM financial_accounts WHERE id=NEW.financial_account_id AND organization_id=NEW.organization_id AND is_active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conta inativa ou inválida. Reative a conta antes de lançar movimentos.'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER financial_ledger_active_account BEFORE INSERT ON financial_transactions
 FOR EACH ROW EXECUTE FUNCTION guard_active_ledger_account();
REVOKE ALL ON FUNCTION guard_active_ledger_account() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION archive_financial_account(p_org_id UUID,p_user_id UUID,p_account_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE balance NUMERIC;
BEGIN
 IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'accounts.manage') THEN RAISE EXCEPTION 'Permissão negada' USING ERRCODE='42501'; END IF;
 PERFORM id FROM financial_accounts WHERE id=p_account_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Conta não encontrada'; END IF;
 SELECT coalesce(sum(amount),0) INTO balance FROM financial_transactions WHERE financial_account_id=p_account_id AND organization_id=p_org_id;
 IF balance<>0 THEN RAISE EXCEPTION 'Não é possível arquivar conta com saldo diferente de zero: %',balance; END IF;
 UPDATE financial_accounts SET is_active=false WHERE id=p_account_id AND organization_id=p_org_id;
 PERFORM log_audit(p_org_id,p_user_id,'account_archived','accounts','financial_account',p_account_id);
END; $$;
REVOKE ALL ON FUNCTION archive_financial_account(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION archive_financial_account(UUID,UUID,UUID) TO service_role;

CREATE OR REPLACE FUNCTION allocate_payment(p_org_id UUID,p_payment_id UUID,p_receivable_id UUID,p_payable_id UUID,p_amount NUMERIC)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE payment financial_payments%ROWTYPE; allocated NUMERIC; original NUMERIC; paid NUMERIC; state TEXT; result UUID;
BEGIN
 IF (p_receivable_id IS NULL)=(p_payable_id IS NULL) THEN RAISE EXCEPTION 'Informe exatamente um destino'; END IF;
 PERFORM assert_org_permission(p_org_id,CASE WHEN p_receivable_id IS NOT NULL THEN 'receivables.edit' ELSE 'payables.edit' END);
 IF p_amount IS NULL OR p_amount<=0 OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<>round(p_amount,2) THEN RAISE EXCEPTION 'Valor de alocação inválido'; END IF;
 -- Reversals use this same payment lock; allocation can never race a reversal.
 PERFORM pg_advisory_xact_lock(hashtextextended(p_payment_id::text,0));
 SELECT * INTO payment FROM financial_payments WHERE id=p_payment_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pagamento não encontrado'; END IF;
 IF payment.reversal_of IS NOT NULL OR EXISTS(SELECT 1 FROM financial_payments WHERE reversal_of=p_payment_id AND organization_id=p_org_id) THEN RAISE EXCEPTION 'Pagamento estornado'; END IF;
 IF payment.payment_direction IS DISTINCT FROM (CASE WHEN p_receivable_id IS NOT NULL THEN 'inbound' ELSE 'outbound' END) THEN RAISE EXCEPTION 'Direção de pagamento incompatível'; END IF;
 SELECT coalesce(sum(allocated_amount),0) INTO allocated FROM payment_allocations WHERE payment_id=p_payment_id AND organization_id=p_org_id;
 IF allocated+p_amount>payment.gross_amount THEN RAISE EXCEPTION 'Valor excede o saldo disponível do pagamento'; END IF;
 IF p_receivable_id IS NOT NULL THEN
  SELECT original_amount,amount_received,status INTO original,paid,state FROM receivables WHERE id=p_receivable_id AND organization_id=p_org_id FOR UPDATE;
 ELSE
  SELECT original_amount,amount_paid,status INTO original,paid,state FROM payables WHERE id=p_payable_id AND organization_id=p_org_id FOR UPDATE;
 END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'Destino não encontrado'; END IF;
 IF state NOT IN ('open','overdue','partially_received','partially_paid') THEN RAISE EXCEPTION 'Destino cancelado ou liquidado'; END IF;
 IF paid+p_amount>original THEN RAISE EXCEPTION 'Valor excede o saldo pendente do destino'; END IF;
 INSERT INTO payment_allocations(organization_id,payment_id,receivable_id,payable_id,allocated_amount)
 VALUES(p_org_id,p_payment_id,p_receivable_id,p_payable_id,p_amount) RETURNING id INTO result;
 IF p_receivable_id IS NOT NULL THEN
  UPDATE receivables SET amount_received=amount_received+p_amount,status=CASE WHEN amount_received+p_amount>=original_amount THEN 'received' ELSE 'partially_received' END WHERE id=p_receivable_id AND organization_id=p_org_id;
 ELSE
  UPDATE payables SET amount_paid=amount_paid+p_amount,status=CASE WHEN amount_paid+p_amount>=original_amount THEN 'paid' ELSE 'partially_paid' END WHERE id=p_payable_id AND organization_id=p_org_id;
 END IF;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION allocate_payment(UUID,UUID,UUID,UUID,NUMERIC) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION allocate_payment(UUID,UUID,UUID,UUID,NUMERIC) TO service_role;

CREATE OR REPLACE FUNCTION transfer_between_accounts(p_org_id UUID,p_from_account_id UUID,p_to_account_id UUID,p_amount NUMERIC,p_description TEXT DEFAULT NULL,p_user_id UUID DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE balance NUMERIC; locked INTEGER; result UUID;
BEGIN
 PERFORM assert_org_permission(p_org_id,'transfers.execute');
 IF p_user_id IS NULL OR NOT has_permission(p_org_id,p_user_id,'transfers.execute') OR (auth.role()<>'service_role' AND p_user_id IS DISTINCT FROM auth.uid()) THEN RAISE EXCEPTION 'Permissão negada' USING ERRCODE='42501'; END IF;
 IF p_from_account_id IS NULL OR p_to_account_id IS NULL OR p_from_account_id=p_to_account_id THEN RAISE EXCEPTION 'Contas de origem e destino devem ser diferentes'; END IF;
 IF p_amount IS NULL OR p_amount<=0 OR p_amount::text IN ('NaN','Infinity','-Infinity') OR p_amount<>round(p_amount,2) THEN RAISE EXCEPTION 'Valor de transferência inválido'; END IF;
 -- A consistent lock order also prevents opposite transfers from deadlocking.
 PERFORM id FROM financial_accounts WHERE organization_id=p_org_id AND id IN (p_from_account_id,p_to_account_id) AND is_active ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS locked=ROW_COUNT;
 IF locked<>2 THEN RAISE EXCEPTION 'Conta inativa ou inválida'; END IF;
 SELECT coalesce(sum(amount),0) INTO balance FROM financial_transactions WHERE organization_id=p_org_id AND financial_account_id=p_from_account_id;
 IF balance<p_amount THEN RAISE EXCEPTION 'Saldo insuficiente'; END IF;
 result:=gen_random_uuid();
 INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,transfer_group_id,description,created_by)
 VALUES(p_org_id,p_from_account_id,'transfer_out',-p_amount,result,p_description,p_user_id),
       (p_org_id,p_to_account_id,'transfer_in',p_amount,result,p_description,p_user_id);
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION transfer_between_accounts(UUID,UUID,UUID,NUMERIC,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION transfer_between_accounts(UUID,UUID,UUID,NUMERIC,TEXT,UUID) TO service_role;
COMMIT;
