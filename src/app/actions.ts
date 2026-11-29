"use server";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";

// =============================================================================
// LANDING PAGE DATA — Dados dinâmicos do Supabase para a landing page
// Usa createClient direto (não SSR) para evitar problemas com cookies no Vercel
// =============================================================================

function getSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error("Supabase credentials not configured");
  }
  return createSupabaseClient(url, key);
}

export async function getLandingData() {
  let supabase;
  try {
    supabase = getSupabase();
  } catch (e: any) {
    console.error("[getLandingData] Credenciais Supabase não configuradas:", e.message);
    return { barbers: [], services: [], products: [], settings: null };
  }

  // 1. Buscar organização
  const { data: orgs, error: orgError } = await supabase
    .from("organizations")
    .select("id, name, slug")
    .limit(1);

  if (orgError || !orgs || orgs.length === 0) {
    console.error("[getLandingData] Erro ao buscar organização:", orgError?.message);
    return { barbers: [], services: [], products: [], settings: null };
  }

  const org = orgs[0];

  // 2. Buscar membros da organização (apenas EMPLOYEE/MANAGER para a landing page)
  // OWNER e ADMIN ficam fora da lista pública de barbeiros
  const { data: activeMembers, error: membersError } = await supabase
    .from("memberships")
    .select("user_id, role")
    .eq("organization_id", org.id)
    .eq("status", "active")
    .in("role", ["EMPLOYEE", "MANAGER", "OWNER"]);

  if (membersError) {
    console.error("[getLandingData] Erro ao buscar membros:", membersError.message);
  }

  const memberIds = (activeMembers ?? []).map((m: any) => m.user_id);
  const memberRoles: Record<string, string> = {};
  for (const m of activeMembers ?? []) {
    memberRoles[m.user_id] = m.role;
  }

  // 3. Buscar dados em paralelo usando Promise.allSettled para resiliência
  const [barbersResult, servicesResult, productsResult, settingsResult] =
    await Promise.allSettled([
      // Profissionais
      memberIds.length > 0
        ? supabase
            .from("profiles")
            .select("id, full_name, avatar_url")
            .in("id", memberIds)
            .order("full_name")
        : Promise.resolve({ data: [], error: null }),

      // Serviços ativos
      supabase
        .from("barber_services")
        .select("id, name, description, price, duration_minutes")
        .eq("organization_id", org.id)
        .eq("is_active", true)
        .order("display_order", { ascending: true })
        .order("name"),

      // Produtos ativos — coluna de preço é sale_price, não price
      supabase
        .from("products")
        .select("id, name, description, sale_price, image_url")
        .eq("organization_id", org.id)
        .eq("is_active", true)
        .order("name")
        .limit(8),

      // Configurações da barbearia
      supabase
        .from("barbershop_settings")
        .select("*")
        .eq("organization_id", org.id)
        .limit(1),
    ]);

  // Extrair dados dos resultados
  const barbersRes =
    barbersResult.status === "fulfilled"
      ? barbersResult.value
      : { data: [], error: { message: String(barbersResult.reason) } };
  const servicesRes =
    servicesResult.status === "fulfilled"
      ? servicesResult.value
      : { data: [], error: { message: String(servicesResult.reason) } };
  const productsRes =
    productsResult.status === "fulfilled"
      ? productsResult.value
      : { data: [], error: { message: String(productsResult.reason) } };
  const settingsRes =
    settingsResult.status === "fulfilled"
      ? settingsResult.value
      : { data: [], error: { message: String(settingsResult.reason) } };

  // Log errors for debugging
  if ((barbersRes as any).error)
    console.error("[getLandingData] Erro barbers:", (barbersRes as any).error.message);
  if ((servicesRes as any).error)
    console.error("[getLandingData] Erro services:", (servicesRes as any).error.message);
  if ((productsRes as any).error)
    console.error("[getLandingData] Erro products:", (productsRes as any).error.message);
  if ((settingsRes as any).error)
    console.error("[getLandingData] Erro settings:", (settingsRes as any).error.message);

  const settingsData = Array.isArray(settingsRes.data)
    ? settingsRes.data[0]
    : (settingsRes as any).data;

  return {
    barbers: ((barbersRes as any).data ?? []).map((b: any) => {
      // Mapear roles internos para labels amigáveis na landing page
      const roleMap: Record<string, string> = {
        EMPLOYEE: "Barbeiro",
        MANAGER: "Gerente",
        ADMIN: "Administrador",
        OWNER: "Proprietário",
      };
      return {
        id: b.id,
        full_name: b.full_name || "Profissional",
        avatar_url: b.avatar_url,
        phone: null,
        role: roleMap[memberRoles[b.id]] ?? memberRoles[b.id] ?? "Barbeiro",
        instagram: null,
      };
    }),
    services: ((servicesRes as any).data ?? []).map((s: any) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      price: s.price,
      duration_minutes: s.duration_minutes,
      image_url: null,
    })),
    products: ((productsRes as any).data ?? []).map((p: any) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      price: p.sale_price,
      image_url: p.image_url ?? null,
    })),
    settings: settingsData ?? null,
  };
}

