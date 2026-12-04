"use server";
import { queryAll } from "@/lib/query-all";
import { publicBookingResult } from "@/lib/public-booking-result";
import { firstRelation } from "@/lib/relations";

import { requirePermission } from "@/lib/permissions";
import { requireAdminClient } from "@/lib/supabase/admin";
import { createPublicBookingSchema } from "./schemas";
import type { PublicBooking, AvailableSlot, BarbershopSettings } from "@/types/booking";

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
type PublicSettings = Pick<BarbershopSettings,"organization_id"|"public_slug"|"shop_name"|"shop_description"|"shop_address"|"shop_phone"|"shop_logo_url"|"booking_enabled"|"advance_booking_days"|"min_advance_hours"|"allow_barber_selection"|"primary_color">;
async function bookingAvailable(orgId:string) {
  const {data,error} = await getPublicClient().rpc("public_booking_is_available",{p_org_id:orgId});
  if(error) throw new Error("Não foi possível verificar a disponibilidade do agendamento.");
  return data===true;
}
export async function getBarbershopBySlug(slug: string): Promise<PublicSettings | null> {
  const supabase = getPublicClient();

  const { data, error } = await supabase
    .from("barbershop_settings")
    .select("organization_id,public_slug,shop_name,shop_description,shop_address,shop_phone,shop_logo_url,booking_enabled,advance_booking_days,min_advance_hours,allow_barber_selection,primary_color")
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

  return (data ?? []).map((row) => ({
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
  const supabase = getPublicClient();
  if (!await bookingAvailable(orgId)) return [];

  // Buscar membros ativos da organização (EMPLOYEE/MANAGER/OWNER)
  const { data: members } = await queryAll(
    supabase
      .from("memberships")
      .select("id, user_id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .in("role", ["EMPLOYEE", "MANAGER", "OWNER"])
      .order("id"),
  );

  if (!members || members.length === 0) return [];

  const userIds = members.map((m) => m.user_id);
  const userIdToMembershipId: Record<string, string> = {};
  for (const m of members) {
    userIdToMembershipId[m.user_id] = m.id;
  }

  // Buscar profiles dos barbeiros
  const { data: profiles } = await queryAll(
    supabase.from("profiles").select("id, full_name, avatar_url").in("id", userIds).order("id"),
  );

  return (profiles ?? []).map((p) => ({
    membership_id: userIdToMembershipId[p.id] ?? "",
    name: p.full_name ?? "Profissional",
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
): Promise<{ booking_id: string; confirmation_token: string }> {
  const parsed = createPublicBookingSchema.parse(input);
  const { data, error } = await getPublicClient().rpc("create_public_booking_with_whatsapp_consent", {
    p_org_id: orgId,
    p_service_id: parsed.barber_service_id,
    p_barber_id: parsed.assigned_barber_id ?? null,
    p_scheduled_at: parsed.scheduled_at,
    p_name: parsed.customer_name,
    p_phone: parsed.customer_phone.replace(/\D/g, ""),
    p_email: parsed.customer_email ?? null,
    p_notes: parsed.notes ?? null,
    p_whatsapp_opt_in: parsed.whatsapp_opt_in === true,
  });
  if (error) throw error;
  const booking = publicBookingResult.parse(data);
  return { booking_id: booking.booking_id, confirmation_token: booking.confirmation_token };
}

/**
 * Confirma um agendamento via token (link do WhatsApp/e-mail)
 */
export async function confirmPublicBooking(
  token: string,
): Promise<{ success: boolean; message: string }> {
  const { data, error } = await requireAdminClient().rpc("change_public_booking_by_token", {
    p_token: token,
    p_cancel: false,
  });
  if (error) throw error;
  return {
    success: !!data,
    message: data ? "Agendamento confirmado" : "Token inválido ou expirado",
  };
}

/**
 * Cancela um agendamento via token
 */
export async function cancelPublicBooking(
  token: string,
): Promise<{ success: boolean; message: string }> {
  const { data, error } = await requireAdminClient().rpc("change_public_booking_by_token", {
    p_token: token,
    p_cancel: true,
  });
  if (error) throw error;
  return {
    success: !!data,
    message: data ? "Agendamento cancelado" : "Token inválido ou expirado",
  };
}

/**
 * Lista bookings públicos para o dashboard (requer auth)
 */
export async function getPublicBookings(filters?: {
  status?: string;
  date_from?: string;
  date_to?: string;
}): Promise<PublicBooking[]> {
  await requirePermission("appointments.view");
  const supabase = requireAdminClient();
  const result = await (await import("@/lib/organizations")).getOrgFromHeader();
  if (!result) return [];
  const org = result.org;

  let query = supabase
    .from("public_bookings")
    .select(
      `
      *,
      service:barber_service_id(name),
      barber:assigned_barber_id(user_id(full_name))
    `,
    )
    .eq("organization_id", org.id)
    .order("scheduled_at", { ascending: false });

  if (filters?.status && filters.status !== "all") {
    query = query.filter("status", "eq", filters.status);
  }
  if (filters?.date_from) {
    query = query.gte("scheduled_at", filters.date_from);
  }
  if (filters?.date_to) {
    query = query.lte("scheduled_at", filters.date_to);
  }

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  return (data ?? []).map((row) => ({
    ...row,
    service_name: row.service?.name ?? null,
    barber_name: row.barber?.user_id?.full_name ?? null,
  })) as PublicBooking[];
}
