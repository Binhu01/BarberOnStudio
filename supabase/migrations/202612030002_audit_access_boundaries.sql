BEGIN;

CREATE FUNCTION set_platform_admin_access_by_email(
  p_actor UUID, p_confirmed_email TEXT, p_role TEXT, p_active BOOLEAN, p_reason TEXT, p_request_id UUID
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE target UUID;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Super administrador necessário' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('barber_platform_admin_management',0));
  IF NOT EXISTS (SELECT 1 FROM platform_admins WHERE user_id=p_actor AND is_active AND internal_role='super_admin') THEN
    RAISE EXCEPTION 'Super administrador necessário' USING ERRCODE='42501';
  END IF;
  SELECT u.id INTO STRICT target
  FROM auth.users u JOIN profiles p ON p.id=u.id
  WHERE lower(u.email)=lower(trim(p_confirmed_email))
    AND to_jsonb(u)->>'email_confirmed_at' IS NOT NULL
  FOR SHARE OF u;
  PERFORM set_platform_admin_access(p_actor,target,p_role,p_active,p_reason,p_request_id);
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN
  RAISE EXCEPTION 'Uma conta existente com e-mail confirmado é necessária';
END; $$;
REVOKE ALL ON FUNCTION set_platform_admin_access_by_email(UUID,TEXT,TEXT,BOOLEAN,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION set_platform_admin_access_by_email(UUID,TEXT,TEXT,BOOLEAN,TEXT,UUID) TO service_role;

CREATE FUNCTION list_platform_admin_accesses(p_actor UUID)
RETURNS TABLE(id UUID, full_name TEXT, email TEXT, internal_role TEXT, is_active BOOLEAN)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS (
    SELECT 1 FROM platform_admins a WHERE a.user_id=p_actor AND a.is_active AND a.internal_role='super_admin'
  ) THEN RAISE EXCEPTION 'Super administrador necessário' USING ERRCODE='42501'; END IF;
  RETURN QUERY SELECT a.id,p.full_name,u.email::text,a.internal_role,a.is_active
    FROM platform_admins a JOIN profiles p ON p.id=a.user_id JOIN auth.users u ON u.id=a.user_id
    ORDER BY a.created_at,a.id;
END; $$;
REVOKE ALL ON FUNCTION list_platform_admin_accesses(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION list_platform_admin_accesses(UUID) TO service_role;

REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON profiles FROM PUBLIC,anon,authenticated;
GRANT UPDATE(full_name,avatar_url) ON profiles TO authenticated;
DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;

DROP POLICY "Authenticated users can view published plan versions" ON subscription_plan_versions;
CREATE POLICY "View published versions of accessible plans" ON subscription_plan_versions FOR SELECT TO authenticated
  USING (published_at<=now() AND EXISTS (SELECT 1 FROM subscription_plans p WHERE p.id=plan_id));
DROP POLICY "Authenticated users can view entitlements of published versions" ON plan_entitlements;
CREATE POLICY "View entitlements of accessible versions" ON plan_entitlements FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM subscription_plan_versions v WHERE v.id=plan_version_id));

DROP POLICY "Members can view notification logs" ON notification_logs;
DROP POLICY "System can insert notification logs" ON notification_logs;
DROP POLICY "Members can view notification templates" ON notification_templates;
DROP POLICY "Members can manage notification templates" ON notification_templates;
REVOKE ALL ON notification_logs,notification_templates FROM PUBLIC,anon,authenticated;
GRANT ALL ON notification_logs,notification_templates TO service_role;

DROP POLICY "System can insert notifications" ON notifications;
DROP POLICY "Users can view own notifications" ON notifications;
DROP POLICY "Users can update own notifications" ON notifications;
DROP POLICY "Users can delete own notifications" ON notifications;
REVOKE ALL ON notifications FROM PUBLIC,anon,authenticated;
GRANT ALL ON notifications TO service_role;

CREATE FUNCTION enforce_notification_recipient() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  PERFORM 1 FROM memberships m
    WHERE m.organization_id=NEW.organization_id AND m.user_id=NEW.recipient_id AND m.status='active'
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Destinatário não pertence à organização'; END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER enforce_notification_recipient BEFORE INSERT OR UPDATE OF organization_id,recipient_id ON notifications
  FOR EACH ROW EXECUTE FUNCTION enforce_notification_recipient();
REVOKE ALL ON FUNCTION enforce_notification_recipient() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION search_customer_records(p_org_id UUID, p_user_id UUID, p_search TEXT)
RETURNS SETOF customers LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  WITH term AS (
    SELECT '%' || replace(replace(replace(left(trim(p_search),160),chr(92),chr(92)||chr(92)), '%',chr(92)||'%'), '_',chr(92)||'_') || '%' AS pattern
  )
  SELECT c.* FROM customers c CROSS JOIN term
  WHERE (auth.role()='service_role' OR p_user_id=auth.uid())
    AND has_permission(p_org_id,p_user_id,'customers.view')
    AND c.organization_id=p_org_id AND c.archived_at IS NULL
    AND (c.name ILIKE term.pattern OR c.email ILIKE term.pattern OR c.phone ILIKE term.pattern);
$$;
REVOKE ALL ON FUNCTION search_customer_records(UUID,UUID,TEXT) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION search_customer_records(UUID,UUID,TEXT) TO authenticated,service_role;

COMMIT;
