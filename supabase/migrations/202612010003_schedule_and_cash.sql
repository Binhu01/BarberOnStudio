BEGIN;
CREATE UNIQUE INDEX cash_sessions_one_open_register ON cash_sessions(cash_register_id) WHERE status='open';
CREATE OR REPLACE FUNCTION check_appointment_conflict(p_org_id UUID,p_barber_membership_id UUID,p_start_time TIMESTAMPTZ,p_end_time TIMESTAMPTZ,p_exclude_appointment_id UUID DEFAULT NULL)
RETURNS TABLE(conflict_type TEXT,conflicting_id UUID,conflicting_title TEXT,conflicting_start TIMESTAMPTZ,conflicting_end TIMESTAMPTZ) LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE zone TEXT; local_start TIMESTAMP; local_end TIMESTAMP;
BEGIN
 PERFORM assert_org_permission(p_org_id,'appointments.manage');
 IF p_end_time<=p_start_time OR p_end_time-p_start_time>INTERVAL '8 hours' THEN RAISE EXCEPTION 'Intervalo inválido'; END IF;
 IF p_barber_membership_id IS NULL THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM memberships WHERE id=p_barber_membership_id AND organization_id=p_org_id AND status='active') THEN RAISE EXCEPTION 'Profissional inválido'; END IF;
 RETURN QUERY SELECT 'appointment'::text,c.id,c.title,c.start_at,c.end_at FROM calendar_events c WHERE c.organization_id=p_org_id AND c.assigned_barber_id=p_barber_membership_id AND c.id IS DISTINCT FROM p_exclude_appointment_id AND c.status NOT IN ('cancelled','no_show') AND c.start_at<p_end_time AND c.end_at>p_start_time;
 IF FOUND THEN RETURN; END IF;
 RETURN QUERY SELECT 'block'::text,b.id,b.title,b.start_at,b.end_at FROM schedule_blocks b WHERE b.organization_id=p_org_id AND (b.membership_id IS NULL OR b.membership_id=p_barber_membership_id) AND b.start_at<p_end_time AND b.end_at>p_start_time;
 IF FOUND THEN RETURN; END IF;
 SELECT coalesce(default_timezone,'America/Sao_Paulo') INTO zone FROM barbershop_settings WHERE organization_id=p_org_id;
 zone:=coalesce(zone,'America/Sao_Paulo');local_start:=p_start_time AT TIME ZONE zone;local_end:=p_end_time AT TIME ZONE zone;
 IF local_start::date<>local_end::date OR NOT EXISTS(SELECT 1 FROM barber_schedules s WHERE s.organization_id=p_org_id AND s.membership_id=p_barber_membership_id AND s.is_working_day AND s.day_of_week=extract(dow FROM local_start) AND s.start_time::time<=local_start::time AND s.end_time::time>=local_end::time AND NOT(s.lunch_start IS NOT NULL AND s.lunch_end IS NOT NULL AND local_start::time<s.lunch_end::time AND local_end::time>s.lunch_start::time)) THEN
  RETURN QUERY SELECT 'outside_schedule'::text,NULL::uuid,'Fora do expediente ou intervalo'::text,p_start_time,p_end_time;
 END IF;
END; $$;

CREATE OR REPLACE FUNCTION reschedule_appointment_atomic(p_org_id UUID,p_user_id UUID,p_event_id UUID,p_start TIMESTAMPTZ,p_end TIMESTAMPTZ,p_reason TEXT DEFAULT NULL) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE event calendar_events%ROWTYPE;
BEGIN
 PERFORM assert_org_permission(p_org_id,'appointments.manage');
 SELECT * INTO event FROM calendar_events WHERE id=p_event_id AND organization_id=p_org_id FOR UPDATE;
 IF NOT FOUND OR event.status IN ('completed','cancelled','no_show') THEN RAISE EXCEPTION 'Agendamento não permite reagendamento'; END IF;
 IF event.assigned_barber_id IS NOT NULL THEN PERFORM pg_advisory_xact_lock(hashtextextended(event.assigned_barber_id::text||p_start::date::text,0)); END IF;
 IF EXISTS(SELECT 1 FROM check_appointment_conflict(p_org_id,event.assigned_barber_id,p_start,p_end,event.id)) THEN RAISE EXCEPTION 'Conflito de horário'; END IF;
 UPDATE calendar_events SET start_at=p_start,end_at=p_end WHERE id=event.id;
 UPDATE public_bookings SET scheduled_at=p_start,duration_minutes=extract(epoch FROM p_end-p_start)::int/60 WHERE calendar_event_id=event.id;
 INSERT INTO appointment_status_history(organization_id,calendar_event_id,previous_status,new_status,changed_by,reason,metadata) VALUES(p_org_id,event.id,event.status,event.status,p_user_id,coalesce(p_reason,'Reagendamento'),jsonb_build_object('previous_start',event.start_at,'previous_end',event.end_at));
 RETURN event.id;
END; $$;

CREATE OR REPLACE FUNCTION record_cash_movement(p_org_id UUID,p_user_id UUID,p_session_id UUID,p_type TEXT,p_amount NUMERIC,p_description TEXT,p_method TEXT DEFAULT NULL,p_reference_type TEXT DEFAULT NULL,p_reference_id UUID DEFAULT NULL) RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE member UUID; result UUID;
BEGIN
 PERFORM assert_org_permission(p_org_id,'cash.manage');
 PERFORM 1 FROM cash_sessions WHERE id=p_session_id AND organization_id=p_org_id AND status='open' FOR UPDATE;
 IF NOT FOUND OR p_amount<=0 THEN RAISE EXCEPTION 'Movimentação inválida'; END IF;
 SELECT id INTO member FROM memberships WHERE organization_id=p_org_id AND user_id=p_user_id AND status='active';
 IF member IS NULL THEN RAISE EXCEPTION 'Autor inválido'; END IF;
 INSERT INTO cash_movements(organization_id,cash_session_id,movement_type,amount,description,payment_method,reference_type,reference_id,created_by) VALUES(p_org_id,p_session_id,p_type,p_amount,p_description,p_method,p_reference_type,p_reference_id,member) RETURNING id INTO result;
 RETURN result;
END; $$;
REVOKE ALL ON FUNCTION check_appointment_conflict(UUID,UUID,TIMESTAMPTZ,TIMESTAMPTZ,UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION check_appointment_conflict(UUID,UUID,TIMESTAMPTZ,TIMESTAMPTZ,UUID) TO authenticated,service_role;
REVOKE ALL ON FUNCTION reschedule_appointment_atomic(UUID,UUID,UUID,TIMESTAMPTZ,TIMESTAMPTZ,TEXT),record_cash_movement(UUID,UUID,UUID,TEXT,NUMERIC,TEXT,TEXT,TEXT,UUID) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION reschedule_appointment_atomic(UUID,UUID,UUID,TIMESTAMPTZ,TIMESTAMPTZ,TEXT),record_cash_movement(UUID,UUID,UUID,TEXT,NUMERIC,TEXT,TEXT,TEXT,UUID) TO service_role;
COMMIT;
