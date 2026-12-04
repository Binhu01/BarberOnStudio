BEGIN;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.subscription_service_usage
  FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.client_subscriptions
  FROM PUBLIC, anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.client_subscriptions TO service_role;
DROP POLICY "Members can insert subscription service usage" ON public.subscription_service_usage;
DROP POLICY "Members can view subscription service usage" ON public.subscription_service_usage;
CREATE POLICY subscription_usage_read ON public.subscription_service_usage FOR SELECT TO authenticated
  USING (public.has_permission(organization_id, auth.uid(), 'client_subscriptions.view'));

-- Preserve historical records while giving each event exactly one canonical use.
ALTER TABLE public.subscription_service_usage ADD COLUMN duplicate_event boolean NOT NULL DEFAULT false;
WITH duplicates AS (
  SELECT id, row_number() OVER (PARTITION BY calendar_event_id ORDER BY created_at, id) AS position
  FROM public.subscription_service_usage WHERE calendar_event_id IS NOT NULL
)
UPDATE public.subscription_service_usage AS usage SET duplicate_event = true
FROM duplicates WHERE duplicates.id = usage.id AND duplicates.position > 1;

CREATE UNIQUE INDEX subscription_usage_one_per_event
  ON public.subscription_service_usage (calendar_event_id)
  WHERE calendar_event_id IS NOT NULL AND NOT duplicate_event;

ALTER TABLE public.subscription_service_usage ADD COLUMN benefit_month date;
UPDATE public.subscription_service_usage AS usage SET benefit_month = date_trunc('month', (
  coalesce((SELECT e.start_at FROM public.calendar_events AS e
    WHERE e.id = usage.calendar_event_id AND e.organization_id = usage.organization_id), usage.used_at)
  AT TIME ZONE coalesce((SELECT s.default_timezone FROM public.barbershop_settings AS s
    WHERE s.organization_id = usage.organization_id), 'America/Sao_Paulo')
))::date;
ALTER TABLE public.subscription_service_usage ALTER COLUMN benefit_month SET NOT NULL;
CREATE INDEX subscription_usage_month ON public.subscription_service_usage (client_subscription_id, benefit_month)
  WHERE NOT duplicate_event;

CREATE OR REPLACE FUNCTION public.record_subscription_service_usage(p_calendar_event_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  appointment public.calendar_events%ROWTYPE;
  subscription record;
  service_date date;
  month_start date;
  service_name text;
BEGIN
  SELECT * INTO appointment FROM public.calendar_events
  WHERE id = p_calendar_event_id AND status = 'completed' AND customer_id IS NOT NULL;
  IF NOT FOUND THEN RETURN; END IF;

  SELECT (appointment.start_at AT TIME ZONE coalesce(s.default_timezone, 'America/Sao_Paulo'))::date
  INTO service_date FROM (SELECT 1) AS context
  LEFT JOIN public.barbershop_settings AS s ON s.organization_id = appointment.organization_id;
  month_start := date_trunc('month', service_date::timestamp)::date;

  SELECT cs.id, cs.current_period_start, cs.current_period_end, sp.max_services_per_month
  INTO subscription
  FROM public.client_subscriptions AS cs
  JOIN public.subscription_plans AS sp ON sp.id = cs.subscription_plan_id AND sp.organization_id = cs.organization_id
  WHERE cs.organization_id = appointment.organization_id AND cs.customer_profile_id = appointment.customer_id
    AND cs.status IN ('active', 'trial') AND service_date BETWEEN cs.current_period_start AND cs.current_period_end
  ORDER BY cs.current_period_start DESC, cs.id LIMIT 1 FOR UPDATE OF cs;
  IF NOT FOUND THEN RETURN; END IF;
  IF subscription.max_services_per_month IS NOT NULL AND (
    SELECT count(*) FROM public.subscription_service_usage AS usage
    WHERE usage.client_subscription_id = subscription.id AND usage.benefit_month = month_start AND NOT usage.duplicate_event
  ) >= subscription.max_services_per_month THEN RETURN; END IF;

  SELECT name INTO service_name FROM public.barber_services
  WHERE id = appointment.barber_service_id AND organization_id = appointment.organization_id;
  INSERT INTO public.subscription_service_usage (organization_id, client_subscription_id, calendar_event_id,
    barber_service_id, service_name, period_start, period_end, benefit_month)
  VALUES (appointment.organization_id, subscription.id, appointment.id, appointment.barber_service_id,
    coalesce(service_name, 'Serviço'), subscription.current_period_start, subscription.current_period_end, month_start)
  ON CONFLICT (calendar_event_id) WHERE calendar_event_id IS NOT NULL AND NOT duplicate_event DO NOTHING;

  IF FOUND THEN
    UPDATE public.client_subscriptions SET services_used_this_period = services_used_this_period + 1, updated_at = now()
    WHERE id = subscription.id;
  END IF;
END;
$$;

CREATE OR REPLACE VIEW public.v_subscription_usage_summary WITH (security_invoker = true) AS
SELECT cs.id AS client_subscription_id, cs.organization_id, cs.customer_profile_id,
  monthly.count::integer AS services_used_this_period, sp.max_services_per_month,
  CASE WHEN sp.max_services_per_month > 0 THEN round(monthly.count::numeric * 100 / sp.max_services_per_month, 1) END AS usage_percentage,
  CASE WHEN sp.max_services_per_month IS NOT NULL THEN greatest(0, sp.max_services_per_month - monthly.count::integer) END AS remaining_services,
  cs.current_period_start, cs.current_period_end, monthly.count AS total_usage_records
FROM public.client_subscriptions AS cs
JOIN public.subscription_plans AS sp ON sp.id = cs.subscription_plan_id AND sp.organization_id = cs.organization_id
LEFT JOIN public.barbershop_settings AS settings ON settings.organization_id = cs.organization_id
CROSS JOIN LATERAL (
  SELECT count(*) FROM public.subscription_service_usage AS usage
  WHERE usage.client_subscription_id = cs.id AND NOT usage.duplicate_event
    AND usage.benefit_month = date_trunc('month', now() AT TIME ZONE coalesce(settings.default_timezone, 'America/Sao_Paulo'))::date
) AS monthly
WHERE cs.status IN ('active', 'trial');

-- Usage is credited only from a completed appointment through its trigger.
REVOKE ALL ON FUNCTION public.record_subscription_service_usage(uuid),
  public.record_subscription_service_usage(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