// =============================================================================
// PUBLIC BOOKING — Agendamento público sem autenticação
// =============================================================================

export async function getAvailableSlotsForLanding(params: {
  serviceId: string;
  barberId?: string | null;
  date: string; // YYYY-MM-DD
}) {
  let supabase;
  try {
    supabase = getSupabase();
  } catch {
    return { slots: [], error: "Serviço indisponível" };
  }

  const { data: orgs } = await supabase
    .from("organizations")
    .select("id")
    .limit(1);

  if (!orgs || orgs.length === 0)
    return { slots: [], error: "Organização não encontrada" };
  const org = orgs[0];

  const { data: service } = await supabase
    .from("barber_services")
    .select("duration_minutes")
    .eq("id", params.serviceId)
    .eq("organization_id", org.id)
    .maybeSingle();

  if (!service) return { slots: [], error: "Serviço não encontrado" };

  // A RPC get_public_available_slots usa membership_id, não user_id.
  if (params.barberId) {
    const { data: membership } = await supabase
      .from("memberships")
      .select("id")
      .eq("organization_id", org.id)
      .eq("user_id", params.barberId)
      .maybeSingle();

    if (!membership) return { slots: [], error: "Profissional não encontrado" };

    const { data, error } = await supabase.rpc("get_public_available_slots", {
      p_org_id: org.id,
      p_barber_id: membership.id,
      p_service_id: params.serviceId,
      p_date: params.date,
    });
    if (error) return { slots: [], error: error.message };
    return { slots: data ?? [], error: null };
  }

  const { data: members } = await supabase
    .from("memberships")
    .select("id, user_id")
    .eq("organization_id", org.id);

  if (!members || members.length === 0)
    return { slots: [], error: "Nenhum profissional disponível" };

  for (const member of members) {
    const { data, error } = await supabase.rpc("get_public_available_slots", {
      p_org_id: org.id,
      p_barber_id: member.id,
      p_service_id: params.serviceId,
      p_date: params.date,
    });
    if (!error && data && data.length > 0) {
      return { slots: data, barberId: member.user_id, error: null };
    }
  }

  return { slots: [], error: "Nenhum horário disponível nesta data" };
}

/**
 * Busca o próximo slot disponível para cada barbeiro (hoje ou amanhã).
 * Retorna um mapa barberId → { date, time } ou null se sem disponibilidade.
 */
