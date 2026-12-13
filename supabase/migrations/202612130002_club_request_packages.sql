BEGIN;

ALTER TABLE public.leads ADD COLUMN club_package text;

CREATE FUNCTION public.club_subscription_packages()
RETURNS TABLE (plan_name text, package_id text, package_label text, sort_order integer)
LANGUAGE sql IMMUTABLE SET search_path = ''
AS $$
  VALUES
    ('Club On Prata', 'corte-sobrancelha', '6 cortes com sobrancelha', 1),
    ('Club On Prata', 'cortes-e-barbas', '3 cortes de cabelo e 3 barbas', 2),
    ('Club On Ouro', 'corte-barba', '2 cortes com barba', 1),
    ('Club On Ouro', 'corte-sobrancelha', '6 cortes com sobrancelha', 2),
    ('Club On Ouro', 'corte-tratamento', '4 cortes com hidratação ou pigmentação', 3)
$$;

CREATE FUNCTION public.list_landing_club_plans(p_org_id uuid)
RETURNS TABLE (id uuid, name text, price numeric, package_id text, package_label text)
LANGUAGE sql STABLE SET search_path = ''
AS $$
  SELECT plan.id, plan.name, plan.price, offer.package_id, offer.package_label
  FROM (
    SELECT DISTINCT ON (sp.name) sp.id, sp.name, sp.price
    FROM public.subscription_plans AS sp
    WHERE sp.organization_id = p_org_id AND sp.is_active AND sp.billing_cycle = 'monthly' AND sp.price > 0
    ORDER BY sp.name, sp.display_order, sp.id
  ) AS plan
  JOIN public.club_subscription_packages() AS offer ON offer.plan_name = plan.name
  ORDER BY CASE plan.name WHEN 'Club On Prata' THEN 0 ELSE 1 END, offer.sort_order
$$;

DROP FUNCTION public.request_club_subscription(uuid, uuid, text, text);

CREATE FUNCTION public.request_club_subscription(
  p_org_id uuid, p_plan_id uuid, p_name text, p_phone text, p_package_id text
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  contact_name text := btrim(p_name);
  contact_phone text := public.whatsapp_brazil_phone(p_phone);
  plan_name text;
  plan_price numeric;
  selected_package text;
  target_pipeline uuid;
  target_stage uuid;
  request_source constant text := 'Solicitação de assinatura pelo site';
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Operação restrita ao servidor' USING ERRCODE = '42501';
  END IF;

  IF contact_name IS NULL OR length(contact_name) NOT BETWEEN 2 AND 100 OR contact_phone IS NULL THEN
    RETURN false;
  END IF;

  SELECT sp.name, sp.price, offer.package_label INTO plan_name, plan_price, selected_package
  FROM public.subscription_plans AS sp
  JOIN public.club_subscription_packages() AS offer ON offer.plan_name = sp.name AND offer.package_id = p_package_id
  WHERE sp.id = p_plan_id AND sp.organization_id = p_org_id AND sp.is_active
    AND sp.billing_cycle = 'monthly' AND sp.price > 0
  FOR SHARE OF sp;
  IF NOT FOUND THEN RETURN false; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('club-on:' || p_org_id::text || ':' || contact_phone, 0));
  IF EXISTS (
    SELECT 1 FROM public.leads
    WHERE organization_id = p_org_id AND phone = contact_phone AND interest = plan_name
      AND source = request_source AND club_package = selected_package AND status = 'open' AND archived_at IS NULL
  ) THEN
    RETURN true;
  END IF;

  SELECT pipeline.id, stage.id INTO target_pipeline, target_stage
  FROM public.pipelines AS pipeline
  JOIN public.pipeline_stages AS stage ON stage.pipeline_id = pipeline.id
    AND stage.organization_id = pipeline.organization_id
  WHERE pipeline.organization_id = p_org_id AND pipeline.is_default AND NOT stage.is_won AND NOT stage.is_lost
  ORDER BY stage.position, stage.id
  LIMIT 1;
  IF NOT FOUND THEN RETURN false; END IF;

  INSERT INTO public.leads (organization_id, pipeline_id, stage_id, name, phone, source, interest, estimated_value, club_package)
  VALUES (p_org_id, target_pipeline, target_stage, contact_name, contact_phone, request_source, plan_name, plan_price, selected_package);
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.club_subscription_packages(), public.list_landing_club_plans(uuid),
  public.request_club_subscription(uuid, uuid, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.club_subscription_packages(), public.list_landing_club_plans(uuid),
  public.request_club_subscription(uuid, uuid, text, text, text) TO service_role;

COMMIT;
