BEGIN;
CREATE FUNCTION save_custom_role_permissions(
 p_org_id UUID,p_user_id UUID,p_role_id UUID,p_name TEXT,p_description TEXT,p_keys TEXT[]
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE role_record organization_roles%ROWTYPE; result UUID;
BEGIN
 IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'roles.manage') THEN
  RAISE EXCEPTION 'Permissão negada' USING ERRCODE='42501';
 END IF;
 IF p_keys IS NULL OR cardinality(p_keys)>256 OR EXISTS(
   SELECT 1 FROM unnest(p_keys) k WHERE k IS NULL OR NOT EXISTS(SELECT 1 FROM permissions WHERE permission_key=k)
 ) THEN RAISE EXCEPTION 'Permissão inválida'; END IF;
 IF p_role_id IS NULL THEN
  IF p_name IS NULL OR length(btrim(p_name)) NOT BETWEEN 2 AND 100 THEN RAISE EXCEPTION 'Nome inválido'; END IF;
  INSERT INTO organization_roles(organization_id,name,description,is_system_role)
    VALUES(p_org_id,btrim(p_name),p_description,false) RETURNING id INTO result;
 ELSE
  SELECT * INTO role_record FROM organization_roles WHERE id=p_role_id AND organization_id=p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Papel não encontrado'; END IF;
  IF role_record.is_system_role THEN RAISE EXCEPTION 'Papéis do sistema não podem ser editados'; END IF;
  result:=role_record.id;
 END IF;
 DELETE FROM role_permissions WHERE role_id=result AND organization_id=p_org_id;
 INSERT INTO role_permissions(organization_id,role_id,permission_id,granted)
  SELECT p_org_id,result,p.id,true FROM permissions p WHERE p.permission_key=ANY(p_keys);
 PERFORM log_audit(p_org_id,p_user_id,CASE WHEN p_role_id IS NULL THEN 'custom_role_created' ELSE 'role_permissions_updated' END,'team','role',result);
 RETURN result;
END; $$;

CREATE FUNCTION set_member_permission_overrides(p_org_id UUID,p_user_id UUID,p_membership_id UUID,p_overrides JSONB)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE target memberships%ROWTYPE; actor_role TEXT;
BEGIN
 IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'roles.manage') THEN
  RAISE EXCEPTION 'Permissão negada' USING ERRCODE='42501';
 END IF;
 SELECT * INTO target FROM memberships WHERE id=p_membership_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Membro não encontrado'; END IF;
 SELECT role INTO actor_role FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND status='active';
 IF actor_role<>'OWNER' AND
   (CASE actor_role WHEN 'ADMIN' THEN 3 WHEN 'MANAGER' THEN 2 ELSE 1 END) <=
   (CASE target.role WHEN 'OWNER' THEN 4 WHEN 'ADMIN' THEN 3 WHEN 'MANAGER' THEN 2 ELSE 1 END) THEN
  RAISE EXCEPTION 'Sem autoridade para alterar este membro';
 END IF;
 IF p_overrides IS NULL OR jsonb_typeof(p_overrides)<>'array' THEN RAISE EXCEPTION 'Permissões inválidas'; END IF;
 IF jsonb_array_length(p_overrides)>256 OR EXISTS(
  SELECT 1 FROM jsonb_array_elements(p_overrides) item
  WHERE item->>'effect' IS NULL OR item->>'effect' NOT IN ('grant','deny') OR item->>'permission_key' IS NULL
   OR NOT EXISTS(SELECT 1 FROM permissions WHERE permission_key=item->>'permission_key')
 ) OR (SELECT count(*)<>count(DISTINCT item->>'permission_key') FROM jsonb_array_elements(p_overrides) item)
 THEN RAISE EXCEPTION 'Permissões inválidas ou repetidas'; END IF;
 DELETE FROM membership_permissions WHERE membership_id=p_membership_id AND organization_id=p_org_id;
 INSERT INTO membership_permissions(organization_id,membership_id,permission_id,effect,created_by)
  SELECT p_org_id,p_membership_id,p.id,item->>'effect',p_user_id
  FROM jsonb_array_elements(p_overrides) item JOIN permissions p ON p.permission_key=item->>'permission_key';
 PERFORM log_audit(p_org_id,p_user_id,'member_permissions_updated','team','membership',p_membership_id);
END; $$;

REVOKE ALL ON FUNCTION save_custom_role_permissions(UUID,UUID,UUID,TEXT,TEXT,TEXT[]) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION set_member_permission_overrides(UUID,UUID,UUID,JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION save_custom_role_permissions(UUID,UUID,UUID,TEXT,TEXT,TEXT[]) TO service_role;
GRANT EXECUTE ON FUNCTION set_member_permission_overrides(UUID,UUID,UUID,JSONB) TO service_role;
COMMIT;
