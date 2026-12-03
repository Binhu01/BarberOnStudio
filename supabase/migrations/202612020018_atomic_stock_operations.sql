BEGIN;
-- License validation must not take an organization lock after a balance/account
-- row is locked. Dedicated mutations below use a deterministic resource order.
CREATE OR REPLACE FUNCTION enforce_operating_license()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF current_subscription_plan(NEW.organization_id) IS NOT NULL THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='calendar_events' AND TG_OP='UPDATE' AND to_jsonb(NEW)->>'status'='cancelled' AND
  (to_jsonb(NEW)-ARRAY['status','cancelled_at','cancellation_reason','updated_at'])=
  (to_jsonb(OLD)-ARRAY['status','cancelled_at','cancellation_reason','updated_at']) THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' AND (to_jsonb(NEW)->>'is_active')='false' AND
  (to_jsonb(NEW)-ARRAY['is_active','updated_at'])=(to_jsonb(OLD)-ARRAY['is_active','updated_at']) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Licença da empresa indisponível. Solicite regularização ao responsável pela plataforma.' USING ERRCODE='42501';
END; $$;
-- PostgreSQL checks an INSERT candidate before resolving ON CONFLICT. Using
-- a negative delta as the inserted balance prevented valid stock exits.
CREATE OR REPLACE FUNCTION adjust_inventory(p_org_id UUID,p_warehouse_id UUID,p_product_id UUID,p_variant_id UUID,p_delta NUMERIC,p_movement_type TEXT,p_reason TEXT,p_reference_type TEXT,p_reference_id UUID,p_user_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM assert_org_permission(p_org_id,'inventory.adjust');
 IF p_delta IS NULL OR p_delta::text IN ('NaN','Infinity','-Infinity') OR abs(p_delta)>100000000 OR p_delta=0 OR p_delta<>round(p_delta,4) THEN RAISE EXCEPTION 'Quantidade de movimentação inválida'; END IF;
 IF auth.role()<>'service_role' AND p_user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Autor inválido'; END IF;
 INSERT INTO inventory_balances(organization_id,warehouse_id,product_id,variant_id,quantity_on_hand,quantity_reserved)
 VALUES(p_org_id,p_warehouse_id,p_product_id,p_variant_id,0,0)
 ON CONFLICT(warehouse_id,product_id,coalesce(variant_id,'00000000-0000-0000-0000-000000000000')) DO NOTHING;
 UPDATE inventory_balances SET quantity_on_hand=quantity_on_hand+p_delta
 WHERE organization_id=p_org_id AND warehouse_id=p_warehouse_id AND product_id=p_product_id AND variant_id IS NOT DISTINCT FROM p_variant_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Saldo de estoque fora da empresa'; END IF;
 INSERT INTO inventory_movements(organization_id,warehouse_id,product_id,variant_id,movement_type,quantity_delta,reason,reference_type,reference_id,created_by)
 VALUES(p_org_id,p_warehouse_id,p_product_id,p_variant_id,p_movement_type,p_delta,p_reason,p_reference_type,p_reference_id,p_user_id);
END; $$;
CREATE TABLE stock_operation_requests (
 id UUID PRIMARY KEY,
 organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 actor_user_id UUID NOT NULL REFERENCES profiles(id),
 operation TEXT NOT NULL CHECK(operation IN ('entry','exit','count','transfer')),
 payload JSONB NOT NULL,
 result JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE stock_operation_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON stock_operation_requests FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON stock_operation_requests TO service_role;
CREATE FUNCTION mutate_stock_atomic(p_org_id UUID,p_user_id UUID,p_operation_id UUID,p_operation TEXT,p_payload JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE previous stock_operation_requests%ROWTYPE; product UUID; variant UUID; source UUID; destination UUID;
 amount NUMERIC; on_hand NUMERIC; reserved NUMERIC; delta NUMERIC; reason TEXT; kind TEXT; result JSONB; locations INTEGER;
BEGIN
 IF p_operation IS NULL OR p_operation NOT IN ('entry','exit','count','transfer') OR p_operation_id IS NULL OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' THEN RAISE EXCEPTION 'Operação de estoque inválida'; END IF;
 IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,CASE WHEN p_operation='transfer' THEN 'inventory.transfer' ELSE 'inventory.adjust' END) THEN
  RAISE EXCEPTION 'Permissão negada para movimentar estoque' USING ERRCODE='42501'; END IF;
 IF current_subscription_plan(p_org_id) IS NULL THEN RAISE EXCEPTION 'Licença da empresa indisponível'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||p_operation_id::text,0));
 SELECT * INTO previous FROM stock_operation_requests WHERE id=p_operation_id;
 IF FOUND THEN
  IF previous.organization_id IS DISTINCT FROM p_org_id OR previous.actor_user_id IS DISTINCT FROM p_user_id OR previous.operation IS DISTINCT FROM p_operation OR previous.payload IS DISTINCT FROM p_payload THEN
   RAISE EXCEPTION 'Solicitação já utilizada com outros dados'; END IF;
  RETURN previous.result;
 END IF;
 product:=(p_payload->>'product_id')::UUID; variant:=(p_payload->>'variant_id')::UUID;
 source:=coalesce(p_payload->>'warehouse_id',p_payload->>'source_warehouse_id')::UUID;
 destination:=CASE WHEN p_operation='transfer' THEN (p_payload->>'destination_warehouse_id')::UUID END;
 amount:=coalesce(p_payload->>'counted_quantity',p_payload->>'quantity')::NUMERIC;
 reason:=trim(p_payload->>'reason'); kind:=p_payload->>'movement_type';
 IF amount IS NULL OR amount::text IN ('NaN','Infinity','-Infinity') OR amount<0 OR amount>100000000 OR amount<>round(amount,4)
  OR (p_operation<>'count' AND amount=0) OR length(coalesce(reason,'')) NOT BETWEEN 1 AND 500
  OR source IS NULL OR (p_operation='transfer' AND (destination IS NULL OR destination=source)) THEN RAISE EXCEPTION 'Quantidade, depósito ou motivo inválido'; END IF;
 PERFORM id FROM products WHERE id=product AND organization_id=p_org_id AND track_inventory AND is_active AND archived_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Produto sem controle de estoque ou fora da empresa'; END IF;
 IF variant IS NOT NULL THEN
  PERFORM id FROM product_variants WHERE id=variant AND product_id=product AND organization_id=p_org_id AND is_active FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Variação fora do produto ou da empresa'; END IF;
 END IF;
 PERFORM id FROM warehouses WHERE organization_id=p_org_id AND is_active AND (id=source OR id=destination) ORDER BY id FOR SHARE;
 GET DIAGNOSTICS locations=ROW_COUNT;
 IF locations<>(CASE WHEN p_operation='transfer' THEN 2 ELSE 1 END) THEN RAISE EXCEPTION 'Depósito inativo ou fora da empresa'; END IF;
 IF p_operation='entry' AND (kind IS NULL OR kind NOT IN ('initial_balance','manual_in','adjustment_in')) THEN RAISE EXCEPTION 'Tipo de entrada inválido'; END IF;
 IF p_operation='exit' AND (kind IS NULL OR kind NOT IN ('manual_out','adjustment_out')) THEN RAISE EXCEPTION 'Tipo de saída inválido'; END IF;
 -- The same deterministic row order handles opposite transfers and missing
 -- balances. Count and relative adjustment use the locked current quantity.
 INSERT INTO inventory_balances(organization_id,warehouse_id,product_id,variant_id,quantity_on_hand,quantity_reserved)
 SELECT p_org_id,w.id,product,variant,0,0 FROM warehouses w WHERE w.organization_id=p_org_id AND (w.id=source OR w.id=destination) ORDER BY w.id
 ON CONFLICT(warehouse_id,product_id,coalesce(variant_id,'00000000-0000-0000-0000-000000000000')) DO NOTHING;
 PERFORM id FROM inventory_balances WHERE organization_id=p_org_id AND product_id=product AND variant_id IS NOT DISTINCT FROM variant
 AND (warehouse_id=source OR warehouse_id=destination) ORDER BY warehouse_id,id FOR UPDATE;
 SELECT quantity_on_hand,quantity_reserved INTO on_hand,reserved FROM inventory_balances WHERE organization_id=p_org_id AND warehouse_id=source AND product_id=product AND variant_id IS NOT DISTINCT FROM variant;
 IF p_operation IN ('exit','transfer') AND on_hand-reserved<amount THEN RAISE EXCEPTION 'Estoque disponível insuficiente'; END IF;
 IF p_operation='count' AND amount<reserved THEN RAISE EXCEPTION 'A contagem não pode ficar abaixo da quantidade reservada'; END IF;
 delta:=CASE p_operation WHEN 'entry' THEN amount WHEN 'count' THEN amount-on_hand ELSE -amount END;
 IF delta<>0 THEN
  PERFORM adjust_inventory(p_org_id,source,product,variant,delta,
   CASE p_operation WHEN 'transfer' THEN 'transfer_out' WHEN 'count' THEN CASE WHEN delta>0 THEN 'adjustment_in' ELSE 'adjustment_out' END ELSE kind END,
   reason,CASE WHEN p_operation='transfer' THEN 'transfer' ELSE 'stock_operation' END,p_operation_id,p_user_id);
 END IF;
 IF p_operation='transfer' THEN
  PERFORM adjust_inventory(p_org_id,destination,product,variant,amount,'transfer_in',reason,'transfer',p_operation_id,p_user_id);
 END IF;
 result:=jsonb_build_object('success',true,'delta',delta,'request_id',p_operation_id);
 INSERT INTO stock_operation_requests(id,organization_id,actor_user_id,operation,payload,result) VALUES(p_operation_id,p_org_id,p_user_id,p_operation,p_payload,result);
 PERFORM log_audit(p_org_id,p_user_id,'stock_'||p_operation,'inventory','product',product,jsonb_build_object('request_id',p_operation_id,'delta',delta,'reason',reason));
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION mutate_stock_atomic(UUID,UUID,UUID,TEXT,JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION mutate_stock_atomic(UUID,UUID,UUID,TEXT,JSONB) TO service_role;
COMMIT;
