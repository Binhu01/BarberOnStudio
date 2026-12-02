BEGIN;

CREATE FUNCTION search_team_members(
  p_org_id UUID, p_user_id UUID, p_search TEXT DEFAULT NULL, p_role TEXT DEFAULT NULL,
  p_status TEXT DEFAULT NULL, p_department_id UUID DEFAULT NULL, p_page INTEGER DEFAULT 1, p_per_page INTEGER DEFAULT 20
) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result JSONB;
BEGIN
  IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'team.view') THEN
    RAISE EXCEPTION 'Permissão negada para consultar equipe' USING ERRCODE='42501';
  END IF;
  WITH filtered AS MATERIALIZED (
    SELECT m.id AS membership_id,m.user_id,p.full_name,p.email,p.avatar_url,m.role,m.status,m.created_at AS joined_at,
      e.department_id,d.name AS department_name,e.job_title,e.professional_phone,e.start_date,e.notes
    FROM memberships m JOIN profiles p ON p.id=m.user_id
    LEFT JOIN employee_profiles e ON e.membership_id=m.id AND e.organization_id=p_org_id
    LEFT JOIN departments d ON d.id=e.department_id AND d.organization_id=p_org_id
    WHERE m.organization_id=p_org_id AND (nullif(p_role,'') IS NULL OR m.role=p_role)
      AND (nullif(p_status,'') IS NULL OR m.status=p_status)
      AND (p_department_id IS NULL OR e.department_id=p_department_id)
      AND (nullif(btrim(p_search),'') IS NULL OR strpos(lower(coalesce(p.full_name,'')||' '||p.email),lower(btrim(p_search)))>0)
  ), paged AS (
    SELECT * FROM filtered ORDER BY joined_at DESC,membership_id
    LIMIT least(greatest(coalesce(p_per_page,20),1),100)
    OFFSET (greatest(coalesce(p_page,1),1)::bigint-1)*least(greatest(coalesce(p_per_page,20),1),100)
  ) SELECT jsonb_build_object('members',coalesce((SELECT jsonb_agg(to_jsonb(paged)) FROM paged),'[]'::jsonb),
      'total',(SELECT count(*) FROM filtered)) INTO result;
  RETURN result;
END; $$;

CREATE FUNCTION get_financial_account_balance(p_org_id UUID,p_user_id UUID,p_account_id UUID)
RETURNS NUMERIC LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'accounts.view') THEN
    RAISE EXCEPTION 'Permissão negada para consultar saldo' USING ERRCODE='42501';
  END IF;
  IF NOT EXISTS(SELECT 1 FROM financial_accounts WHERE id=p_account_id AND organization_id=p_org_id) THEN
    RAISE EXCEPTION 'Conta não encontrada';
  END IF;
  RETURN (SELECT coalesce(sum(amount),0) FROM financial_transactions WHERE organization_id=p_org_id AND financial_account_id=p_account_id);
END; $$;

