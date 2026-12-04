BEGIN;

ALTER TABLE customers ADD COLUMN whatsapp_notifications_opt_in BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE public_bookings ADD COLUMN whatsapp_notifications_opt_in BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE whatsapp_config
  ALTER COLUMN reminder_hours_before SET DEFAULT 1,
  ADD COLUMN confirmation_template TEXT CHECK (confirmation_template ~ '^[a-z0-9_]{1,128}$'),
  ADD COLUMN reminder_template TEXT CHECK (reminder_template ~ '^[a-z0-9_]{1,128}$'),
  ADD COLUMN expiry_template TEXT CHECK (expiry_template ~ '^[a-z0-9_]{1,128}$'),
  ADD COLUMN transactional_enabled_at TIMESTAMPTZ;
ALTER TABLE notification_logs ADD COLUMN whatsapp_notice_key TEXT;
CREATE UNIQUE INDEX notification_logs_whatsapp_notice_key ON notification_logs(organization_id,whatsapp_notice_key);
CREATE INDEX whatsapp_public_bookings_event ON public_bookings(organization_id,calendar_event_id) WHERE calendar_event_id IS NOT NULL;
CREATE INDEX whatsapp_sending_notices ON notification_logs(updated_at) WHERE whatsapp_notice_key IS NOT NULL AND status='sending';

