BEGIN;
DO $$ DECLARE definition TEXT; BEGIN
  definition:=regexp_replace(pg_get_viewdef('v_financial_dre'::regclass,true),';\s*$','');
  EXECUTE 'CREATE OR REPLACE VIEW v_financial_dre WITH(security_invoker=true) AS SELECT summary.*,closing.id,closing.closed_at FROM ('||definition||') summary JOIN financial_monthly_closings closing USING(organization_id,period_year,period_month)';
END; $$;
CREATE OR REPLACE FUNCTION get_ai_usage_stats(p_org_id UUID)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path=public AS $$
BEGIN
  PERFORM assert_org_permission(p_org_id,'ai.view');
  RETURN (
    SELECT jsonb_build_object(
      'today_requests',count(*) FILTER(WHERE status='success' AND created_at>=CURRENT_DATE),
      'today_count',count(*) FILTER(WHERE created_at>=CURRENT_DATE),
      'month_requests',count(*) FILTER(WHERE status='success' AND created_at>=date_trunc('month',CURRENT_DATE)),
      'total_cost_month',coalesce(sum(estimated_cost) FILTER(WHERE status='success' AND created_at>=date_trunc('month',CURRENT_DATE)),0),
      'total_count',count(*),
      'errors_today',count(*) FILTER(WHERE status<>'success' AND created_at>=CURRENT_DATE)
    ) FROM ai_usage_records WHERE organization_id=p_org_id
  );
END; $$;
COMMIT;
