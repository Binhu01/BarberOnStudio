BEGIN;
-- Editing an account through any entry point must obey the same archive invariant.
CREATE FUNCTION guard_account_archive_balance() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM financial_transactions WHERE financial_account_id=NEW.id AND organization_id=NEW.organization_id HAVING coalesce(sum(amount),0)<>0) THEN
  RAISE EXCEPTION 'Não é possível arquivar conta com saldo diferente de zero';
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER financial_account_archive_balance BEFORE UPDATE OF is_active ON financial_accounts
 FOR EACH ROW WHEN (OLD.is_active AND NOT NEW.is_active) EXECUTE FUNCTION guard_account_archive_balance();
REVOKE ALL ON FUNCTION guard_account_archive_balance() FROM PUBLIC,anon,authenticated;
COMMIT;
