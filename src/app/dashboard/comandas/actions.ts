"use server";
import { revalidatePath } from "next/cache";
import type { z } from "zod";
import { queryAll } from "@/lib/query-all";
import { tenantRpc } from "@/lib/tenant-rpc";

import { requireOrganizationPermission, requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { isClubPlanService } from "@/lib/club-on";
import {
  createComandaSchema,
  addComandaItemSchema,
  addComandaCatalogItemsSchema,
  updateComandaItemSchema,
  completeComandaSchema,
} from "./schemas";
import type {
  Comanda,
  ComandaItem,
  ComandaStats,
  CreateComandaInput,
  AddComandaItemInput,
  UpdateComandaItemInput,
  CompleteComandaInput,
} from "@/types/comanda";

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// A completed comanda belongs to the closing day, even when it opened earlier.
function comandaPeriod(start: string | undefined, end: string) {
  const lower = start ? new Date(start).toISOString() : null;
  const upper = new Date(end).toISOString();
  const range = (field: string) => [
    ...(lower ? [`${field}.gte.${lower}`] : []),
    `${field}.lt.${upper}`,
  ].join(",");
  return `and(status.eq.completed,${range("completed_at")}),and(or(status.neq.completed,completed_at.is.null),${range("issued_at")})`;
}

// -----------------------------------------------------------------------------
// GET — Listar comandas
// -----------------------------------------------------------------------------
export async function getComandas(filters?: {
  status?: string;
  barber_id?: string;
  date_from?: string;
  date_to?: string;
  period?: { start?: string; end: string };
}): Promise<Comanda[]> {
  await requireActionPermission("orders.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("orders")
    .select(
      `
      *,
      customer:customer_id(name),
      barber:assigned_barber_id(user_id(full_name))
    `,
    )
    .eq("organization_id", org.id)
    .like("document_number", "COM-%")
    .order("issued_at", { ascending: false });

  if (filters?.status && filters.status !== "all") {
    query = query.filter("status", "eq", filters.status);
  }
  if (filters?.barber_id) {
    query = query.eq("assigned_barber_id", filters.barber_id);
  }
  if (filters?.date_from) {
    query = query.gte("issued_at", filters.date_from);
  }
  if (filters?.date_to) {
    query = query.lte("issued_at", filters.date_to);
  }
  if (filters?.period) {
    query = query.or(comandaPeriod(filters.period.start, filters.period.end));
  }

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  return (data ?? []).map((row) => ({
    ...row,
    customer_name: row.customer?.name ?? null,
    barber_name: row.barber?.user_id?.full_name ?? null,
  })) as Comanda[];
}

// -----------------------------------------------------------------------------
// GET — Buscar comanda por ID com itens
// -----------------------------------------------------------------------------
export async function getComandaById(orderId: string): Promise<Comanda | null> {
  await requireActionPermission("orders.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("orders")
    .select(
      `
      *,
      customer:customer_id(name),
      barber:assigned_barber_id(user_id(full_name)),
      items:order_items(*)
    `,
    )
    .eq("id", orderId)
    .eq("organization_id", org.id)
    .single();

  if (error) {
    if (error.code === "PGRST116") return null;
    throw error;
  }

  return {
    ...data,
    customer_name: data.customer?.name ?? null,
    barber_name: data.barber?.user_id?.full_name ?? null,
    items: (data.items ?? []) as ComandaItem[],
  } as Comanda;
}

// -----------------------------------------------------------------------------
// CREATE — Abrir nova comanda
// -----------------------------------------------------------------------------
export async function getComandaProfessionals() {
  await requireActionPermission("orders.create");
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const { data } = await queryAll(
    requireAdminClient()
      .from("memberships")
      .select("id,profiles:user_id(full_name)")
      .eq("organization_id", org.id)
      .eq("status", "active")
      .in("role", ["EMPLOYEE", "MANAGER", "OWNER"])
      .order("created_at")
      .order("id"),
  );

  return (data ?? []).map((member) => ({
    id: member.id,
    name: member.profiles?.full_name ?? "Profissional",
  }));
}

export async function getComandaAppointment(id: string) {
  const org = await requireOrganizationPermission("appointments.view");
  const { data, error } = await requireAdminClient().from("calendar_events")
    .select("id,customer_id,assigned_barber_id,title")
    .eq("id", id)
    .eq("organization_id", org.id)
    .in("status", ["confirmed", "arrived", "in_progress", "completed"])
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function createComanda(input: CreateComandaInput): Promise<{ id: string } | { error: string }> {
  try {
    return await openComanda(input);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Permissão negada:")) {
      return { error: "Sem permissão para abrir esta comanda. Verifique seu acesso." };
    }
    console.error("[createComanda] Falha ao abrir comanda", error);
    return { error: "Não foi possível confirmar a abertura. Confira a lista antes de tentar novamente." };
  }
}

async function openComanda(input: CreateComandaInput) {
  await requireActionPermission("orders.create");
  const validation = createComandaSchema.safeParse(input);
  if (!validation.success) {
    return { error: "Confira o cliente, o profissional, o agendamento e o limite de 500 caracteres das observações." };
  }
  const parsed = validation.data;
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) return { error: "Organização ou configuração indisponível" };
  const userId = await getUserIdFromHeader();

  if (parsed.appointment_id) {
    await requireActionPermission("orders.view");
    const appointment = await getComandaAppointment(parsed.appointment_id);
    if (!appointment || !appointment.customer_id || appointment.customer_id !== parsed.customer_id) {
      return { error: "O cliente precisa corresponder ao agendamento vinculado." };
    }
  }

  if (parsed.customer_id) {
    await requireOrganizationPermission("customers.view");
    const { data: customer, error } = await supabase.from("customers").select("id")
      .eq("organization_id", org.id)
      .eq("id", parsed.customer_id)
      .is("archived_at", null)
      .maybeSingle();
    if (error) throw error;
    if (!customer) return { error: "Cliente indisponível para esta barbearia." };
  }

  if (parsed.appointment_id) {
    const { data: existing, error } = await supabase.from("orders").select("id")
      .eq("organization_id", org.id)
      .eq("customer_id", parsed.customer_id!)
      .like("document_number", "COM-%")
      .in("status", ["open", "in_progress", "completed"])
      .or(`appointment_id.eq.${parsed.appointment_id},linked_appointment_id.eq.${parsed.appointment_id}`)
      .order("created_at")
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (existing) return { id: existing.id };
  }

  if (parsed.assigned_barber_id) {
    const { data: professional, error } = await supabase
      .from("memberships")
      .select("id")
      .eq("id", parsed.assigned_barber_id)
      .eq("organization_id", org.id)
      .eq("status", "active")
      .in("role", ["EMPLOYEE", "MANAGER", "OWNER"])
      .maybeSingle();
    if (error) throw error;
    if (!professional) return { error: "Profissional indisponível para esta barbearia." };
  }

  // Buscar sessão de caixa aberta
  const { data: openSession } = await supabase
    .from("cash_sessions")
    .select("id")
    .eq("organization_id", org.id)
    .eq("status", "open")
    .order("opened_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await supabase
    .from("orders")
    .insert({
      organization_id: org.id,
      customer_id: parsed.customer_id ?? null,
      assigned_barber_id: parsed.assigned_barber_id ?? null,
      appointment_id: parsed.appointment_id ?? null,
      cash_session_id: openSession?.id ?? null,
      created_by: userId,
      document_number: "COM-" + crypto.randomUUID(),
      status: "open",
      subtotal: 0,
      discount: 0,
      tax: 0,
      total: 0,
      notes: parsed.notes ?? null,
      issued_at: new Date().toISOString(),
    })
    .select("id")
    .single();

  if (error) {
    if (error.code === "23514" && error.message.startsWith("Limite do plano atingido para sales.orders:")) {
      return { error: "Limite mensal de pedidos e comandas atingido. Consulte o plano da barbearia ou aguarde o próximo mês." };
    }
    throw error;
  }

  // A comanda já foi gravada. Uma falha na auditoria não deve induzir uma segunda abertura.
  try {
    const audit = await tenantRpc("log_audit", {
      p_org_id: org.id,
      p_actor: userId,
      p_action: "comanda_created",
      p_module: "comandas",
      p_resource_type: "order",
      p_resource_id: data.id,
      p_metadata: {
        barber_id: parsed.assigned_barber_id,
        customer_id: parsed.customer_id,
      },
    });
    if (audit.error) throw audit.error;
  } catch (error) {
    console.error("[createComanda] Falha na auditoria", data.id, error);
  }

  return { id: data.id };
}

// -----------------------------------------------------------------------------
// ADD ITEM — Adicionar serviço ou produto à comanda
// -----------------------------------------------------------------------------
export async function getComandaCatalog() {
  await requireActionPermission("orders.edit");
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const db = requireAdminClient();
  const [products, services] = await Promise.all([
    queryAll(db.from("products").select("id,name,sale_price")
      .eq("organization_id", org.id).eq("is_active", true).eq("product_type", "physical").order("name").order("id")),
    queryAll(db.from("barber_services").select("id,name,price,duration_minutes")
      .eq("organization_id", org.id).eq("is_active", true).order("name").order("id")),
  ]);
  return {
    products: products.data.map(({ id, name, sale_price }) => ({ id, name, price: Number(sale_price) })),
    services: services.data.filter(service => !isClubPlanService(service.name))
      .map(({ id, name, price, duration_minutes }) => ({ id, name, price: Number(price), duration: duration_minutes })),
  };
}

export async function addComandaCatalogItems(input: z.infer<typeof addComandaCatalogItemsSchema>): Promise<void> {
  await requireActionPermission("orders.edit");
  const parsed = addComandaCatalogItemsSchema.parse(input);
  const [organization, userId] = await Promise.all([getOrg(), getUserIdFromHeader()]);
  if (!organization) throw new Error("Organização não encontrada");
  const { error } = await tenantRpc("add_comanda_catalog_items", {
    p_org_id: organization.id,
    p_user_id: userId,
    p_order_id: parsed.orderId,
    p_items: parsed.items,
  });
  if (error) throw error;
}

export async function addComandaItem(input: AddComandaItemInput): Promise<void> {
  await requireActionPermission("orders.edit");
  requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const userId = await getUserIdFromHeader();
  const parsed = addComandaItemSchema.parse(input);
  const { error } = await tenantRpc("mutate_comanda_item", {
    p_org_id: org.id,
    p_user_id: userId,
    p_operation: "insert",
    p_order_id: parsed.order_id,
    p_item: parsed,
  });
  if (error) throw error;
}

// -----------------------------------------------------------------------------
// UPDATE ITEM — Atualizar item da comanda
// -----------------------------------------------------------------------------
export async function updateComandaItem(
  itemId: string,
  input: UpdateComandaItemInput,
): Promise<void> {
  await requireActionPermission("orders.edit");
  const db = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const userId = await getUserIdFromHeader();
  const parsed = updateComandaItemSchema.parse(input);
  const { data: item, error: lookupError } = await db
    .from("order_items")
    .select("order_id")
    .eq("id", itemId)
    .eq("organization_id", org.id)
    .single();
  if (lookupError || !item) throw new Error("Item não encontrado");
  const { error } = await tenantRpc("mutate_comanda_item", {
    p_org_id: org.id,
    p_user_id: userId,
    p_operation: "update",
    p_order_id: item.order_id,
    p_item_id: itemId,
    p_item: parsed,
  });
  if (error) throw error;
}

// -----------------------------------------------------------------------------
// REMOVE ITEM — Remover item da comanda
// -----------------------------------------------------------------------------
export async function removeComandaItem(itemId: string): Promise<void> {
  await requireActionPermission("orders.edit");
  const db = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const userId = await getUserIdFromHeader();
  const { data: item, error: lookupError } = await db
    .from("order_items")
    .select("order_id")
    .eq("id", itemId)
    .eq("organization_id", org.id)
    .single();
  if (lookupError || !item) throw new Error("Item não encontrado");
  const { error } = await tenantRpc("mutate_comanda_item", {
    p_org_id: org.id,
    p_user_id: userId,
    p_operation: "delete",
    p_order_id: item.order_id,
    p_item_id: itemId,
  });
  if (error) throw error;
}

// -----------------------------------------------------------------------------
// COMPLETE — Finalizar comanda com pagamento e comissão automática
// -----------------------------------------------------------------------------
export async function completeComanda(input: CompleteComandaInput): Promise<void> {
  await requireActionPermission("orders.edit");
  const db = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const userId = await getUserIdFromHeader();
  const parsed = completeComandaSchema.parse(input);
  const { data: order, error: lookupError } = await db
    .from("orders")
    .select("subtotal,tax,customer_id")
    .eq("id", parsed.order_id)
    .eq("organization_id", org.id)
    .single();
  if (lookupError || !order) throw new Error("Comanda não encontrada");
  const total =
    Math.round((Number(order.subtotal) - parsed.discount + Number(order.tax)) * 100) / 100;
  const payments = parsed.payments ?? (total === 0 ? [] : [
    { payment_method: parsed.payment_method, amount: total, change_amount: 0 },
  ]);
  if (payments.length > 0) await requireActionPermission("payments.register_inbound");
  const { error } = await tenantRpc("complete_comanda", {
    p_org_id: org.id,
    p_user_id: userId,
    p_order_id: parsed.order_id,
    p_discount: parsed.discount,
    p_payments: payments,
    p_notes: parsed.notes ?? null,
  });
  if (error) throw error;
  revalidatePath("/dashboard/comandas");
  if (order.customer_id) revalidatePath(`/dashboard/clientes/${order.customer_id}`);
}

// -----------------------------------------------------------------------------
// CANCEL — Cancelar comanda
// -----------------------------------------------------------------------------
export async function cancelComanda(orderId: string): Promise<void> {
  await requireActionPermission("orders.delete");
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const userId = await getUserIdFromHeader();
  const { error } = await tenantRpc("cancel_comanda_atomic", {
    p_org_id: org.id,
    p_user_id: userId,
    p_order_id: orderId,
  });
  if (error) throw error;
}

// -----------------------------------------------------------------------------
// STATS — Estatísticas de comandas
// -----------------------------------------------------------------------------
export async function getComandaStats(start: string, end: string): Promise<ComandaStats> {
  await requireActionPermission("orders.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const [openResult, todayResult, completedTodayResult] = await Promise.all([
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .like("document_number", "COM-%")
      .in("status", ["open", "in_progress"]),
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .like("document_number", "COM-%")
      .or(comandaPeriod(start, end)),
    queryAll(supabase
      .from("orders")
      .select("total")
      .eq("organization_id", org.id)
      .like("document_number", "COM-%")
      .eq("status", "completed")
      .or(comandaPeriod(start, end))
      .order("id")),
  ]);
  const error = openResult.error ?? todayResult.error ?? completedTodayResult.error;
  if (error) throw error;

  const totalOpen = openResult.count ?? 0;
  const completedToday = completedTodayResult.data ?? [];
  const revenueToday = completedToday.reduce((sum, r) => sum + (r.total ?? 0), 0);
  const avgTicket = completedToday.length > 0 ? revenueToday / completedToday.length : 0;

  return {
    total_open: totalOpen,
    total_today: todayResult.count ?? 0,
    total_completed_today: completedToday.length,
    revenue_today: revenueToday,
    avg_ticket: avgTicket,
  };
}

// -----------------------------------------------------------------------------
// PAYMENTS — Listar pagamentos de uma comanda
// -----------------------------------------------------------------------------
export async function getOrderPayments(orderId: string): Promise<
  {
    id: string;
    payment_method: string;
    amount: number;
    change_amount: number;
    reference: string | null;
    created_at: string;
  }[]
> {
  await requireActionPermission("orders.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("order_payments")
      .select("id, payment_method, amount, change_amount, reference, created_at")
      .eq("order_id", orderId)
      .eq("organization_id", org.id)
      .order("created_at", { ascending: true })
      .order("id"),
  );

  return (data ?? []).map((row) => ({
    ...row,
    amount: Number(row.amount),
    change_amount: Number(row.change_amount),
  }));
}

// -----------------------------------------------------------------------------
// STOCK — Reservar estoque ao adicionar produto na comanda
// -----------------------------------------------------------------------------
export async function reserveStockForItem(input: {
  order_item_id: string;
  product_id: string;
  quantity: number;
}): Promise<void> {
  await requireActionPermission("orders.edit");
  requireAdminClient();

  const { error } = await tenantRpc("reserve_stock_for_order_item", {
    p_order_item_id: input.order_item_id,
    p_product_id: input.product_id,
    p_quantity: input.quantity,
  });

  if (error) {
    if (!error.message?.includes("does not exist")) {
      throw new Error(error.message);
    }
    // Se RPC não existir, continuar sem reserva
  }
}

// -----------------------------------------------------------------------------
// STOCK — Liberar estoque ao cancelar comanda
// -----------------------------------------------------------------------------
export async function releaseStockForOrder(orderId: string): Promise<void> {
  await requireActionPermission("orders.delete");
  requireAdminClient();

  const { error } = await tenantRpc("release_stock_for_order", {
    p_order_id: orderId,
  });

  if (error && !error.message?.includes("does not exist")) {
    throw new Error(error.message);
  }
}

// -----------------------------------------------------------------------------
// LINK — Vincular agendamento à comanda
// -----------------------------------------------------------------------------
export async function linkAppointmentToOrder(input: {
  order_id: string;
  appointment_id: string;
}): Promise<void> {
  await requireActionPermission("orders.edit");
  const supabase = requireAdminClient();
  const adminSupabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  // Verificar se ambos existem na org
  const [{ data: order }, { data: appointment }] = await Promise.all([
    adminSupabase
      .from("orders")
      .select("id")
      .eq("id", input.order_id)
      .eq("organization_id", org.id)
      .single(),
    adminSupabase
      .from("calendar_events")
      .select("id")
      .eq("id", input.appointment_id)
      .eq("organization_id", org.id)
      .single(),
  ]);

  if (!order) throw new Error("Comanda não encontrada");
  if (!appointment) throw new Error("Agendamento não encontrado");

  const { error } = await tenantRpc("link_appointment_to_order", {
    p_order_id: input.order_id,
    p_appointment_id: input.appointment_id,
  });

  if (error) {
    // Fallback direto
    if (error.message?.includes("does not exist")) {
      await supabase
        .from("orders")
        .update({
          linked_appointment_id: input.appointment_id,
          updated_at: new Date().toISOString(),
        })
        .eq("id", input.order_id);
    } else {
      throw new Error(error.message);
    }
  }
}

// -----------------------------------------------------------------------------
// OVERRIDE: Cancelar comanda com liberação de estoque
// -----------------------------------------------------------------------------
export async function cancelComandaWithStock(orderId: string): Promise<void> {
  // The cancellation RPC releases stock and changes status in one transaction.
  await cancelComanda(orderId);
}

// -----------------------------------------------------------------------------
// OVERRIDE: Finalizar comanda com consumo de estoque e pagamentos combinados
// -----------------------------------------------------------------------------
export async function completeComandaWithPayments(
  input: CompleteComandaInput & {
    payments?: {
      payment_method: string;
      amount: number;
      change_amount?: number;
      reference?: string;
    }[];
  },
): Promise<void> {
  await completeComanda(input);
}
