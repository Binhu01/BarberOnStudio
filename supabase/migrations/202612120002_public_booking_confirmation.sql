BEGIN;

CREATE OR REPLACE FUNCTION public.create_public_booking_atomic(
  p_org_id uuid, p_service_id uuid, p_barber_id uuid, p_scheduled_at timestamptz,
  p_name text, p_phone text, p_email text DEFAULT NULL, p_notes text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  settings public.barbershop_settings%ROWTYPE;
  service public.barber_services%ROWTYPE;
  barber public.memberships%ROWTYPE;
  booking uuid;
  event uuid;
  booking_status text;
  confirmation_time timestamptz;
  token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server only' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO settings FROM public.barbershop_settings
  WHERE organization_id = p_org_id AND booking_enabled AND allow_online_booking;
  IF NOT FOUND OR length(trim(p_name)) NOT BETWEEN 2 AND 100
    OR length(regexp_replace(p_phone, '\D', '', 'g')) NOT BETWEEN 10 AND 15
    OR length(coalesce(p_notes, '')) > 1000 THEN
    RAISE EXCEPTION 'Agendamento inválido';
  END IF;
  IF p_scheduled_at < now() + make_interval(hours => settings.min_advance_hours)
    OR (p_scheduled_at AT TIME ZONE settings.default_timezone)::date
       > (now() AT TIME ZONE settings.default_timezone)::date + settings.advance_booking_days THEN
    RAISE EXCEPTION 'Data fora do prazo permitido';
  END IF;

  SELECT * INTO service FROM public.barber_services
  WHERE id = p_service_id AND organization_id = p_org_id AND is_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Serviço inválido'; END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_org_id::text || p_phone || date_trunc('hour', now())::text, 0));
  IF (SELECT count(*) FROM public.public_bookings
      WHERE organization_id = p_org_id AND customer_phone = p_phone AND created_at > now() - interval '1 hour') >= 5 THEN
    RAISE EXCEPTION 'Limite de agendamentos atingido';
  END IF;

  FOR barber IN SELECT * FROM public.memberships
    WHERE organization_id = p_org_id AND status = 'active' AND (p_barber_id IS NULL OR id = p_barber_id)
    ORDER BY id
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended(barber.id::text || (p_scheduled_at AT TIME ZONE settings.default_timezone)::date::text, 0));
    IF public.check_public_availability(p_org_id, barber.id, p_scheduled_at, service.duration_minutes) THEN EXIT; END IF;
    barber.id := NULL;
  END LOOP;
  IF barber.id IS NULL THEN RAISE EXCEPTION 'Horário indisponível'; END IF;

  booking_status := CASE WHEN settings.auto_confirm THEN 'confirmed' ELSE 'pending' END;
  confirmation_time := CASE WHEN settings.auto_confirm THEN now() END;

  INSERT INTO public.calendar_events (
    organization_id, title, description, start_at, end_at, all_day, barber_service_id,
    assigned_barber_id, total_price, status, origin, notes, created_by, confirmed_at
  ) VALUES (
    p_org_id, service.name || ' — ' || trim(p_name), p_notes, p_scheduled_at,
    p_scheduled_at + make_interval(mins => service.duration_minutes), false, p_service_id,
    barber.id, service.price, CASE WHEN settings.auto_confirm THEN 'confirmed' ELSE 'scheduled' END,
    'landing_page', p_notes, barber.user_id, confirmation_time
  ) RETURNING id INTO event;

  INSERT INTO public.public_bookings (
    organization_id, barber_service_id, assigned_barber_id, customer_name, customer_phone,
    customer_email, scheduled_at, duration_minutes, status, notes, confirmation_token,
    confirmed_at, calendar_event_id, token_expires_at
  ) VALUES (
    p_org_id, p_service_id, barber.id, trim(p_name), p_phone, p_email, p_scheduled_at,
    service.duration_minutes, booking_status, p_notes, token, confirmation_time, event,
    least(p_scheduled_at, now() + interval '48 hours')
  ) RETURNING id INTO booking;

  RETURN jsonb_build_object('booking_id', booking, 'confirmation_token', token,
    'scheduled_at', p_scheduled_at, 'service_name', service.name, 'price', service.price,
    'duration_minutes', service.duration_minutes, 'status', booking_status);
