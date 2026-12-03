BEGIN;
REVOKE ALL ON platform_admins FROM PUBLIC,anon;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON platform_admins FROM authenticated;
GRANT SELECT ON platform_admins TO authenticated;
CREATE TABLE platform_admin_operations (
 request_id UUID PRIMARY KEY,
 actor_user_id UUID NOT NULL REFERENCES profiles(id),
 target_user_id UUID NOT NULL REFERENCES profiles(id),
 internal_role TEXT NOT NULL CHECK(internal_role IN ('super_admin','billing_admin','support')),
 is_active BOOLEAN NOT NULL,
 reason TEXT NOT NULL CHECK(length(reason) BETWEEN 5 AND 1000),
 before_state JSONB,
 after_state JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE platform_admin_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON platform_admin_operations FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT ON platform_admin_operations TO service_role;
CREATE FUNCTION set_platform_admin_access(p_actor UUID,p_target UUID,p_role TEXT,p_active BOOLEAN,p_reason TEXT,p_request_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE before_state JSONB; after_state JSONB; prior platform_admin_operations%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('barber_platform_admin_management',0));
 IF auth.role()<>'service_role' OR NOT EXISTS(SELECT 1 FROM platform_admins WHERE user_id=p_actor AND is_active AND internal_role='super_admin') THEN
  RAISE EXCEPTION 'Super administrador necessário' USING ERRCODE='42501'; END IF;
 IF p_request_id IS NULL OR p_target IS NULL OR p_role IS NULL OR p_role NOT IN ('super_admin','billing_admin','support') OR p_active IS NULL
  OR length(trim(coalesce(p_reason,''))) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Solicitação de acesso inválida'; END IF;
 SELECT * INTO prior FROM platform_admin_operations WHERE request_id=p_request_id;
 IF FOUND THEN
  IF prior.actor_user_id IS DISTINCT FROM p_actor OR prior.target_user_id IS DISTINCT FROM p_target OR prior.internal_role IS DISTINCT FROM p_role
   OR prior.is_active IS DISTINCT FROM p_active OR prior.reason IS DISTINCT FROM trim(p_reason) THEN RAISE EXCEPTION 'Solicitação já utilizada com outros dados'; END IF;
  RETURN;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM profiles WHERE id=p_target) OR NOT EXISTS(SELECT 1 FROM auth.users u WHERE u.id=p_target AND to_jsonb(u)->>'email_confirmed_at' IS NOT NULL) THEN
  RAISE EXCEPTION 'Conta existente e e-mail confirmado necessários'; END IF;
 SELECT to_jsonb(a) INTO before_state FROM platform_admins a WHERE user_id=p_target FOR UPDATE;
 IF EXISTS(SELECT 1 FROM platform_admins WHERE user_id=p_target AND is_active AND internal_role='super_admin')
  AND NOT (p_active AND p_role='super_admin') AND (SELECT count(*) FROM platform_admins WHERE is_active AND internal_role='super_admin')<=1 THEN
  RAISE EXCEPTION 'O último super administrador ativo deve ser preservado'; END IF;
 INSERT INTO platform_admins(user_id,internal_role,is_active) VALUES(p_target,p_role,p_active)
 ON CONFLICT(user_id) DO UPDATE SET internal_role=p_role,is_active=p_active;
 SELECT to_jsonb(a) INTO after_state FROM platform_admins a WHERE user_id=p_target;
 INSERT INTO platform_admin_operations(request_id,actor_user_id,target_user_id,internal_role,is_active,reason,before_state,after_state)
 VALUES(p_request_id,p_actor,p_target,p_role,p_active,trim(p_reason),before_state,after_state);
 INSERT INTO platform_audit_logs(actor_user_id,action,resource_type,resource_id,metadata)
 VALUES(p_actor,'platform_admin_access_changed','platform_admin',(after_state->>'id')::uuid,
  jsonb_build_object('reason',trim(p_reason),'request_id',p_request_id,'before',before_state,'after',after_state));
END; $$;
REVOKE ALL ON FUNCTION set_platform_admin_access(UUID,UUID,TEXT,BOOLEAN,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION set_platform_admin_access(UUID,UUID,TEXT,BOOLEAN,TEXT,UUID) TO service_role;
COMMIT;
