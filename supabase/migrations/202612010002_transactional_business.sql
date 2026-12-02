BEGIN;
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK(status IN ('draft','confirmed','preparing','open','in_progress','completed','cancelled'));
ALTER TABLE orders ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method TEXT;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE receivables ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE public_bookings ADD COLUMN IF NOT EXISTS calendar_event_id UUID REFERENCES calendar_events(id) ON DELETE SET NULL;
ALTER TABLE public_bookings ADD COLUMN IF NOT EXISTS token_expires_at TIMESTAMPTZ;
UPDATE public_bookings SET token_expires_at=LEAST(scheduled_at,now()+INTERVAL '48 hours') WHERE token_expires_at IS NULL;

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
  PERFORM assert_org_permission(p_org_id,'payments.reverse');
  PERFORM pg_advisory_xact_lock(hashtextextended(p_payment_id::text,0));
  SELECT id INTO v_reversal_id FROM financial_payments WHERE reversal_of=p_payment_id AND organization_id=p_org_id;
  IF FOUND THEN RETURN v_reversal_id; END IF;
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

  INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,occurred_at,payment_id,description,created_by)
  SELECT p_org_id,financial_account_id,'reversal',-amount,now(),v_reversal_id,coalesce(p_reason,'Estorno'),p_user_id FROM financial_transactions WHERE payment_id=p_payment_id AND organization_id=p_org_id;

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

-- Consistent gross revenue and a separate fee expense.
CREATE OR REPLACE FUNCTION register_payment(p_org_id UUID,p_account_id UUID,p_direction TEXT,p_method TEXT,p_gross_amount NUMERIC,p_fee_amount NUMERIC DEFAULT 0,p_paid_at TIMESTAMPTZ DEFAULT now(),p_description TEXT DEFAULT NULL,p_user_id UUID DEFAULT NULL,p_idempotency_key TEXT DEFAULT NULL)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result UUID; net NUMERIC:=p_gross_amount-p_fee_amount;
BEGIN
 PERFORM assert_org_permission(p_org_id,CASE WHEN p_direction='inbound' THEN 'payments.register_inbound' ELSE 'payments.register_outbound' END);
 IF net<=0 OR p_fee_amount<0 OR p_direction NOT IN ('inbound','outbound') THEN RAISE EXCEPTION 'Pagamento inválido'; END IF;
 IF NOT EXISTS(SELECT 1 FROM financial_accounts WHERE id=p_account_id AND organization_id=p_org_id AND is_active) THEN RAISE EXCEPTION 'Conta inválida'; END IF;
 IF auth.role()<>'service_role' AND p_user_id IS DISTINCT FROM auth.uid() THEN RAISE EXCEPTION 'Autor inválido'; END IF;
 IF p_idempotency_key IS NOT NULL THEN
  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||p_idempotency_key,0));
  SELECT id INTO result FROM financial_payments WHERE organization_id=p_org_id AND idempotency_key=p_idempotency_key;
  IF FOUND THEN RETURN result; END IF;
 END IF;
 INSERT INTO financial_payments(organization_id,financial_account_id,payment_direction,payment_method,gross_amount,fee_amount,net_amount,paid_at,description,created_by,idempotency_key)
 VALUES(p_org_id,p_account_id,p_direction,p_method,p_gross_amount,p_fee_amount,net,p_paid_at,p_description,p_user_id,p_idempotency_key) RETURNING id INTO result;
 INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,occurred_at,payment_id,description,created_by)
 VALUES(p_org_id,p_account_id,CASE WHEN p_direction='inbound' THEN 'income' ELSE 'expense' END,CASE WHEN p_direction='inbound' THEN p_gross_amount ELSE -net END,p_paid_at,result,p_description,p_user_id);
 IF p_fee_amount>0 THEN INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,occurred_at,payment_id,description,created_by)
 VALUES(p_org_id,p_account_id,'fee',-p_fee_amount,p_paid_at,result,coalesce(p_description,'')||' (taxa)',p_user_id); END IF;
 RETURN result;
