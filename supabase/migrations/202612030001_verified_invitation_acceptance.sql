BEGIN;

CREATE OR REPLACE FUNCTION public.accept_invitation(p_token text, p_user_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  recipient text;
  invitation public.invitations%ROWTYPE;
  invited_role text;
  inviter_role text;
  membership_id uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND
     (auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id) THEN
    RAISE EXCEPTION 'Sessão inválida' USING ERRCODE = '42501';
  END IF;
  SELECT lower(u.email) INTO recipient FROM auth.users u
    WHERE u.id = p_user_id AND to_jsonb(u)->>'email_confirmed_at' IS NOT NULL;
  IF recipient IS NULL OR p_token IS NULL OR length(p_token) NOT BETWEEN 32 AND 256 THEN
    RAISE EXCEPTION 'Convite indisponível para esta conta';
  END IF;
  SELECT i.* INTO invitation FROM public.invitations i
    WHERE i.token_hash = encode(sha256(convert_to(p_token,'UTF8')),'hex')
      AND lower(i.email) = recipient AND i.accepted_at IS NULL AND i.revoked_at IS NULL
      AND i.expires_at > clock_timestamp() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Convite indisponível para esta conta'; END IF;
  SELECT r.name INTO invited_role FROM organization_roles r WHERE r.id = invitation.role_id
    AND r.organization_id = invitation.organization_id AND r.is_system_role FOR SHARE;
  SELECT m.role INTO inviter_role FROM memberships m WHERE m.organization_id = invitation.organization_id
    AND m.user_id = invitation.invited_by AND m.status = 'active' FOR SHARE;
  IF invited_role IS NULL OR inviter_role IS NULL OR
     NOT has_permission(invitation.organization_id,invitation.invited_by,'team.invite') OR
     NOT (inviter_role = 'OWNER' OR (inviter_role = 'ADMIN' AND invited_role IN ('EMPLOYEE','MANAGER'))
       OR (inviter_role = 'MANAGER' AND invited_role = 'EMPLOYEE')) THEN
    RAISE EXCEPTION 'Convite indisponível para esta conta';
  END IF;
  PERFORM assert_subscription_feature(invitation.organization_id,'team.users');
  INSERT INTO memberships(organization_id,user_id,role,status)
    VALUES(invitation.organization_id,p_user_id,invited_role,'active') RETURNING id INTO membership_id;
  INSERT INTO employee_profiles(organization_id,membership_id,department_id,job_title)
    VALUES(invitation.organization_id,membership_id,invitation.department_id,invitation.job_title);
  UPDATE invitations SET accepted_at = now() WHERE id = invitation.id;
  PERFORM log_audit(invitation.organization_id,p_user_id,'invitation_accepted','team','invitation',invitation.id);
  RETURN membership_id;
END;
$$;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER ON public.invitations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.accept_invitation(text,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_invitation(text,uuid) TO authenticated, service_role;
COMMIT;
