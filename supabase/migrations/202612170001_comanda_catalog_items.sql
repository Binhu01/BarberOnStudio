BEGIN;

CREATE OR REPLACE FUNCTION public.add_comanda_catalog_items(
  p_org_id uuid, p_user_id uuid, p_order_id uuid, p_items jsonb
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  line jsonb;
  catalog_id uuid;
  item_type text;
  item_name text;
  item_price numeric;
  item_quantity numeric;
  linked_product uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR public.has_permission(p_org_id, p_user_id, 'orders.edit') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permissão negada para editar a comanda' USING ERRCODE = '42501';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Selecione itens do catálogo';
  END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Selecione entre 1 e 100 itens';
  END IF;

  FOR line IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    catalog_id := (line->>'id')::uuid;
    item_type := line->>'type';
    item_quantity := (line->>'quantity')::numeric;
    linked_product := NULL;
    IF item_quantity IS NULL OR item_quantity NOT BETWEEN 1 AND 1000 OR item_quantity <> trunc(item_quantity) THEN
      RAISE EXCEPTION 'Quantidade inválida';
    END IF;

    CASE item_type
      WHEN 'service' THEN
        SELECT name, price INTO item_name, item_price
        FROM public.barber_services
        WHERE id = catalog_id AND organization_id = p_org_id AND is_active
          AND name !~* '^[[:space:]]*club on (prata|ouro)([[:space:]]+(r\$[[:space:]]*)?[0-9]+,[0-9]{2})?[[:space:]]*$'
        FOR SHARE;
      WHEN 'product' THEN
        SELECT name, sale_price INTO item_name, item_price
        FROM public.products
        WHERE id = catalog_id AND organization_id = p_org_id AND is_active AND product_type = 'physical'
        FOR SHARE;
        linked_product := catalog_id;
      ELSE
        RAISE EXCEPTION 'Tipo de item inválido';
    END CASE;
    IF item_name IS NULL OR item_price IS NULL THEN
      RAISE EXCEPTION 'Um dos itens selecionados não está mais disponível. Atualize a comanda.';
    END IF;

    -- The existing sales-line trigger checks the actor's permission and money
    -- limits before accepting a product price different from the catalog.
    IF item_type = 'product' THEN
      item_price := coalesce((line->>'unit_price')::numeric, item_price);
    END IF;

    PERFORM public.mutate_comanda_item(
      p_org_id, p_user_id, 'insert', p_order_id, NULL,
      jsonb_build_object('product_id', linked_product, 'description', item_name,
                         'unit_price', item_price, 'quantity', item_quantity)
    );
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.add_comanda_catalog_items(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.add_comanda_catalog_items(uuid, uuid, uuid, jsonb) TO service_role;

COMMIT;
