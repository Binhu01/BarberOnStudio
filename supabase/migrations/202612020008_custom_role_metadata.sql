BEGIN;

-- Keep custom-role metadata and permissions in the same authorized transaction.
CREATE OR REPLACE FUNCTION save_custom_role_permissions(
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
 IF (p_name IS NOT NULL AND length(btrim(p_name)) NOT BETWEEN 2 AND 100)
   OR length(coalesce(p_description,''))>500 THEN RAISE EXCEPTION 'Dados do cargo inválidos'; END IF;
 IF p_role_id IS NULL THEN
  IF p_name IS NULL THEN RAISE EXCEPTION 'Nome inválido'; END IF;
  INSERT INTO organization_roles(organization_id,name,description,is_system_role)
    VALUES(p_org_id,btrim(p_name),p_description,false) RETURNING id INTO result;
 ELSE
  SELECT * INTO role_record FROM organization_roles WHERE id=p_role_id AND organization_id=p_org_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Papel não encontrado'; END IF;
  IF role_record.is_system_role THEN RAISE EXCEPTION 'Papéis do sistema não podem ser editados'; END IF;
  result:=role_record.id;
  UPDATE organization_roles SET name=coalesce(btrim(p_name),name),
    description=coalesce(p_description,description),updated_at=now()
    WHERE id=result AND organization_id=p_org_id;
 END IF;
 DELETE FROM role_permissions WHERE role_id=result AND organization_id=p_org_id;
 INSERT INTO role_permissions(organization_id,role_id,permission_id,granted)
  SELECT p_org_id,result,p.id,true FROM permissions p WHERE p.permission_key=ANY(p_keys);
 PERFORM log_audit(p_org_id,p_user_id,CASE WHEN p_role_id IS NULL THEN 'custom_role_created' ELSE 'role_permissions_updated' END,'team','role',result);
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION save_custom_role_permissions(UUID,UUID,UUID,TEXT,TEXT,TEXT[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION save_custom_role_permissions(UUID,UUID,UUID,TEXT,TEXT,TEXT[]) TO service_role;
COMMIT;