END; $$;

CREATE OR REPLACE FUNCTION mutate_comanda_item(p_org_id UUID,p_user_id UUID,p_operation TEXT,p_order_id UUID,p_item_id UUID DEFAULT NULL,p_item JSONB DEFAULT '{}') RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord orders%ROWTYPE; item order_items%ROWTYPE; qty NUMERIC; price NUMERIC; disc NUMERIC;
BEGIN
 PERFORM assert_org_permission(p_org_id,'orders.edit');
 SELECT * INTO ord FROM orders WHERE id=p_order_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND OR ord.status NOT IN ('open','in_progress') THEN RAISE EXCEPTION 'Comanda não está aberta'; END IF;
 IF p_operation IN ('update','delete') THEN SELECT * INTO item FROM order_items WHERE id=p_item_id AND order_id=p_order_id AND organization_id=p_org_id; IF NOT FOUND THEN RAISE EXCEPTION 'Item não encontrado'; END IF; END IF;
 IF p_operation='delete' THEN DELETE FROM order_items WHERE id=item.id;
 ELSIF p_operation IN ('insert','update') THEN
  qty:=coalesce((p_item->>'quantity')::numeric,item.quantity,1); price:=coalesce((p_item->>'unit_price')::numeric,item.unit_price,0); disc:=coalesce((p_item->>'discount')::numeric,item.discount,0);
  IF qty<=0 OR price<0 OR disc<0 OR disc>qty*price THEN RAISE EXCEPTION 'Valores inválidos'; END IF;
  IF p_operation='insert' THEN
   INSERT INTO order_items(organization_id,order_id,product_id,description,quantity,unit_price,discount,total,notes)
   VALUES(p_org_id,p_order_id,nullif(p_item->>'product_id','')::uuid,p_item->>'description',qty,price,disc,round(qty*price-disc,2),p_item->>'notes');
  ELSE UPDATE order_items SET quantity=qty,unit_price=price,discount=disc,total=round(qty*price-disc,2),notes=CASE WHEN p_item?'notes' THEN p_item->>'notes' ELSE notes END WHERE id=item.id; END IF;
 ELSE RAISE EXCEPTION 'Operação inválida'; END IF;
 UPDATE orders SET subtotal=(SELECT coalesce(sum(total),0) FROM order_items WHERE order_id=p_order_id),total=greatest(0,(SELECT coalesce(sum(total),0) FROM order_items WHERE order_id=p_order_id)-discount+tax),status='in_progress' WHERE id=p_order_id;
 PERFORM log_audit(p_org_id,p_user_id,'comanda_item_'||p_operation,'orders','order',p_order_id);
END; $$;

CREATE OR REPLACE FUNCTION generate_receivable_from_completed_order(p_order_id UUID) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord orders%ROWTYPE; receipt UUID; paid RECORD; account UUID; payment UUID;
BEGIN
 SELECT * INTO ord FROM orders WHERE id=p_order_id FOR UPDATE;
 PERFORM assert_org_permission(ord.organization_id,'orders.edit');
 IF NOT FOUND OR ord.status<>'completed' OR ord.total<=0 THEN RETURN NULL; END IF;
 IF ord.receivable_generated THEN RETURN ord.receivable_id; END IF;
 INSERT INTO receivables(organization_id,customer_id,order_id,description,original_amount,issue_date,due_date,status,created_by)
 VALUES(ord.organization_id,ord.customer_id,ord.id,'Comanda '||ord.document_number,ord.total,current_date,current_date,'open',ord.created_by) RETURNING id INTO receipt;
 FOR paid IN SELECT * FROM order_payments WHERE order_id=ord.id LOOP
  INSERT INTO financial_accounts(organization_id,name,account_type) VALUES(ord.organization_id,CASE WHEN paid.payment_method='cash' THEN 'Caixa automático' ELSE 'Recebimentos automáticos' END,CASE WHEN paid.payment_method='cash' THEN 'cash' ELSE 'payment_account' END) ON CONFLICT(organization_id,name) DO NOTHING;
  SELECT id INTO account FROM financial_accounts WHERE organization_id=ord.organization_id AND name=CASE WHEN paid.payment_method='cash' THEN 'Caixa automático' ELSE 'Recebimentos automáticos' END;
  payment:=register_payment(ord.organization_id,account,'inbound',CASE paid.payment_method WHEN 'debit' THEN 'debit_card' WHEN 'credit' THEN 'credit_card' ELSE paid.payment_method END,paid.amount-paid.change_amount,0,paid.created_at,'Comanda '||ord.document_number,ord.created_by,'order-payment-'||paid.id);
  PERFORM allocate_payment(ord.organization_id,payment,receipt,NULL,paid.amount-paid.change_amount);
 END LOOP;
 UPDATE orders SET receivable_generated=true,receivable_id=receipt WHERE id=ord.id;
 RETURN receipt;