export async function getNextAvailableSlots(barberIds: string[]) {
  let supabase;
  try {
    supabase = getSupabase();
  } catch {
    return {};
  }

  const { data: orgs } = await supabase
    .from("organizations")
    .select("id")
    .limit(1);

  if (!orgs || orgs.length === 0) return {};
  const org = orgs[0];

  // A RPC get_public_available_slots usa membership_id, não user_id.
  // Buscar o mapa user_id → membership_id para os barbeiros informados.
  const { data: memberships } = await supabase
    .from("memberships")
    .select("id, user_id")
    .eq("organization_id", org.id)
    .in("user_id", barberIds);

  if (!memberships || memberships.length === 0) return {};

  const userIdToMembershipId: Record<string, string> = {};
  for (const m of memberships) {
    userIdToMembershipId[m.user_id] = m.id;
  }

  // Buscar qualquer serviço ativo para usar como parâmetro da RPC
  const { data: svc } = await supabase
    .from("barber_services")
    .select("id")
    .eq("organization_id", org.id)
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  if (!svc) return {};

  const result: Record<string, { date: string; time: string } | null> = {};

  const today = new Date();
  const datesToCheck: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(today);
    d.setDate(d.getDate() + i);
    datesToCheck.push(d.toISOString().split("T")[0]);
  }

  for (const barberId of barberIds) {
    const membershipId = userIdToMembershipId[barberId];
    if (!membershipId) {
      result[barberId] = null;
      continue;
    }

    let found = false;
    for (const dateStr of datesToCheck) {
      if (found) break;
      const { data: slots, error } = await supabase.rpc(
        "get_public_available_slots",
        {
          p_org_id: org.id,
          p_barber_id: membershipId,
          p_service_id: svc.id,
          p_date: dateStr,
        }
      );
      if (error || !slots || slots.length === 0) continue;

      // Se é hoje, filtrar slots que já passaram
      const nowISO = new Date().toISOString();
      const futureSlots = slots.filter((s: any) => s.slot_start > nowISO);
      const pick = futureSlots.length > 0 ? futureSlots[0] : slots[0];

      // Extrair data/hora diretamente da string ISO para evitar conversão de timezone
      // O timestamp vem como "2026-12-01T09:00:00+00:00" — usar substring garante
      // que exibimos a hora UTC (que corresponde ao horário local do banco/barbearia)
      // em vez de converter para o timezone do servidor Vercel (que pode ser UTC-3).
      const isoStr = pick.slot_start; // ex: "2026-12-01T09:00:00+00:00"
      const datePart = isoStr.substring(0, 10); // "2026-12-01"
      const timePart = isoStr.substring(11, 16); // "09:00"
      const [yearFull, monthRaw, dayRaw] = datePart.split("-");
      const day = dayRaw;
      const month = monthRaw;
      const year = yearFull.slice(-2);
      const hours = timePart.substring(0, 2);
      const minutes = timePart.substring(3, 5);

      result[barberId] = {
        date: `${day}/${month}/${year}`,
        time: `${hours}:${minutes}`,
      };
      found = true;
    }
    if (!found) result[barberId] = null;
  }

  return result;
}

