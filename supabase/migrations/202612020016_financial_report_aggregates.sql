BEGIN;
-- Financial and stock mutations remain protected even when invoked through a
-- privileged server client. Administrative license/payment records are separate.
DO $$ DECLARE item TEXT; BEGIN
 FOREACH item IN ARRAY ARRAY['financial_transactions','financial_payments','cash_sessions','cash_movements','inventory_movements','inventory_balances','order_items','order_payments'] LOOP
  EXECUTE format('CREATE TRIGGER operating_license BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION enforce_operating_license()',item);
 END LOOP;
END; $$;
CREATE FUNCTION get_financial_report_kpis(p_org_id UUID,p_from DATE,p_to DATE,p_previous_from DATE DEFAULT NULL,p_previous_to DATE DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE zone TEXT; today DATE; starts TIMESTAMPTZ; ends TIMESTAMPTZ; previous_start TIMESTAMPTZ; previous_end TIMESTAMPTZ;
 incoming NUMERIC; outgoing NUMERIC; balance NUMERIC; previous_in NUMERIC; previous_out NUMERIC;
 open_in NUMERIC; overdue_in NUMERIC; open_out NUMERIC; overdue_out NUMERIC;
BEGIN
 PERFORM assert_org_permission(p_org_id,'reports.view');
 PERFORM assert_subscription_feature(p_org_id,'reports.basic');
 IF p_from IS NULL OR p_to IS NULL OR p_from>p_to OR (p_previous_from IS NULL)<>(p_previous_to IS NULL)
  OR p_previous_from>p_previous_to THEN RAISE EXCEPTION 'Período de relatório inválido'; END IF;
 SELECT default_timezone INTO zone FROM barbershop_settings WHERE organization_id=p_org_id;
 zone:=coalesce(zone,'America/Sao_Paulo'); today:=(now() AT TIME ZONE zone)::date;
 starts:=p_from::timestamp AT TIME ZONE zone; ends:=(p_to+1)::timestamp AT TIME ZONE zone;
 previous_start:=p_previous_from::timestamp AT TIME ZONE zone; previous_end:=(p_previous_to+1)::timestamp AT TIME ZONE zone;
 -- Cash movement totals include fees and reversals at their posting dates.
 -- Opening balances and transfers between the shop's accounts are not revenue
 -- or expenses. The balance itself still includes every ledger movement.
 SELECT coalesce(sum(t.amount) FILTER(WHERE a.is_active),0),
  coalesce(sum(t.amount) FILTER(WHERE t.occurred_at>=starts AND t.occurred_at<ends AND t.amount>0 AND t.transaction_type NOT IN ('opening_balance','transfer_in','transfer_out')),0),
  coalesce(-sum(t.amount) FILTER(WHERE t.occurred_at>=starts AND t.occurred_at<ends AND t.amount<0 AND t.transaction_type NOT IN ('opening_balance','transfer_in','transfer_out')),0),
  CASE WHEN p_previous_from IS NOT NULL THEN coalesce(sum(t.amount) FILTER(WHERE t.occurred_at>=previous_start AND t.occurred_at<previous_end AND t.amount>0 AND t.transaction_type NOT IN ('opening_balance','transfer_in','transfer_out')),0) END,
  CASE WHEN p_previous_from IS NOT NULL THEN coalesce(-sum(t.amount) FILTER(WHERE t.occurred_at>=previous_start AND t.occurred_at<previous_end AND t.amount<0 AND t.transaction_type NOT IN ('opening_balance','transfer_in','transfer_out')),0) END
 INTO balance,incoming,outgoing,previous_in,previous_out
 FROM financial_transactions t JOIN financial_accounts a ON a.id=t.financial_account_id AND a.organization_id=t.organization_id
 WHERE t.organization_id=p_org_id;
 SELECT coalesce(sum(greatest(original_amount-amount_received,0)),0),
  coalesce(sum(greatest(original_amount-amount_received,0)) FILTER(WHERE due_date<today),0)
 INTO open_in,overdue_in FROM receivables WHERE organization_id=p_org_id AND status IN ('open','overdue','partially_received');
 SELECT coalesce(sum(greatest(original_amount-amount_paid,0)),0),
  coalesce(sum(greatest(original_amount-amount_paid,0)) FILTER(WHERE due_date<today),0)
 INTO open_out,overdue_out FROM payables WHERE organization_id=p_org_id AND status IN ('open','overdue','partially_paid');
 RETURN jsonb_build_object('totalReceived',incoming,'totalPaid',outgoing,'accountBalance',balance,
  'openReceivables',open_in,'overdueReceivables',overdue_in,'openPayables',open_out,'overduePayables',overdue_out,
  'netCashflow',incoming-outgoing,'previousReceived',previous_in,'previousPaid',previous_out,
  'receivedChange',CASE WHEN previous_in>0 THEN (incoming-previous_in)/previous_in*100 END,
  'paidChange',CASE WHEN previous_out>0 THEN (outgoing-previous_out)/previous_out*100 END);
END; $$;
CREATE FUNCTION get_report_account_balances(p_org_id UUID)
RETURNS TABLE(account_id UUID,account_name TEXT,account_type TEXT,balance NUMERIC)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
 PERFORM assert_org_permission(p_org_id,'reports.view'); PERFORM assert_subscription_feature(p_org_id,'reports.basic');
 RETURN QUERY SELECT a.id,a.name,a.account_type,coalesce(sum(t.amount),0) FROM financial_accounts a
 LEFT JOIN financial_transactions t ON t.financial_account_id=a.id AND t.organization_id=a.organization_id
 WHERE a.organization_id=p_org_id AND a.is_active GROUP BY a.id,a.name,a.account_type ORDER BY a.name,a.id;
END; $$;
CREATE FUNCTION get_report_monthly_cashflow(p_org_id UUID,p_months INTEGER DEFAULT 12)
RETURNS TABLE(month_start DATE,total_income NUMERIC,total_expense NUMERIC,net_flow NUMERIC)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE zone TEXT; first_day DATE;
BEGIN
 PERFORM assert_org_permission(p_org_id,'reports.view'); PERFORM assert_subscription_feature(p_org_id,'reports.basic');
 IF p_months IS NULL OR p_months NOT BETWEEN 1 AND 120 THEN RAISE EXCEPTION 'Quantidade de meses inválida'; END IF;
 SELECT default_timezone INTO zone FROM barbershop_settings WHERE organization_id=p_org_id;
 zone:=coalesce(zone,'America/Sao_Paulo');
 first_day:=(date_trunc('month',now() AT TIME ZONE zone)-make_interval(months=>p_months-1))::date;
 RETURN QUERY SELECT date_trunc('month',t.occurred_at AT TIME ZONE zone)::date,
  coalesce(sum(t.amount) FILTER(WHERE t.amount>0),0),coalesce(-sum(t.amount) FILTER(WHERE t.amount<0),0),sum(t.amount)
 FROM financial_transactions t WHERE t.organization_id=p_org_id AND t.occurred_at>=(first_day::timestamp AT TIME ZONE zone)
 AND t.occurred_at<(date_trunc('month',now() AT TIME ZONE zone)+interval '1 month') AT TIME ZONE zone
 AND t.transaction_type NOT IN ('opening_balance','transfer_in','transfer_out')
 GROUP BY date_trunc('month',t.occurred_at AT TIME ZONE zone)::date ORDER BY 1;
END; $$;
REVOKE ALL ON FUNCTION get_financial_report_kpis(UUID,DATE,DATE,DATE,DATE),get_report_account_balances(UUID),get_report_monthly_cashflow(UUID,INTEGER) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION get_financial_report_kpis(UUID,DATE,DATE,DATE,DATE),get_report_account_balances(UUID),get_report_monthly_cashflow(UUID,INTEGER) TO service_role;
COMMIT;