END; $$;

CREATE OR REPLACE FUNCTION complete_comanda(p_org_id UUID,p_user_id UUID,p_order_id UUID,p_discount NUMERIC,p_payments JSONB,p_notes TEXT DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord orders%ROWTYPE; line JSONB; due NUMERIC; received NUMERIC:=0; member UUID; method TEXT; count_payments INT:=0;
BEGIN
 PERFORM assert_org_permission(p_org_id,'orders.edit');
 SELECT * INTO ord FROM orders WHERE id=p_order_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Comanda não encontrada'; END IF;
 IF ord.status='completed' THEN RETURN; END IF;
 IF ord.status NOT IN ('open','in_progress') THEN RAISE EXCEPTION 'Comanda não está aberta'; END IF;
 IF p_discount<0 OR p_discount>ord.subtotal THEN RAISE EXCEPTION 'Desconto inválido'; END IF;
 due:=round(ord.subtotal-p_discount+ord.tax,2);
 IF jsonb_typeof(p_payments)<>'array' OR jsonb_array_length(p_payments)<1 THEN RAISE EXCEPTION 'Pagamento obrigatório'; END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
  method:=line->>'payment_method'; count_payments:=count_payments+1;
  IF method NOT IN ('cash','pix','debit','credit','other') OR (line->>'amount')::numeric<=0 OR coalesce((line->>'change_amount')::numeric,0)<0 OR (method<>'cash' AND coalesce((line->>'change_amount')::numeric,0)<>0) THEN RAISE EXCEPTION 'Pagamento inválido'; END IF;
  received:=received+(line->>'amount')::numeric-coalesce((line->>'change_amount')::numeric,0);
 END LOOP;
 IF abs(received+coalesce((SELECT sum(amount-change_amount) FROM order_payments WHERE order_id=ord.id),0)-due)>0.005 THEN RAISE EXCEPTION 'Pagamentos não correspondem ao total da comanda'; END IF;
 SELECT id INTO member FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND status='active';
 IF member IS NULL THEN RAISE EXCEPTION 'Autor não é membro ativo'; END IF;
 FOR line IN SELECT value FROM jsonb_array_elements(p_payments) LOOP
  INSERT INTO order_payments(organization_id,order_id,payment_method,amount,change_amount,reference,created_by) VALUES(p_org_id,ord.id,line->>'payment_method',(line->>'amount')::numeric,coalesce((line->>'change_amount')::numeric,0),line->>'reference',p_user_id);
  IF ord.cash_session_id IS NOT NULL THEN
   PERFORM 1 FROM cash_sessions WHERE id=ord.cash_session_id AND organization_id=p_org_id AND status='open' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Caixa fechado'; END IF;
   INSERT INTO cash_movements(organization_id,cash_session_id,movement_type,amount,description,reference_type,reference_id,payment_method,created_by) VALUES(p_org_id,ord.cash_session_id,'sale',(line->>'amount')::numeric-coalesce((line->>'change_amount')::numeric,0),'Comanda '||ord.document_number,'order',ord.id,line->>'payment_method',member);
  END IF;
 END LOOP;
 UPDATE orders SET discount=p_discount,total=due,payment_method=CASE WHEN count_payments=1 THEN method ELSE 'other' END,notes=coalesce(p_notes,notes),status='completed',completed_at=now() WHERE id=ord.id;
 PERFORM consume_stock_for_order(ord.id);
 IF ord.assigned_barber_id IS NOT NULL AND NOT ord.commission_calculated THEN PERFORM calculate_order_commissions(ord.id); UPDATE orders SET commission_calculated=true WHERE id=ord.id; END IF;
 PERFORM log_audit(p_org_id,p_user_id,'comanda_completed','orders','order',ord.id);
END; $$;

CREATE OR REPLACE FUNCTION close_cash_session(p_org_id UUID,p_user_id UUID,p_session_id UUID,p_counted NUMERIC,p_notes TEXT DEFAULT NULL) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE session cash_sessions%ROWTYPE; member UUID; expected NUMERIC;
BEGIN
 PERFORM assert_org_permission(p_org_id,'cash.manage');
 SELECT * INTO session FROM cash_sessions WHERE id=p_session_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND OR session.status<>'open' OR p_counted<0 THEN RAISE EXCEPTION 'Fechamento inválido'; END IF;
 SELECT id INTO member FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND status='active';
 IF member IS NULL THEN RAISE EXCEPTION 'Autor inválido'; END IF;
 SELECT session.opening_amount+coalesce(sum(CASE WHEN movement_type IN ('withdrawal','refund') THEN -abs(amount) ELSE amount END),0) INTO expected FROM cash_movements WHERE cash_session_id=p_session_id AND (payment_method='cash' OR (payment_method IS NULL AND movement_type IN ('withdrawal','deposit','adjustment')));
 UPDATE cash_sessions SET status='closed',closed_by=member,closed_at=now(),closing_amount=p_counted,expected_amount=expected,difference=p_counted-expected,notes=coalesce(p_notes,notes) WHERE id=p_session_id;
 PERFORM log_audit(p_org_id,p_user_id,'cash_session_closed','cash','cash_session',p_session_id);
END; $$;

CREATE OR REPLACE FUNCTION check_public_availability(p_org_id UUID,p_barber_id UUID,p_scheduled_at TIMESTAMPTZ,p_duration_minutes INT) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE zone TEXT; local_start TIMESTAMP; local_end TIMESTAMP;
BEGIN
 SELECT default_timezone INTO zone FROM barbershop_settings WHERE organization_id=p_org_id AND booking_enabled AND allow_online_booking;
 IF zone IS NULL OR p_duration_minutes<=0 OR p_duration_minutes>480 THEN RETURN false; END IF;
 local_start:=p_scheduled_at AT TIME ZONE zone; local_end:=(p_scheduled_at+make_interval(mins=>p_duration_minutes)) AT TIME ZONE zone;
 IF local_start::date<>local_end::date THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM memberships WHERE id=p_barber_id AND organization_id=p_org_id AND status='active') THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM employee_profiles WHERE membership_id=p_barber_id AND NOT is_available_for_booking) THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM barber_schedules WHERE organization_id=p_org_id AND membership_id=p_barber_id AND day_of_week=extract(dow FROM local_start) AND is_working_day AND start_time::time<=local_start::time AND end_time::time>=local_end::time AND NOT (lunch_start IS NOT NULL AND lunch_end IS NOT NULL AND local_start::time<lunch_end::time AND local_end::time>lunch_start::time)) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM schedule_blocks WHERE organization_id=p_org_id AND (membership_id IS NULL OR membership_id=p_barber_id) AND start_at<p_scheduled_at+make_interval(mins=>p_duration_minutes) AND end_at>p_scheduled_at) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM calendar_events WHERE organization_id=p_org_id AND assigned_barber_id=p_barber_id AND status NOT IN ('cancelled','no_show') AND start_at<p_scheduled_at+make_interval(mins=>p_duration_minutes) AND end_at>p_scheduled_at) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM public_bookings WHERE organization_id=p_org_id AND assigned_barber_id=p_barber_id AND status IN ('pending','confirmed') AND (status='confirmed' OR token_expires_at>now()) AND scheduled_at<p_scheduled_at+make_interval(mins=>p_duration_minutes) AND scheduled_at+make_interval(mins=>duration_minutes)>p_scheduled_at) THEN RETURN false; END IF;
 RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION get_public_available_slots(p_org_id UUID,p_service_id UUID,p_barber_id UUID,p_date DATE) RETURNS TABLE(slot_start TIMESTAMPTZ,slot_end TIMESTAMPTZ) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE duration INT; settings barbershop_settings%ROWTYPE; schedule barber_schedules%ROWTYPE; candidate TIMESTAMPTZ; stop_at TIMESTAMPTZ;