CREATE FUNCTION get_financial_dashboard_summary(p_org_id UUID,p_user_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE zone TEXT; today DATE; starts TIMESTAMPTZ; ends TIMESTAMPTZ; result JSONB;
BEGIN
  IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'cashflow.view') THEN
    RAISE EXCEPTION 'Permissão negada para consultar financeiro' USING ERRCODE='42501';
  END IF;
  SELECT default_timezone INTO zone FROM barbershop_settings WHERE organization_id=p_org_id;
  zone:=coalesce(zone,'America/Sao_Paulo'); today:=(now() AT TIME ZONE zone)::date;
  starts:=date_trunc('month',today::timestamp) AT TIME ZONE zone;
  ends:=(date_trunc('month',today::timestamp)+interval '1 month') AT TIME ZONE zone;
  WITH ledger AS (
    SELECT coalesce(sum(amount),0) AS balance,
      coalesce(sum(amount) FILTER(WHERE occurred_at>=starts AND occurred_at<ends AND amount>0),0) AS income,
      coalesce(-sum(amount) FILTER(WHERE occurred_at>=starts AND occurred_at<ends AND amount<0),0) AS expense
    FROM financial_transactions WHERE organization_id=p_org_id
  ), incoming AS (
    SELECT count(*) AS opened,count(*) FILTER(WHERE due_date<today) AS overdue,
      coalesce(sum(original_amount-amount_received),0) AS remaining
    FROM receivables WHERE organization_id=p_org_id AND status IN ('open','partially_received','overdue')
  ), outgoing AS (
    SELECT count(*) AS opened,count(*) FILTER(WHERE due_date<today) AS overdue,
      coalesce(sum(original_amount-amount_paid),0) AS remaining
    FROM payables WHERE organization_id=p_org_id AND status IN ('open','partially_paid','overdue')
  ) SELECT jsonb_build_object('total_balance',l.balance,'income_this_month',l.income,'expense_this_month',l.expense,
    'net_flow_this_month',l.income-l.expense,'receivables_open',i.opened,'receivables_overdue',i.overdue,
    'payables_open',o.opened,'payables_overdue',o.overdue,'receivables_amount_open',i.remaining,
    'payables_amount_open',o.remaining,'projected_balance',l.balance+i.remaining-o.remaining)
    INTO result FROM ledger l CROSS JOIN incoming i CROSS JOIN outgoing o;
  RETURN result;
END; $$;

CREATE FUNCTION cancel_financial_document(p_org_id UUID,p_user_id UUID,p_document_id UUID,p_kind TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE amount NUMERIC; state TEXT; permission TEXT;
BEGIN
  IF p_kind NOT IN ('receivable','payable') OR p_kind IS NULL THEN RAISE EXCEPTION 'Tipo inválido'; END IF;
  permission:=CASE p_kind WHEN 'receivable' THEN 'receivables.edit' ELSE 'payables.edit' END;
  IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,permission) THEN
    RAISE EXCEPTION 'Permissão negada para cancelar' USING ERRCODE='42501';
  END IF;
  IF p_kind='receivable' THEN
    SELECT amount_received,status INTO amount,state FROM receivables WHERE id=p_document_id AND organization_id=p_org_id FOR UPDATE;
  ELSE
    SELECT amount_paid,status INTO amount,state FROM payables WHERE id=p_document_id AND organization_id=p_org_id FOR UPDATE;
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Registro não encontrado'; END IF;
  IF amount>0 THEN RAISE EXCEPTION 'Não é possível cancelar registro com pagamentos. Faça o estorno primeiro.'; END IF;
  IF state='cancelled' THEN RETURN; END IF;
  IF p_kind='receivable' THEN UPDATE receivables SET status='cancelled' WHERE id=p_document_id AND organization_id=p_org_id;
  ELSE UPDATE payables SET status='cancelled' WHERE id=p_document_id AND organization_id=p_org_id; END IF;
  PERFORM log_audit(p_org_id,p_user_id,p_kind||'_cancelled',p_kind||'s',p_kind,p_document_id);
END; $$;

REVOKE ALL ON FUNCTION search_team_members(UUID,UUID,TEXT,TEXT,TEXT,UUID,INTEGER,INTEGER) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION get_financial_account_balance(UUID,UUID,UUID) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION get_financial_dashboard_summary(UUID,UUID) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION cancel_financial_document(UUID,UUID,UUID,TEXT) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION search_team_members(UUID,UUID,TEXT,TEXT,TEXT,UUID,INTEGER,INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION get_financial_account_balance(UUID,UUID,UUID) TO service_role;
GRANT EXECUTE ON FUNCTION get_financial_dashboard_summary(UUID,UUID) TO service_role;
GRANT EXECUTE ON FUNCTION cancel_financial_document(UUID,UUID,UUID,TEXT) TO service_role;
COMMIT;
