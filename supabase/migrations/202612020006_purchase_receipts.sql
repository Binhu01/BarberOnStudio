BEGIN;
ALTER TABLE goods_receipts ADD COLUMN request_id UUID;
ALTER TABLE goods_receipts ADD COLUMN request_fingerprint TEXT;
CREATE UNIQUE INDEX goods_receipts_request_unique ON goods_receipts(organization_id,request_id) WHERE request_id IS NOT NULL;

CREATE FUNCTION create_purchase_receipt_atomic(
  p_org_id UUID,p_user_id UUID,p_request_id UUID,p_order_id UUID,p_warehouse_id UUID,
  p_received_at TIMESTAMPTZ,p_items JSONB,p_notes TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord purchase_orders%ROWTYPE; existing goods_receipts%ROWTYPE; item purchase_order_items%ROWTYPE;
  line JSONB; received NUMERIC; accepted NUMERIC; rejected NUMERIC; seen UUID[]:='{}'; item_id UUID;
  receipt_id UUID; receipt_number TEXT; discrepancies BOOLEAN:=false;
  fingerprint TEXT:=md5(jsonb_build_object('order',p_order_id,'warehouse',p_warehouse_id,'date',p_received_at,'items',p_items,'notes',p_notes)::text);
BEGIN
  IF auth.role()<>'service_role' OR p_user_id IS NULL OR NOT has_permission(p_org_id,p_user_id,'purchases.manage') THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
  IF p_request_id IS NULL OR p_received_at IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 OR length(coalesce(p_notes,''))>2000 THEN RAISE EXCEPTION 'Recebimento inválido'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||':receipt:'||p_request_id::text,0));
  SELECT * INTO existing FROM goods_receipts WHERE organization_id=p_org_id AND request_id=p_request_id;
  IF FOUND THEN
    IF existing.request_fingerprint IS DISTINCT FROM fingerprint OR existing.received_by<>p_user_id THEN RAISE EXCEPTION 'Identificador de recebimento já utilizado com outros dados'; END IF;
    RETURN jsonb_build_object('id',existing.id,'receipt_number',existing.receipt_number);
  END IF;
  SELECT * INTO ord FROM purchase_orders WHERE id=p_order_id AND organization_id=p_org_id FOR UPDATE;
  IF NOT FOUND OR ord.status NOT IN ('approved','sent','partially_received') THEN RAISE EXCEPTION 'Ordem não permite recebimento'; END IF;
  IF NOT EXISTS(SELECT 1 FROM warehouses WHERE id=p_warehouse_id AND organization_id=p_org_id AND is_active) THEN RAISE EXCEPTION 'Depósito inválido'; END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    item_id:=(line->>'purchase_order_item_id')::uuid;
    IF item_id IS NULL OR item_id=ANY(seen) THEN RAISE EXCEPTION 'Item repetido ou inválido'; END IF;
    seen:=array_append(seen,item_id);
    SELECT * INTO item FROM purchase_order_items WHERE id=item_id AND purchase_order_id=ord.id AND organization_id=p_org_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item não pertence à ordem'; END IF;
    received:=(line->>'quantity_received')::numeric;
    accepted:=(line->>'quantity_accepted')::numeric;
    rejected:=(line->>'quantity_rejected')::numeric;
    IF received IS NULL OR accepted IS NULL OR rejected IS NULL OR received<=0
      OR accepted<0 OR rejected<0 OR received<>accepted+rejected
      OR received>item.quantity_ordered-item.quantity_received-item.quantity_cancelled
      OR received<>round(received,4) OR accepted<>round(accepted,4) OR rejected<>round(rejected,4)
      OR length(coalesce(line->>'rejection_reason',''))>500 THEN RAISE EXCEPTION 'Quantidades de recebimento inválidas'; END IF;
    IF rejected>0 THEN
      IF length(trim(coalesce(line->>'rejection_reason','')))=0 THEN RAISE EXCEPTION 'Informe o motivo da rejeição'; END IF;
      discrepancies:=true;
    END IF;
  END LOOP;
  receipt_number:=next_receipt_number(p_org_id);
  INSERT INTO goods_receipts(organization_id,purchase_order_id,warehouse_id,receipt_number,received_at,status,notes,received_by,request_id,request_fingerprint)
    VALUES(p_org_id,ord.id,p_warehouse_id,receipt_number,p_received_at,CASE WHEN discrepancies THEN 'with_discrepancies' ELSE 'confirmed' END,p_notes,p_user_id,p_request_id,fingerprint) RETURNING id INTO receipt_id;
  FOR line IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    SELECT * INTO item FROM purchase_order_items WHERE id=(line->>'purchase_order_item_id')::uuid AND purchase_order_id=ord.id AND organization_id=p_org_id;
    INSERT INTO goods_receipt_items(organization_id,goods_receipt_id,purchase_order_item_id,product_id,variant_id,quantity_received,quantity_accepted,quantity_rejected,rejection_reason)
      VALUES(p_org_id,receipt_id,item.id,item.product_id,item.variant_id,(line->>'quantity_received')::numeric,(line->>'quantity_accepted')::numeric,(line->>'quantity_rejected')::numeric,nullif(trim(line->>'rejection_reason'),''));
  END LOOP;
  PERFORM confirm_goods_receipt(p_org_id,receipt_id,p_user_id);
  PERFORM log_audit(p_org_id,p_user_id,'goods_receipt_confirmed','purchases','goods_receipt',receipt_id);
  RETURN jsonb_build_object('id',receipt_id,'receipt_number',receipt_number);
END; $$;

CREATE FUNCTION cancel_comanda_atomic(p_org_id UUID,p_user_id UUID,p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord orders%ROWTYPE;
BEGIN
  IF auth.role()<>'service_role' OR p_user_id IS NULL OR NOT has_permission(p_org_id,p_user_id,'orders.delete') THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
  SELECT * INTO ord FROM orders WHERE id=p_order_id AND organization_id=p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Comanda não encontrada'; END IF;
  IF ord.status='cancelled' THEN RETURN; END IF;
  IF ord.status NOT IN ('open','in_progress') THEN RAISE EXCEPTION 'Somente comandas abertas podem ser canceladas'; END IF;
  PERFORM release_stock_for_order(ord.id);
  UPDATE orders SET status='cancelled',cancelled_at=now() WHERE id=ord.id;
  PERFORM log_audit(p_org_id,p_user_id,'comanda_cancelled','comandas','order',ord.id);
END; $$;
REVOKE ALL ON FUNCTION create_purchase_receipt_atomic(UUID,UUID,UUID,UUID,UUID,TIMESTAMPTZ,JSONB,TEXT),cancel_comanda_atomic(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION create_purchase_receipt_atomic(UUID,UUID,UUID,UUID,UUID,TIMESTAMPTZ,JSONB,TEXT),cancel_comanda_atomic(UUID,UUID,UUID) TO service_role;
COMMIT;