BEGIN
 SELECT * INTO settings FROM barbershop_settings WHERE organization_id=p_org_id AND booking_enabled AND allow_online_booking;
 IF NOT FOUND OR p_date>(now() AT TIME ZONE settings.default_timezone)::date+settings.advance_booking_days THEN RETURN; END IF;
 SELECT duration_minutes INTO duration FROM barber_services WHERE id=p_service_id AND organization_id=p_org_id AND is_active;
 IF duration IS NULL THEN RETURN; END IF;
 SELECT * INTO schedule FROM barber_schedules WHERE organization_id=p_org_id AND membership_id=p_barber_id AND day_of_week=extract(dow FROM p_date) AND is_working_day;
 IF NOT FOUND THEN RETURN; END IF;
 candidate:=(p_date+schedule.start_time::time) AT TIME ZONE settings.default_timezone;
 stop_at:=(p_date+schedule.end_time::time) AT TIME ZONE settings.default_timezone;
 WHILE candidate+make_interval(mins=>duration)<=stop_at LOOP
  IF candidate>=now()+make_interval(hours=>settings.min_advance_hours) AND check_public_availability(p_org_id,p_barber_id,candidate,duration) THEN slot_start:=candidate;slot_end:=candidate+make_interval(mins=>duration);RETURN NEXT; END IF;
  candidate:=candidate+INTERVAL '30 minutes';
 END LOOP;
