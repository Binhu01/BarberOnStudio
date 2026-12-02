BEGIN;
REVOKE EXECUTE ON FUNCTION log_audit(UUID,UUID,TEXT,TEXT,TEXT,UUID,JSONB) FROM anon,authenticated;
GRANT EXECUTE ON FUNCTION log_audit(UUID,UUID,TEXT,TEXT,TEXT,UUID,JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION accept_invitation(TEXT,UUID) TO authenticated;
-- Operational writes use the same permission catalog as server actions.
DO $$ DECLARE item RECORD; policy RECORD; expr TEXT;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('sales_channels','channels.view','channels.manage'),('quotes','quotes.view','quotes.edit'),('quote_items','quotes.view','quotes.edit'),
 ('suppliers','purchases.view','purchases.manage'),('purchase_orders','purchases.view','purchases.manage'),('purchase_order_items','purchases.view','purchases.manage'),('goods_receipts','purchases.view','purchases.manage'),('goods_receipt_items','purchases.view','purchases.manage'),('purchase_payable_links','purchases.view','purchases.manage'),
 ('warehouses','warehouses.view','warehouses.manage'),('product_variants','products.view','products.edit'),
 ('tasks','tasks.view','tasks.manage'),('schedule_blocks','appointments.view','appointments.manage'),('barbershop_settings','appointments.view','settings.org'),
 ('loyalty_programs','loyalty.view','loyalty.manage'),('loyalty_cards','loyalty.view','loyalty.manage'),('reactivation_campaigns','loyalty.view','loyalty.manage'),('reactivation_recipients','loyalty.view','loyalty.manage'),('recurring_appointments','appointments.view','appointments.manage'),('client_subscriptions','client_subscriptions.view','client_subscriptions.manage')
 ) t(table_name,read_key,write_key) LOOP
  IF NOT EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name=item.table_name AND column_name='organization_id') THEN CONTINUE; END IF;
  FOR policy IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename=item.table_name LOOP EXECUTE format('DROP POLICY %I ON public.%I',policy.policyname,item.table_name); END LOOP;
  EXECUTE format('CREATE POLICY catalog_read ON public.%I FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),%L))',item.table_name,item.read_key);
  EXECUTE format('CREATE POLICY catalog_insert ON public.%I FOR INSERT TO authenticated WITH CHECK(has_permission(organization_id,auth.uid(),%L))',item.table_name,item.write_key);
  EXECUTE format('CREATE POLICY catalog_update ON public.%I FOR UPDATE TO authenticated USING(has_permission(organization_id,auth.uid(),%L)) WITH CHECK(has_permission(organization_id,auth.uid(),%L))',item.table_name,item.write_key,item.write_key);
  EXECUTE format('CREATE POLICY catalog_delete ON public.%I FOR DELETE TO authenticated USING(has_permission(organization_id,auth.uid(),%L))',item.table_name,item.write_key);
 END LOOP;
END; $$;
COMMIT;
