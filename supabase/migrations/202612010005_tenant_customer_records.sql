BEGIN;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS full_name TEXT GENERATED ALWAYS AS (name) STORED;
-- Preserve existing profile references while moving customer records into their tenant.
CREATE TABLE customer_profile_links(organization_id UUID NOT NULL REFERENCES organizations(id),legacy_profile_id UUID NOT NULL,customer_id UUID NOT NULL REFERENCES customers(id),PRIMARY KEY(organization_id,legacy_profile_id));
ALTER TABLE customer_profile_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON customer_profile_links FROM anon,authenticated;
GRANT ALL ON customer_profile_links TO service_role;
ALTER TABLE reactivation_recipients ADD COLUMN organization_id UUID REFERENCES organizations(id);
UPDATE reactivation_recipients r SET organization_id=c.organization_id FROM reactivation_campaigns c WHERE c.id=r.campaign_id;
ALTER TABLE reactivation_recipients ALTER COLUMN organization_id SET NOT NULL;
CREATE FUNCTION set_recipient_organization() RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$ BEGIN SELECT organization_id INTO NEW.organization_id FROM reactivation_campaigns WHERE id=NEW.campaign_id; RETURN NEW; END; $$;
CREATE TRIGGER a_set_recipient_organization BEFORE INSERT OR UPDATE ON reactivation_recipients FOR EACH ROW EXECUTE FUNCTION set_recipient_organization();
CREATE TRIGGER z_enforce_recipient_references BEFORE INSERT OR UPDATE ON reactivation_recipients FOR EACH ROW EXECUTE FUNCTION enforce_organization_references();
DO $$ DECLARE fk RECORD; person RECORD; customer UUID;
BEGIN
 FOR fk IN SELECT c.conname,t.relname AS table_name,a.attname AS column_name FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=c.conkey[1] WHERE c.contype='f' AND c.confrelid='public.profiles'::regclass AND n.nspname='public' AND a.attname IN ('customer_id','customer_profile_id') LOOP
  FOR person IN EXECUTE format('SELECT DISTINCT organization_id,%I AS profile_id FROM public.%I WHERE %I IS NOT NULL',fk.column_name,fk.table_name,fk.column_name) LOOP
   SELECT customer_id INTO customer FROM customer_profile_links WHERE organization_id=person.organization_id AND legacy_profile_id=person.profile_id;
   IF NOT FOUND THEN
    INSERT INTO customers(organization_id,name,email,phone) SELECT person.organization_id,coalesce(full_name,email,'Cliente'),email,to_jsonb(profiles)->>'phone' FROM profiles WHERE id=person.profile_id RETURNING id INTO customer;
    INSERT INTO customer_profile_links VALUES(person.organization_id,person.profile_id,customer);
   END IF;
  END LOOP;
  EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I',fk.table_name,fk.conname);
  EXECUTE format('UPDATE public.%I t SET %I=l.customer_id FROM public.customer_profile_links l WHERE l.organization_id=t.organization_id AND l.legacy_profile_id=t.%I',fk.table_name,fk.column_name,fk.column_name);
  EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY(%I) REFERENCES public.customers(id)',fk.table_name,fk.conname,fk.column_name);
 END LOOP;
END; $$;
-- Customer joins now use tenant-scoped CRM records, while author/staff joins remain profiles.
DO $$ DECLARE fn RECORD; definition TEXT; changed TEXT;
BEGIN
 FOR fn IN SELECT p.oid FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.prokind='f' AND p.prosrc ~ 'profiles' LOOP
  definition:=pg_get_functiondef(fn.oid);changed:=definition;
  changed:=regexp_replace(changed,'JOIN profiles ([a-z_]+) ON \1.id = ([a-z_]+)\.customer(_profile)?_id','JOIN customers \1 ON \1.id = \2.customer\3_id','g');
  IF changed ~ 'p_org_id' THEN changed:=regexp_replace(changed,'FROM profiles ([a-z_]+)','FROM (SELECT * FROM customers WHERE organization_id=p_org_id) \1','g'); END IF;
  IF changed IS DISTINCT FROM definition THEN EXECUTE changed; END IF;
 END LOOP;
END; $$;
COMMIT;
