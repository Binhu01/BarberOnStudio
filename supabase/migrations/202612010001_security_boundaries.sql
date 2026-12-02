-- Local remediation. Review deployment/history reconciliation before applying to a live database.
BEGIN;

CREATE OR REPLACE FUNCTION assert_org_permission(p_org UUID,p_permission TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF auth.role()='service_role' THEN RETURN; END IF;
  IF auth.uid() IS NULL OR NOT is_member_of(p_org) OR NOT has_permission(p_org,auth.uid(),p_permission) THEN
    RAISE EXCEPTION 'Acesso negado' USING ERRCODE='42501';
  END IF;
END; $$;
INSERT INTO permissions(permission_key,module,action,description) VALUES
('accounts.manage','accounts','manage','accounts.manage'),
('accounts.view','accounts','view','accounts.view'),
('ai.manage','ai','manage','ai.manage'),
('ai.view','ai','view','ai.view'),
('appointments.manage','appointments','manage','appointments.manage'),
('appointments.view','appointments','view','appointments.view'),
('audit.view','audit','view','audit.view'),
('automations.manage','automations','manage','automations.manage'),
('automations.view','automations','view','automations.view'),
('cash.manage','cash','manage','cash.manage'),
('cash.view','cash','view','cash.view'),
('cashflow.view','cashflow','view','cashflow.view'),
('categories.manage','categories','manage','categories.manage'),
('categories.view','categories','view','categories.view'),
('client_subscriptions.manage','client_subscriptions','manage','client_subscriptions.manage'),
('client_subscriptions.view','client_subscriptions','view','client_subscriptions.view'),
('customers.create','customers','create','customers.create'),
('customers.delete','customers','delete','customers.delete'),
('customers.edit','customers','edit','customers.edit'),
('customers.view','customers','view','customers.view'),
('departments.manage','departments','manage','departments.manage'),
('integrations.manage','integrations','manage','integrations.manage'),
('integrations.view','integrations','view','integrations.view'),
('inventory.adjust','inventory','adjust','inventory.adjust'),
('inventory.transfer','inventory','transfer','inventory.transfer'),
('inventory.view','inventory','view','inventory.view'),
('leads.create','leads','create','leads.create'),
('leads.delete','leads','delete','leads.delete'),
('leads.edit','leads','edit','leads.edit'),
('leads.view','leads','view','leads.view'),
('loyalty.manage','loyalty','manage','loyalty.manage'),
('loyalty.view','loyalty','view','loyalty.view'),
('orders.create','orders','create','orders.create'),
('orders.delete','orders','delete','orders.delete'),
('orders.edit','orders','edit','orders.edit'),
('orders.view','orders','view','orders.view'),
('payables.create','payables','create','payables.create'),
('payables.edit','payables','edit','payables.edit'),
('payables.view','payables','view','payables.view'),
('payments.register_inbound','payments','register_inbound','payments.register_inbound'),
('payments.register_outbound','payments','register_outbound','payments.register_outbound'),
('payments.reverse','payments','reverse','payments.reverse'),
('products.create','products','create','products.create'),
('products.delete','products','delete','products.delete'),
('products.edit','products','edit','products.edit'),
('products.view','products','view','products.view'),
('professionals.manage','professionals','manage','professionals.manage'),
('professionals.view','professionals','view','professionals.view'),
('purchases.manage','purchases','manage','purchases.manage'),
('purchases.view','purchases','view','purchases.view'),
('receivables.create','receivables','create','receivables.create'),
('receivables.edit','receivables','edit','receivables.edit'),
('receivables.view','receivables','view','receivables.view'),
('reports.view','reports','view','reports.view'),
('roles.manage','roles','manage','roles.manage'),
('schedules.manage','schedules','manage','schedules.manage'),
('schedules.view','schedules','view','schedules.view'),
('services.manage','services','manage','services.manage'),
('services.view','services','view','services.view'),
('tasks.manage','tasks','manage','tasks.manage'),
('tasks.view','tasks','view','tasks.view'),
('team.edit_profile','team','edit_profile','team.edit_profile'),
('team.edit_role','team','edit_role','team.edit_role'),
('team.invite','team','invite','team.invite'),
('team.remove','team','remove','team.remove'),
('team.suspend','team','suspend','team.suspend')
ON CONFLICT(permission_key) DO NOTHING;
CREATE OR REPLACE FUNCTION seed_extended_permissions() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 INSERT INTO role_permissions(organization_id,role_id,permission_id,granted)
 SELECT r.organization_id,r.id,p.id,true FROM organization_roles r CROSS JOIN permissions p
WHERE (r.name IN ('OWNER','ADMIN') OR (r.name='MANAGER' AND (p.action='view' OR p.module IN ('appointments','tasks','services','orders','customers','leads','purchases','schedules','cash'))) OR
(r.name='EMPLOYEE' AND p.permission_key IN ('appointments.view','appointments.manage','services.view','schedules.view','professionals.view','tasks.view','tasks.manage','orders.view','orders.create','orders.edit','customers.view','customers.create','customers.edit','dashboard.view')))
 AND r.organization_id=NEW.id ON CONFLICT DO NOTHING;
 RETURN NEW;
END; $$;
CREATE TRIGGER zz_seed_extended_permissions AFTER INSERT ON organizations FOR EACH ROW EXECUTE FUNCTION seed_extended_permissions();
INSERT INTO role_permissions(organization_id,role_id,permission_id,granted)
SELECT r.organization_id,r.id,p.id,true FROM organization_roles r CROSS JOIN permissions p
WHERE (r.name IN ('OWNER','ADMIN') OR (r.name='MANAGER' AND (p.action='view' OR p.module IN ('appointments','tasks','services','orders','customers','leads','purchases','schedules','cash'))) OR
(r.name='EMPLOYEE' AND p.permission_key IN ('appointments.view','appointments.manage','services.view','schedules.view','professionals.view','tasks.view','tasks.manage','orders.view','orders.create','orders.edit','customers.view','customers.create','customers.edit','dashboard.view')))
 ON CONFLICT DO NOTHING;

-- Remove permissive policies, including recursive membership policies.
DO $$ DECLARE r RECORD; BEGIN
FOR r IN SELECT schemaname,tablename,policyname FROM pg_policies WHERE schemaname='public' AND tablename IN ('memberships','platform_admins','whatsapp_config') LOOP
 EXECUTE format('DROP POLICY %I ON %I.%I',r.policyname,r.schemaname,r.tablename);
END LOOP; END $$;
CREATE POLICY memberships_read ON memberships FOR SELECT TO authenticated USING (user_id=auth.uid() OR is_member_of(organization_id));
CREATE POLICY platform_admin_self_read ON platform_admins FOR SELECT TO authenticated USING (user_id=auth.uid() AND is_active);
REVOKE ALL ON whatsapp_config FROM anon,authenticated;
DROP POLICY IF EXISTS "Public can view organizations" ON organizations;
DROP POLICY IF EXISTS "Public can view basic profiles" ON profiles;
DROP POLICY IF EXISTS "Public can view active products" ON products;
DROP POLICY IF EXISTS "Public can view active barber services" ON barber_services;
DROP POLICY IF EXISTS "Public can view barbershop settings" ON barbershop_settings;
DROP POLICY IF EXISTS "Public can view own booking" ON public_bookings;
DROP POLICY IF EXISTS "Public can create bookings" ON public_bookings;
DROP POLICY IF EXISTS "Anyone can create public booking" ON public_bookings;
DROP POLICY IF EXISTS "Anyone can confirm/cancel via token" ON public_bookings;
REVOKE ALL ON profiles,memberships,organizations,products,barber_services,barbershop_settings,public_bookings FROM anon;

-- Protect foreign keys against linking records across organizations.
CREATE OR REPLACE FUNCTION enforce_organization_references() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE fk RECORD; target_org TEXT; value TEXT; document JSONB:=to_jsonb(NEW);
BEGIN
FOR fk IN
 SELECT ns.nspname AS target_schema,t.relname AS target_table,a.attname AS local_column,b.attname AS target_column
 FROM pg_constraint c JOIN pg_class t ON t.oid=c.confrelid JOIN pg_namespace ns ON ns.oid=t.relnamespace
 JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1]
 JOIN pg_attribute b ON b.attrelid=c.confrelid AND b.attnum=c.confkey[1]
 WHERE c.contype='f' AND c.conrelid=TG_RELID AND cardinality(c.conkey)=1
 AND EXISTS(SELECT 1 FROM pg_attribute x WHERE x.attrelid=c.confrelid AND x.attname='organization_id' AND NOT x.attisdropped)
LOOP
 value:=document->>fk.local_column;
 IF value IS NOT NULL THEN
  EXECUTE format('SELECT organization_id::text FROM %I.%I WHERE %I::text=$1',fk.target_schema,fk.target_table,fk.target_column) INTO target_org USING value;
  IF target_org IS DISTINCT FROM document->>'organization_id' THEN RAISE EXCEPTION 'Referência fora da organização' USING ERRCODE='42501'; END IF;
 END IF;
END LOOP;
RETURN NEW;
END; $$;
DO $$ DECLARE r RECORD; BEGIN
FOR r IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables t USING(table_catalog,table_schema,table_name) WHERE c.table_schema='public' AND c.column_name='organization_id' AND t.table_type='BASE TABLE' LOOP
 EXECUTE format('CREATE TRIGGER enforce_org_references BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION enforce_organization_references()',r.table_name);
END LOOP; END $$;

