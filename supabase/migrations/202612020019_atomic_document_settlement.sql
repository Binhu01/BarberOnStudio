BEGIN;
CREATE TABLE financial_operation_requests (
 id UUID PRIMARY KEY,
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 actor_user_id UUID NOT NULL REFERENCES profiles(id),
 operation TEXT NOT NULL,
 payload JSONB NOT NULL,
 result UUID NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE financial_operation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON financial_operation_requests FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON financial_operation_requests TO service_role;
-- Outbound gross includes the processing fee; only the principal (net amount)
-- is available to settle supplier documents. Inbound documents use gross value.
DO $$ DECLARE definition TEXT; modified TEXT; BEGIN
 SELECT pg_get_functiondef('allocate_payment(uuid,uuid,uuid,uuid,numeric)'::regprocedure) INTO definition;
 modified:=replace(definition,'IF allocated+p_amount>payment.gross_amount THEN',
  'IF allocated+p_amount>(CASE WHEN payment.payment_direction=''outbound'' THEN payment.net_amount ELSE payment.gross_amount END) THEN');
 IF modified=definition THEN RAISE EXCEPTION 'Contrato de alocação financeira divergente; revisar antes de migrar'; END IF;
 EXECUTE modified;
END; $$;
CREATE FUNCTION execute_financial_operation(p_org_id UUID,p_user_id UUID,p_operation_id UUID,p_operation TEXT,p_payload JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE previous financial_operation_requests%ROWTYPE; account UUID; target UUID; amount NUMERIC; fee NUMERIC; paid TIMESTAMPTZ;
 original NUMERIC; settled NUMERIC; state TEXT; direction TEXT; result UUID; method TEXT; description TEXT;
BEGIN
 IF auth.role()<>'service_role' OR p_operation_id IS NULL OR p_operation IS NULL OR p_operation NOT IN ('receive_document','pay_document','transfer')
  OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' THEN RAISE EXCEPTION 'Operação financeira inválida'; END IF;
 IF NOT has_permission(p_org_id,p_user_id,CASE p_operation WHEN 'receive_document' THEN 'payments.register_inbound' WHEN 'pay_document' THEN 'payments.register_outbound' ELSE 'transfers.execute' END)
  OR (p_operation<>'transfer' AND NOT has_permission(p_org_id,p_user_id,CASE WHEN p_operation='receive_document' THEN 'receivables.edit' ELSE 'payables.edit' END)) THEN
  RAISE EXCEPTION 'Permissão negada para operação financeira' USING ERRCODE='42501'; END IF;
 IF current_subscription_plan(p_org_id) IS NULL THEN RAISE EXCEPTION 'Licença da empresa indisponível'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||p_operation_id::text,0));
 SELECT * INTO previous FROM financial_operation_requests WHERE id=p_operation_id;
 IF FOUND THEN
  IF previous.organization_id IS DISTINCT FROM p_org_id OR previous.actor_user_id IS DISTINCT FROM p_user_id OR previous.operation IS DISTINCT FROM p_operation OR previous.payload IS DISTINCT FROM p_payload THEN RAISE EXCEPTION 'Solicitação já utilizada com outros dados'; END IF;
  RETURN previous.result;
 END IF;
 amount:=(p_payload->>'amount')::NUMERIC; description:=nullif(trim(p_payload->>'description'),'');
 IF amount IS NULL OR amount::text IN ('NaN','Infinity','-Infinity') OR amount<=0 OR amount>1000000000 OR amount<>round(amount,2) OR length(coalesce(description,''))>500 THEN RAISE EXCEPTION 'Valor financeiro inválido'; END IF;
 IF p_operation='transfer' THEN
  result:=transfer_between_accounts(p_org_id,(p_payload->>'from_account_id')::UUID,(p_payload->>'to_account_id')::UUID,amount,description,p_user_id);
 ELSE
  account:=(p_payload->>'account_id')::UUID; target:=(p_payload->>'document_id')::UUID;
  fee:=coalesce((p_payload->>'fee_amount')::NUMERIC,0); paid:=(p_payload->>'paid_at')::TIMESTAMPTZ; method:=p_payload->>'payment_method';
  IF fee::text IN ('NaN','Infinity','-Infinity') OR fee<0 OR fee>1000000000 OR fee<>round(fee,2) OR paid IS NULL OR paid>now()+interval '5 minutes'
   OR (p_operation='receive_document' AND fee>=amount) THEN RAISE EXCEPTION 'Taxa ou data de pagamento inválida'; END IF;
  -- Ledger reversals also lock the account before updating allocations. Keep
  -- that same order to avoid a settlement/reversal lock inversion.
  PERFORM id FROM financial_accounts WHERE id=account AND organization_id=p_org_id AND is_active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conta financeira inativa ou fora da empresa'; END IF;
  IF p_operation='receive_document' THEN
   SELECT original_amount,amount_received,status INTO original,settled,state FROM receivables WHERE id=target AND organization_id=p_org_id FOR UPDATE;
   direction:='inbound';
  ELSE
   SELECT original_amount,amount_paid,status INTO original,settled,state FROM payables WHERE id=target AND organization_id=p_org_id FOR UPDATE;
   direction:='outbound';
  END IF;
  IF NOT FOUND OR state NOT IN ('open','overdue','partially_received','partially_paid') OR amount>original-settled THEN RAISE EXCEPTION 'Documento indisponível ou valor acima do saldo pendente'; END IF;
  result:=register_payment(p_org_id,account,direction,method,amount+CASE WHEN direction='outbound' THEN fee ELSE 0 END,fee,paid,description,p_user_id,'document-settlement:'||p_org_id::text||':'||p_operation_id::text);
  PERFORM allocate_payment(p_org_id,result,CASE WHEN direction='inbound' THEN target END,CASE WHEN direction='outbound' THEN target END,amount);
 END IF;
 INSERT INTO financial_operation_requests(id,organization_id,actor_user_id,operation,payload,result) VALUES(p_operation_id,p_org_id,p_user_id,p_operation,p_payload,result);
 PERFORM log_audit(p_org_id,p_user_id,p_operation,'finance','financial_operation',result,jsonb_build_object('request_id',p_operation_id,'amount',amount,'document_id',target));
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION execute_financial_operation(UUID,UUID,UUID,TEXT,JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION execute_financial_operation(UUID,UUID,UUID,TEXT,JSONB) TO service_role;
CREATE FUNCTION get_financial_document_history(p_org_id UUID,p_user_id UUID,p_document_id UUID,p_kind TEXT)
RETURNS TABLE(allocation_id UUID,payment_id UUID,allocated_amount NUMERIC,gross_amount NUMERIC,fee_amount NUMERIC,paid_at TIMESTAMPTZ,payment_method TEXT,description TEXT,is_reversed BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'cashflow.view') OR p_kind IS NULL OR p_kind NOT IN ('receivable','payable') THEN RAISE EXCEPTION 'Permissão negada' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT min(a.id::text)::uuid,p.id,sum(a.allocated_amount),p.gross_amount,p.fee_amount,p.paid_at,p.payment_method,p.description,
  EXISTS(SELECT 1 FROM financial_payments r WHERE r.organization_id=p_org_id AND r.reversal_of=p.id)
 FROM payment_allocations a JOIN financial_payments p ON p.id=a.payment_id AND p.organization_id=a.organization_id
 WHERE a.organization_id=p_org_id AND CASE WHEN p_kind='receivable' THEN a.receivable_id=p_document_id ELSE a.payable_id=p_document_id END
 GROUP BY p.id ORDER BY max(a.created_at) DESC,p.id;
END; $$;
REVOKE ALL ON FUNCTION get_financial_document_history(UUID,UUID,UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION get_financial_document_history(UUID,UUID,UUID,TEXT) TO service_role;
COMMIT;
