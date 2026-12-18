BEGIN;

CREATE TABLE public.customer_monthly_service_adjustments (
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  month_start date NOT NULL CHECK (extract(day FROM month_start) = 1),
  haircut_delta numeric(14,4) NOT NULL,
  beard_delta numeric(14,4) NOT NULL,
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (organization_id, customer_id, month_start)
);

ALTER TABLE public.customer_monthly_service_adjustments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.customer_monthly_service_adjustments FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.customer_monthly_service_adjustments TO service_role;

CREATE FUNCTION public.set_customer_monthly_service_adjustment(
  p_org_id uuid, p_actor_id uuid, p_customer_id uuid, p_month_start date,
  p_revision uuid, p_haircut_delta numeric, p_beard_delta numeric
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  current_month date;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
     OR public.has_permission(p_org_id, p_actor_id, 'customers.edit') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permissão negada para ajustar o uso do cliente' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.customers
  WHERE id = p_customer_id AND organization_id = p_org_id AND archived_at IS NULL
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Cliente indisponível para esta barbearia' USING ERRCODE = '42501';
  END IF;

  SELECT date_trunc('month', now() AT TIME ZONE coalesce(
    (SELECT default_timezone FROM public.barbershop_settings WHERE organization_id = p_org_id),
    'America/Sao_Paulo'
  ))::date INTO current_month;

  IF p_month_start IS DISTINCT FROM current_month OR p_haircut_delta IS NULL OR p_beard_delta IS NULL
     OR abs(p_haircut_delta) > 1000000 OR abs(p_beard_delta) > 1000000 THEN
    RAISE EXCEPTION 'Mês ou quantidade de ajuste inválida' USING ERRCODE = '22023';
  END IF;

  IF p_revision IS NULL THEN
    INSERT INTO public.customer_monthly_service_adjustments
      (organization_id, customer_id, month_start, haircut_delta, beard_delta)
    VALUES (p_org_id, p_customer_id, p_month_start, p_haircut_delta, p_beard_delta)
    ON CONFLICT (organization_id, customer_id, month_start) DO NOTHING;
  ELSE
    UPDATE public.customer_monthly_service_adjustments
    SET haircut_delta = p_haircut_delta, beard_delta = p_beard_delta, revision = gen_random_uuid()
    WHERE organization_id = p_org_id AND customer_id = p_customer_id AND month_start = p_month_start
      AND revision = p_revision;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'O uso do mês mudou. Atualize a página e tente novamente.' USING ERRCODE = '40001';
  END IF;

  PERFORM public.log_audit(
    p_org_id, p_actor_id, 'customer_service_usage_adjusted', 'customers', 'customer', p_customer_id,
    jsonb_build_object('month_start', p_month_start, 'haircut_delta', p_haircut_delta, 'beard_delta', p_beard_delta)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_customer_monthly_service_adjustment(uuid, uuid, uuid, date, uuid, numeric, numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_customer_monthly_service_adjustment(uuid, uuid, uuid, date, uuid, numeric, numeric)
  TO service_role;

COMMIT;
