BEGIN;
CREATE OR REPLACE FUNCTION get_appointment_stats(p_org_id UUID, p_at TIMESTAMPTZ DEFAULT now())
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
DECLARE
 zone TEXT; local_day DATE; day_start TIMESTAMPTZ; day_end TIMESTAMPTZ;
 week_day DATE; week_start TIMESTAMPTZ; week_end TIMESTAMPTZ;
 month_day DATE; month_start TIMESTAMPTZ; month_end TIMESTAMPTZ; result JSONB;
BEGIN
 PERFORM assert_org_permission(p_org_id,'appointments.view');
 IF p_at IS NULL THEN RAISE EXCEPTION 'Data de referência inválida'; END IF;
 SELECT default_timezone INTO zone FROM barbershop_settings WHERE organization_id=p_org_id;
 zone := coalesce(zone,'America/Sao_Paulo');
 local_day := (p_at AT TIME ZONE zone)::date;
 day_start := local_day::timestamp AT TIME ZONE zone;
 day_end := (local_day+1)::timestamp AT TIME ZONE zone;
 week_day := local_day-extract(dow FROM local_day)::integer;
 week_start := week_day::timestamp AT TIME ZONE zone;
 week_end := (week_day+7)::timestamp AT TIME ZONE zone;
 month_day := date_trunc('month',local_day)::date;
 month_start := month_day::timestamp AT TIME ZONE zone;
 month_end := (month_day+interval '1 month') AT TIME ZONE zone;
 SELECT jsonb_build_object(
  'today',count(*) FILTER(WHERE start_at>=day_start AND start_at<day_end AND status<>'cancelled'),
  'this_week',count(*) FILTER(WHERE start_at>=week_start AND start_at<week_end AND status<>'cancelled'),
  'pending',count(*) FILTER(WHERE status IN ('scheduled','confirmed') AND start_at>=p_at),
  'completed_this_month',count(*) FILTER(WHERE status='completed' AND completed_at>=month_start AND completed_at<month_end),
  'cancelled_this_month',count(*) FILTER(WHERE status='cancelled' AND cancelled_at>=month_start AND cancelled_at<month_end),
  'no_show_this_month',count(*) FILTER(WHERE status='no_show' AND start_at>=month_start AND start_at<month_end),
  'revenue_this_month',coalesce(sum(total_price) FILTER(WHERE status='completed' AND completed_at>=month_start AND completed_at<month_end),0)
 ) INTO result FROM calendar_events
 WHERE organization_id=p_org_id AND (
  start_at>=least(week_start,month_start) OR completed_at>=month_start OR cancelled_at>=month_start
 );
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION get_appointment_stats(UUID,TIMESTAMPTZ) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION get_appointment_stats(UUID,TIMESTAMPTZ) TO service_role;
COMMIT;
