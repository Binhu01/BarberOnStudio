BEGIN;

ALTER TABLE public.employee_profiles ADD COLUMN professional_email text;

CREATE UNIQUE INDEX employee_profiles_org_professional_email_key
  ON public.employee_profiles (organization_id, lower(professional_email))
  WHERE professional_email IS NOT NULL;

CREATE TABLE public.barber_profile_photos (
  membership_id uuid PRIMARY KEY REFERENCES public.memberships(id) ON DELETE CASCADE,
  webp_base64 text NOT NULL CHECK (length(webp_base64) BETWEEN 16 AND 350000)
);

ALTER TABLE public.barber_profile_photos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.barber_profile_photos FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.barber_profile_photos TO service_role;

CREATE FUNCTION public.register_barber(
  p_org_id uuid, p_actor_id uuid, p_user_id uuid, p_email text,
  p_phone text, p_start_date date, p_photo text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  membership_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Permissão negada' USING ERRCODE = '42501';
  END IF;

  -- Serialize against other registrations and the membership limit trigger.
  PERFORM 1 FROM public.organizations WHERE id = p_org_id FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM public.memberships
    WHERE organization_id = p_org_id AND user_id = p_actor_id AND role = 'OWNER' AND status = 'active'
  ) OR public.has_permission(p_org_id, p_actor_id, 'team.invite') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permissão negada' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id AND email = p_user_id::text || '@barberon-staff.invalid'
  ) OR EXISTS (SELECT 1 FROM public.memberships WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'Identidade de profissional inválida' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.memberships m
    JOIN public.profiles p ON p.id = m.user_id
    LEFT JOIN public.employee_profiles e ON e.membership_id = m.id AND e.organization_id = p_org_id
    WHERE m.organization_id = p_org_id AND lower(coalesce(e.professional_email, p.email)) = p_email
  ) THEN
    RAISE EXCEPTION 'E-mail já cadastrado na equipe' USING ERRCODE = '23505';
  END IF;

  INSERT INTO public.memberships (organization_id, user_id, role, status)
    VALUES (p_org_id, p_user_id, 'EMPLOYEE', 'active') RETURNING id INTO membership_id;
  INSERT INTO public.employee_profiles (organization_id, membership_id, job_title, professional_email, professional_phone, start_date)
    VALUES (p_org_id, membership_id, 'Barbeiro', p_email, p_phone, p_start_date);

  IF p_photo IS NOT NULL THEN
    INSERT INTO public.barber_profile_photos VALUES (membership_id, p_photo);
    UPDATE public.profiles SET avatar_url = '/api/barber-avatar/' || membership_id WHERE id = p_user_id;
  END IF;

  INSERT INTO public.audit_logs (organization_id, actor_user_id, action, module, resource_type, resource_id)
    VALUES (p_org_id, p_actor_id, 'barber_registered', 'team', 'membership', membership_id);
  RETURN membership_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_barber(uuid, uuid, uuid, text, text, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_barber(uuid, uuid, uuid, text, text, date, text) TO service_role;

CREATE OR REPLACE FUNCTION public.search_team_members(
  p_org_id uuid, p_user_id uuid, p_search text DEFAULT NULL, p_role text DEFAULT NULL,
  p_status text DEFAULT NULL, p_department_id uuid DEFAULT NULL, p_page integer DEFAULT 1, p_per_page integer DEFAULT 20
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result jsonb;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR NOT has_permission(p_org_id, p_user_id, 'team.view') THEN
    RAISE EXCEPTION 'Permissão negada para consultar equipe' USING ERRCODE = '42501';
  END IF;
  WITH filtered AS MATERIALIZED (
    SELECT m.id AS membership_id, m.user_id, p.full_name, coalesce(e.professional_email, p.email) AS email,
      p.avatar_url, m.role, m.status, m.created_at AS joined_at,
      e.department_id, d.name AS department_name, e.job_title, e.professional_phone, e.start_date, e.notes
    FROM memberships m JOIN profiles p ON p.id = m.user_id
    LEFT JOIN employee_profiles e ON e.membership_id = m.id AND e.organization_id = p_org_id
    LEFT JOIN departments d ON d.id = e.department_id AND d.organization_id = p_org_id
    WHERE m.organization_id = p_org_id AND (nullif(p_role, '') IS NULL OR m.role = p_role)
      AND (nullif(p_status, '') IS NULL OR m.status = p_status)
      AND (p_department_id IS NULL OR e.department_id = p_department_id)
      AND (nullif(btrim(p_search), '') IS NULL OR strpos(
        lower(coalesce(p.full_name, '') || ' ' || coalesce(e.professional_email, p.email)), lower(btrim(p_search))
      ) > 0)
  ), paged AS (
    SELECT * FROM filtered ORDER BY joined_at DESC, membership_id
    LIMIT least(greatest(coalesce(p_per_page, 20), 1), 100)
    OFFSET (greatest(coalesce(p_page, 1), 1)::bigint - 1) * least(greatest(coalesce(p_per_page, 20), 1), 100)
  ) SELECT jsonb_build_object('members', coalesce((SELECT jsonb_agg(to_jsonb(paged)) FROM paged), '[]'::jsonb),
      'total', (SELECT count(*) FROM filtered)) INTO result;
  RETURN result;
END;
$$;

COMMIT;