END; $$;

CREATE OR REPLACE FUNCTION create_public_booking_atomic(p_org_id UUID,p_service_id UUID,p_barber_id UUID,p_scheduled_at TIMESTAMPTZ,p_name TEXT,p_phone TEXT,p_email TEXT DEFAULT NULL,p_notes TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE settings barbershop_settings%ROWTYPE; service barber_services%ROWTYPE; barber memberships%ROWTYPE; booking UUID; event UUID; token TEXT:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
BEGIN
 IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
 SELECT * INTO settings FROM barbershop_settings WHERE organization_id=p_org_id AND booking_enabled AND allow_online_booking;
 IF NOT FOUND OR length(trim(p_name)) NOT BETWEEN 2 AND 100 OR length(regexp_replace(p_phone,'\D','','g')) NOT BETWEEN 10 AND 15 OR length(coalesce(p_notes,''))>1000 THEN RAISE EXCEPTION 'Agendamento inválido'; END IF;
 IF p_scheduled_at<now()+make_interval(hours=>settings.min_advance_hours) OR (p_scheduled_at AT TIME ZONE settings.default_timezone)::date>(now() AT TIME ZONE settings.default_timezone)::date+settings.advance_booking_days THEN RAISE EXCEPTION 'Data fora do prazo permitido'; END IF;
 SELECT * INTO service FROM barber_services WHERE id=p_service_id AND organization_id=p_org_id AND is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'Serviço inválido'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text||p_phone||date_trunc('hour',now())::text,0));
 IF (SELECT count(*) FROM public_bookings WHERE organization_id=p_org_id AND customer_phone=p_phone AND created_at>now()-INTERVAL '1 hour')>=5 THEN RAISE EXCEPTION 'Limite de agendamentos atingido'; END IF;
 FOR barber IN SELECT * FROM memberships WHERE organization_id=p_org_id AND status='active' AND (p_barber_id IS NULL OR id=p_barber_id) ORDER BY id LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(barber.id::text||(p_scheduled_at AT TIME ZONE settings.default_timezone)::date::text,0));
  IF check_public_availability(p_org_id,barber.id,p_scheduled_at,service.duration_minutes) THEN EXIT; END IF;
  barber.id:=NULL;
 END LOOP;
 IF barber.id IS NULL THEN RAISE EXCEPTION 'Horário indisponível'; END IF;
 INSERT INTO calendar_events(organization_id,title,description,start_at,end_at,all_day,barber_service_id,assigned_barber_id,total_price,status,origin,notes,created_by,confirmed_at)
 VALUES(p_org_id,service.name||' — '||trim(p_name),p_notes,p_scheduled_at,p_scheduled_at+make_interval(mins=>service.duration_minutes),false,p_service_id,barber.id,service.price,'confirmed','landing_page',p_notes,barber.user_id,now()) RETURNING id INTO event;
 INSERT INTO public_bookings(organization_id,barber_service_id,assigned_barber_id,customer_name,customer_phone,customer_email,scheduled_at,duration_minutes,status,notes,confirmation_token,confirmed_at,calendar_event_id,token_expires_at)
 VALUES(p_org_id,p_service_id,barber.id,trim(p_name),p_phone,p_email,p_scheduled_at,service.duration_minutes,'confirmed',p_notes,token,now(),event,LEAST(p_scheduled_at,now()+INTERVAL '48 hours')) RETURNING id INTO booking;
 RETURN jsonb_build_object('booking_id',booking,'confirmation_token',token,'scheduled_at',p_scheduled_at,'service_name',service.name,'price',service.price,'duration_minutes',service.duration_minutes);