CREATE OR REPLACE FUNCTION next_document_number(p_org_id UUID, p_type TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_year INTEGER;
  v_next INTEGER;
  v_prefix TEXT;
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  IF p_type NOT IN ('order', 'quote') THEN
    RAISE EXCEPTION 'Invalid document type: %', p_type;
  END IF;

  v_year := EXTRACT(YEAR FROM now());
  v_prefix := CASE WHEN p_type = 'order' THEN 'PED' ELSE 'ORC' END;

  -- Atomically increment or create the sequence row
  INSERT INTO document_sequences (organization_id, document_type, year, current_number)
  VALUES (p_org_id, p_type, v_year, 1)
  ON CONFLICT (organization_id, document_type, year)
  DO UPDATE SET current_number = document_sequences.current_number + 1
  RETURNING current_number INTO v_next;

  RETURN format('%s-%s-%s', v_prefix, v_year, lpad(v_next::text, 6, '0'));
END;
$$;

CREATE OR REPLACE FUNCTION adjust_inventory(
  p_org_id UUID,
  p_warehouse_id UUID,
  p_product_id UUID,
  p_variant_id UUID,
  p_delta NUMERIC,
  p_movement_type TEXT,
  p_reason TEXT,
  p_reference_type TEXT,
  p_reference_id UUID,
  p_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_on_hand NUMERIC;
BEGIN
  PERFORM assert_org_permission(p_org_id,'inventory.adjust');

  -- Upsert balance atomically
  INSERT INTO inventory_balances (organization_id, warehouse_id, product_id, variant_id, quantity_on_hand, quantity_reserved)
  VALUES (p_org_id, p_warehouse_id, p_product_id, p_variant_id, p_delta, 0)
  ON CONFLICT (warehouse_id, product_id, COALESCE(variant_id, '00000000-0000-0000-0000-000000000000'))
  DO UPDATE SET quantity_on_hand = inventory_balances.quantity_on_hand + p_delta
  RETURNING quantity_on_hand INTO v_new_on_hand;

  -- Validate non-negative after adjustment
  IF v_new_on_hand < 0 THEN
    RAISE EXCEPTION 'Insufficient stock: resulting balance would be %', v_new_on_hand;
  END IF;

  -- Record immutable movement
  INSERT INTO inventory_movements (
    organization_id, warehouse_id, product_id, variant_id,
    movement_type, quantity_delta, reason, reference_type, reference_id, created_by
  ) VALUES (
    p_org_id, p_warehouse_id, p_product_id, p_variant_id,
    p_movement_type, p_delta, p_reason, p_reference_type, p_reference_id, p_user_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION reserve_stock(
  p_org_id UUID,
  p_order_id UUID,
  p_items JSONB
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_available NUMERIC;
  v_warehouse_id UUID;
BEGIN
  PERFORM assert_org_permission(p_org_id,'inventory.adjust');

  -- Get default warehouse for this org
  SELECT id INTO v_warehouse_id FROM warehouses
  WHERE organization_id = p_org_id AND is_default = true AND is_active = true
  LIMIT 1;

  IF v_warehouse_id IS NULL THEN
    RAISE EXCEPTION 'No active default warehouse found for organization';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    -- Check available stock
    SELECT COALESCE(quantity_on_hand - quantity_reserved, 0) INTO v_available
    FROM inventory_balances
    WHERE warehouse_id = v_warehouse_id
      AND product_id = (v_item->>'product_id')::UUID
      AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000') = COALESCE((v_item->>'variant_id')::UUID, '00000000-0000-0000-0000-000000000000');

    IF v_available IS NULL OR v_available < (v_item->>'quantity')::NUMERIC THEN
      RAISE EXCEPTION 'Insufficient stock for product %. Available: %, Requested: %',
        v_item->>'product_id', COALESCE(v_available, 0), v_item->>'quantity';
    END IF;

    -- Create reservation
    INSERT INTO stock_reservations (
      organization_id, order_id, order_item_id, warehouse_id,
      product_id, variant_id, quantity, status
    ) VALUES (
      p_org_id, p_order_id, (v_item->>'order_item_id')::UUID, v_warehouse_id,
      (v_item->>'product_id')::UUID, (v_item->>'variant_id')::UUID,
      (v_item->>'quantity')::NUMERIC, 'active'
    );

    -- Increment reserved quantity
    UPDATE inventory_balances
    SET quantity_reserved = quantity_reserved + (v_item->>'quantity')::NUMERIC
    WHERE warehouse_id = v_warehouse_id
      AND product_id = (v_item->>'product_id')::UUID
      AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000') = COALESCE((v_item->>'variant_id')::UUID, '00000000-0000-0000-0000-000000000000');
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION consume_reservations(
  p_org_id UUID,
  p_order_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation RECORD;
BEGIN
  PERFORM assert_org_permission(p_org_id,'inventory.adjust');

  FOR v_reservation IN
    SELECT * FROM stock_reservations
    WHERE order_id = p_order_id AND organization_id = p_org_id AND status = 'active'
    FOR UPDATE
  LOOP
    -- Decrement on_hand and reserved
    UPDATE inventory_balances
    SET quantity_on_hand = quantity_on_hand - v_reservation.quantity,
        quantity_reserved = quantity_reserved - v_reservation.quantity
    WHERE warehouse_id = v_reservation.warehouse_id
      AND product_id = v_reservation.product_id
      AND COALESCE(variant_id, '00000000-0000-0000-0000-000000000000') = COALESCE(v_reservation.variant_id, '00000000-0000-0000-0000-000000000000');

    -- Record movement
    INSERT INTO inventory_movements (
      organization_id, warehouse_id, product_id, variant_id,
      movement_type, quantity_delta, reason, reference_type, reference_id, created_by
    ) VALUES (
      p_org_id, v_reservation.warehouse_id, v_reservation.product_id, v_reservation.variant_id,
      'order_out', -v_reservation.quantity, 'Saída por pedido concluído',
      'order', p_order_id,
      (SELECT created_by FROM orders WHERE id = p_order_id)
    );

    -- Mark reservation consumed
    UPDATE stock_reservations
    SET status = 'consumed', consumed_at = now()
    WHERE id = v_reservation.id;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION release_reservations(
  p_org_id UUID,
  p_order_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'inventory.adjust');

  -- Decrement reserved quantities
  UPDATE inventory_balances ib
  SET quantity_reserved = quantity_reserved - sr.quantity
  FROM stock_reservations sr
  WHERE sr.order_id = p_order_id
    AND sr.organization_id = p_org_id
    AND sr.status = 'active'
    AND ib.warehouse_id = sr.warehouse_id
    AND ib.product_id = sr.product_id
    AND COALESCE(ib.variant_id, '00000000-0000-0000-0000-000000000000') = COALESCE(sr.variant_id, '00000000-0000-0000-0000-000000000000');

  -- Mark reservations as released
  UPDATE stock_reservations
  SET status = 'released', released_at = now()
  WHERE order_id = p_order_id AND organization_id = p_org_id AND status = 'active';
END;
$$;

CREATE OR REPLACE FUNCTION register_payment(
  p_org_id UUID,
  p_account_id UUID,
  p_direction TEXT,
  p_method TEXT,
  p_gross_amount NUMERIC,
  p_fee_amount NUMERIC DEFAULT 0,
  p_paid_at TIMESTAMPTZ DEFAULT now(),
  p_description TEXT DEFAULT NULL,
  p_user_id UUID DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment_id UUID;
  v_net_amount NUMERIC;
  v_tx_type TEXT;
BEGIN
  PERFORM assert_org_permission(p_org_id,'payments.register_inbound');

  -- Idempotency check
  IF p_idempotency_key IS NOT NULL THEN
    SELECT id INTO v_payment_id FROM financial_payments
    WHERE idempotency_key = p_idempotency_key AND organization_id = p_org_id;
    IF FOUND THEN
      RETURN v_payment_id;
    END IF;
  END IF;

  v_net_amount := p_gross_amount - p_fee_amount;
  IF v_net_amount <= 0 THEN
    RAISE EXCEPTION 'Valor líquido deve ser maior que zero';
  END IF;

  -- Insert payment record
  INSERT INTO financial_payments (
    organization_id, financial_account_id, payment_direction, payment_method,
    gross_amount, fee_amount, net_amount, paid_at, description,
    created_by, idempotency_key
  ) VALUES (
    p_org_id, p_account_id, p_direction, p_method,
    p_gross_amount, p_fee_amount, v_net_amount, p_paid_at, p_description,
    p_user_id, p_idempotency_key
  ) RETURNING id INTO v_payment_id;

  -- Determine transaction type based on direction
  v_tx_type := CASE WHEN p_direction = 'inbound' THEN 'income' ELSE 'expense' END;

  -- Create main transaction for the net amount
  INSERT INTO financial_transactions (
    organization_id, financial_account_id, transaction_type, amount,
    occurred_at, payment_id, description, created_by
  ) VALUES (
    p_org_id, p_account_id, v_tx_type,
    CASE WHEN p_direction = 'inbound' THEN v_net_amount ELSE -v_net_amount END,
    p_paid_at, v_payment_id, p_description, p_user_id
  );

  -- Create separate fee transaction if fee > 0
  IF p_fee_amount > 0 THEN
    INSERT INTO financial_transactions (
      organization_id, financial_account_id, transaction_type, amount,
      occurred_at, payment_id, description, created_by
    ) VALUES (
      p_org_id, p_account_id, 'fee',
      -p_fee_amount,
      p_paid_at, v_payment_id, COALESCE(p_description, '') || ' (taxa)', p_user_id
    );
  END IF;

  RETURN v_payment_id;
END;
$$;

CREATE OR REPLACE FUNCTION allocate_payment(
  p_org_id UUID,
  p_payment_id UUID,
  p_receivable_id UUID,
  p_payable_id UUID,
  p_amount NUMERIC
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_allocation_id UUID;
  v_remaining_payment NUMERIC;
  v_remaining_target NUMERIC;
  v_current_received NUMERIC;
  v_current_paid NUMERIC;
  v_original_amount NUMERIC;
BEGIN
  PERFORM assert_org_permission(p_org_id,'payments.register_inbound');

  -- Validate exactly one target
  IF (p_receivable_id IS NULL AND p_payable_id IS NULL) OR
     (p_receivable_id IS NOT NULL AND p_payable_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Deve informar exatamente um destino: receivable_id ou payable_id';
  END IF;

  -- Check remaining unallocated amount on payment
  SELECT COALESCE(p.gross_amount, 0) - COALESCE(SUM(pa.allocated_amount), 0)
  INTO v_remaining_payment
  FROM financial_payments p
  LEFT JOIN payment_allocations pa ON pa.payment_id = p.id
  WHERE p.id = p_payment_id AND p.organization_id = p_org_id
  GROUP BY p.gross_amount;

  IF v_remaining_payment IS NULL THEN
    RAISE EXCEPTION 'Pagamento não encontrado';
  END IF;

  IF p_amount > v_remaining_payment THEN
    RAISE EXCEPTION 'Valor de alocação (%) excede saldo disponível do pagamento (%)', p_amount, v_remaining_payment;
  END IF;

  -- Check and update receivable or payable
  IF p_receivable_id IS NOT NULL THEN
    SELECT original_amount, amount_received INTO v_original_amount, v_current_received
    FROM receivables WHERE id = p_receivable_id AND organization_id = p_org_id;

    IF v_original_amount IS NULL THEN
      RAISE EXCEPTION 'Recebível não encontrado';
    END IF;

    v_remaining_target := v_original_amount - v_current_received;
    IF p_amount > v_remaining_target THEN
      RAISE EXCEPTION 'Valor de alocação (%) excede saldo pendente do recebível (%)', p_amount, v_remaining_target;
    END IF;

    -- Insert allocation
    INSERT INTO payment_allocations (organization_id, payment_id, receivable_id, allocated_amount)
    VALUES (p_org_id, p_payment_id, p_receivable_id, p_amount)
    RETURNING id INTO v_allocation_id;

    -- Update receivable
    UPDATE receivables SET
      amount_received = amount_received + p_amount,
      status = CASE
        WHEN amount_received + p_amount >= original_amount THEN 'received'
        ELSE 'partially_received'
      END
    WHERE id = p_receivable_id AND organization_id = p_org_id;

  ELSE
    SELECT original_amount, amount_paid INTO v_original_amount, v_current_paid
    FROM payables WHERE id = p_payable_id AND organization_id = p_org_id;

    IF v_original_amount IS NULL THEN
      RAISE EXCEPTION 'Pagável não encontrado';
    END IF;

    v_remaining_target := v_original_amount - v_current_paid;
    IF p_amount > v_remaining_target THEN
      RAISE EXCEPTION 'Valor de alocação (%) excede saldo pendente do pagável (%)', p_amount, v_remaining_target;
    END IF;

    -- Insert allocation
    INSERT INTO payment_allocations (organization_id, payment_id, payable_id, allocated_amount)
    VALUES (p_org_id, p_payment_id, p_payable_id, p_amount)
    RETURNING id INTO v_allocation_id;

    -- Update payable
    UPDATE payables SET
      amount_paid = amount_paid + p_amount,
      status = CASE
        WHEN amount_paid + p_amount >= original_amount THEN 'paid'
        ELSE 'partially_paid'
      END
    WHERE id = p_payable_id AND organization_id = p_org_id;
  END IF;

  RETURN v_allocation_id;
END;
$$;

CREATE OR REPLACE FUNCTION reverse_payment(
  p_org_id UUID,
  p_payment_id UUID,
  p_reason TEXT,
  p_user_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment RECORD;
  v_reversal_id UUID;
  v_alloc RECORD;
BEGIN
  PERFORM assert_org_permission(p_org_id,'payments.register_inbound');

  -- Get original payment
  SELECT * INTO v_payment FROM financial_payments
  WHERE id = p_payment_id AND organization_id = p_org_id AND reversal_of IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pagamento não encontrado ou já estornado';
  END IF;

  -- Create reversal payment (opposite direction)
  INSERT INTO financial_payments (
    organization_id, financial_account_id, payment_direction, payment_method,
    gross_amount, fee_amount, net_amount, paid_at, description,
    reversal_of, created_by
  ) VALUES (
    p_org_id, v_payment.financial_account_id,
    CASE WHEN v_payment.payment_direction = 'inbound' THEN 'outbound' ELSE 'inbound' END,
    v_payment.payment_method,
    v_payment.gross_amount, v_payment.fee_amount, v_payment.net_amount,
    now(), COALESCE(p_reason, 'Estorno'),
    p_payment_id, p_user_id
  ) RETURNING id INTO v_reversal_id;

  -- Create reversal transactions
  INSERT INTO financial_transactions (
    organization_id, financial_account_id, transaction_type, amount,
    occurred_at, payment_id, description, created_by
  ) VALUES (
    p_org_id, v_payment.financial_account_id, 'reversal',
    CASE WHEN v_payment.payment_direction = 'inbound' THEN -v_payment.net_amount ELSE v_payment.net_amount END,
    now(), v_reversal_id, COALESCE(p_reason, 'Estorno'), p_user_id
  );

  -- Reverse fee transaction if applicable
  IF v_payment.fee_amount > 0 THEN
    INSERT INTO financial_transactions (
      organization_id, financial_account_id, transaction_type, amount,
      occurred_at, payment_id, description, created_by
    ) VALUES (
      p_org_id, v_payment.financial_account_id, 'reversal',
      v_payment.fee_amount,
      now(), v_reversal_id, COALESCE(p_reason, 'Estorno') || ' (taxa)', p_user_id
    );
  END IF;

  -- Reverse allocations: revert receivable/payable amounts
  FOR v_alloc IN
    SELECT * FROM payment_allocations WHERE payment_id = p_payment_id AND organization_id = p_org_id
  LOOP
    IF v_alloc.receivable_id IS NOT NULL THEN
      UPDATE receivables SET
        amount_received = GREATEST(0, amount_received - v_alloc.allocated_amount),
        status = CASE
          WHEN GREATEST(0, amount_received - v_alloc.allocated_amount) = 0 THEN 'open'
          WHEN GREATEST(0, amount_received - v_alloc.allocated_amount) < original_amount THEN 'partially_received'
          ELSE status
        END
      WHERE id = v_alloc.receivable_id AND organization_id = p_org_id;
    ELSIF v_alloc.payable_id IS NOT NULL THEN
      UPDATE payables SET
        amount_paid = GREATEST(0, amount_paid - v_alloc.allocated_amount),
        status = CASE
          WHEN GREATEST(0, amount_paid - v_alloc.allocated_amount) = 0 THEN 'open'
          WHEN GREATEST(0, amount_paid - v_alloc.allocated_amount) < original_amount THEN 'partially_paid'
          ELSE status
        END
      WHERE id = v_alloc.payable_id AND organization_id = p_org_id;
    END IF;
  END LOOP;

  RETURN v_reversal_id;
END;
$$;

CREATE OR REPLACE FUNCTION transfer_between_accounts(
  p_org_id UUID,
  p_from_account_id UUID,
  p_to_account_id UUID,
  p_amount NUMERIC,
  p_description TEXT DEFAULT NULL,
  p_user_id UUID DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_transfer_group_id UUID;
  v_from_balance NUMERIC;
BEGIN
  PERFORM assert_org_permission(p_org_id,'transfers.execute');

  IF p_from_account_id = p_to_account_id THEN
    RAISE EXCEPTION 'Conta de origem e destino devem ser diferentes';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Valor da transferência deve ser maior que zero';
  END IF;

  -- Calculate current balance of source account
  SELECT COALESCE(SUM(amount), 0) INTO v_from_balance
  FROM financial_transactions
  WHERE financial_account_id = p_from_account_id AND organization_id = p_org_id;

  IF v_from_balance < p_amount THEN
    RAISE EXCEPTION 'Saldo insuficiente na conta de origem. Saldo: %, Transferência: %', v_from_balance, p_amount;
  END IF;

  v_transfer_group_id := gen_random_uuid();

  -- Debit from source
  INSERT INTO financial_transactions (
    organization_id, financial_account_id, transaction_type, amount,
    occurred_at, transfer_group_id, description, created_by
  ) VALUES (
    p_org_id, p_from_account_id, 'transfer_out', -p_amount,
    now(), v_transfer_group_id, p_description, p_user_id
  );

  -- Credit to destination
  INSERT INTO financial_transactions (
    organization_id, financial_account_id, transaction_type, amount,
    occurred_at, transfer_group_id, description, created_by
  ) VALUES (
    p_org_id, p_to_account_id, 'transfer_in', p_amount,
    now(), v_transfer_group_id, p_description, p_user_id
  );

  RETURN v_transfer_group_id;
END;
$$;

CREATE OR REPLACE FUNCTION generate_receivables_from_order(
  p_org_id UUID,
  p_order_id UUID,
  p_installments INT DEFAULT 1,
  p_first_due_date DATE DEFAULT (CURRENT_DATE + INTERVAL '30 days')::DATE,
  p_interval_days INT DEFAULT 30,
  p_category_id UUID DEFAULT NULL,
  p_user_id UUID DEFAULT NULL
) RETURNS UUID[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
  v_group_id UUID;
  v_base_amount NUMERIC;
  v_remainder NUMERIC;
  v_result_ids UUID[] := '{}';
  v_due_date DATE;
  v_new_id UUID;
BEGIN
  PERFORM assert_org_permission(p_org_id,'receivables.view');

  -- Validate order exists and is confirmed
  SELECT id, customer_id, total, status INTO v_order
  FROM orders WHERE id = p_order_id AND organization_id = p_org_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado';
  END IF;

  IF v_order.status != 'confirmed' THEN
    RAISE EXCEPTION 'Apenas pedidos confirmados podem gerar recebíveis. Status atual: %', v_order.status;
  END IF;

  -- Idempotency: check if receivables already exist for this order
  IF EXISTS (SELECT 1 FROM receivables WHERE order_id = p_order_id AND organization_id = p_org_id) THEN
    RAISE EXCEPTION 'Recebíveis já foram gerados para este pedido';
  END IF;

  v_group_id := gen_random_uuid();
  v_base_amount := TRUNC(v_order.total / p_installments, 2);
  v_remainder := v_order.total - (v_base_amount * p_installments);

  FOR i IN 1..p_installments LOOP
    v_due_date := p_first_due_date + ((i - 1) * p_interval_days || ' days')::INTERVAL;

    INSERT INTO receivables (
      organization_id, customer_id, order_id, description,
      original_amount, issue_date, due_date, category_id,
      installment_group_id, installment_number, status, created_by
    ) VALUES (
      p_org_id, v_order.customer_id, p_order_id,
      'Pedido ' || COALESCE((SELECT document_number FROM orders WHERE id = p_order_id), ''),
      CASE WHEN i = p_installments THEN v_base_amount + v_remainder ELSE v_base_amount END,
      CURRENT_DATE, v_due_date, p_category_id,
      v_group_id, i, 'open', p_user_id
    ) RETURNING id INTO v_new_id;

    v_result_ids := array_append(v_result_ids, v_new_id);
  END LOOP;

  RETURN v_result_ids;
END;
$$;

CREATE OR REPLACE FUNCTION log_audit(
  p_org_id UUID,
  p_actor UUID,
  p_action TEXT,
  p_module TEXT,
  p_resource_type TEXT DEFAULT NULL,
  p_resource_id UUID DEFAULT NULL,
  p_metadata JSONB DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  INSERT INTO audit_logs (organization_id, actor_user_id, action, module, resource_type, resource_id, metadata)
  VALUES (p_org_id, p_actor, p_action, p_module, p_resource_type, p_resource_id, p_metadata);
END;
$$;

CREATE OR REPLACE FUNCTION resolve_approval(p_request_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req RECORD;
  v_total_owners INT;
  v_approve_count INT;
  v_reject_count INT;
  v_target_user_id UUID;
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM approval_requests WHERE id=p_request_id),'orders.edit');

  -- Lock the request row to prevent concurrent resolution (race condition)
  SELECT ar.* INTO v_req FROM approval_requests ar WHERE ar.id = p_request_id FOR UPDATE;
  IF v_req IS NULL OR v_req.status != 'pending' THEN
    RETURN;
  END IF;

  -- Count active owners
  SELECT COUNT(*) INTO v_total_owners FROM memberships
  WHERE organization_id = v_req.organization_id AND role = 'OWNER' AND status = 'active';

  -- Count approve votes
  SELECT COUNT(*) INTO v_approve_count
  FROM approval_votes WHERE approval_request_id = p_request_id AND decision = 'approve';

  -- Count reject votes
  SELECT COUNT(*) INTO v_reject_count
  FROM approval_votes WHERE approval_request_id = p_request_id AND decision = 'reject';

  -- If any rejection, mark rejected
  IF v_reject_count > 0 THEN
    UPDATE approval_requests SET status = 'rejected', resolved_at = now() WHERE id = p_request_id;
    PERFORM log_audit(v_req.organization_id, v_req.requested_by, 'approval_rejected', 'team', 'approval_request', p_request_id);
    RETURN;
  END IF;

  -- If all owners approved
  IF v_approve_count >= v_total_owners THEN
    -- Get target user
    SELECT user_id INTO v_target_user_id FROM memberships WHERE id = v_req.target_membership_id;

    -- Execute the operation
    IF v_req.request_type = 'promote_to_owner' THEN
      UPDATE memberships SET role = 'OWNER' WHERE id = v_req.target_membership_id;
    ELSIF v_req.request_type = 'demote_owner' THEN
      UPDATE memberships SET role = 'ADMIN' WHERE id = v_req.target_membership_id;
    ELSIF v_req.request_type = 'remove_owner' THEN
      DELETE FROM memberships WHERE id = v_req.target_membership_id;
    ELSIF v_req.request_type = 'transfer_ownership' THEN
      -- Demote current owner (requested_by) and promote target
      UPDATE memberships SET role = 'ADMIN'
      WHERE organization_id = v_req.organization_id AND user_id = v_req.requested_by AND role = 'OWNER';
      UPDATE memberships SET role = 'OWNER' WHERE id = v_req.target_membership_id;
    END IF;

    UPDATE approval_requests SET status = 'approved', resolved_at = now() WHERE id = p_request_id;
    PERFORM log_audit(v_req.organization_id, v_req.requested_by, 'approval_executed', 'team', 'approval_request', p_request_id,
      jsonb_build_object('type', v_req.request_type, 'target_user', v_target_user_id));
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION next_purchase_number(p_org_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_year INTEGER;
  v_next INTEGER;
BEGIN
  PERFORM assert_org_permission(p_org_id,'purchases.manage');

  v_year := EXTRACT(YEAR FROM now());

  INSERT INTO document_sequences (organization_id, document_type, year, current_number)
  VALUES (p_org_id, 'purchase_order', v_year, 1)
  ON CONFLICT (organization_id, document_type, year)
  DO UPDATE SET current_number = document_sequences.current_number + 1
  RETURNING current_number INTO v_next;

  RETURN format('COMP-%s-%s', v_year, lpad(v_next::text, 6, '0'));
END;
$$;

CREATE OR REPLACE FUNCTION next_receipt_number(p_org_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_year INTEGER;
  v_next INTEGER;
BEGIN
  PERFORM assert_org_permission(p_org_id,'purchases.manage');

  v_year := EXTRACT(YEAR FROM now());

  INSERT INTO document_sequences (organization_id, document_type, year, current_number)
  VALUES (p_org_id, 'goods_receipt', v_year, 1)
  ON CONFLICT (organization_id, document_type, year)
  DO UPDATE SET current_number = document_sequences.current_number + 1
  RETURNING current_number INTO v_next;

  RETURN format('REC-%s-%s', v_year, lpad(v_next::text, 6, '0'));
END;
$$;

CREATE OR REPLACE FUNCTION confirm_goods_receipt(
  p_org_id UUID,
  p_receipt_id UUID,
  p_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_receipt RECORD;
  v_item RECORD;
  v_po_item RECORD;
  v_pending NUMERIC;
  v_all_received BOOLEAN := true;
  v_any_received BOOLEAN := false;
BEGIN
  PERFORM assert_org_permission(p_org_id,'purchases.manage');

  -- Lock the receipt
  SELECT gr.*, po.id AS po_id, po.status AS po_status, po.destination_warehouse_id
  INTO v_receipt
  FROM goods_receipts gr
  JOIN purchase_orders po ON po.id = gr.purchase_order_id AND po.organization_id = gr.organization_id
  WHERE gr.id = p_receipt_id AND gr.organization_id = p_org_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recebimento não encontrado';
  END IF;

  -- Process each receipt item
  FOR v_item IN
    SELECT gri.*, poi.quantity_ordered, poi.quantity_received AS prev_received,
           poi.quantity_cancelled, poi.product_id AS poi_product_id, poi.variant_id AS poi_variant_id
    FROM goods_receipt_items gri
    JOIN purchase_order_items poi ON poi.id = gri.purchase_order_item_id
    WHERE gri.goods_receipt_id = p_receipt_id AND gri.organization_id = p_org_id
    FOR UPDATE OF poi
  LOOP
    -- Validate: cannot receive more than pending
    v_pending := v_item.quantity_ordered - v_item.prev_received - v_item.quantity_cancelled;
    IF v_item.quantity_received > v_pending THEN
      RAISE EXCEPTION 'Quantidade recebida (%) excede pendente (%) para item %',
        v_item.quantity_received, v_pending, v_item.purchase_order_item_id;
    END IF;

    -- Update PO item received quantity
    UPDATE purchase_order_items
    SET quantity_received = quantity_received + v_item.quantity_received
    WHERE id = v_item.purchase_order_item_id;

    -- Create inventory movement for accepted quantity only
    IF v_item.quantity_accepted > 0 THEN
      PERFORM adjust_inventory(
        p_org_id,
        v_receipt.warehouse_id,
        v_item.product_id,
        v_item.variant_id,
        v_item.quantity_accepted,
        'manual_in',
        'Recebimento de compra ' || v_receipt.receipt_number,
        'goods_receipt',
        p_receipt_id,
        p_user_id
      );
    END IF;

    v_any_received := true;
  END LOOP;

  -- Check if all PO items are fully received
  SELECT bool_and(quantity_received + quantity_cancelled >= quantity_ordered)
  INTO v_all_received
  FROM purchase_order_items
  WHERE purchase_order_id = v_receipt.po_id AND organization_id = p_org_id;

  -- Update PO status
  IF v_all_received THEN
    UPDATE purchase_orders
    SET status = 'received', received_at = now()
    WHERE id = v_receipt.po_id AND organization_id = p_org_id;
  ELSIF v_any_received THEN
    UPDATE purchase_orders
    SET status = 'partially_received'
    WHERE id = v_receipt.po_id AND organization_id = p_org_id
      AND status NOT IN ('received', 'cancelled');
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION create_notification(
  p_org_id UUID,
  p_recipient_id UUID,
  p_type TEXT,
  p_title TEXT,
  p_body TEXT DEFAULT NULL,
  p_link TEXT DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  PERFORM assert_org_permission(p_org_id,'automations.manage');

  INSERT INTO notifications (organization_id, recipient_id, type, title, body, link, metadata)
  VALUES (p_org_id, p_recipient_id, p_type, p_title, p_body, p_link, p_metadata)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION complete_task(
  p_task_id UUID,
  p_org_id UUID,
  p_user_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'tasks.manage');

  UPDATE tasks
  SET status = 'done', completed_at = now(), updated_at = now()
  WHERE id = p_task_id AND organization_id = p_org_id AND status != 'done';

  PERFORM log_audit(p_org_id, p_user_id, 'task_completed', 'tasks', 'task', p_task_id);
END;
$$;

CREATE OR REPLACE FUNCTION record_ai_usage(
  p_org_id UUID,
  p_user_id UUID,
  p_provider TEXT,
  p_model TEXT,
  p_operation_type TEXT,
  p_input_tokens INT DEFAULT NULL,
  p_output_tokens INT DEFAULT NULL,
  p_estimated_cost NUMERIC DEFAULT NULL,
  p_status TEXT DEFAULT 'success',
  p_error_message TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  PERFORM assert_org_permission(p_org_id,'ai.view');

  INSERT INTO ai_usage_records (
    organization_id, user_id, provider, model, operation_type,
    input_tokens, output_tokens, estimated_cost, status, error_message
  ) VALUES (
    p_org_id, p_user_id, p_provider, p_model, p_operation_type,
    p_input_tokens, p_output_tokens, p_estimated_cost, p_status, p_error_message
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION check_ai_quota(
  p_org_id UUID,
  p_user_id UUID
) RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_settings RECORD;
  v_today_count INT;
BEGIN
  PERFORM assert_org_permission(p_org_id,'ai.view');

  SELECT * INTO v_settings FROM ai_settings WHERE organization_id = p_org_id;

  -- If no settings or disabled, deny
  IF v_settings IS NULL OR NOT v_settings.is_enabled THEN
    RETURN false;
  END IF;

  -- Check daily limit
  SELECT COUNT(*)::INT INTO v_today_count
  FROM ai_usage_records
  WHERE organization_id = p_org_id
    AND user_id = p_user_id
    AND status = 'success'
    AND created_at >= CURRENT_DATE;

  IF v_today_count >= v_settings.daily_limit THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION get_ai_usage_stats(
  p_org_id UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_result JSONB;
BEGIN
  PERFORM assert_org_permission(p_org_id,'ai.view');

  SELECT jsonb_build_object(
    'today_requests', (
      SELECT COUNT(*) FROM ai_usage_records
      WHERE organization_id = p_org_id AND status = 'success' AND created_at >= CURRENT_DATE
    ),
    'month_requests', (
      SELECT COUNT(*) FROM ai_usage_records
      WHERE organization_id = p_org_id AND status = 'success'
        AND created_at >= date_trunc('month', CURRENT_DATE)
    ),
    'total_cost_month', (
      SELECT COALESCE(SUM(estimated_cost), 0) FROM ai_usage_records
      WHERE organization_id = p_org_id AND status = 'success'
        AND created_at >= date_trunc('month', CURRENT_DATE)
    ),
    'errors_today', (
      SELECT COUNT(*) FROM ai_usage_records
      WHERE organization_id = p_org_id AND status != 'success' AND created_at >= CURRENT_DATE
    )
  ) INTO v_result;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION check_entitlement(p_org_id UUID, p_feature_key TEXT)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public AS $$
DECLARE
  v_plan_version_id UUID;
  v_is_enabled BOOLEAN;
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  -- Get active subscription's plan version
  SELECT plan_version_id INTO v_plan_version_id
  FROM subscriptions
  WHERE organization_id = p_org_id
    AND status IN ('active', 'trialing', 'grace_period')
  LIMIT 1;

  IF v_plan_version_id IS NULL THEN
    RETURN false;
  END IF;

  -- Check entitlement
  SELECT is_enabled INTO v_is_enabled
  FROM plan_entitlements
  WHERE plan_version_id = v_plan_version_id
    AND feature_key = p_feature_key;

  RETURN COALESCE(v_is_enabled, false);
END;
$$;

CREATE OR REPLACE FUNCTION get_entitlement_limit(p_org_id UUID, p_feature_key TEXT)
RETURNS INT LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public AS $$
DECLARE
  v_plan_version_id UUID;
  v_limit INT;
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  SELECT plan_version_id INTO v_plan_version_id
  FROM subscriptions
  WHERE organization_id = p_org_id
    AND status IN ('active', 'trialing', 'grace_period')
  LIMIT 1;

  IF v_plan_version_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT limit_value INTO v_limit
  FROM plan_entitlements
  WHERE plan_version_id = v_plan_version_id
    AND feature_key = p_feature_key
    AND is_enabled = true;

  RETURN COALESCE(v_limit, 0);
END;
$$;

CREATE OR REPLACE FUNCTION record_subscription_event(
  p_org_id UUID,
  p_subscription_id UUID,
  p_event_type TEXT,
  p_previous_status TEXT,
  p_new_status TEXT,
  p_source TEXT DEFAULT 'system',
  p_metadata JSONB DEFAULT '{}'
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'client_subscriptions.manage');

  INSERT INTO subscription_events (organization_id, subscription_id, event_type, previous_status, new_status, source, metadata)
  VALUES (p_org_id, p_subscription_id, p_event_type, p_previous_status, p_new_status, p_source, p_metadata);
END;
$$;

CREATE OR REPLACE FUNCTION check_barber_availability(
  p_org_id UUID,
  p_barber_id UUID,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ,
  p_exclude_event_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_conflict_count INTEGER;
BEGIN
  PERFORM assert_org_permission(p_org_id,'appointments.manage');

  -- Check for overlapping events
  SELECT COUNT(*) INTO v_conflict_count
  FROM calendar_events
  WHERE organization_id = p_org_id
    AND assigned_barber_id = p_barber_id
    AND id != COALESCE(p_exclude_event_id, '00000000-0000-0000-0000-000000000000'::UUID)
    AND status NOT IN ('cancelled', 'no_show')
    AND (
      (start_at < p_end_time AND end_at > p_start_time)
    );

  -- Check for schedule blocks
  SELECT COUNT(*) INTO v_conflict_count
  FROM schedule_blocks
  WHERE organization_id = p_org_id
    AND (membership_id = p_barber_id OR membership_id IS NULL)
    AND (
      (start_at < p_end_time AND end_at > p_start_time)
    );

  RETURN v_conflict_count = 0;
END;
$$;

CREATE OR REPLACE FUNCTION get_barber_available_slots(
  p_org_id UUID,
  p_barber_id UUID,
  p_date DATE
)
RETURNS TABLE (
  start_time TIMESTAMPTZ,
  end_time TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_schedule barber_schedules%ROWTYPE;
  v_day_of_week INTEGER;
  v_current_time TIMESTAMPTZ;
  v_end_time TIMESTAMPTZ;
BEGIN
  PERFORM assert_org_permission(p_org_id,'appointments.manage');

  v_day_of_week := EXTRACT(DOW FROM p_date);

  -- Get schedule for this day
  SELECT * INTO v_schedule
  FROM barber_schedules
  WHERE organization_id = p_org_id
    AND membership_id = p_barber_id
    AND day_of_week = v_day_of_week
    AND is_working_day = true;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Generate time slots (every 30 minutes)
  v_current_time := p_date + v_schedule.start_time::TIME;
  v_end_time := p_date + v_schedule.end_time::TIME;

  WHILE v_current_time < v_end_time LOOP
    -- Check if this slot is available
    IF check_barber_availability(p_org_id, p_barber_id, v_current_time, v_current_time + INTERVAL '30 minutes') THEN
      RETURN QUERY SELECT v_current_time, v_current_time + INTERVAL '30 minutes';
    END IF;
    v_current_time := v_current_time + INTERVAL '30 minutes';
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION calculate_order_commissions(p_order_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
 v_order RECORD;
 v_item RECORD;
 v_barber RECORD;
 v_commission_amount DECIMAL(12,2);
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM orders WHERE id=p_order_id),'orders.edit');

 -- Buscar dados do pedido
 SELECT * INTO v_order FROM orders WHERE id = p_order_id;
 IF NOT FOUND THEN
 RAISE EXCEPTION 'Pedido não encontrado: %', p_order_id;
 END IF;

 -- Para cada item do pedido que tem serviço/barbeiro vinculado
 FOR v_item IN
 SELECT oi.*, bs.commission_type, bs.commission_value, bs.duration_minutes
 FROM order_items oi
 LEFT JOIN barber_services bs ON oi.description = bs.name
 AND bs.organization_id = v_order.organization_id
 WHERE oi.order_id = p_order_id
 LOOP
 -- Se tem barbeiro atribuído ao pedido e serviço encontrado
 IF v_order.assigned_barber_id IS NOT NULL AND v_item.commission_type IS NOT NULL THEN
 -- Buscar perfil do barbeiro para override de comissão
 SELECT * INTO v_barber FROM employee_profiles
 WHERE membership_id = v_order.assigned_barber_id
 AND organization_id = v_order.organization_id;

 -- Calcular comissão
 IF v_barber IS NOT NULL AND v_barber.commission_type != 'none' THEN
 -- Usar comissão do barbeiro (override)
 IF v_barber.commission_type = 'percentage' THEN
 v_commission_amount := v_item.total * (v_barber.commission_rate / 100.0);
 ELSIF v_barber.commission_type = 'fixed' THEN
 v_commission_amount := v_barber.commission_rate;
 ELSE
 v_commission_amount := 0;
 END IF;
 ELSE
 -- Usar comissão do serviço
 IF v_item.commission_type = 'percentage' THEN
 v_commission_amount := v_item.total * (v_item.commission_value / 100.0);
 ELSIF v_item.commission_type = 'fixed' THEN
 v_commission_amount := v_item.commission_value;
 ELSE
 v_commission_amount := 0;
 END IF;
 END IF;

 -- Registrar comissão
 IF v_commission_amount > 0 THEN
 INSERT INTO barber_commissions (
 organization_id, order_id, order_item_id, membership_id,
 barber_service_id, service_name, service_price,
 commission_type, commission_value, commission_amount
 ) VALUES (
 v_order.organization_id, p_order_id, v_item.id, v_order.assigned_barber_id,
 NULL, v_item.description, v_item.unit_price,
 COALESCE(v_barber.commission_type, v_item.commission_type),
 COALESCE(v_barber.commission_rate, v_item.commission_value),
 v_commission_amount
 );
 END IF;
 END IF;
 END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION get_daily_cash_summary(
 p_org_id UUID,
 p_date DATE DEFAULT CURRENT_DATE
)
RETURNS TABLE (
 total_sales DECIMAL,
 total_refunds DECIMAL,
 total_withdrawals DECIMAL,
 total_deposits DECIMAL,
 net_amount DECIMAL,
 orders_count BIGINT,
 commissions_pending DECIMAL,
 commissions_paid DECIMAL
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'dashboard.view');

 RETURN QUERY
 SELECT
 COALESCE(SUM(CASE WHEN cm.movement_type = 'sale' THEN cm.amount ELSE 0 END), 0),
 COALESCE(SUM(CASE WHEN cm.movement_type = 'refund' THEN cm.amount ELSE 0 END), 0),
 COALESCE(SUM(CASE WHEN cm.movement_type = 'withdrawal' THEN cm.amount ELSE 0 END), 0),
 COALESCE(SUM(CASE WHEN cm.movement_type = 'deposit' THEN cm.amount ELSE 0 END), 0),
 COALESCE(SUM(CASE WHEN cm.movement_type IN ('sale', 'deposit') THEN cm.amount
 WHEN cm.movement_type IN ('refund', 'withdrawal') THEN -cm.amount
 ELSE 0 END), 0),
 (SELECT COUNT(*) FROM orders o
 WHERE o.organization_id = p_org_id
 AND o.issued_at::DATE = p_date
 AND o.status IN ('completed', 'confirmed')),
 COALESCE((SELECT SUM(bc.commission_amount) FROM barber_commissions bc
 WHERE bc.organization_id = p_org_id
 AND bc.status = 'pending'
 AND bc.created_at::DATE = p_date), 0),
 COALESCE((SELECT SUM(bc.commission_amount) FROM barber_commissions bc
 WHERE bc.organization_id = p_org_id
 AND bc.status = 'paid'
 AND bc.paid_at::DATE = p_date), 0)
 FROM cash_sessions cs
 LEFT JOIN cash_movements cm ON cm.cash_session_id = cs.id
 WHERE cs.organization_id = p_org_id
 AND cs.opened_at::DATE = p_date;
END;
$$;

CREATE OR REPLACE FUNCTION check_public_availability(
  p_org_id UUID,
  p_barber_id UUID,
  p_scheduled_at TIMESTAMPTZ,
  p_duration_minutes INT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_day_of_week INT;
  v_has_schedule BOOLEAN;
  v_has_block BOOLEAN;
  v_has_conflict BOOLEAN;
  v_slot_time TIME;
  v_end_time TIME;
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  v_day_of_week := EXTRACT(DOW FROM p_scheduled_at);
  v_slot_time := p_scheduled_at::TIME;
  v_end_time := (p_scheduled_at + (p_duration_minutes || ' minutes')::INTERVAL)::TIME;

  -- 1. Verificar se o barbeiro trabalha neste dia
  SELECT EXISTS (
    SELECT 1 FROM barber_schedules
    WHERE membership_id = p_barber_id
      AND organization_id = p_org_id
      AND day_of_week = v_day_of_week
      AND is_working_day = true
      AND start_time::TIME <= v_slot_time
      AND end_time::TIME >= v_end_time
  ) INTO v_has_schedule;

  IF NOT v_has_schedule THEN
    RETURN false;
  END IF;

  -- 2. Verificar bloqueios
  SELECT EXISTS (
    SELECT 1 FROM schedule_blocks
    WHERE organization_id = p_org_id
      AND (membership_id IS NULL OR membership_id = p_barber_id)
      AND start_at < (p_scheduled_at + (p_duration_minutes || ' minutes')::INTERVAL)
      AND end_at > p_scheduled_at
  ) INTO v_has_block;

  IF v_has_block THEN
    RETURN false;
  END IF;

  -- 3. Verificar conflitos com calendar_events
  SELECT EXISTS (
    SELECT 1 FROM calendar_events
    WHERE organization_id = p_org_id
      AND assigned_barber_id = p_barber_id
      AND status NOT IN ('cancelled')
      AND start_at < (p_scheduled_at + (p_duration_minutes || ' minutes')::INTERVAL)
      AND end_at > p_scheduled_at
  ) INTO v_has_conflict;

  IF v_has_conflict THEN
    RETURN false;
  END IF;

  -- 4. Verificar conflitos com public_bookings
  SELECT EXISTS (
    SELECT 1 FROM public_bookings
    WHERE organization_id = p_org_id
      AND assigned_barber_id = p_barber_id
      AND status NOT IN ('cancelled')
      AND scheduled_at < (p_scheduled_at + (p_duration_minutes || ' minutes')::INTERVAL)
      AND (scheduled_at + (duration_minutes || ' minutes')::INTERVAL) > p_scheduled_at
  ) INTO v_has_conflict;

  RETURN NOT v_has_conflict;
END;
$$;

CREATE OR REPLACE FUNCTION get_public_available_slots(
  p_org_id UUID,
  p_service_id UUID,
  p_barber_id UUID,
  p_date DATE
)
RETURNS TABLE (slot_start TIMESTAMPTZ, slot_end TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_duration INT;
  v_schedule RECORD;
  v_current TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
  v_day_of_week INT;
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  -- Buscar duração do serviço
  SELECT duration_minutes INTO v_duration
  FROM barber_services
  WHERE id = p_service_id AND organization_id = p_org_id;

  IF v_duration IS NULL THEN
    RETURN;
  END IF;

  v_day_of_week := EXTRACT(DOW FROM p_date::TIMESTAMP);

  -- Buscar expediente do barbeiro para este dia
  SELECT * INTO v_schedule
  FROM barber_schedules
  WHERE membership_id = p_barber_id
    AND organization_id = p_org_id
    AND day_of_week = v_day_of_week
    AND is_working_day = true;

  IF v_schedule IS NULL THEN
    RETURN;
  END IF;

  -- Gerar slots a cada 30 minutos dentro do horário de trabalho
  v_current := (p_date || ' ' || v_schedule.start_time)::TIMESTAMPTZ;
  v_end := (p_date || ' ' || v_schedule.end_time)::TIMESTAMPTZ;

  WHILE v_current + (v_duration || ' minutes')::INTERVAL <= v_end LOOP
    -- Pular horário de almoço
    IF v_schedule.lunch_start IS NOT NULL AND v_schedule.lunch_end IS NOT NULL THEN
      IF v_current::TIME >= v_schedule.lunch_start::TIME
         AND v_current::TIME < v_schedule.lunch_end::TIME THEN
        v_current := v_current + INTERVAL '30 minutes';
        CONTINUE;
      END IF;
    END IF;

    -- Verificar disponibilidade
    IF check_public_availability(p_org_id, p_barber_id, v_current, v_duration) THEN
      slot_start := v_current;
      slot_end := v_current + (v_duration || ' minutes')::INTERVAL;
      RETURN NEXT;
    END IF;

    v_current := v_current + INTERVAL '30 minutes';
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION get_subscription_summary(p_org_id UUID)
RETURNS TABLE (
 total_active INT,
 total_paused INT,
 total_cancelled INT,
 monthly_revenue DECIMAL,
 upcoming_renewals_7d INT,
 avg_services_used DECIMAL
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'client_subscriptions.manage');

 RETURN QUERY
 SELECT
 COUNT(*) FILTER (WHERE cs.status = 'active')::INT,
 COUNT(*) FILTER (WHERE cs.status = 'paused')::INT,
 COUNT(*) FILTER (WHERE cs.status IN ('cancelled', 'expired'))::INT,
 COALESCE(SUM(sp.price) FILTER (WHERE cs.status = 'active'), 0),
 COUNT(*) FILTER (WHERE cs.next_billing_date BETWEEN CURRENT_DATE AND CURRENT_DATE + 7)::INT,
 COALESCE(AVG(cs.services_used_this_period) FILTER (WHERE cs.status = 'active'), 0)
 FROM client_subscriptions cs
 JOIN subscription_plans sp ON sp.id = cs.subscription_plan_id
 WHERE cs.organization_id = p_org_id;
END;
$$;

CREATE OR REPLACE FUNCTION get_loyalty_summary(p_org_id UUID)
RETURNS TABLE (
  total_programs INT,
  active_cards INT,
  total_points_issued BIGINT,
  avg_points_per_card DECIMAL,
  redemptions_this_month INT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'loyalty.manage');

  RETURN QUERY
  SELECT
    COUNT(DISTINCT lp.id)::INT,
    COUNT(lc.id)::INT,
    COALESCE(SUM(lc.lifetime_points), 0)::BIGINT,
    COALESCE(AVG(lc.current_points), 0),
    COUNT(lt.id) FILTER (WHERE lt.transaction_type = 'redeem' AND lt.created_at >= date_trunc('month', CURRENT_DATE))::INT
  FROM loyalty_programs lp
  LEFT JOIN loyalty_cards lc ON lc.loyalty_program_id = lp.id AND lc.card_status = 'active'
  LEFT JOIN loyalty_transactions lt ON lt.loyalty_card_id = lc.id
  WHERE lp.organization_id = p_org_id AND lp.is_active = true;
END;
$$;

CREATE OR REPLACE FUNCTION get_inactive_customers(
  p_org_id UUID,
  p_inactive_days INT DEFAULT 30
)
RETURNS TABLE (
  customer_id UUID,
  full_name TEXT,
  phone TEXT,
  email TEXT,
  last_visit_at TIMESTAMPTZ,
  days_inactive INT,
  total_visits INT,
  total_spent DECIMAL
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'loyalty.manage');

  RETURN QUERY
  SELECT
    c.id,
    c.name,
    c.phone,
    c.email,
    MAX(o.created_at) AS last_visit_at,
    EXTRACT(DAY FROM (now() - MAX(o.created_at)))::INT AS days_inactive,
    COUNT(o.id)::INT AS total_visits,
    COALESCE(SUM(o.total), 0) AS total_spent
  FROM customers c
  LEFT JOIN orders o ON o.customer_id = c.id AND o.organization_id = p_org_id
  WHERE c.organization_id = p_org_id
    AND c.status = 'active'
  GROUP BY c.id, c.name, c.phone, c.email
  HAVING MAX(o.created_at) < now() - (p_inactive_days || ' days')::INTERVAL
  ORDER BY days_inactive DESC;
END;
$$;

CREATE OR REPLACE FUNCTION generate_recurring_occurrences(
  p_org_id UUID,
  p_days_ahead INT DEFAULT 30
) RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INT := 0;
  v_rec RECORD;
  v_next_date DATE;
  v_end_check DATE;
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  FOR v_rec IN
    SELECT * FROM recurring_appointments
    WHERE organization_id = p_org_id
      AND is_active = true
      AND (next_occurrence IS NULL OR next_occurrence <= CURRENT_DATE + p_days_ahead)
  LOOP
    v_next_date := COALESCE(v_rec.next_occurrence, v_rec.start_date);
    v_end_check := CURRENT_DATE + p_days_ahead;

    WHILE v_next_date <= v_end_check LOOP
      -- Pular datas passadas
      IF v_next_date < CURRENT_DATE THEN
        -- Avançar para próxima ocorrência
        IF v_rec.recurrence_pattern = 'weekly' THEN
          v_next_date := v_next_date + 7;
        ELSIF v_rec.recurrence_pattern = 'biweekly' THEN
          v_next_date := v_next_date + 14;
        ELSIF v_rec.recurrence_pattern = 'monthly' THEN
          v_next_date := v_next_date + INTERVAL '1 month';
        ELSE
          EXIT; -- custom sem lógica automática
        END IF;
        CONTINUE;
      END IF;

      -- Verificar se já existe ocorrência nesta data
      IF NOT EXISTS (
        SELECT 1 FROM recurring_appointment_occurrences
        WHERE recurring_appointment_id = v_rec.id
          AND occurrence_date = v_next_date
      ) THEN
        INSERT INTO recurring_appointment_occurrences (
          recurring_appointment_id, occurrence_date, status
        ) VALUES (
          v_rec.id, v_next_date, 'scheduled'
        );
        v_count := v_count + 1;
      END IF;

      -- Avançar para próxima ocorrência
      IF v_rec.recurrence_pattern = 'weekly' THEN
        v_next_date := v_next_date + 7;
      ELSIF v_rec.recurrence_pattern = 'biweekly' THEN
        v_next_date := v_next_date + 14;
      ELSIF v_rec.recurrence_pattern = 'monthly' THEN
        v_next_date := v_next_date + INTERVAL '1 month';
      ELSE
        EXIT;
      END IF;
    END LOOP;

    -- Atualizar next_occurrence
    UPDATE recurring_appointments
    SET next_occurrence = v_next_date
    WHERE id = v_rec.id;
  END LOOP;

  RETURN v_count;
END;
$$;

CREATE OR REPLACE FUNCTION get_pending_notifications(
  p_org_id UUID,
  p_limit INT DEFAULT 50
) RETURNS TABLE (
  log_id UUID,
  channel TEXT,
  recipient_phone TEXT,
  recipient_email TEXT,
  body TEXT,
  subject TEXT,
  metadata JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'automations.manage');

  RETURN QUERY
  SELECT
    nl.id,
    nl.channel,
    nl.recipient_phone,
    nl.recipient_email,
    nt.body,
    nt.subject,
    nl.metadata
  FROM notification_logs nl
  LEFT JOIN notification_templates nt ON nt.id = nl.template_id
  WHERE nl.organization_id = p_org_id
    AND nl.status = 'pending'
    AND (nl.scheduled_at IS NULL OR nl.scheduled_at <= now())
    AND nl.retry_count < nl.max_retries
  ORDER BY nl.scheduled_at ASC NULLS FIRST, nl.created_at ASC
  LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION check_appointment_conflict(
  p_org_id UUID,
  p_barber_membership_id UUID,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ,
  p_exclude_appointment_id UUID DEFAULT NULL
) RETURNS TABLE (
  conflict_type TEXT,
  conflicting_id UUID,
  conflicting_title TEXT,
  conflicting_start TIMESTAMPTZ,
  conflicting_end TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'appointments.manage');

  -- 1. Verificar agendamentos existentes no mesmo horário
  RETURN QUERY
  SELECT
    'appointment'::TEXT,
    ce.id,
    ce.title,
    ce.start_at,
    ce.end_at
  FROM calendar_events ce
  WHERE ce.organization_id = p_org_id
    AND ce.assigned_barber_id = p_barber_membership_id
    AND ce.id != COALESCE(p_exclude_appointment_id, '00000000-0000-0000-0000-000000000000'::UUID)
    AND ce.start_at < p_end_time
    AND ce.end_at > p_start_time
    AND ce.status NOT IN ('cancelled', 'no_show');

  IF FOUND THEN RETURN; END IF;

  -- 2. Verificar bloqueios de horário
  RETURN QUERY
  SELECT
    'block'::TEXT,
    sb.id,
    sb.title,
    sb.starts_at,
    sb.ends_at
  FROM schedule_blocks sb
  WHERE sb.organization_id = p_org_id
    AND (sb.membership_id = p_barber_membership_id OR sb.membership_id IS NULL)
    AND sb.starts_at < p_end_time
    AND sb.ends_at > p_start_time;

  IF FOUND THEN RETURN; END IF;

  -- 3. Verificar expediente do profissional
  DECLARE
    v_day_of_week INT;
    v_has_schedule BOOLEAN;
    v_in_working_hours BOOLEAN;
    v_in_lunch_break BOOLEAN;
  BEGIN
    v_day_of_week := EXTRACT(DOW FROM p_start_time);

    SELECT
      COUNT(*) > 0,
      BOOL_OR(
        bs.is_working_day
        AND p_start_time::TIME >= bs.start_time
        AND p_end_time::TIME <= bs.end_time
      ),
      BOOL_OR(
        bs.lunch_start IS NOT NULL
        AND p_start_time::TIME < bs.lunch_end
        AND p_end_time::TIME > bs.lunch_start
      )
    INTO v_has_schedule, v_in_working_hours, v_in_lunch_break
    FROM barber_schedules bs
    WHERE bs.membership_id = p_barber_membership_id
      AND bs.day_of_week = v_day_of_week;

    IF v_has_schedule AND NOT v_in_working_hours THEN
      conflict_type := 'outside_working_hours';
      conflicting_id := NULL;
      conflicting_title := 'Fora do horário de expediente';
      conflicting_start := p_start_time;
      conflicting_end := p_end_time;
      RETURN NEXT;
      RETURN;
    END IF;

    IF v_in_lunch_break THEN
      conflict_type := 'lunch_break';
      conflicting_id := NULL;
      conflicting_title := 'Horário de almoço';
      conflicting_start := p_start_time;
      conflicting_end := p_end_time;
      RETURN NEXT;
      RETURN;
    END IF;
  END;

  -- 4. Verificar disponibilidade do profissional
  DECLARE
    v_is_available BOOLEAN;
  BEGIN
    SELECT is_available_for_booking INTO v_is_available
    FROM employee_profiles
    WHERE membership_id = p_barber_membership_id
      AND organization_id = p_org_id;

    IF v_is_available = false THEN
      conflict_type := 'barber_unavailable';
      conflicting_id := NULL;
      conflicting_title := 'Profissional indisponível para agendamento';
      conflicting_start := p_start_time;
      conflicting_end := p_end_time;
      RETURN NEXT;
      RETURN;
    END IF;
  END;
END;
$$;

CREATE OR REPLACE FUNCTION create_appointment_with_conflict_check(
  p_org_id UUID,
  p_title TEXT,
  p_barber_membership_id UUID,
  p_customer_id UUID,
  p_service_id UUID,
  p_start_time TIMESTAMPTZ,
  p_end_time TIMESTAMPTZ,
  p_total_price DECIMAL,
  p_notes TEXT DEFAULT NULL,
  p_created_by UUID DEFAULT NULL,
  p_status TEXT DEFAULT 'scheduled'
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_appointment_id UUID;
  v_conflict RECORD;
  v_lock_key BIGINT;
BEGIN
  PERFORM assert_org_permission(p_org_id,'appointments.manage');

  -- Advisory lock baseado no barbeiro + data para prevenir race conditions
  v_lock_key := hashtext(p_barber_membership_id::TEXT || p_start_time::DATE::TEXT);
  PERFORM pg_advisory_xact_lock(v_lock_key);

  -- Verificar conflitos
  FOR v_conflict IN
    SELECT * FROM check_appointment_conflict(
      p_org_id, p_barber_membership_id, p_start_time, p_end_time
    )
  LOOP
    RAISE EXCEPTION 'Conflito detectado: % (%)', v_conflict.conflict_type, v_conflict.conflicting_title;
  END LOOP;

  -- Criar o agendamento
  INSERT INTO calendar_events (
    organization_id, title, description, start_at, end_at, all_day,
    barber_service_id, assigned_barber_id, customer_id, status,
    total_price, notes, created_by, color
  ) VALUES (
    p_org_id, p_title, NULL, p_start_time, p_end_time, false,
    p_service_id, p_barber_membership_id, p_customer_id, p_status,
    p_total_price, p_notes, COALESCE(p_created_by, auth.uid()), '#0866E8'
  ) RETURNING id INTO v_appointment_id;

  RETURN v_appointment_id;
END;
$$;

CREATE OR REPLACE FUNCTION validate_schedule_against_general(
  p_org_id UUID,
  p_membership_id UUID,
  p_day_of_week INT,
  p_start_time TIME,
  p_end_time TIME,
  p_lunch_start TIME DEFAULT NULL,
  p_lunch_end TIME DEFAULT NULL
) RETURNS TABLE (
  is_valid BOOLEAN,
  error_message TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings RECORD;
BEGIN
  PERFORM assert_org_permission(p_org_id,'schedules.manage');

  -- Buscar configurações gerais da barbearia
  SELECT * INTO v_settings
  FROM barbershop_settings
  WHERE organization_id = p_org_id;

  -- Se não há settings configurados, validar apenas consistência interna
  IF v_settings IS NULL THEN
    IF p_end_time <= p_start_time THEN
      is_valid := false;
      error_message := 'Horário final deve ser posterior ao inicial';
      RETURN NEXT;
      RETURN;
    END IF;
    is_valid := true;
    error_message := NULL;
    RETURN NEXT;
    RETURN;
  END IF;

  -- Validar horário mínimo e máximo geral
  IF v_settings.opening_time IS NOT NULL AND p_start_time < v_settings.opening_time THEN
    is_valid := false;
    error_message := format('Horário inicial (%s) é anterior à abertura da barbearia (%s)', p_start_time, v_settings.opening_time);
    RETURN NEXT;
    RETURN;
  END IF;

  IF v_settings.closing_time IS NOT NULL AND p_end_time > v_settings.closing_time THEN
    is_valid := false;
    error_message := format('Horário final (%s) é posterior ao fechamento da barbearia (%s)', p_end_time, v_settings.closing_time);
    RETURN NEXT;
    RETURN;
  END IF;

  -- Validar intervalo de almoço
  IF p_lunch_start IS NOT NULL AND p_lunch_end IS NOT NULL THEN
    IF p_lunch_end <= p_lunch_start THEN
      is_valid := false;
      error_message := 'Fim do almoço deve ser posterior ao início';
      RETURN NEXT;
      RETURN;
    END IF;
    IF p_lunch_start < p_start_time OR p_lunch_end > p_end_time THEN
      is_valid := false;
      error_message := 'Intervalo de almoço deve estar dentro do expediente';
      RETURN NEXT;
      RETURN;
    END IF;
  END IF;

  is_valid := true;
  error_message := NULL;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION change_appointment_status(
  p_event_id UUID,
  p_new_status TEXT,
  p_reason TEXT DEFAULT NULL,
  p_changed_by UUID DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_current_status TEXT;
  v_org_id UUID;
  v_valid_transitions TEXT[];
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM calendar_events WHERE id=p_event_id),'appointments.manage');

  -- Buscar status atual e org
  SELECT status, organization_id INTO v_current_status, v_org_id
  FROM calendar_events
  WHERE id = p_event_id;

  IF v_current_status IS NULL THEN
    RAISE EXCEPTION 'Agendamento não encontrado: %', p_event_id;
  END IF;

  -- Validar transições permitidas
  CASE v_current_status
    WHEN 'scheduled' THEN v_valid_transitions := ARRAY['confirmed', 'cancelled', 'no_show'];
    WHEN 'confirmed' THEN v_valid_transitions := ARRAY['arrived', 'cancelled', 'no_show', 'scheduled'];
    WHEN 'arrived' THEN v_valid_transitions := ARRAY['in_progress', 'cancelled', 'no_show'];
    WHEN 'in_progress' THEN v_valid_transitions := ARRAY['completed', 'cancelled'];
    WHEN 'completed' THEN v_valid_transitions := ARRAY['cancelled']; -- permite estorno
    WHEN 'cancelled' THEN v_valid_transitions := ARRAY['scheduled']; -- permite reabrir
    WHEN 'no_show' THEN v_valid_transitions := ARRAY['scheduled']; -- permite reabrir
    ELSE v_valid_transitions := ARRAY[]::TEXT[];
  END CASE;

  IF NOT (p_new_status = ANY(v_valid_transitions)) THEN
    RAISE EXCEPTION 'Transição inválida: % → %. Permitido: %', v_current_status, p_new_status, array_to_string(v_valid_transitions, ', ');
  END IF;

  -- Atualizar status e timestamps
  UPDATE calendar_events
  SET
    status = p_new_status,
    confirmed_at = CASE WHEN p_new_status = 'confirmed' AND confirmed_at IS NULL THEN now() ELSE confirmed_at END,
    cancelled_at = CASE WHEN p_new_status = 'cancelled' AND cancelled_at IS NULL THEN now() ELSE cancelled_at END,
    cancellation_reason = CASE WHEN p_new_status = 'cancelled' THEN COALESCE(p_reason, cancellation_reason) ELSE cancellation_reason END,
    completed_at = CASE WHEN p_new_status = 'completed' AND completed_at IS NULL THEN now() ELSE completed_at END,
    updated_at = now()
  WHERE id = p_event_id;

  -- Registrar no histórico
  INSERT INTO appointment_status_history (
    organization_id, calendar_event_id, previous_status, new_status, changed_by, reason
  ) VALUES (
    v_org_id, p_event_id, v_current_status, p_new_status, COALESCE(p_changed_by, auth.uid()), p_reason
  );
END;
$$;

CREATE OR REPLACE FUNCTION get_appointments_with_details(
  p_org_id UUID,
  p_start_date TIMESTAMPTZ DEFAULT NULL,
  p_end_date TIMESTAMPTZ DEFAULT NULL,
  p_barber_id UUID DEFAULT NULL,
  p_status TEXT DEFAULT NULL,
  p_limit INT DEFAULT 100
) RETURNS TABLE (
  event_id UUID,
  title TEXT,
  description TEXT,
  start_at TIMESTAMPTZ,
  end_at TIMESTAMPTZ,
  status TEXT,
  origin TEXT,
  total_price DECIMAL,
  notes TEXT,
  confirmed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancellation_reason TEXT,
  completed_at TIMESTAMPTZ,
  barber_name TEXT,
  barber_avatar TEXT,
  service_name TEXT,
  service_duration INT,
  customer_name TEXT,
  customer_phone TEXT,
  customer_email TEXT,
  creator_name TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'appointments.manage');

  RETURN QUERY
  SELECT
    ce.id,
    ce.title,
    ce.description,
    ce.start_at,
    ce.end_at,
    ce.status,
    ce.origin,
    ce.total_price,
    ce.notes,
    ce.confirmed_at,
    ce.cancelled_at,
    ce.cancellation_reason,
    ce.completed_at,
    bp.full_name AS barber_name,
    bp.avatar_url AS barber_avatar,
    bs.name AS service_name,
    bs.duration_minutes AS service_duration,
    cp.full_name AS customer_name,
    cp.phone AS customer_phone,
    cp.email AS customer_email,
    crp.full_name AS creator_name
  FROM calendar_events ce
  LEFT JOIN memberships bm ON bm.id = ce.assigned_barber_id
  LEFT JOIN profiles bp ON bp.id = bm.user_id
  LEFT JOIN barber_services bs ON bs.id = ce.barber_service_id
  LEFT JOIN profiles cp ON cp.id = ce.customer_id
  LEFT JOIN profiles crp ON crp.id = ce.created_by
  WHERE ce.organization_id = p_org_id
    AND (p_start_date IS NULL OR ce.start_at >= p_start_date)
    AND (p_end_date IS NULL OR ce.start_at <= p_end_date)
    AND (p_barber_id IS NULL OR ce.assigned_barber_id = p_barber_id)
    AND (p_status IS NULL OR ce.status = p_status)
  ORDER BY ce.start_at ASC
  LIMIT p_limit;
END;
$$;

CREATE OR REPLACE FUNCTION add_payment_to_order(
  p_order_id UUID,
  p_payment_method TEXT,
  p_amount DECIMAL,
  p_change_amount DECIMAL DEFAULT 0,
  p_reference TEXT DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id UUID;
  v_total DECIMAL;
  v_paid DECIMAL;
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM orders WHERE id=p_order_id),'payments.register_inbound');

  -- Buscar org e total da comanda
  SELECT o.organization_id, o.total INTO v_org_id, v_total
  FROM orders o WHERE o.id = p_order_id;

  IF v_org_id IS NULL THEN
    RAISE EXCEPTION 'Comanda não encontrada: %', p_order_id;
  END IF;

  -- Inserir pagamento
  INSERT INTO order_payments (
    organization_id, order_id, payment_method, amount, change_amount, reference, created_by
  ) VALUES (
    v_org_id, p_order_id, p_payment_method, p_amount, COALESCE(p_change_amount, 0), p_reference, auth.uid()
  );

  -- Calcular total pago
  SELECT COALESCE(SUM(amount), 0) INTO v_paid
  FROM order_payments WHERE order_id = p_order_id;

  -- Atualizar status da comanda baseado no total pago
  IF v_paid >= v_total THEN
    UPDATE orders SET
      payment_method = CASE
        WHEN (SELECT COUNT(*) FROM order_payments WHERE order_id = p_order_id) = 1
        THEN p_payment_method
        ELSE 'multiple'
      END,
      status = CASE WHEN status = 'open' OR status = 'in_progress' THEN 'completed' ELSE status END,
      completed_at = CASE WHEN status != 'completed' THEN now() ELSE completed_at END,
      updated_at = now()
    WHERE id = p_order_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION release_stock_for_order(
  p_order_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_reservation RECORD;
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM orders WHERE id=p_order_id),'inventory.adjust');

  FOR v_reservation IN
    SELECT product_id, quantity
    FROM order_item_stock_reservations
    WHERE order_id = p_order_id AND status = 'reserved'
  LOOP
    -- Devolver estoque
    UPDATE products
    SET stock_quantity = stock_quantity + v_reservation.quantity,
        updated_at = now()
    WHERE id = v_reservation.product_id;

    -- Marcar reserva como liberada
    UPDATE order_item_stock_reservations
    SET status = 'released', updated_at = now()
    WHERE order_id = p_order_id
      AND product_id = v_reservation.product_id
      AND status = 'reserved';
  END LOOP;

  -- Desmarcar flag de estoque
  UPDATE orders SET stock_reserved = false, updated_at = now()
  WHERE id = p_order_id;
END;
$$;

CREATE OR REPLACE FUNCTION consume_stock_for_order(
  p_order_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM orders WHERE id=p_order_id),'inventory.adjust');

  UPDATE order_item_stock_reservations
  SET status = 'consumed', updated_at = now()
  WHERE order_id = p_order_id AND status = 'reserved';
END;
$$;

CREATE OR REPLACE FUNCTION link_appointment_to_order(
  p_order_id UUID,
  p_appointment_id UUID
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM orders WHERE id=p_order_id),'appointments.manage');

  UPDATE orders
  SET linked_appointment_id = p_appointment_id, updated_at = now()
  WHERE id = p_order_id;

  -- Atualizar status do agendamento para in_progress se estiver confirmed/arrived
  UPDATE calendar_events
  SET status = 'in_progress', updated_at = now()
  WHERE id = p_appointment_id
    AND status IN ('confirmed', 'arrived');
END;
$$;

CREATE OR REPLACE FUNCTION generate_receivable_from_completed_order(
  p_order_id UUID
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order RECORD;
  v_receivable_id UUID;
  v_customer_name TEXT;
BEGIN
  PERFORM assert_org_permission((SELECT organization_id FROM orders WHERE id=p_order_id),'receivables.view');

  -- Buscar comanda completada
  SELECT o.*, c.full_name AS customer_name_display
  INTO v_order
  FROM orders o
  LEFT JOIN profiles c ON c.id = o.customer_id
  WHERE o.id = p_order_id
    AND o.status = 'completed'
    AND o.receivable_generated = false
    AND o.total > 0;

  IF v_order IS NULL THEN
    RETURN NULL; -- Já gerado ou não elegível
  END IF;

  v_customer_name := COALESCE(v_order.customer_name_display, 'Cliente avulso');

  -- Criar recebível
  INSERT INTO receivables (
    organization_id,
    customer_id,
    order_id,
    description,
    original_amount,
    issue_date,
    due_date,
    status,
    created_by
  ) VALUES (
    v_order.organization_id,
    v_order.customer_id,
    v_order.id,
    'Comanda #' || LEFT(v_order.id::text, 8) || ' — ' || v_customer_name,
    v_order.total,
    CURRENT_DATE,
    CURRENT_DATE + INTERVAL '30 days',
    CASE WHEN v_order.payment_method IN ('cash', 'pix', 'debit') THEN 'received' ELSE 'open' END,
    v_order.created_by
  ) RETURNING id INTO v_receivable_id;

  -- Se pagamento foi à vista, criar alocação automática
  IF v_order.payment_method IN ('cash', 'pix', 'debit') THEN
    INSERT INTO payment_allocations (
      organization_id,
      receivable_id,
      amount,
      allocated_at
    ) VALUES (
      v_order.organization_id,
      v_receivable_id,
      v_order.total,
      now()
    );

    UPDATE receivables
    SET amount_received = v_order.total,
        status = 'received',
        received_at = now()
    WHERE id = v_receivable_id;
  END IF;

  -- Marcar ordem como processada
  UPDATE orders
  SET receivable_generated = true,
      receivable_id = v_receivable_id,
      updated_at = now()
  WHERE id = p_order_id;

  RETURN v_receivable_id;
END;
$$;

CREATE OR REPLACE FUNCTION generate_monthly_closing(
  p_org_id UUID,
  p_year INT,
  p_month INT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_closing_id UUID;
  v_start DATE;
  v_end DATE;
  v_total_income DECIMAL;
  v_total_expense DECIMAL;
  v_receivables_received DECIMAL;
  v_payables_paid DECIMAL;
  v_commissions_total DECIMAL;
  v_orders_count INT;
  v_appointments_count INT;
  v_closing_balance DECIMAL;
BEGIN
  PERFORM assert_org_permission(p_org_id,'orders.edit');

  v_start := make_date(p_year, p_month, 1);
  v_end := (v_start + INTERVAL '1 month') - INTERVAL '1 day';

  -- Total income (transações positivas no período)
  SELECT COALESCE(SUM(amount), 0) INTO v_total_income
  FROM financial_transactions
  WHERE organization_id = p_org_id
    AND amount > 0
    AND occurred_at >= v_start::timestamptz
    AND occurred_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Total expense (transações negativas no período)
  SELECT COALESCE(SUM(ABS(amount)), 0) INTO v_total_expense
  FROM financial_transactions
  WHERE organization_id = p_org_id
    AND amount < 0
    AND occurred_at >= v_start::timestamptz
    AND occurred_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Recebíveis recebidos no período
  SELECT COALESCE(SUM(amount_received), 0) INTO v_receivables_received
  FROM receivables
  WHERE organization_id = p_org_id
    AND status IN ('received', 'partially_received')
    AND received_at >= v_start::timestamptz
    AND received_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Pagáveis pagos no período
  SELECT COALESCE(SUM(amount_paid), 0) INTO v_payables_paid
  FROM payables
  WHERE organization_id = p_org_id
    AND status IN ('paid', 'partially_paid')
    AND paid_at >= v_start::timestamptz
    AND paid_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Comissões totais no período
  SELECT COALESCE(SUM(commission_amount), 0) INTO v_commissions_total
  FROM barber_commissions
  WHERE organization_id = p_org_id
    AND created_at >= v_start::timestamptz
    AND created_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Contagem de pedidos completados
  SELECT COUNT(*) INTO v_orders_count
  FROM orders
  WHERE organization_id = p_org_id
    AND status = 'completed'
    AND completed_at >= v_start::timestamptz
    AND completed_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Contagem de agendamentos completados
  SELECT COUNT(*) INTO v_appointments_count
  FROM calendar_events
  WHERE organization_id = p_org_id
    AND status = 'completed'
    AND completed_at >= v_start::timestamptz
    AND completed_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Saldo de fechamento = saldo acumulado até o fim do período
  SELECT COALESCE(SUM(amount), 0) INTO v_closing_balance
  FROM financial_transactions
  WHERE organization_id = p_org_id
    AND occurred_at < (v_end + INTERVAL '1 day')::timestamptz;

  -- Upsert do fechamento
  INSERT INTO financial_monthly_closings (
    organization_id, period_year, period_month,
    total_income, total_expense, net_flow,
    receivables_received, payables_paid, commissions_total,
    orders_count, appointments_count, closing_balance
  ) VALUES (
    p_org_id, p_year, p_month,
    v_total_income, v_total_expense, v_total_income - v_total_expense,
    v_receivables_received, v_payables_paid, v_commissions_total,
    v_orders_count, v_appointments_count, v_closing_balance
  )
  ON CONFLICT (organization_id, period_year, period_month)
  DO UPDATE SET
    total_income = EXCLUDED.total_income,
    total_expense = EXCLUDED.total_expense,
    net_flow = EXCLUDED.net_flow,
    receivables_received = EXCLUDED.receivables_received,
    payables_paid = EXCLUDED.payables_paid,
    commissions_total = EXCLUDED.commissions_total,
    orders_count = EXCLUDED.orders_count,
    appointments_count = EXCLUDED.appointments_count,
    closing_balance = EXCLUDED.closing_balance,
    updated_at = now()
  RETURNING id INTO v_closing_id;

  RETURN v_closing_id;
END;
$$;

CREATE OR REPLACE FUNCTION queue_automation_notification(
 p_org_id UUID,
 p_event_type TEXT,
 p_recipient_id UUID,
 p_recipient_phone TEXT,
 p_recipient_email TEXT,
 p_reference_id UUID DEFAULT NULL,
 p_metadata JSONB DEFAULT '{}'::jsonb
) RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
 v_rule RECORD;
 v_template RECORD;
 v_queued INT := 0;
 v_scheduled_at TIMESTAMPTZ;
BEGIN
  PERFORM assert_org_permission(p_org_id,'automations.manage');

 FOR v_rule IN
 SELECT ar.*, nt.body, nt.subject, nt.variables
 FROM automation_rules ar
 LEFT JOIN notification_templates nt ON nt.id = ar.template_id
 WHERE ar.organization_id = p_org_id
 AND ar.event_type = p_event_type
 AND ar.is_active = true
 LOOP
 -- Calcular delay
 v_scheduled_at := CASE
 WHEN v_rule.delay_minutes > 0 THEN now() + (v_rule.delay_minutes || ' minutes')::INTERVAL
 ELSE now()
 END;

 -- Verificar limite diário
 IF v_rule.max_per_day IS NOT NULL THEN
 IF (
 SELECT COUNT(*) FROM notification_logs
 WHERE organization_id = p_org_id
 AND automation_rule_id = v_rule.id
 AND created_at >= CURRENT_DATE::timestamptz
 ) >= v_rule.max_per_day THEN
 CONTINUE; -- Pular se atingiu limite
 END IF;
 END IF;

 -- Inserir na fila
 INSERT INTO notification_logs (
 organization_id, template_id, channel,
 recipient_type, recipient_id, recipient_phone, recipient_email,
 event_type, event_reference_id, status,
 scheduled_at, metadata, automation_rule_id
 ) VALUES (
 p_org_id, v_rule.template_id, v_rule.channel,
 'customer', p_recipient_id, p_recipient_phone, p_recipient_email,
 p_event_type, p_reference_id, 'pending',
 v_scheduled_at, COALESCE(p_metadata, '{}'::jsonb), v_rule.id
 );

 -- Atualizar contador da regra
 UPDATE automation_rules
 SET last_triggered_at = now(),
 trigger_count = trigger_count + 1
 WHERE id = v_rule.id;

 v_queued := v_queued + 1;
 END LOOP;

 RETURN v_queued;
END;
$$;

CREATE OR REPLACE FUNCTION get_pending_automation_events(
 p_org_id UUID
) RETURNS TABLE (
 event_type TEXT,
 recipient_id UUID,
 recipient_phone TEXT,
 recipient_email TEXT,
 reference_id UUID,
 metadata JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'automations.manage');

 RETURN QUERY
 -- Lembretes de agendamento 24h antes
 SELECT
 'appointment_reminder_24h'::TEXT,
 ce.customer_id,
 cp.phone,
 cp.email,
 ce.id,
 jsonb_build_object(
 'appointment_title', ce.title,
 'start_at', ce.start_at,
 'barber_name', bp.full_name,
 'service_name', bs.name
 )
 FROM calendar_events ce
 LEFT JOIN profiles cp ON cp.id = ce.customer_id
 LEFT JOIN memberships bm ON bm.id = ce.assigned_barber_id
 LEFT JOIN profiles bp ON bp.id = bm.user_id
 LEFT JOIN barber_services bs ON bs.id = ce.barber_service_id
 WHERE ce.organization_id = p_org_id
 AND ce.status IN ('scheduled', 'confirmed')
 AND ce.start_at BETWEEN now() + INTERVAL '23 hours' AND now() + INTERVAL '25 hours'
 AND ce.customer_id IS NOT NULL
 AND NOT EXISTS (
 SELECT 1 FROM notification_logs nl
 WHERE nl.organization_id = p_org_id
 AND nl.event_type = 'appointment_reminder_24h'
 AND nl.event_reference_id = ce.id
 AND nl.created_at >= CURRENT_DATE::timestamptz
 )

 UNION ALL

 -- Assinaturas expirando em 7 dias
 SELECT
 'subscription_expiring_7d'::TEXT,
 cs.customer_profile_id,
 cp.phone,
 cp.email,
 cs.id,
 jsonb_build_object(
 'plan_name', sp.name,
 'price', sp.price,
 'due_date', cs.current_period_end
 )
 FROM client_subscriptions cs
 JOIN subscription_plans sp ON sp.id = cs.subscription_plan_id
 LEFT JOIN profiles cp ON cp.id = cs.customer_profile_id
 WHERE cs.organization_id = p_org_id
 AND cs.status IN ('active', 'trial')
 AND cs.current_period_end BETWEEN CURRENT_DATE + 6 AND CURRENT_DATE + 8
 AND NOT EXISTS (
 SELECT 1 FROM notification_logs nl
 WHERE nl.organization_id = p_org_id
 AND nl.event_type = 'subscription_expiring_7d'
 AND nl.event_reference_id = cs.id
 AND nl.created_at >= CURRENT_DATE::timestamptz - INTERVAL '6 days'
 )

 UNION ALL

 -- Assinaturas expirando em 3 dias
 SELECT
 'subscription_expiring_3d'::TEXT,
 cs.customer_profile_id,
 cp.phone,
 cp.email,
 cs.id,
 jsonb_build_object(
 'plan_name', sp.name,
 'price', sp.price,
 'due_date', cs.current_period_end
 )
 FROM client_subscriptions cs
 JOIN subscription_plans sp ON sp.id = cs.subscription_plan_id
 LEFT JOIN profiles cp ON cp.id = cs.customer_profile_id
 WHERE cs.organization_id = p_org_id
 AND cs.status IN ('active', 'trial')
 AND cs.current_period_end BETWEEN CURRENT_DATE + 2 AND CURRENT_DATE + 4
 AND NOT EXISTS (
 SELECT 1 FROM notification_logs nl
 WHERE nl.organization_id = p_org_id
 AND nl.event_type = 'subscription_expiring_3d'
 AND nl.event_reference_id = cs.id
 AND nl.created_at >= CURRENT_DATE::timestamptz - INTERVAL '2 days'
 );
END;
$$;

CREATE OR REPLACE FUNCTION get_dashboard_kpis(p_org_id UUID)
RETURNS TABLE (
  today_appointments BIGINT,
  week_appointments BIGINT,
  month_revenue DECIMAL,
  month_new_customers BIGINT,
  pending_receivables DECIMAL,
  overdue_receivables DECIMAL,
  low_stock_products BIGINT,
  active_subscriptions BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_today_start TIMESTAMPTZ := CURRENT_DATE::timestamptz;
  v_week_start TIMESTAMPTZ := (CURRENT_DATE - EXTRACT(DOW FROM CURRENT_DATE)::int)::timestamptz;
  v_month_start TIMESTAMPTZ := DATE_TRUNC('month', CURRENT_DATE)::timestamptz;
BEGIN
  PERFORM assert_org_permission(p_org_id,'dashboard.view');

  -- Agendamentos hoje
  SELECT COUNT(*) INTO today_appointments
  FROM calendar_events
  WHERE organization_id = p_org_id
    AND start_at >= v_today_start
    AND start_at < v_today_start + INTERVAL '1 day'
    AND status NOT IN ('cancelled', 'no_show');

  -- Agendamentos esta semana
  SELECT COUNT(*) INTO week_appointments
  FROM calendar_events
  WHERE organization_id = p_org_id
    AND start_at >= v_week_start
    AND start_at < v_week_start + INTERVAL '7 days'
    AND status NOT IN ('cancelled', 'no_show');

  -- Receita do mês
  SELECT COALESCE(SUM(total), 0) INTO month_revenue
  FROM orders
  WHERE organization_id = p_org_id
    AND status = 'completed'
    AND completed_at >= v_month_start;

  -- Novos clientes no mês
  SELECT COUNT(*) INTO month_new_customers
  FROM profiles
  WHERE organization_id = p_org_id
    AND created_at >= v_month_start;

  -- Recebíveis pendentes
  SELECT COALESCE(SUM(original_amount - COALESCE(amount_received, 0)), 0) INTO pending_receivables
  FROM receivables
  WHERE organization_id = p_org_id
    AND status IN ('open', 'partially_received');

  -- Recebíveis atrasados
  SELECT COALESCE(SUM(original_amount - COALESCE(amount_received, 0)), 0) INTO overdue_receivables
  FROM receivables
  WHERE organization_id = p_org_id
    AND status IN ('open', 'partially_received')
    AND due_date < CURRENT_DATE;

  -- Produtos com estoque baixo
  SELECT COUNT(*) INTO low_stock_products
  FROM products
  WHERE organization_id = p_org_id
    AND is_active = true
    AND stock_quantity <= min_stock_level;

  -- Assinaturas ativas
  SELECT COUNT(*) INTO active_subscriptions
  FROM client_subscriptions
  WHERE organization_id = p_org_id
    AND status = 'active';

  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION query_receivables_aging(p_org_id UUID)
RETURNS TABLE (
  aging_bucket TEXT,
  outstanding_amount NUMERIC,
  receivable_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'receivables.view');

  -- Verifica se o usuário autenticado é membro da organização
  IF NOT EXISTS (
    SELECT 1 FROM organization_members
    WHERE organization_id = p_org_id AND user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Acesso negado à organização';
  END IF;

  RETURN QUERY
  SELECT
    CASE
      WHEN r.due_date >= CURRENT_DATE THEN 'current'
      WHEN CURRENT_DATE - r.due_date <= 30 THEN '1_30_days'
      WHEN CURRENT_DATE - r.due_date <= 60 THEN '31_60_days'
      WHEN CURRENT_DATE - r.due_date <= 90 THEN '61_90_days'
      ELSE '90_plus_days'
    END AS aging_bucket,
    SUM(r.original_amount - r.amount_received) AS outstanding_amount,
    COUNT(*)::BIGINT AS receivable_count
  FROM receivables r
  WHERE r.organization_id = p_org_id
    AND r.status NOT IN ('cancelled', 'received')
    AND (r.original_amount - r.amount_received) > 0.01
  GROUP BY
    CASE
      WHEN r.due_date >= CURRENT_DATE THEN 'current'
      WHEN CURRENT_DATE - r.due_date <= 30 THEN '1_30_days'
      WHEN CURRENT_DATE - r.due_date <= 60 THEN '31_60_days'
      WHEN CURRENT_DATE - r.due_date <= 90 THEN '61_90_days'
      ELSE '90_plus_days'
    END
  ORDER BY
    CASE
      WHEN r.due_date >= CURRENT_DATE THEN 0
      WHEN CURRENT_DATE - r.due_date <= 30 THEN 1
      WHEN CURRENT_DATE - r.due_date <= 60 THEN 2
      WHEN CURRENT_DATE - r.due_date <= 90 THEN 3
      ELSE 4
    END;
END;
$$;

CREATE OR REPLACE FUNCTION create_public_calendar_event(
  p_organization_id UUID,
  p_title TEXT,
  p_description TEXT,
  p_start_at TIMESTAMPTZ,
  p_end_at TIMESTAMPTZ,
  p_barber_service_id UUID,
  p_assigned_barber_id UUID,
  p_total_price NUMERIC,
  p_status TEXT,
  p_notes TEXT,
  p_created_by UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_event_id UUID;
BEGIN
  PERFORM assert_org_permission(p_organization_id,'orders.edit');

  INSERT INTO calendar_events (
    organization_id,
    title,
    description,
    start_at,
    end_at,
    all_day,
    barber_service_id,
    assigned_barber_id,
    total_price,
    status,
    origin,
    notes,
    confirmed_at,
    created_by
  ) VALUES (
    p_organization_id,
    p_title,
    p_description,
    p_start_at,
    p_end_at,
    false,
    p_barber_service_id,
    p_assigned_barber_id,
    p_total_price,
    p_status,
    'landing_page',
    p_notes,
    now(),
    p_created_by
  )
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$$;

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='customers' LOOP EXECUTE format('DROP POLICY %I ON public.customers',r.policyname); END LOOP; END $$;
CREATE POLICY audit_customers_select ON customers FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'customers.view'));
CREATE POLICY audit_customers_insert ON customers FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'customers.create'));
CREATE POLICY audit_customers_update ON customers FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'customers.edit')) WITH CHECK (has_permission(organization_id,auth.uid(),'customers.edit'));
CREATE POLICY audit_customers_delete ON customers FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'customers.delete'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='leads' LOOP EXECUTE format('DROP POLICY %I ON public.leads',r.policyname); END LOOP; END $$;
CREATE POLICY audit_leads_select ON leads FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'leads.view'));
CREATE POLICY audit_leads_insert ON leads FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'leads.create'));
CREATE POLICY audit_leads_update ON leads FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'leads.edit')) WITH CHECK (has_permission(organization_id,auth.uid(),'leads.edit'));
CREATE POLICY audit_leads_delete ON leads FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'leads.delete'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='products' LOOP EXECUTE format('DROP POLICY %I ON public.products',r.policyname); END LOOP; END $$;
CREATE POLICY audit_products_select ON products FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'products.view'));
CREATE POLICY audit_products_insert ON products FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'products.create'));
CREATE POLICY audit_products_update ON products FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'products.edit')) WITH CHECK (has_permission(organization_id,auth.uid(),'products.edit'));
CREATE POLICY audit_products_delete ON products FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'products.delete'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='orders' LOOP EXECUTE format('DROP POLICY %I ON public.orders',r.policyname); END LOOP; END $$;
CREATE POLICY audit_orders_select ON orders FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'orders.view'));
CREATE POLICY audit_orders_insert ON orders FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'orders.create'));
CREATE POLICY audit_orders_update ON orders FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'orders.edit')) WITH CHECK (has_permission(organization_id,auth.uid(),'orders.edit'));
CREATE POLICY audit_orders_delete ON orders FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'orders.delete'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='order_items' LOOP EXECUTE format('DROP POLICY %I ON public.order_items',r.policyname); END LOOP; END $$;
CREATE POLICY audit_order_items_select ON order_items FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'orders.view'));
CREATE POLICY audit_order_items_insert ON order_items FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'orders.edit'));
CREATE POLICY audit_order_items_update ON order_items FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'orders.edit')) WITH CHECK (has_permission(organization_id,auth.uid(),'orders.edit'));
CREATE POLICY audit_order_items_delete ON order_items FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'orders.edit'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='financial_accounts' LOOP EXECUTE format('DROP POLICY %I ON public.financial_accounts',r.policyname); END LOOP; END $$;
CREATE POLICY audit_financial_accounts_select ON financial_accounts FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'accounts.view'));
CREATE POLICY audit_financial_accounts_insert ON financial_accounts FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'accounts.manage'));
CREATE POLICY audit_financial_accounts_update ON financial_accounts FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'accounts.manage')) WITH CHECK (has_permission(organization_id,auth.uid(),'accounts.manage'));
CREATE POLICY audit_financial_accounts_delete ON financial_accounts FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'accounts.manage'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='financial_categories' LOOP EXECUTE format('DROP POLICY %I ON public.financial_categories',r.policyname); END LOOP; END $$;
CREATE POLICY audit_financial_categories_select ON financial_categories FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'categories.view'));
CREATE POLICY audit_financial_categories_insert ON financial_categories FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'categories.manage'));
CREATE POLICY audit_financial_categories_update ON financial_categories FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'categories.manage')) WITH CHECK (has_permission(organization_id,auth.uid(),'categories.manage'));
CREATE POLICY audit_financial_categories_delete ON financial_categories FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'categories.manage'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='receivables' LOOP EXECUTE format('DROP POLICY %I ON public.receivables',r.policyname); END LOOP; END $$;
CREATE POLICY audit_receivables_select ON receivables FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'receivables.view'));
CREATE POLICY audit_receivables_insert ON receivables FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'receivables.create'));
CREATE POLICY audit_receivables_update ON receivables FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'receivables.edit')) WITH CHECK (has_permission(organization_id,auth.uid(),'receivables.edit'));
CREATE POLICY audit_receivables_delete ON receivables FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'receivables.edit'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='payables' LOOP EXECUTE format('DROP POLICY %I ON public.payables',r.policyname); END LOOP; END $$;
CREATE POLICY audit_payables_select ON payables FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'payables.view'));
CREATE POLICY audit_payables_insert ON payables FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'payables.create'));
CREATE POLICY audit_payables_update ON payables FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'payables.edit')) WITH CHECK (has_permission(organization_id,auth.uid(),'payables.edit'));
CREATE POLICY audit_payables_delete ON payables FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'payables.edit'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='financial_payments' LOOP EXECUTE format('DROP POLICY %I ON public.financial_payments',r.policyname); END LOOP; END $$;
CREATE POLICY audit_financial_payments_select ON financial_payments FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'transactions.view'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='financial_transactions' LOOP EXECUTE format('DROP POLICY %I ON public.financial_transactions',r.policyname); END LOOP; END $$;
CREATE POLICY audit_financial_transactions_select ON financial_transactions FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'transactions.view'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='payment_allocations' LOOP EXECUTE format('DROP POLICY %I ON public.payment_allocations',r.policyname); END LOOP; END $$;
CREATE POLICY audit_payment_allocations_select ON payment_allocations FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'transactions.view'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='order_payments' LOOP EXECUTE format('DROP POLICY %I ON public.order_payments',r.policyname); END LOOP; END $$;
CREATE POLICY audit_order_payments_select ON order_payments FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'orders.view'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='barber_services' LOOP EXECUTE format('DROP POLICY %I ON public.barber_services',r.policyname); END LOOP; END $$;
CREATE POLICY audit_barber_services_select ON barber_services FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'services.view'));
CREATE POLICY audit_barber_services_insert ON barber_services FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'services.manage'));
CREATE POLICY audit_barber_services_update ON barber_services FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'services.manage')) WITH CHECK (has_permission(organization_id,auth.uid(),'services.manage'));
CREATE POLICY audit_barber_services_delete ON barber_services FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'services.manage'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='calendar_events' LOOP EXECUTE format('DROP POLICY %I ON public.calendar_events',r.policyname); END LOOP; END $$;
CREATE POLICY audit_calendar_events_select ON calendar_events FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'appointments.view'));
CREATE POLICY audit_calendar_events_insert ON calendar_events FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'appointments.manage'));
CREATE POLICY audit_calendar_events_update ON calendar_events FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'appointments.manage')) WITH CHECK (has_permission(organization_id,auth.uid(),'appointments.manage'));
CREATE POLICY audit_calendar_events_delete ON calendar_events FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'appointments.manage'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='public_bookings' LOOP EXECUTE format('DROP POLICY %I ON public.public_bookings',r.policyname); END LOOP; END $$;
CREATE POLICY audit_public_bookings_select ON public_bookings FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'appointments.view'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='barber_schedules' LOOP EXECUTE format('DROP POLICY %I ON public.barber_schedules',r.policyname); END LOOP; END $$;
CREATE POLICY audit_barber_schedules_select ON barber_schedules FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'schedules.view'));
CREATE POLICY audit_barber_schedules_insert ON barber_schedules FOR INSERT TO authenticated WITH CHECK (has_permission(organization_id,auth.uid(),'schedules.manage'));
CREATE POLICY audit_barber_schedules_update ON barber_schedules FOR UPDATE TO authenticated USING (has_permission(organization_id,auth.uid(),'schedules.manage')) WITH CHECK (has_permission(organization_id,auth.uid(),'schedules.manage'));
CREATE POLICY audit_barber_schedules_delete ON barber_schedules FOR DELETE TO authenticated USING (has_permission(organization_id,auth.uid(),'schedules.manage'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='cash_sessions' LOOP EXECUTE format('DROP POLICY %I ON public.cash_sessions',r.policyname); END LOOP; END $$;
CREATE POLICY audit_cash_sessions_select ON cash_sessions FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'cash.view'));

DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT policyname FROM pg_policies WHERE schemaname='public' AND tablename='cash_movements' LOOP EXECUTE format('DROP POLICY %I ON public.cash_movements',r.policyname); END LOOP; END $$;
CREATE POLICY audit_cash_movements_select ON cash_movements FOR SELECT TO authenticated USING (has_permission(organization_id,auth.uid(),'cash.view'));

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC,anon,authenticated;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon,authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
DO $$ DECLARE r RECORD; BEGIN FOR r IN SELECT oid::regprocedure AS signature FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname = ANY(ARRAY['is_member_of','has_permission','require_permission','is_platform_admin','next_document_number','adjust_inventory','reserve_stock','consume_reservations','release_reservations','register_payment','allocate_payment','reverse_payment','transfer_between_accounts','generate_receivables_from_order','log_audit','resolve_approval','next_purchase_number','next_receipt_number','confirm_goods_receipt','create_notification','complete_task','record_ai_usage','check_ai_quota','get_ai_usage_stats','check_entitlement','get_entitlement_limit','record_subscription_event','check_barber_availability','get_barber_available_slots','calculate_order_commissions','get_daily_cash_summary','check_public_availability','get_public_available_slots','get_subscription_summary','get_loyalty_summary','get_inactive_customers','generate_recurring_occurrences','get_pending_notifications','check_appointment_conflict','create_appointment_with_conflict_check','validate_schedule_against_general','change_appointment_status','get_appointments_with_details','add_payment_to_order','release_stock_for_order','consume_stock_for_order','link_appointment_to_order','generate_receivable_from_completed_order','generate_monthly_closing','queue_automation_notification','get_pending_automation_events','get_dashboard_kpis','query_receivables_aging','create_public_calendar_event']) LOOP EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',r.signature); END LOOP; END $$;
COMMIT;
