BEGIN;

CREATE SCHEMA IF NOT EXISTS barberon_internal;
CREATE TABLE barberon_internal.comanda_counters (
  organization_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  last_number bigint NOT NULL CHECK (last_number > 0)
);
REVOKE ALL ON TABLE barberon_internal.comanda_counters FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.orders
  ADD COLUMN comanda_number bigint CHECK (comanda_number > 0),
  ADD CONSTRAINT orders_org_comanda_number_unique UNIQUE (organization_id, comanda_number);

-- Only this backfill may update the display number on historical orders.
ALTER TABLE public.orders DISABLE TRIGGER set_orders_updated_at;
ALTER TABLE public.orders DISABLE TRIGGER subscription_record_limit;
ALTER TABLE public.orders DISABLE TRIGGER enforce_org_references;
WITH numbered AS (
  SELECT id, row_number() OVER (PARTITION BY organization_id ORDER BY created_at, id) AS number
  FROM public.orders
  WHERE document_number LIKE 'COM-%'
)
UPDATE public.orders AS orders
SET comanda_number = numbered.number
FROM numbered
WHERE orders.id = numbered.id;
ALTER TABLE public.orders ENABLE TRIGGER enforce_org_references;
ALTER TABLE public.orders ENABLE TRIGGER subscription_record_limit;
ALTER TABLE public.orders ENABLE TRIGGER set_orders_updated_at;

INSERT INTO barberon_internal.comanda_counters (organization_id, last_number)
SELECT organization_id, max(comanda_number)
FROM public.orders
WHERE comanda_number IS NOT NULL
GROUP BY organization_id;

CREATE FUNCTION barberon_internal.assign_comanda_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.comanda_number IS DISTINCT FROM OLD.comanda_number OR
       (OLD.comanda_number IS NOT NULL AND NEW.organization_id IS DISTINCT FROM OLD.organization_id) THEN
      RAISE EXCEPTION 'O número da comanda é atribuído pelo sistema.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.comanda_number IS NOT NULL THEN
    RAISE EXCEPTION 'O número da comanda é atribuído pelo sistema.';
  END IF;

  IF NEW.document_number LIKE 'COM-%' THEN
    INSERT INTO barberon_internal.comanda_counters AS counter (organization_id, last_number)
    VALUES (NEW.organization_id, 1)
    ON CONFLICT (organization_id) DO UPDATE SET last_number = counter.last_number + 1
    RETURNING last_number INTO NEW.comanda_number;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION barberon_internal.assign_comanda_number() FROM PUBLIC, anon, authenticated, service_role;

-- PostgreSQL runs same-kind triggers in name order. The subscription trigger
-- locks the organization before the numbering trigger locks its counter.
CREATE TRIGGER zz_assign_comanda_number
  BEFORE INSERT OR UPDATE OF organization_id, comanda_number ON public.orders
  FOR EACH ROW EXECUTE FUNCTION barberon_internal.assign_comanda_number();

COMMIT;
