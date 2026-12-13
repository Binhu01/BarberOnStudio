"use server";
import { queryAll } from "@/lib/query-all";
import { publicBookingDatabaseMessage, publicBookingResult, publicBookingValidationMessage } from "@/lib/public-booking-result";
import { firstRelation } from "@/lib/relations";
import { getPublishedBarbers } from "@/lib/public-barbers";
import { isClubPlanService } from "@/lib/club-on";
import { isPublicBookingService } from "@/lib/public-booking-service";

import { requireAdminClient } from "@/lib/supabase/admin";
import { createPublicBookingSchema } from "./schemas";
import type { AvailableSlot } from "@/types/booking";
import type { Database } from "@/types/database.generated";

// =============================================================================
// PUBLIC BOOKING ACTIONS — NO AUTH REQUIRED
// Estas ações são chamadas pela página pública /agendar/[slug]
// Server-only privileged queries project only published booking data.
// =============================================================================

function getPublicClient() {
  return requireAdminClient();
}

/**
 * Busca configurações da barbearia por slug público
 */
type PublicSettings = Pick<Database["public"]["Tables"]["barbershop_settings"]["Row"],
  "organization_id" | "public_slug" | "shop_name" | "shop_description" | "shop_address" | "shop_phone" |
  "shop_logo_url" | "booking_enabled" | "advance_booking_days" | "min_advance_hours" |
  "allow_barber_selection" | "primary_color" | "default_timezone">;
async function bookingAvailable(orgId:string) {
  const {data,error} = await getPublicClient().rpc("public_booking_is_available",{p_org_id:orgId});
  if(error) throw new Error("Não foi possível verificar a disponibilidade do agendamento.");
  return data===true;
}
export async function getBarbershopBySlug(slug: string): Promise<PublicSettings | null> {
  const supabase = getPublicClient();

  const { data, error } = await supabase
    .from("barbershop_settings")
    .select("organization_id,public_slug,shop_name,shop_description,shop_address,shop_phone,shop_logo_url,booking_enabled,advance_booking_days,min_advance_hours,allow_barber_selection,primary_color,default_timezone")
    .eq("public_slug", slug)
    .eq("booking_enabled",true)
    .maybeSingle();

  if (error) throw error;
  return data && await bookingAvailable(data.organization_id) ? data : null;
}

/**
 * Lista serviços ativos disponíveis para agendamento público
 */
export async function getPublicServices(orgId: string): Promise<
  Array<{
    id: string;
    name: string;
    description: string | null;
    duration_minutes: number;
    price: number;
    category: string | null;
  }>
> {
  const supabase = getPublicClient();
  if (!await bookingAvailable(orgId)) return [];

  const { data } = await queryAll(
    supabase
      .from("barber_services")
      .select("id, name, description, duration_minutes, price, category:product_categories(name)")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .order("display_order", { ascending: true })
      .order("id"),
  );

  return data.filter((row) => !isClubPlanService(row.name)).map((row) => ({
    id: row.id,
    name: row.name,
    description: row.description,
    duration_minutes: row.duration_minutes,
    price: Number(row.price),
    category: firstRelation(row.category)?.name ?? null,
  }));
}

/**
 * Lista barbeiros disponíveis para seleção na página pública.
 * Retorna somente o catálogo publicado de uma empresa com agendamento disponível.
 */
export async function getPublicBarbers(
  orgId: string,
): Promise<
  Array<{ membership_id: string; name: string; bio: string | null; specialties: string[] | null }>
> {
  if (!await bookingAvailable(orgId)) return [];
  const barbers = await getPublishedBarbers(getPublicClient(), orgId);
  return barbers.map((barber) => ({
    membership_id: barber.membership_id,
    name: barber.full_name || "Profissional",
    bio: null,
    specialties: null,
  }));
}

/**
 * Obtém slots disponíveis para um serviço/barbeiro em uma data específica
 */
export async function getAvailableSlots(
  orgId: string,
  serviceId: string,
  barberId: string,
  date: string,
): Promise<AvailableSlot[]> {
  const supabase = getPublicClient();
  if (!await bookingAvailable(orgId)) return [];

  if (!await isPublicBookingService(supabase, orgId, serviceId)) return [];

  const { data, error } = await supabase.rpc("get_public_available_slots", {
    p_org_id: orgId,
    p_service_id: serviceId,
    p_barber_id: barberId,
    p_date: date,
  });

  if (error) throw error;
  return (data ?? []) as AvailableSlot[];
}

/**
 * Cria um agendamento público (sem autenticação)
 */
export async function createPublicBooking(
  orgId: string,
  input: {
    barber_service_id: string;
    assigned_barber_id?: string | null;
    customer_name: string;
    customer_phone: string;
    whatsapp_opt_in?: boolean;
    customer_email?: string | null;
    scheduled_at: string;
    notes?: string | null;
  },
): Promise<{ booking_id: string; confirmation_token: string; status: "pending" | "confirmed" } | { error: string }> {
  const validation = createPublicBookingSchema.safeParse(input);
  if (!validation.success) return { error: publicBookingValidationMessage(validation.error) };
  const parsed = validation.data;
  const supabase = getPublicClient();
  if (!await isPublicBookingService(supabase, orgId, parsed.barber_service_id)) {
    return { error: 'O serviço selecionado não está disponível. Escolha outro.' };
  }
  const { data, error } = await supabase.rpc("create_public_booking_with_whatsapp_consent", {
    p_org_id: orgId,
    p_service_id: parsed.barber_service_id,
    p_barber_id: parsed.assigned_barber_id ?? null,
    p_scheduled_at: parsed.scheduled_at,
    p_name: parsed.customer_name,
    p_phone: parsed.customer_phone,
    p_email: parsed.customer_email ?? null,
    p_notes: parsed.notes ?? null,
    p_whatsapp_opt_in: parsed.whatsapp_opt_in === true,
  });
  if (error) return { error: publicBookingDatabaseMessage(error) };
  const booking = publicBookingResult.parse(data);
  return { booking_id: booking.booking_id, confirmation_token: booking.confirmation_token, status: booking.status };
}