END;
$$;

CREATE FUNCTION public.sync_public_booking_status() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  UPDATE public.public_bookings AS booking
  SET status = CASE WHEN NEW.status = 'scheduled' THEN 'pending' ELSE NEW.status END,
      confirmed_at = CASE WHEN NEW.status = 'confirmed' THEN coalesce(NEW.confirmed_at, now()) ELSE booking.confirmed_at END,
      cancelled_at = CASE WHEN NEW.status = 'cancelled' THEN coalesce(NEW.cancelled_at, now()) END
  WHERE booking.calendar_event_id = NEW.id AND booking.organization_id = NEW.organization_id;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_public_booking_status() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER sync_public_booking_status
AFTER UPDATE OF status ON public.calendar_events
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.origin = 'landing_page'
  AND NEW.status IN ('scheduled', 'confirmed', 'completed', 'cancelled', 'no_show'))
EXECUTE FUNCTION public.sync_public_booking_status();

-- Linked bookings already occupy their slot in calendar_events.
CREATE OR REPLACE FUNCTION public.check_public_availability(
  p_org_id uuid, p_barber_id uuid, p_scheduled_at timestamptz, p_duration_minutes integer
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  zone text;
  local_start timestamp;
  local_end timestamp;
  slot_end timestamptz := p_scheduled_at + make_interval(mins => p_duration_minutes);
BEGIN
  SELECT default_timezone INTO zone FROM public.barbershop_settings
  WHERE organization_id = p_org_id AND booking_enabled AND allow_online_booking;
  IF zone IS NULL OR p_duration_minutes <= 0 OR p_duration_minutes > 480 THEN RETURN false; END IF;

  local_start := p_scheduled_at AT TIME ZONE zone;
  local_end := slot_end AT TIME ZONE zone;
  IF local_start::date <> local_end::date THEN RETURN false; END IF;

  IF NOT EXISTS (SELECT 1 FROM public.memberships
      WHERE id = p_barber_id AND organization_id = p_org_id AND status = 'active') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.employee_profiles
      WHERE membership_id = p_barber_id AND NOT is_available_for_booking) THEN RETURN false; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.barber_schedules
    WHERE organization_id = p_org_id AND membership_id = p_barber_id
      AND day_of_week = extract(dow FROM local_start) AND is_working_day
      AND start_time::time <= local_start::time AND end_time::time >= local_end::time
      AND NOT (lunch_start IS NOT NULL AND lunch_end IS NOT NULL
        AND local_start::time < lunch_end::time AND local_end::time > lunch_start::time)
  ) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.schedule_blocks
      WHERE organization_id = p_org_id AND (membership_id IS NULL OR membership_id = p_barber_id)
        AND start_at < slot_end AND end_at > p_scheduled_at) THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.calendar_events
      WHERE organization_id = p_org_id AND assigned_barber_id = p_barber_id
        AND status NOT IN ('cancelled', 'no_show') AND start_at < slot_end AND end_at > p_scheduled_at)
    THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.public_bookings
      WHERE calendar_event_id IS NULL AND organization_id = p_org_id AND assigned_barber_id = p_barber_id
        AND status IN ('pending', 'confirmed') AND (status = 'confirmed' OR token_expires_at > now())
        AND scheduled_at < slot_end AND scheduled_at + make_interval(mins => duration_minutes) > p_scheduled_at)
    THEN RETURN false; END IF;

  RETURN true;
END;
$$;

-- A public request receives notices after the barbershop confirms it.
CREATE OR REPLACE VIEW public.whatsapp_transactional_notices WITH (security_invoker=true) AS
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
    AND (CASE WHEN b.id IS NOT NULL THEN b.whatsapp_notifications_opt_in AND b.status='confirmed'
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

COMMIT;