CREATE FUNCTION whatsapp_brazil_phone(p_value TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE SET search_path=public AS $$
  SELECT CASE WHEN digits ~ '^[1-9][0-9]{9,10}$' THEN '55'||digits
              WHEN digits ~ '^55[1-9][0-9]{9,10}$' THEN digits END
  FROM (SELECT regexp_replace(p_value,'[^0-9]','','g') AS digits) phone;
$$;

CREATE FUNCTION protect_customer_whatsapp_consent() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF TG_OP='UPDATE' AND OLD.whatsapp_notifications_opt_in
    AND whatsapp_brazil_phone(coalesce(nullif(trim(NEW.whatsapp),''),NEW.phone))
        IS DISTINCT FROM whatsapp_brazil_phone(coalesce(nullif(trim(OLD.whatsapp),''),OLD.phone))
  THEN NEW.whatsapp_notifications_opt_in:=false; END IF;
  IF whatsapp_brazil_phone(coalesce(nullif(trim(NEW.whatsapp),''),NEW.phone)) IS NULL THEN
    NEW.whatsapp_notifications_opt_in:=false;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER protect_customer_whatsapp_consent BEFORE INSERT OR UPDATE OF whatsapp,phone,whatsapp_notifications_opt_in ON customers
FOR EACH ROW EXECUTE FUNCTION protect_customer_whatsapp_consent();

CREATE FUNCTION set_whatsapp_transactional_start() RETURNS TRIGGER
LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF NOT NEW.is_active OR NEW.confirmation_template IS NULL OR NEW.reminder_template IS NULL OR NEW.expiry_template IS NULL THEN
    NEW.transactional_enabled_at:=NULL;
  ELSIF TG_OP='INSERT' OR OLD.transactional_enabled_at IS NULL OR OLD.waba_id IS DISTINCT FROM NEW.waba_id THEN
    NEW.transactional_enabled_at:=now();
  ELSE
    NEW.transactional_enabled_at:=OLD.transactional_enabled_at;
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER whatsapp_transactional_start BEFORE INSERT OR UPDATE ON whatsapp_config
FOR EACH ROW EXECUTE FUNCTION set_whatsapp_transactional_start();

-- Record the optional permission in the same transaction that creates the public booking.
CREATE FUNCTION create_public_booking_with_whatsapp_consent(
  p_org_id UUID,p_service_id UUID,p_barber_id UUID,p_scheduled_at TIMESTAMPTZ,p_name TEXT,p_phone TEXT,
  p_email TEXT,p_notes TEXT,p_whatsapp_opt_in BOOLEAN
) RETURNS JSONB LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE booking JSONB;
BEGIN
  booking:=create_public_booking_atomic(p_org_id,p_service_id,p_barber_id,p_scheduled_at,p_name,p_phone,p_email,p_notes);
  IF p_whatsapp_opt_in AND whatsapp_brazil_phone(p_phone) IS NOT NULL THEN
    UPDATE public_bookings SET whatsapp_notifications_opt_in=true
    WHERE organization_id=p_org_id AND id=(booking->>'booking_id')::uuid;
  END IF;
  RETURN booking;
END; $$;

CREATE VIEW whatsapp_transactional_notices WITH (security_invoker=true) AS
WITH configs AS NOT MATERIALIZED (
  SELECT w.*,coalesce(s.default_timezone,'America/Sao_Paulo') AS zone
  FROM whatsapp_config w LEFT JOIN barbershop_settings s ON s.organization_id=w.organization_id
  WHERE w.is_active AND w.transactional_enabled_at IS NOT NULL
), appointments AS NOT MATERIALIZED (
  SELECT e.id,e.organization_id,e.start_at,e.confirmed_at,e.status,w.transactional_enabled_at,
    w.confirmation_template,w.reminder_template,w.reminder_hours_before,w.zone,
    CASE WHEN b.id IS NOT NULL THEN b.customer_name ELSE c.name END AS customer_name,
    whatsapp_brazil_phone(CASE WHEN b.id IS NOT NULL THEN b.customer_phone ELSE coalesce(nullif(trim(c.whatsapp),''),c.phone) END) AS phone,
    coalesce(s.name,'Atendimento') AS service_name
  FROM calendar_events e
  JOIN configs w ON w.organization_id=e.organization_id
  LEFT JOIN LATERAL (
    SELECT id,customer_name,customer_phone,status,whatsapp_notifications_opt_in FROM public_bookings
    WHERE organization_id=e.organization_id AND calendar_event_id=e.id
    ORDER BY created_at DESC,id LIMIT 1
  ) b ON true
  LEFT JOIN customers c ON c.id=e.customer_id AND c.organization_id=e.organization_id
  LEFT JOIN barber_services s ON s.id=e.barber_service_id AND s.organization_id=e.organization_id
  WHERE e.status IN ('scheduled','confirmed') AND NOT e.all_day AND e.start_at>now()
    AND (CASE WHEN b.id IS NOT NULL THEN b.whatsapp_notifications_opt_in AND b.status<>'cancelled'
              ELSE c.whatsapp_notifications_opt_in AND c.archived_at IS NULL AND c.status='active' END)
)
SELECT a.organization_id,a.id AS event_reference_id,a.phone,n.event_type,n.notice_key,n.template_name,n.due_at,n.expires_at,
  jsonb_build_array(a.customer_name,a.service_name,to_char(a.start_at AT TIME ZONE a.zone,'DD/MM/YYYY "às" HH24:MI')) AS parameters
FROM appointments a CROSS JOIN LATERAL (
  VALUES
    ('appointment_confirmed','confirm:'||a.id::text,a.confirmation_template,
      CASE WHEN a.status='confirmed' AND a.confirmed_at>=a.transactional_enabled_at THEN a.confirmed_at END,a.start_at),
    ('appointment_reminder','reminder:'||a.id::text||':'||extract(epoch FROM a.start_at)::text,a.reminder_template,
      CASE WHEN a.reminder_hours_before BETWEEN 1 AND 168 THEN a.start_at-make_interval(hours=>a.reminder_hours_before) END,
      least(a.start_at,a.start_at-make_interval(hours=>a.reminder_hours_before)+interval '15 minutes'))
) n(event_type,notice_key,template_name,due_at,expires_at)
WHERE a.phone IS NOT NULL AND n.due_at IS NOT NULL AND n.template_name IS NOT NULL
UNION ALL
SELECT w.organization_id,cs.id,whatsapp_brazil_phone(coalesce(nullif(trim(c.whatsapp),''),c.phone)),
  'subscription_expiring','expiry:'||cs.id::text||':'||to_char(cs.current_period_end,'YYYY-MM-DD'),w.expiry_template,
  ((cs.current_period_end-w.expiry_reminder_days)+time '08:00') AT TIME ZONE w.zone,
  ((cs.current_period_end-w.expiry_reminder_days+1)+time '00:00') AT TIME ZONE w.zone,
  jsonb_build_array(c.name,p.name,to_char(cs.current_period_end,'DD/MM/YYYY'))
FROM configs w
JOIN client_subscriptions cs ON cs.organization_id=w.organization_id AND cs.status IN ('active','trial')
JOIN customers c ON c.organization_id=w.organization_id AND c.id=cs.customer_profile_id
JOIN subscription_plans p ON p.organization_id=w.organization_id AND p.id=cs.subscription_plan_id
WHERE w.expiry_reminder_days BETWEEN 0 AND 30 AND w.expiry_template IS NOT NULL
  AND c.whatsapp_notifications_opt_in AND c.status='active' AND c.archived_at IS NULL
  AND whatsapp_brazil_phone(coalesce(nullif(trim(c.whatsapp),''),c.phone)) IS NOT NULL;

CREATE FUNCTION enqueue_whatsapp_transactional_notices() RETURNS INTEGER
LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE inserted INTEGER;
BEGIN
  INSERT INTO notification_logs(organization_id,channel,recipient_type,recipient_phone,event_type,event_reference_id,
    whatsapp_notice_key,status,scheduled_at)
  SELECT n.organization_id,'whatsapp','customer',n.phone,n.event_type,n.event_reference_id,n.notice_key,'queued',n.due_at
  FROM whatsapp_transactional_notices n
  WHERE n.due_at<=now() AND n.expires_at>now()
    AND NOT EXISTS(SELECT 1 FROM notification_logs l WHERE l.organization_id=n.organization_id AND l.whatsapp_notice_key=n.notice_key)
    AND check_entitlement(n.organization_id,'integrations.whatsapp')
  ORDER BY n.expires_at,n.due_at,n.notice_key LIMIT 100
  ON CONFLICT (organization_id,whatsapp_notice_key) DO NOTHING;
  GET DIAGNOSTICS inserted=ROW_COUNT;
  RETURN inserted;
END; $$;

CREATE FUNCTION get_whatsapp_notice_payload(p_id UUID) RETURNS JSONB
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT jsonb_build_object('name',n.template_name,'parameters',n.parameters,'phone',n.phone)
  FROM notification_logs l JOIN whatsapp_transactional_notices n ON n.organization_id=l.organization_id
    AND n.event_reference_id=l.event_reference_id AND n.event_type=l.event_type AND n.notice_key=l.whatsapp_notice_key
    AND n.phone=l.recipient_phone
  WHERE l.id=p_id AND l.channel='whatsapp' AND l.status='sending'
    AND n.due_at<=now() AND n.expires_at>now();
$$;

-- Retire stale in-flight transactional sends without retrying an unknown provider outcome.
CREATE OR REPLACE FUNCTION get_dispatch_candidates(p_limit INT DEFAULT 50) RETURNS SETOF notification_logs
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  UPDATE notification_logs SET status='failed',retry_count=max_retries,failed_at=now(),updated_at=now(),
    error_message='Envio sem confirmação da Meta. Confira o histórico antes de reenviar.'
  WHERE whatsapp_notice_key IS NOT NULL AND status='sending' AND updated_at<now()-interval '10 minutes';
  RETURN QUERY SELECT * FROM notification_logs
    WHERE retry_count<max_retries AND (scheduled_at IS NULL OR scheduled_at<=now())
      AND (status IN ('queued','failed') OR (whatsapp_notice_key IS NULL AND status='sending' AND updated_at<now()-interval '10 minutes'))
    ORDER BY (whatsapp_notice_key IS NULL),scheduled_at NULLS LAST,created_at,id LIMIT LEAST(p_limit,50);
END; $$;

CREATE OR REPLACE FUNCTION claim_notification(p_id UUID) RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  UPDATE notification_logs SET status='sending',updated_at=now()
  WHERE id=p_id AND retry_count<max_retries AND (scheduled_at IS NULL OR scheduled_at<=now())
    AND (status IN ('queued','failed') OR (whatsapp_notice_key IS NULL AND status='sending' AND updated_at<now()-interval '10 minutes'));
  RETURN FOUND;
END; $$;

REVOKE ALL ON whatsapp_transactional_notices FROM PUBLIC,anon,authenticated;
GRANT SELECT ON whatsapp_transactional_notices TO service_role;
REVOKE ALL ON FUNCTION create_public_booking_with_whatsapp_consent(UUID,UUID,UUID,TIMESTAMPTZ,TEXT,TEXT,TEXT,TEXT,BOOLEAN),
  enqueue_whatsapp_transactional_notices(),get_whatsapp_notice_payload(UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION create_public_booking_with_whatsapp_consent(UUID,UUID,UUID,TIMESTAMPTZ,TEXT,TEXT,TEXT,TEXT,BOOLEAN),
  enqueue_whatsapp_transactional_notices(),get_whatsapp_notice_payload(UUID) TO service_role;

COMMIT;
