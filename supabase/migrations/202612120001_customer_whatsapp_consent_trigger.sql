BEGIN;

-- A customer write still uses the caller's RLS policies. The trigger can
-- normalize the phone without exposing the helper to application roles.
CREATE OR REPLACE FUNCTION public.protect_customer_whatsapp_consent()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  normalized_phone text := public.whatsapp_brazil_phone(coalesce(nullif(trim(NEW.whatsapp), ''), NEW.phone));
BEGIN
  IF normalized_phone IS NULL THEN
    NEW.whatsapp_notifications_opt_in := false;
  ELSIF TG_OP = 'UPDATE' AND OLD.whatsapp_notifications_opt_in
    AND normalized_phone IS DISTINCT FROM public.whatsapp_brazil_phone(coalesce(nullif(trim(OLD.whatsapp), ''), OLD.phone))
  THEN
    NEW.whatsapp_notifications_opt_in := false;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.protect_customer_whatsapp_consent() FROM PUBLIC, anon, authenticated;

COMMIT;