export async function createPublicBookingFromLanding(input: {
  serviceId: string;
  barberId?: string | null;
  date: string;
  timeSlot: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  notes?: string;
}) {
  let supabase;
  try {
    supabase = getSupabase();
  } catch {
    throw new Error("Serviço indisponível");
  }

  const { data: orgs } = await supabase
    .from("organizations")
    .select("id, name")
    .limit(1);

  if (!orgs || orgs.length === 0) throw new Error("Organização não encontrada");
  const org = orgs[0];

  const { data: service } = await supabase
    .from("barber_services")
    .select("id, name, duration_minutes, price")
    .eq("id", input.serviceId)
    .eq("organization_id", org.id)
    .maybeSingle();

  if (!service) throw new Error("Serviço não encontrado");

  // Adicionar timezone UTC explícito para evitar interpretação ambígua pelo PostgreSQL
  // Os slots da RPC vêm em UTC, então o horário escolhido pelo usuário já está em UTC
  const scheduledAt = `${input.date}T${input.timeSlot}:00+00:00`;

  // A RPC e a tabela public_bookings usam membership_id, não user_id
  let membershipId: string | null = null;
  if (input.barberId) {
    const { data: membership } = await supabase
      .from("memberships")
      .select("id")
      .eq("organization_id", org.id)
      .eq("user_id", input.barberId)
      .maybeSingle();

    if (membership) {
      membershipId = membership.id;

      // check_public_availability retorna BOOLEAN (true/false), não array
      const { data: isAvailable, error: rpcError } = await supabase.rpc(
        "check_public_availability",
        {
          p_org_id: org.id,
          p_barber_id: membership.id,
          p_scheduled_at: scheduledAt,
          p_duration_minutes: service.duration_minutes,
        }
      );

      if (rpcError) {
        console.error("[createPublicBooking] RPC error:", rpcError.message);
      } else if (!isAvailable) {
        throw new Error(
          "Este horário não está mais disponível. Por favor, escolha outro."
        );
      }
    }
  }

  const { data: booking, error } = await supabase
    .from("public_bookings")
    .insert({
      organization_id: org.id,
      barber_service_id: input.serviceId,
      assigned_barber_id: membershipId,
      customer_name: input.customerName,
      customer_phone: input.customerPhone,
      customer_email: input.customerEmail ?? null,
      scheduled_at: scheduledAt,
      duration_minutes: service.duration_minutes,
      status: "confirmed",
      notes: input.notes ?? null,
      confirmed_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error) throw new Error(`Erro ao criar agendamento: ${error.message}`);

  // Criar registro correspondente em calendar_events via RPC SECURITY DEFINER
  // (INSERT direto falha por RLS com anon key)
  const endAt = new Date(
    new Date(scheduledAt).getTime() + service.duration_minutes * 60 * 1000
  ).toISOString();

  try {
    // Buscar user_id do barbeiro para created_by (FK para profiles.id)
    // IMPORTANTE: created_by é FK para profiles.id, NÃO memberships.id.
    // Se não conseguirmos resolver o user_id, passamos null (a RPC aceita).
    // O fallback anterior usava membershipId, causando violação de FK 23503.
    let createdBy: string | null = null;
    if (membershipId) {
      const { data: memberRow } = await supabase
        .from("memberships")
        .select("user_id")
        .eq("id", membershipId)
        .maybeSingle();
      if (memberRow?.user_id) {
        createdBy = memberRow.user_id;
      } else {
        console.warn("[createPublicBooking] Não foi possível resolver user_id para membership", membershipId, "- created_by será null");
      }
    }

    const rpcResult = await supabase.rpc("create_public_calendar_event", {
      p_organization_id: org.id,
      p_title: `${service.name} — ${input.customerName}`,
      p_description: input.notes ?? null,
      p_start_at: scheduledAt,
      p_end_at: endAt,
      p_barber_service_id: input.serviceId,
      p_assigned_barber_id: membershipId,
      p_total_price: service.price,
      p_status: "confirmed",
      p_notes: `Agendamento público via landing page\nTelefone: ${input.customerPhone}${input.customerEmail ? `\nEmail: ${input.customerEmail}` : ""}`,
      p_created_by: createdBy,
    });
    if (rpcResult.error) {
      console.error("[createPublicBooking] RPC create_public_calendar_event falhou:", rpcResult.error.message, "| scheduledAt:", scheduledAt, "| membershipId:", membershipId, "| createdBy:", createdBy);
    } else {
      console.log("[createPublicBooking] calendar_event criado com sucesso:", rpcResult.data);
    }
  } catch (calErr: any) {
    // Não bloqueia a confirmação do booking se calendar_events falhar
    console.error("[createPublicBooking] Exceção ao criar calendar_event:", calErr?.message);
  }

  try {
    await supabase.rpc("log_audit", {
      p_org_id: org.id,
      p_actor: null,
      p_action: "public_booking_created",
      p_module: "bookings",
      p_resource_type: "public_booking",
      p_resource_id: booking.id,
      p_metadata: {
        customer: input.customerName,
        service: service.name,
        date: scheduledAt,
      },
    });
  } catch {
    // Audit log failure should not block booking confirmation
  }

  return {
    bookingId: booking.id,
    serviceName: service.name,
    price: service.price,
    scheduledAt,
    durationMinutes: service.duration_minutes,
  };
}