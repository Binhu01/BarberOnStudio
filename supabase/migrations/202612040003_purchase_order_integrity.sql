BEGIN;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.purchase_orders, public.purchase_order_items FROM PUBLIC, anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.purchase_orders, public.purchase_order_items TO service_role;

ALTER TABLE public.purchase_orders
  ADD COLUMN creation_request_id uuid,
  ADD COLUMN creation_request_hash text,
  ADD UNIQUE (organization_id, creation_request_id);

CREATE OR REPLACE FUNCTION public.create_purchase_order_atomic(
  p_org_id uuid, p_user_id uuid, p_request_id uuid, p_document jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  supplier_id uuid := (p_document->>'supplier_id')::uuid;
  warehouse_id uuid := (p_document->>'destination_warehouse_id')::uuid;
  freight numeric := round(coalesce((p_document->>'freight_amount')::numeric, 0), 2);
  extra_costs numeric := round(coalesce((p_document->>'additional_costs')::numeric, 0), 2);
  request_hash text := encode(sha256(convert_to(p_document::text, 'UTF8')), 'hex');
  existing public.purchase_orders%ROWTYPE;
  order_id uuid;
  order_number text;
  item record;
  product public.products%ROWTYPE;
  gross numeric;
  gross_total numeric := 0;
  applied_discounts numeric := 0;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR public.has_permission(p_org_id, p_user_id, 'purchases.manage') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permissão negada' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR jsonb_typeof(p_document->'items') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Ordem de compra inválida' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_document->'items') NOT BETWEEN 1 AND 200
    OR freight NOT BETWEEN 0 AND 1000000 OR extra_costs NOT BETWEEN 0 AND 1000000
    OR (p_document->>'issue_date') IS NULL THEN
    RAISE EXCEPTION 'Confira os itens, a data e os custos da ordem de compra' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || ':purchase:' || p_request_id::text, 0));
  SELECT * INTO existing FROM public.purchase_orders
  WHERE organization_id = p_org_id AND creation_request_id = p_request_id;
  IF FOUND THEN
    IF existing.created_by IS DISTINCT FROM p_user_id OR existing.creation_request_hash IS DISTINCT FROM request_hash THEN
      RAISE EXCEPTION 'Solicitação já usada em outra ordem de compra' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object('id', existing.id, 'purchase_number', existing.purchase_number);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.suppliers AS s WHERE s.id = supplier_id AND s.organization_id = p_org_id)
    OR (warehouse_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.warehouses AS w WHERE w.id = warehouse_id AND w.organization_id = p_org_id
    )) THEN
    RAISE EXCEPTION 'Fornecedor ou depósito inválido' USING ERRCODE = '22023';
  END IF;

  order_number := public.next_purchase_number(p_org_id);
  INSERT INTO public.purchase_orders (organization_id, purchase_number, supplier_id, issue_date,
    expected_delivery_date, destination_warehouse_id, freight_amount, additional_costs, notes,
    commercial_terms, created_by, status, creation_request_id, creation_request_hash)
  VALUES (p_org_id, order_number, supplier_id, (p_document->>'issue_date')::date,
    (p_document->>'expected_delivery_date')::date, warehouse_id, freight, extra_costs,
    p_document->>'notes', p_document->>'commercial_terms', p_user_id, 'draft', p_request_id, request_hash)
  RETURNING id INTO order_id;

  FOR item IN SELECT * FROM jsonb_to_recordset(p_document->'items')
      AS line(product_id uuid, variant_id uuid, quantity numeric, unit_price numeric, discount numeric, notes text)
  LOOP
    SELECT * INTO product FROM public.products AS p WHERE p.id = item.product_id AND p.organization_id = p_org_id;
    IF NOT FOUND OR (item.variant_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.product_variants AS v WHERE v.id = item.variant_id
        AND v.product_id = product.id AND v.organization_id = p_org_id
    )) THEN
      RAISE EXCEPTION 'Produto ou variante inválida' USING ERRCODE = '22023';
    END IF;
    IF item.quantity IS NULL OR item.quantity NOT BETWEEN 0.0001 AND 100000
      OR item.quantity <> round(item.quantity, 4) OR item.unit_price IS NULL
      OR item.unit_price NOT BETWEEN 0 AND 1000000 OR coalesce(item.discount, 0) NOT BETWEEN 0 AND 1000000 THEN
      RAISE EXCEPTION 'Quantidade, preço ou desconto inválido' USING ERRCODE = '22023';
    END IF;

    gross := round(item.quantity * round(item.unit_price, 2), 2);
    item.discount := round(coalesce(item.discount, 0), 2);
    IF item.discount > gross THEN
      RAISE EXCEPTION 'O desconto não pode exceder o valor do item' USING ERRCODE = '22023';
    END IF;
    gross_total := gross_total + gross;
    applied_discounts := applied_discounts + item.discount;

    INSERT INTO public.purchase_order_items (organization_id, purchase_order_id, product_id, variant_id,
      product_name_snapshot, sku_snapshot, unit_snapshot, quantity_ordered, unit_price, discount, line_total, notes)
    VALUES (p_org_id, order_id, product.id, item.variant_id, product.name, product.sku, coalesce(product.unit, 'un'),
      item.quantity, round(item.unit_price, 2), item.discount, gross - item.discount, item.notes);
  END LOOP;

  UPDATE public.purchase_orders SET subtotal = gross_total,
    discount_total = applied_discounts,
    total_amount = gross_total - applied_discounts + freight + extra_costs
  WHERE id = order_id;

  PERFORM public.log_audit(p_org_id, p_user_id, 'purchase_order_created', 'purchases', 'purchase_order', order_id, NULL);
  RETURN jsonb_build_object('id', order_id, 'purchase_number', order_number);
END;
$$;

REVOKE ALL ON FUNCTION public.create_purchase_order_atomic(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_purchase_order_atomic(uuid, uuid, uuid, jsonb) TO service_role;

COMMIT;
