BEGIN;
CREATE FUNCTION get_inventory_report_snapshot(p_org_id UUID)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE zone TEXT; month_start TIMESTAMPTZ; result JSONB;
BEGIN
 PERFORM assert_org_permission(p_org_id,'reports.view'); PERFORM assert_subscription_feature(p_org_id,'reports.basic');
 SELECT default_timezone INTO zone FROM barbershop_settings WHERE organization_id=p_org_id;
 zone:=coalesce(zone,'America/Sao_Paulo');
 month_start:=date_trunc('month',now() AT TIME ZONE zone) AT TIME ZONE zone;
 WITH stock AS MATERIALIZED (
  SELECT p.id,p.name,p.minimum_stock,coalesce(sum(b.quantity_on_hand-b.quantity_reserved),0) AS available
  FROM products p LEFT JOIN inventory_balances b ON b.product_id=p.id AND b.organization_id=p.organization_id
  WHERE p.organization_id=p_org_id AND p.is_active AND p.archived_at IS NULL AND p.track_inventory
  GROUP BY p.id,p.name,p.minimum_stock
 ), alerts AS (
  SELECT * FROM stock WHERE available<=coalesce(minimum_stock,0) ORDER BY available,name,id LIMIT 5
 ) SELECT jsonb_build_object('kpis',jsonb_build_object(
  'totalProducts',(SELECT count(*) FROM products WHERE organization_id=p_org_id AND is_active AND archived_at IS NULL),
  'lowStockProducts',(SELECT count(*) FROM stock WHERE available>0 AND available<=coalesce(minimum_stock,0)),
  'outOfStockProducts',(SELECT count(*) FROM stock WHERE available<=0),
  'totalMovements',(SELECT count(*) FROM inventory_movements WHERE organization_id=p_org_id AND created_at>=month_start),
  'totalInventoryValue',(SELECT coalesce(sum(total_value),0) FROM v_inventory_valuation WHERE organization_id=p_org_id)),
  'alerts',coalesce((SELECT jsonb_agg(jsonb_build_object('productId',id,'productName',name,'quantityAvailable',available,'minimumStock',coalesce(minimum_stock,0)) ORDER BY available,name,id) FROM alerts),'[]'::jsonb)
 ) INTO result;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION get_inventory_report_snapshot(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION get_inventory_report_snapshot(UUID) TO service_role;
COMMIT;
