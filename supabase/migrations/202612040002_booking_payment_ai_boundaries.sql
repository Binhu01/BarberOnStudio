BEGIN;

-- The customer receives the original code once. Existing codes continue to
-- resolve for their remaining lifetime without storing the usable value.
UPDATE public.public_bookings
SET confirmation_token = encode(sha256(convert_to(confirmation_token, 'UTF8')), 'hex')
WHERE confirmation_token IS NOT NULL;

CREATE FUNCTION public.hash_booking_confirmation_code() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.confirmation_token IS NOT NULL THEN
    NEW.confirmation_token := encode(sha256(convert_to(NEW.confirmation_token, 'UTF8')), 'hex');
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.hash_booking_confirmation_code() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER hash_booking_confirmation_code
BEFORE INSERT ON public.public_bookings FOR EACH ROW
EXECUTE FUNCTION public.hash_booking_confirmation_code();

REVOKE SELECT ON public.public_bookings FROM PUBLIC, anon, authenticated;
REVOKE SELECT (confirmation_token) ON public.public_bookings FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, organization_id, barber_service_id, assigned_barber_id, customer_name,
  customer_phone, customer_email, scheduled_at, duration_minutes, status, notes,
  confirmed_at, cancelled_at, created_at, updated_at, calendar_event_id,
  whatsapp_notifications_opt_in) ON public.public_bookings TO authenticated;

CREATE OR REPLACE FUNCTION public.change_public_booking_by_token(p_token text, p_cancel boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE booking public.public_bookings%ROWTYPE;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Permissão negada' USING ERRCODE = '42501';
  END IF;
  IF p_token IS NULL OR p_token !~ '^[a-f0-9]{64}$' OR p_cancel IS NULL THEN RETURN false; END IF;

  SELECT * INTO booking FROM public.public_bookings
  WHERE confirmation_token = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    AND token_expires_at > now()
  FOR UPDATE;
  IF NOT FOUND OR booking.status NOT IN ('pending', 'confirmed') THEN RETURN false; END IF;

  UPDATE public.public_bookings SET
    status = CASE WHEN p_cancel THEN 'cancelled' ELSE 'confirmed' END,
    cancelled_at = CASE WHEN p_cancel THEN now() END,
    confirmed_at = CASE WHEN NOT p_cancel THEN now() ELSE confirmed_at END
  WHERE id = booking.id;
  UPDATE public.calendar_events SET status = CASE WHEN p_cancel THEN 'cancelled' ELSE 'confirmed' END
  WHERE id = booking.calendar_event_id AND organization_id = booking.organization_id;
  RETURN true;
END;
$$;

-- Comanda payments are written by complete_comanda with a verified operator,
-- a payment permission check and payment/stock/accounting in one transaction.
REVOKE ALL ON FUNCTION public.add_payment_to_order(uuid, text, numeric, numeric, text)
  FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE public.ai_messages ADD COLUMN assistant_verified_at timestamptz;

REVOKE INSERT, UPDATE, DELETE ON public.ai_messages FROM PUBLIC, anon, authenticated;
GRANT INSERT (organization_id, conversation_id, role, content) ON public.ai_messages TO authenticated;
REVOKE UPDATE ON public.ai_conversations FROM PUBLIC, anon, authenticated;
GRANT UPDATE (title, archived_at, updated_at) ON public.ai_conversations TO authenticated;

DROP POLICY "Users can view own conversations" ON public.ai_conversations;
DROP POLICY "Users can insert own conversations" ON public.ai_conversations;
DROP POLICY "Users can update own conversations" ON public.ai_conversations;
DROP POLICY "Users can delete own conversations" ON public.ai_conversations;
CREATE POLICY ai_conversation_read ON public.ai_conversations FOR SELECT TO authenticated
  USING (auth.uid() = user_id AND public.has_permission(organization_id, auth.uid(), 'ai.view'));
CREATE POLICY ai_conversation_create ON public.ai_conversations FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND public.has_permission(organization_id, auth.uid(), 'ai.manage'));
CREATE POLICY ai_conversation_update ON public.ai_conversations FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND public.has_permission(organization_id, auth.uid(), 'ai.manage'))
  WITH CHECK (auth.uid() = user_id AND public.has_permission(organization_id, auth.uid(), 'ai.manage'));
CREATE POLICY ai_conversation_delete ON public.ai_conversations FOR DELETE TO authenticated
  USING (auth.uid() = user_id AND public.has_permission(organization_id, auth.uid(), 'ai.manage'));

DROP POLICY "Users can view messages in own conversations" ON public.ai_messages;
DROP POLICY "Users can insert messages in own conversations" ON public.ai_messages;
CREATE POLICY ai_message_read ON public.ai_messages FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.ai_conversations AS c
    WHERE c.id = conversation_id AND c.organization_id = ai_messages.organization_id AND c.user_id = auth.uid()));
CREATE POLICY ai_user_message_create ON public.ai_messages FOR INSERT TO authenticated
  WITH CHECK (role = 'user' AND length(btrim(content)) BETWEEN 1 AND 12000
    AND public.has_permission(organization_id, auth.uid(), 'ai.manage')
    AND EXISTS (SELECT 1 FROM public.ai_conversations AS c
      WHERE c.id = conversation_id AND c.organization_id = ai_messages.organization_id
        AND c.user_id = auth.uid() AND c.archived_at IS NULL));

CREATE FUNCTION public.save_ai_assistant_message(
  p_org_id uuid, p_user_id uuid, p_conversation_id uuid, p_content text, p_iterations integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role'
    OR public.has_permission(p_org_id, p_user_id, 'ai.view') IS DISTINCT FROM true
    OR public.has_permission(p_org_id, p_user_id, 'ai.manage') IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Permissão negada' USING ERRCODE = '42501';
  END IF;
  IF p_content IS NULL OR length(btrim(p_content)) NOT BETWEEN 1 AND 200000
    OR p_iterations IS NULL OR p_iterations NOT BETWEEN 1 AND 5 THEN
    RAISE EXCEPTION 'Resposta da IA inválida' USING ERRCODE = '22023';
  END IF;

  UPDATE public.ai_conversations SET updated_at = now()
  WHERE id = p_conversation_id AND organization_id = p_org_id AND user_id = p_user_id AND archived_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Conversa não encontrada' USING ERRCODE = '42501'; END IF;

  INSERT INTO public.ai_messages (organization_id, conversation_id, role, content, message_metadata, assistant_verified_at)
  VALUES (p_org_id, p_conversation_id, 'assistant', p_content, jsonb_build_object('iterations', p_iterations), now());
END;
$$;

REVOKE ALL ON FUNCTION public.save_ai_assistant_message(uuid, uuid, uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_ai_assistant_message(uuid, uuid, uuid, text, integer) TO service_role;

COMMIT;
