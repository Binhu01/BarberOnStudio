BEGIN;

-- Do not rewrite historical sales. NOT VALID checks still protect every new write.
DO $$ DECLARE tbl TEXT; BEGIN
  FOREACH tbl IN ARRAY ARRAY['orders','quotes'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT sales_amounts_valid CHECK (
      subtotal BETWEEN 0 AND 1000000 AND discount BETWEEN 0 AND subtotal
      AND tax BETWEEN 0 AND 1000000 AND total BETWEEN 0 AND 1000000
      AND total=round(subtotal-discount+tax,2)) NOT VALID',tbl);
  END LOOP;
  FOREACH tbl IN ARRAY ARRAY['order_items','quote_items'] LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT sales_line_valid CHECK (
      quantity>0 AND quantity<=1000 AND unit_price BETWEEN 0 AND 1000000
      AND discount BETWEEN 0 AND round(quantity*unit_price,2)
      AND round(quantity*unit_price,2)<=1000000
      AND total=round(quantity*unit_price,2)-discount) NOT VALID',tbl);
  END LOOP;
END; $$;

-- Trusted actions supply the verified actor. Catalog price exceptions and
-- discounts require products.change_price; unlinked services remain negotiable.
CREATE FUNCTION normalize_sales_line(p_org_id UUID,p_user_id UUID,p_item JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE qty NUMERIC; price NUMERIC; disc NUMERIC; gross NUMERIC;
  product products%ROWTYPE; variant product_variants%ROWTYPE;
  v_product_id UUID:=nullif(p_item->>'product_id','')::uuid;
  v_variant_id UUID:=nullif(p_item->>'variant_id','')::uuid;
  catalog_price NUMERIC; result JSONB;
BEGIN
  qty:=(p_item->>'quantity')::numeric;
  price:=(p_item->>'unit_price')::numeric;
  disc:=coalesce((p_item->>'discount')::numeric,0);
  IF qty IS NULL OR qty<=0 OR qty>1000 OR qty<>round(qty,4)
     OR price IS NULL OR price NOT BETWEEN 0 AND 1000000 OR price<>round(price,2)
     OR disc NOT BETWEEN 0 AND 1000000 OR disc<>round(disc,2)
     OR length(trim(coalesce(p_item->>'description',''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Quantidade, descrição ou valor inválido';
  END IF;
  gross:=round(qty*price,2);
  IF gross>1000000 OR disc>gross THEN RAISE EXCEPTION 'Desconto ou valor do item inválido'; END IF;
  IF v_variant_id IS NOT NULL AND v_product_id IS NULL THEN RAISE EXCEPTION 'Variante exige produto'; END IF;
  result:=p_item||jsonb_build_object('quantity',qty,'unit_price',price,'discount',disc,'total',gross-disc);
  IF v_product_id IS NOT NULL THEN
    SELECT * INTO product FROM products WHERE id=v_product_id AND organization_id=p_org_id AND is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Produto inválido'; END IF;
    catalog_price:=product.sale_price;
    IF v_variant_id IS NOT NULL THEN
      SELECT * INTO variant FROM product_variants WHERE id=v_variant_id AND product_id=product.id AND organization_id=p_org_id AND is_active;
      IF NOT FOUND THEN RAISE EXCEPTION 'Variante inválida'; END IF;
      catalog_price:=coalesce(variant.sale_price_override,catalog_price);
    END IF;
    IF (price<>catalog_price OR disc>0) AND
       (p_user_id IS NULL OR NOT has_permission(p_org_id,p_user_id,'products.change_price')) THEN
      RAISE EXCEPTION 'Permissão negada: products.change_price';
    END IF;
    result:=result||jsonb_build_object('product_name_snapshot',product.name,
      'product_sku_snapshot',product.sku,'product_unit_snapshot',product.unit,
      'cost_price_snapshot',coalesce(variant.cost_price_override,product.cost_price));
  END IF;
  RETURN result;
END; $$;

CREATE FUNCTION enforce_sales_line() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE actor UUID; parent UUID; count_items INT; normalized JSONB;
BEGIN
  actor:=CASE WHEN auth.role()='service_role' THEN nullif(current_setting('barber.sales_actor',true),'')::uuid ELSE auth.uid() END;
  IF TG_TABLE_NAME='order_items' THEN
    parent:=NEW.order_id;
    PERFORM 1 FROM orders WHERE id=parent AND organization_id=NEW.organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Documento inválido'; END IF;
    IF TG_OP='INSERT' THEN SELECT count(*) INTO count_items FROM order_items WHERE order_id=parent; END IF;
  ELSE
    parent:=NEW.quote_id;
    PERFORM 1 FROM quotes WHERE id=parent AND organization_id=NEW.organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Documento inválido'; END IF;
    IF TG_OP='INSERT' THEN SELECT count(*) INTO count_items FROM quote_items WHERE quote_id=parent; END IF;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Documento inválido'; END IF;
  IF count_items>=100 THEN RAISE EXCEPTION 'Limite de 100 itens atingido'; END IF;
  -- Keep historical catalog snapshots on unrelated updates. Recheck whenever
  -- the commercial values or linkage change, including direct Data API writes.
  IF TG_OP='INSERT' OR (NEW.quantity,NEW.unit_price,NEW.discount,NEW.product_id,NEW.variant_id)
      IS DISTINCT FROM (OLD.quantity,OLD.unit_price,OLD.discount,OLD.product_id,OLD.variant_id) THEN
    normalized:=normalize_sales_line(NEW.organization_id,actor,to_jsonb(NEW));
    NEW:=jsonb_populate_record(NEW,normalized);
  ELSE
    NEW.total:=round(NEW.quantity*NEW.unit_price,2)-NEW.discount;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER enforce_sales_line BEFORE INSERT OR UPDATE ON order_items FOR EACH ROW EXECUTE FUNCTION enforce_sales_line();
CREATE TRIGGER enforce_sales_line BEFORE INSERT OR UPDATE ON quote_items FOR EACH ROW EXECUTE FUNCTION enforce_sales_line();

-- Header, snapshots and all lines are committed together. No orphaned draft or
-- partially replaced line collection is visible if any validation fails.
CREATE FUNCTION save_sales_document(p_org_id UUID,p_user_id UUID,p_kind TEXT,p_document_id UUID,p_document JSONB)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE document_id UUID:=p_document_id; line JSONB; lines JSONB:='[]';
  v_subtotal NUMERIC:=0; v_discount NUMERIC:=0; v_status TEXT; required_permission TEXT;
BEGIN
  IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
  IF p_kind NOT IN ('order','quote') OR p_kind IS NULL THEN RAISE EXCEPTION 'Tipo inválido'; END IF;
  required_permission:=CASE p_kind WHEN 'order' THEN 'orders.' ELSE 'quotes.' END||CASE WHEN p_document_id IS NULL THEN 'create' ELSE 'edit' END;
  IF p_user_id IS NULL OR NOT has_permission(p_org_id,p_user_id,required_permission) THEN RAISE EXCEPTION 'Permissão negada: %',required_permission; END IF;
  PERFORM set_config('barber.sales_actor',p_user_id::text,true);
  IF jsonb_typeof(p_document->'items') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_document->'items') NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'Informe entre 1 e 100 itens'; END IF;
  IF NOT EXISTS(SELECT 1 FROM customers WHERE id=(p_document->>'customer_id')::uuid AND organization_id=p_org_id) THEN RAISE EXCEPTION 'Cliente inválido'; END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(p_document->'items') LOOP
    line:=normalize_sales_line(p_org_id,p_user_id,line);
    v_subtotal:=v_subtotal+round((line->>'quantity')::numeric*(line->>'unit_price')::numeric,2);
    v_discount:=v_discount+(line->>'discount')::numeric;
    lines:=lines||jsonb_build_array(line);
  END LOOP;
  IF v_subtotal>1000000 THEN RAISE EXCEPTION 'O valor da venda excede o limite permitido'; END IF;
  IF p_kind='order' THEN
    IF document_id IS NULL THEN
      INSERT INTO orders(organization_id,customer_id,channel_id,lead_id,document_number,status,subtotal,discount,tax,total,notes,created_by)
      VALUES(p_org_id,(p_document->>'customer_id')::uuid,nullif(p_document->>'channel_id','')::uuid,nullif(p_document->>'lead_id','')::uuid,next_document_number(p_org_id,'order'),'draft',v_subtotal,v_discount,0,v_subtotal-v_discount,p_document->>'notes',p_user_id) RETURNING id INTO document_id;
      INSERT INTO order_status_history(organization_id,order_id,to_status,changed_by) VALUES(p_org_id,document_id,'draft',p_user_id);
    ELSE
      SELECT o.status INTO v_status FROM orders o WHERE id=document_id AND organization_id=p_org_id FOR UPDATE;
      IF NOT FOUND OR v_status<>'draft' THEN RAISE EXCEPTION 'Apenas pedidos em rascunho podem ser editados'; END IF;
      UPDATE orders SET customer_id=(p_document->>'customer_id')::uuid,channel_id=nullif(p_document->>'channel_id','')::uuid,lead_id=nullif(p_document->>'lead_id','')::uuid,notes=p_document->>'notes',subtotal=v_subtotal,discount=v_discount,tax=0,total=v_subtotal-v_discount WHERE id=document_id;
      DELETE FROM order_items WHERE order_id=document_id;
    END IF;
    FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
      INSERT INTO order_items(organization_id,order_id,description,quantity,unit_price,discount,total,product_id,variant_id,product_name_snapshot,product_sku_snapshot,product_unit_snapshot,cost_price_snapshot)
      VALUES(p_org_id,document_id,line->>'description',(line->>'quantity')::numeric,(line->>'unit_price')::numeric,(line->>'discount')::numeric,(line->>'total')::numeric,nullif(line->>'product_id','')::uuid,nullif(line->>'variant_id','')::uuid,line->>'product_name_snapshot',line->>'product_sku_snapshot',line->>'product_unit_snapshot',(line->>'cost_price_snapshot')::numeric);
    END LOOP;
  ELSE
    IF document_id IS NULL THEN
      INSERT INTO quotes(organization_id,customer_id,channel_id,lead_id,document_number,status,subtotal,discount,tax,total,notes,valid_until,created_by)
      VALUES(p_org_id,(p_document->>'customer_id')::uuid,nullif(p_document->>'channel_id','')::uuid,nullif(p_document->>'lead_id','')::uuid,next_document_number(p_org_id,'quote'),'draft',v_subtotal,v_discount,0,v_subtotal-v_discount,p_document->>'notes',(p_document->>'valid_until')::timestamptz,p_user_id) RETURNING id INTO document_id;
    ELSE
      SELECT q.status INTO v_status FROM quotes q WHERE id=document_id AND organization_id=p_org_id FOR UPDATE;
      IF NOT FOUND OR v_status='converted' THEN RAISE EXCEPTION 'Orçamento não permite edição'; END IF;
      UPDATE quotes SET customer_id=(p_document->>'customer_id')::uuid,channel_id=nullif(p_document->>'channel_id','')::uuid,lead_id=nullif(p_document->>'lead_id','')::uuid,notes=p_document->>'notes',valid_until=(p_document->>'valid_until')::timestamptz,subtotal=v_subtotal,discount=v_discount,tax=0,total=v_subtotal-v_discount WHERE id=document_id;
      DELETE FROM quote_items WHERE quote_id=document_id;
    END IF;
    FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
      INSERT INTO quote_items(organization_id,quote_id,description,quantity,unit_price,discount,total,product_id,variant_id,product_name_snapshot,product_sku_snapshot,product_unit_snapshot)
      VALUES(p_org_id,document_id,line->>'description',(line->>'quantity')::numeric,(line->>'unit_price')::numeric,(line->>'discount')::numeric,(line->>'total')::numeric,nullif(line->>'product_id','')::uuid,nullif(line->>'variant_id','')::uuid,line->>'product_name_snapshot',line->>'product_sku_snapshot',line->>'product_unit_snapshot');
    END LOOP;
  END IF;
  RETURN document_id;
END; $$;

CREATE FUNCTION convert_quote_to_order_atomic(p_org_id UUID,p_user_id UUID,p_quote_id UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE quote quotes%ROWTYPE; document JSONB; order_id UUID;
BEGIN
  IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'quotes.edit') THEN RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501'; END IF;
  SELECT * INTO quote FROM quotes WHERE id=p_quote_id AND organization_id=p_org_id FOR UPDATE;
  IF NOT FOUND OR quote.status IN ('converted','rejected','expired') THEN RAISE EXCEPTION 'Orçamento não permite conversão'; END IF;
  SELECT to_jsonb(quote)||jsonb_build_object('items',coalesce(jsonb_agg(to_jsonb(qi)),'[]'::jsonb)) INTO document FROM quote_items qi WHERE qi.quote_id=quote.id;
  order_id:=save_sales_document(p_org_id,p_user_id,'order',NULL,document);
  UPDATE quotes SET status='converted',converted_order_id=order_id,converted_at=now() WHERE id=quote.id;
  RETURN order_id;
END; $$;

-- Comandas use the same inventory ledger as sales. The old wrappers referenced
-- products.stock_quantity, which is not a column in the inventory schema.
CREATE OR REPLACE FUNCTION reserve_stock_for_order_item(p_order_item_id UUID,p_product_id UUID,p_quantity INT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE item order_items%ROWTYPE; ord orders%ROWTYPE;
BEGIN
  SELECT * INTO item FROM order_items WHERE id=p_order_item_id;
  IF NOT FOUND OR item.product_id IS DISTINCT FROM p_product_id OR p_quantity IS NULL
    OR p_quantity NOT BETWEEN 1 AND 1000 OR item.quantity<>p_quantity THEN RAISE EXCEPTION 'Reserva inválida'; END IF;
  PERFORM assert_org_permission(item.organization_id,'orders.edit');
  SELECT * INTO ord FROM orders WHERE id=item.order_id AND organization_id=item.organization_id FOR UPDATE;
  IF NOT FOUND OR ord.status NOT IN ('open','in_progress','draft','confirmed') THEN RAISE EXCEPTION 'Pedido não permite reserva'; END IF;
  IF NOT EXISTS(SELECT 1 FROM products WHERE id=p_product_id AND organization_id=ord.organization_id AND track_inventory) THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM stock_reservations WHERE order_item_id=item.id AND status='active' AND quantity=p_quantity) THEN RETURN; END IF;
  IF EXISTS(SELECT 1 FROM stock_reservations WHERE order_item_id=item.id AND status='active') THEN RAISE EXCEPTION 'Reserva existente com quantidade diferente'; END IF;
  PERFORM reserve_stock(ord.organization_id,ord.id,jsonb_build_array(jsonb_build_object('order_item_id',item.id,'product_id',item.product_id,'variant_id',item.variant_id,'quantity',p_quantity)));
  UPDATE orders SET stock_reserved=true WHERE id=ord.id;
END; $$;

CREATE OR REPLACE FUNCTION release_stock_for_order(p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord orders%ROWTYPE; reservation stock_reservations%ROWTYPE;
BEGIN
  SELECT * INTO ord FROM orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado'; END IF;
  PERFORM assert_org_permission(ord.organization_id,'orders.delete');
  -- One balance update per reservation also handles two items of the same product.
  FOR reservation IN SELECT * FROM stock_reservations WHERE order_id=ord.id AND status='active' ORDER BY warehouse_id,product_id,id FOR UPDATE LOOP
    UPDATE inventory_balances SET quantity_reserved=quantity_reserved-reservation.quantity
      WHERE organization_id=ord.organization_id AND warehouse_id=reservation.warehouse_id AND product_id=reservation.product_id AND variant_id IS NOT DISTINCT FROM reservation.variant_id;
    UPDATE stock_reservations SET status='released',released_at=now() WHERE id=reservation.id;
  END LOOP;
  UPDATE order_item_stock_reservations SET status='released',updated_at=now() WHERE order_id=ord.id AND status='reserved';
  UPDATE orders SET stock_reserved=false WHERE id=ord.id;
END; $$;

CREATE OR REPLACE FUNCTION consume_stock_for_order(p_order_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord orders%ROWTYPE; items JSONB;
BEGIN
  SELECT * INTO ord FROM orders WHERE id=p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado'; END IF;
  PERFORM assert_org_permission(ord.organization_id,'orders.edit');
  IF ord.status<>'completed' THEN RAISE EXCEPTION 'Pedido não está finalizado'; END IF;
  IF EXISTS(SELECT 1 FROM stock_reservations WHERE order_id=ord.id AND status='consumed') THEN RETURN; END IF;
  -- Reconcile any explicit reservations with the final line quantities. New
  -- comandas may reach finalization without a separate reserve call from the UI.
  PERFORM release_stock_for_order(ord.id);
  SELECT jsonb_agg(jsonb_build_object('order_item_id',oi.id,'product_id',oi.product_id,'variant_id',oi.variant_id,'quantity',oi.quantity) ORDER BY oi.product_id,oi.variant_id,oi.id)
    INTO items FROM order_items oi JOIN products p ON p.id=oi.product_id AND p.organization_id=oi.organization_id
    WHERE oi.order_id=ord.id AND p.track_inventory;
  IF items IS NOT NULL THEN
    PERFORM reserve_stock(ord.organization_id,ord.id,items);
    PERFORM consume_reservations(ord.organization_id,ord.id);
  END IF;
  UPDATE order_item_stock_reservations SET status='consumed',updated_at=now() WHERE order_id=ord.id AND status='reserved';
  UPDATE orders SET stock_reserved=false WHERE id=ord.id;
END; $$;

-- Existing comanda RPCs remain transactional; their line trigger applies the
-- same catalog permission and bounded values using the verified actor.
DO $$ DECLARE definition TEXT; BEGIN
  SELECT pg_get_functiondef('mutate_comanda_item(uuid,uuid,text,uuid,uuid,jsonb)'::regprocedure) INTO definition;
  definition:=regexp_replace(definition,'\mBEGIN\M','BEGIN PERFORM set_config(''barber.sales_actor'',p_user_id::text,true);');
  EXECUTE definition;
  SELECT pg_get_functiondef('complete_comanda(uuid,uuid,uuid,numeric,jsonb,text)'::regprocedure) INTO definition;
  definition:=replace(definition,'due:=round(ord.subtotal-p_discount+ord.tax,2);',
    'IF p_discount>0 AND EXISTS(SELECT 1 FROM order_items WHERE order_id=ord.id AND product_id IS NOT NULL) AND NOT has_permission(p_org_id,p_user_id,''products.change_price'') THEN RAISE EXCEPTION ''Permissão negada: products.change_price''; END IF; due:=round(ord.subtotal-p_discount+ord.tax,2);');
  definition:=replace(definition,
    'IF jsonb_typeof(p_payments)<>''array'' OR jsonb_array_length(p_payments)<1 THEN RAISE EXCEPTION ''Pagamento obrigatório''; END IF;',
    'IF jsonb_typeof(p_payments) IS DISTINCT FROM ''array'' OR (due>0 AND jsonb_array_length(p_payments)<1) OR (due=0 AND jsonb_array_length(p_payments)<>0) THEN RAISE EXCEPTION ''Pagamentos não correspondem ao total da comanda''; END IF;');
  IF position('due=0 AND jsonb_array_length' IN definition)=0 THEN RAISE EXCEPTION 'Validação de pagamento inesperada'; END IF;
  EXECUTE definition;
  SELECT pg_get_functiondef('calculate_order_commissions(uuid)'::regprocedure) INTO definition;
  definition:=replace(definition,'FOR v_item IN','IF v_order.total<=0 THEN RETURN; END IF; FOR v_item IN');
  IF position('IF v_order.total<=0' IN definition)=0 THEN RAISE EXCEPTION 'Cálculo de comissão inesperado'; END IF;
  EXECUTE definition;
END; $$;

REVOKE ALL ON FUNCTION normalize_sales_line(UUID,UUID,JSONB),enforce_sales_line(),save_sales_document(UUID,UUID,TEXT,UUID,JSONB),convert_quote_to_order_atomic(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION normalize_sales_line(UUID,UUID,JSONB),save_sales_document(UUID,UUID,TEXT,UUID,JSONB),convert_quote_to_order_atomic(UUID,UUID,UUID) TO service_role;
REVOKE ALL ON FUNCTION reserve_stock_for_order_item(UUID,UUID,INT),release_stock_for_order(UUID),consume_stock_for_order(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION reserve_stock_for_order_item(UUID,UUID,INT),release_stock_for_order(UUID),consume_stock_for_order(UUID) TO service_role;
-- Session-verified actions/RPCs are the write boundary. Browser writes could
-- otherwise bypass server price calculations by changing header totals alone.
REVOKE INSERT,UPDATE,DELETE ON orders,order_items,quotes,quote_items,order_status_history FROM anon,authenticated;
COMMIT;