END; $$;

CREATE OR REPLACE FUNCTION change_public_booking_by_token(p_token TEXT,p_cancel BOOLEAN) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE booking public_bookings%ROWTYPE;
BEGIN
 IF auth.role()<>'service_role' THEN RAISE EXCEPTION 'Server only' USING ERRCODE='42501'; END IF;
 IF p_token !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 SELECT * INTO booking FROM public_bookings WHERE confirmation_token=p_token AND token_expires_at>now() FOR UPDATE;
 IF NOT FOUND OR booking.status NOT IN ('pending','confirmed') THEN RETURN false; END IF;
 UPDATE public_bookings SET status=CASE WHEN p_cancel THEN 'cancelled' ELSE 'confirmed' END,cancelled_at=CASE WHEN p_cancel THEN now() END,confirmed_at=CASE WHEN NOT p_cancel THEN now() ELSE confirmed_at END WHERE id=booking.id;
 UPDATE calendar_events SET status=CASE WHEN p_cancel THEN 'cancelled' ELSE 'confirmed' END WHERE id=booking.calendar_event_id;
 RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION claim_notification(p_id UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 UPDATE notification_logs SET status='sending',updated_at=now() WHERE id=p_id AND retry_count<max_retries AND (scheduled_at IS NULL OR scheduled_at<=now()) AND (status IN ('queued','failed') OR (status='sending' AND updated_at<now()-INTERVAL '10 minutes'));
 RETURN FOUND;
END; $$;
CREATE OR REPLACE FUNCTION get_dispatch_candidates(p_limit INT DEFAULT 50) RETURNS SETOF notification_logs LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
 SELECT * FROM notification_logs WHERE retry_count<max_retries AND (scheduled_at IS NULL OR scheduled_at<=now()) AND (status IN ('queued','failed') OR (status='sending' AND updated_at<now()-INTERVAL '10 minutes')) ORDER BY created_at LIMIT LEAST(p_limit,50)
$$;

CREATE TABLE provider_payments(id TEXT PRIMARY KEY,organization_id UUID NOT NULL REFERENCES organizations(id),order_id UUID NOT NULL REFERENCES orders(id),amount NUMERIC NOT NULL,currency TEXT NOT NULL,status TEXT NOT NULL,paid_at TIMESTAMPTZ,updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE provider_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY provider_payments_read ON provider_payments FOR SELECT TO authenticated USING(has_permission(organization_id,auth.uid(),'orders.view'));
CREATE TABLE billing_webhook_events(event_id TEXT PRIMARY KEY,resource_id TEXT NOT NULL,event_type TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
ALTER TABLE billing_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION apply_order_provider_payment(p_payment_id TEXT,p_order_id UUID,p_amount NUMERIC,p_currency TEXT,p_status TEXT,p_paid_at TIMESTAMPTZ) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE ord orders%ROWTYPE; previous provider_payments%ROWTYPE; existing_id UUID; finance_id UUID;
BEGIN
 SELECT * INTO ord FROM orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Pedido não encontrado'; END IF;
 IF p_currency<>'BRL' OR p_amount<=0 OR (p_status='approved' AND abs(p_amount-ord.total)>0.005) THEN RAISE EXCEPTION 'Pagamento não corresponde ao pedido'; END IF;
 SELECT * INTO previous FROM provider_payments WHERE id=p_payment_id;
 IF previous.id IS NOT NULL AND (previous.order_id<>p_order_id OR previous.status=p_status OR previous.status IN ('refunded','charged_back')) THEN RETURN; END IF;
 INSERT INTO provider_payments(id,organization_id,order_id,amount,currency,status,paid_at) VALUES(p_payment_id,ord.organization_id,p_order_id,p_amount,p_currency,p_status,p_paid_at) ON CONFLICT(id) DO UPDATE SET status=excluded.status,paid_at=excluded.paid_at,updated_at=now();
 IF p_status='approved' AND ord.status<>'completed' THEN
  INSERT INTO order_payments(organization_id,order_id,payment_method,amount,reference,external_payment_id,paid_at,created_by) VALUES(ord.organization_id,ord.id,'other',p_amount,'Mercado Pago '||p_payment_id,p_payment_id,p_paid_at,ord.created_by) RETURNING id INTO existing_id;
  UPDATE orders SET status='completed',payment_method='other',completed_at=coalesce(p_paid_at,now()) WHERE id=ord.id;
 ELSIF p_status IN ('refunded','charged_back') AND previous.status='approved' THEN
  SELECT fp.id INTO finance_id FROM financial_payments fp JOIN order_payments op ON fp.idempotency_key='order-payment-'||op.id WHERE op.external_payment_id=p_payment_id;
  IF finance_id IS NOT NULL THEN PERFORM reverse_payment(ord.organization_id,finance_id,'Estorno Mercado Pago',ord.created_by); END IF;
  UPDATE orders SET status='cancelled',cancelled_at=now() WHERE id=ord.id;
 END IF;
END; $$;

CREATE OR REPLACE FUNCTION apply_saas_payment_event(p_event_id TEXT,p_org_id UUID,p_payment_id TEXT,p_amount NUMERIC,p_currency TEXT,p_status TEXT,p_paid_at TIMESTAMPTZ) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sub subscriptions%ROWTYPE; version subscription_plan_versions%ROWTYPE; period INTERVAL;
BEGIN
 SELECT * INTO sub FROM subscriptions WHERE organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Assinatura não encontrada'; END IF;
 SELECT * INTO version FROM subscription_plan_versions WHERE id=sub.plan_version_id;
 IF p_currency<>version.currency OR (p_status='approved' AND abs(p_amount-CASE WHEN sub.billing_interval='annual' THEN version.annual_price ELSE version.monthly_price END)>0.005) THEN RAISE EXCEPTION 'Pagamento não corresponde ao plano'; END IF;
 INSERT INTO billing_webhook_events(event_id,resource_id,event_type) VALUES(p_event_id,p_payment_id,'payment') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO subscription_payment_events(organization_id,subscription_id,external_payment_id,event_id,amount,currency,status,paid_at) VALUES(p_org_id,sub.id,p_payment_id,p_event_id,p_amount,p_currency,p_status,p_paid_at);
 period:=CASE WHEN sub.billing_interval='annual' THEN INTERVAL '1 year' ELSE INTERVAL '1 month' END;
 IF p_status='approved' THEN UPDATE subscriptions SET status='active',current_period_start=coalesce(p_paid_at,now()),current_period_end=coalesce(p_paid_at,now())+period WHERE id=sub.id;
 ELSIF p_status='rejected' THEN UPDATE subscriptions SET status='past_due' WHERE id=sub.id;
 ELSIF p_status IN ('refunded','charged_back') THEN UPDATE subscriptions SET status='paused' WHERE id=sub.id; END IF;
 INSERT INTO subscription_events(organization_id,subscription_id,event_type,previous_status,new_status,source,metadata) SELECT p_org_id,sub.id,'payment_'||p_status,sub.status,status,'webhook',jsonb_build_object('payment_id',p_payment_id) FROM subscriptions WHERE id=sub.id;
END; $$;
CREATE OR REPLACE FUNCTION apply_saas_preapproval_event(p_event_id TEXT,p_external_id TEXT,p_status TEXT) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE sub subscriptions%ROWTYPE; state TEXT;
BEGIN
 SELECT * INTO sub FROM subscriptions WHERE external_subscription_id=p_external_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Assinatura não encontrada'; END IF;
 state:=CASE p_status WHEN 'authorized' THEN 'active' WHEN 'pending' THEN 'incomplete' WHEN 'paused' THEN 'paused' WHEN 'cancelled' THEN 'canceled' END;
 IF state IS NULL THEN RAISE EXCEPTION 'Estado desconhecido'; END IF;
 INSERT INTO billing_webhook_events(event_id,resource_id,event_type) VALUES(p_event_id,p_external_id,'preapproval') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN; END IF;
 UPDATE subscriptions SET status=state WHERE id=sub.id;
 INSERT INTO subscription_events(organization_id,subscription_id,event_type,previous_status,new_status,source) VALUES(sub.organization_id,sub.id,'subscription_'||p_status,sub.status,state,'webhook');
END; $$;

-- New write endpoints are intentionally accessible only to the trusted server.
REVOKE EXECUTE ON FUNCTION register_payment(UUID,UUID,TEXT,TEXT,NUMERIC,NUMERIC,TIMESTAMPTZ,TEXT,UUID,TEXT) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION register_payment(UUID,UUID,TEXT,TEXT,NUMERIC,NUMERIC,TIMESTAMPTZ,TEXT,UUID,TEXT) TO authenticated;
GRANT ALL ON provider_payments,billing_webhook_events TO service_role;
DO $$ DECLARE r RECORD; BEGIN
FOR r IN SELECT oid::regprocedure AS signature FROM pg_proc WHERE pronamespace='public'::regnamespace AND proname IN ('mutate_comanda_item','generate_receivable_from_completed_order','complete_comanda','close_cash_session','check_public_availability','get_public_available_slots','create_public_booking_atomic','change_public_booking_by_token','claim_notification','get_dispatch_candidates','apply_order_provider_payment','apply_saas_payment_event','apply_saas_preapproval_event') LOOP
 EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC,anon,authenticated',r.signature);
 EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role',r.signature);
END LOOP; END $$;
COMMIT;
