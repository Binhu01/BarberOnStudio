BEGIN;
CREATE FUNCTION create_financial_account_atomic(
  p_org_id UUID, p_user_id UUID, p_new_account_id UUID, p_name TEXT,
  p_account_type TEXT, p_institution_name TEXT, p_description TEXT, p_opening_balance NUMERIC
) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE existing financial_accounts%ROWTYPE; initial_amount NUMERIC;
BEGIN
  IF auth.role()<>'service_role' OR NOT has_permission(p_org_id,p_user_id,'accounts.manage') THEN
    RAISE EXCEPTION 'Permissão negada para criar conta' USING ERRCODE='42501';
  END IF;
  IF p_name IS NULL OR btrim(p_name)='' OR length(btrim(p_name))>100 OR p_new_account_id IS NULL
    OR p_opening_balance IS NULL OR p_opening_balance<0 OR p_opening_balance::text IN ('NaN','Infinity','-Infinity') THEN
    RAISE EXCEPTION 'Dados da conta inválidos';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_new_account_id::text,0));
  SELECT * INTO existing FROM financial_accounts WHERE id=p_new_account_id;
  IF FOUND THEN
    IF existing.organization_id<>p_org_id THEN RAISE EXCEPTION 'Conta fora da organização'; END IF;
    SELECT coalesce(sum(amount),0) INTO initial_amount FROM financial_transactions
      WHERE financial_account_id=existing.id AND organization_id=p_org_id AND transaction_type='opening_balance';
    IF existing.name IS DISTINCT FROM btrim(p_name) OR existing.account_type IS DISTINCT FROM p_account_type
      OR coalesce(existing.institution_name,'')<>coalesce(p_institution_name,'')
      OR coalesce(existing.description,'')<>coalesce(p_description,'') OR initial_amount<>round(p_opening_balance,2) THEN
      RAISE EXCEPTION 'Solicitação já utilizada com outros dados';
    END IF;
    RETURN existing.id;
  END IF;
  INSERT INTO financial_accounts(id,organization_id,name,account_type,institution_name,description)
    VALUES(p_new_account_id,p_org_id,btrim(p_name),p_account_type,p_institution_name,p_description);
  IF p_opening_balance>0 THEN
    INSERT INTO financial_transactions(organization_id,financial_account_id,transaction_type,amount,description,created_by)
      VALUES(p_org_id,p_new_account_id,'opening_balance',p_opening_balance,'Saldo inicial',p_user_id);
  END IF;
  PERFORM log_audit(p_org_id=>p_org_id,p_actor=>p_user_id,p_action=>'account_created',p_module=>'accounts',
    p_resource_type=>'financial_account',p_resource_id=>p_new_account_id);
  RETURN p_new_account_id;
END; $$;
REVOKE ALL ON FUNCTION create_financial_account_atomic(UUID,UUID,UUID,TEXT,TEXT,TEXT,TEXT,NUMERIC) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION create_financial_account_atomic(UUID,UUID,UUID,TEXT,TEXT,TEXT,TEXT,NUMERIC) TO service_role;
COMMIT;
