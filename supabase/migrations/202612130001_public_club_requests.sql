BEGIN;

CREATE FUNCTION public.request_club_subscription(
  p_org_id uuid, p_plan_id uuid, p_name text, p_phone text
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  contact_name text := btrim(p_name);
  contact_phone text := public.whatsapp_brazil_phone(p_phone);
  plan_name text;
  plan_price numeric;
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

  SELECT name, price INTO plan_name, plan_price
  FROM public.subscription_plans
  WHERE id = p_plan_id AND organization_id = p_org_id AND is_active
    AND billing_cycle = 'monthly' AND price > 0
    AND name IN ('Club On Prata', 'Club On Ouro')
  FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Serialize repeat submissions for this tenant and phone without exposing prior requests.
  PERFORM pg_advisory_xact_lock(hashtextextended('club-on:' || p_org_id::text || ':' || contact_phone, 0));
  IF EXISTS (
    SELECT 1 FROM public.leads
    WHERE organization_id = p_org_id AND phone = contact_phone AND interest = plan_name
      AND source = request_source AND status = 'open' AND archived_at IS NULL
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

  INSERT INTO public.leads (organization_id, pipeline_id, stage_id, name, phone, source, interest, estimated_value)
  VALUES (p_org_id, target_pipeline, target_stage, contact_name, contact_phone, request_source, plan_name, plan_price);
  RETURN true;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.request_club_subscription(uuid, uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_club_subscription(uuid, uuid, text, text) TO service_role;

COMMIT;
