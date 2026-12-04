"use server";
import { publicBookingResult } from '@/lib/public-booking-result';
import { getErrorMessage } from '@/lib/error-message';


import { requireAdminClient } from '@/lib/supabase/admin';
import { z } from 'zod';
import { getPublicCatalogPreview, isLocalPublicPreview } from '@/lib/preview/public-catalog';

// =============================================================================
// LANDING PAGE DATA — Dados dinâmicos do Supabase para a landing page
// Usa createClient direto (não SSR) para evitar problemas com cookies no Vercel
// =============================================================================

function getSupabase() { return requireAdminClient(); }

export async function getLandingData() {
  const preview = getPublicCatalogPreview();
  if (preview) return preview;
  let supabase;
  try {
    supabase = getSupabase();
  } catch (e: unknown) {
    console.error("[getLandingData] Credenciais Supabase não configuradas:", getErrorMessage(e));
    return { barbers: [], services: [], products: [], settings: null };
  }

  // 1. Buscar organização
  const { data: orgs, error: orgError } = await supabase
    .from('organizations').select('id,name,slug').eq('slug',process.env.NEXT_PUBLIC_BARBER_SLUG??'barber-on-studio').limit(1);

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

  const memberIds = (activeMembers ?? []).map((m) => m.user_id);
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
  if ((barbersRes).error)
    console.error("[getLandingData] Erro barbers:", (barbersRes).error.message);
  if ((servicesRes).error)
    console.error("[getLandingData] Erro services:", (servicesRes).error.message);
  if ((productsRes).error)
    console.error("[getLandingData] Erro products:", (productsRes).error.message);
  if ((settingsRes).error)
    console.error("[getLandingData] Erro settings:", (settingsRes).error.message);

  const settingsData = Array.isArray(settingsRes.data)
    ? settingsRes.data[0]
    : (settingsRes).data;

  return {
    barbers: ((barbersRes).data ?? []).map((b) => {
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
    services: ((servicesRes).data ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      price: s.price,
      duration_minutes: s.duration_minutes,
      image_url: null,
    })),
    products: ((productsRes).data ?? []).map((p) => ({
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
  if (isLocalPublicPreview()) return { slots: [], error: 'As reservas estão desativadas nesta prévia local.' };
  let supabase;
  try {
    supabase = getSupabase();
  } catch {
    return { slots: [], error: "Serviço indisponível" };
  }

  const { data: orgs } = await supabase
    .from('organizations').select('id').eq('slug',process.env.NEXT_PUBLIC_BARBER_SLUG??'barber-on-studio').limit(1);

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
  if (isLocalPublicPreview()) return Object.fromEntries(barberIds.map(id => [id, null]));
  let supabase;
  try {
    supabase = getSupabase();
  } catch {
    return {};
  }

  const { data: orgs } = await supabase
    .from('organizations').select('id').eq('slug',process.env.NEXT_PUBLIC_BARBER_SLUG??'barber-on-studio').limit(1);

  if (!orgs || orgs.length === 0) return {};
  const org = orgs[0];
  const {data:shopSettings}=await supabase.from('barbershop_settings').select('default_timezone').eq('organization_id',org.id).single();
  const shopTimeZone=shopSettings?.default_timezone??'America/Sao_Paulo';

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
    datesToCheck.push(new Intl.DateTimeFormat('en-CA',{timeZone:shopTimeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(d));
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
      const futureSlots = slots.filter((s: {slot_start: string}) => s.slot_start > nowISO);
      if(!futureSlots.length) continue;
      const pick=futureSlots[0], instant=new Date(pick.slot_start);
      result[barberId]={date:new Intl.DateTimeFormat('pt-BR',{timeZone:shopTimeZone,year:'2-digit',month:'2-digit',day:'2-digit'}).format(instant),time:new Intl.DateTimeFormat('pt-BR',{timeZone:shopTimeZone,hour:'2-digit',minute:'2-digit'}).format(instant)};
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
  whatsappOptIn?: boolean;
  customerEmail?: string;
  notes?: string;
}) {
  if (isLocalPublicPreview()) throw new Error('As reservas estão desativadas nesta prévia local.');
  const parsed=z.object({serviceId:z.uuid(),barberId:z.uuid().nullable().optional(),date:z.iso.date(),timeSlot:z.iso.datetime({offset:true}),customerName:z.string().trim().min(2).max(100),customerPhone:z.string().min(10).max(30),whatsappOptIn:z.boolean().optional(),customerEmail:z.email().optional(),notes:z.string().max(1000).optional()}).parse(input);
  const db=getSupabase();
  const {data:org,error:orgError}=await db.from('organizations').select('id').eq('slug',process.env.NEXT_PUBLIC_BARBER_SLUG??'barber-on-studio').single();
  if(orgError||!org) throw new Error('Barbearia não encontrada');
  let memberId: string|null=null;
  if(parsed.barberId){const {data:member,error}=await db.from('memberships').select('id').eq('organization_id',org.id).eq('user_id',parsed.barberId).eq('status','active').single();if(error||!member)throw new Error('Profissional inválido');memberId=member.id;}
  const {data,error}=await db.rpc('create_public_booking_with_whatsapp_consent',{p_org_id:org.id,p_service_id:parsed.serviceId,p_barber_id:memberId,p_scheduled_at:parsed.timeSlot,p_name:parsed.customerName,p_phone:parsed.customerPhone.replace(/\D/g,''),p_email:parsed.customerEmail??null,p_notes:parsed.notes??null,p_whatsapp_opt_in:parsed.whatsappOptIn===true});
  if(error) throw new Error(error.message);
  const booking = publicBookingResult.parse(data);
  return {bookingId:booking.booking_id,serviceName:booking.service_name,price:booking.price,scheduledAt:booking.scheduled_at,durationMinutes:booking.duration_minutes};
}
