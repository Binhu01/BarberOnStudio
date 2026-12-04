"use server";
import { queryAll } from "@/lib/query-all";
import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import {
  createComandaSchema,
  addComandaItemSchema,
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

// -----------------------------------------------------------------------------
// GET — Listar comandas
// -----------------------------------------------------------------------------
export async function getComandas(filters?: {
  status?: string;
  barber_id?: string;
  date_from?: string;
  date_to?: string;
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

export async function createComanda(input: CreateComandaInput): Promise<string> {
  await requireActionPermission("orders.create");
  const parsed = createComandaSchema.parse(input);
  const supabase = requireAdminClient();
  const adminSupabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  if (parsed.assigned_barber_id) {
    const { data: professional, error } = await adminSupabase
      .from("memberships")
      .select("id")
      .eq("id", parsed.assigned_barber_id)
      .eq("organization_id", org.id)
      .eq("status", "active")
      .in("role", ["EMPLOYEE", "MANAGER", "OWNER"])
      .maybeSingle();
    if (error || !professional) throw new Error("Profissional indisponível para esta barbearia.");
  }

  // Buscar sessão de caixa aberta
  const { data: openSession } = await adminSupabase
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

  if (error) throw error;

  await tenantRpc("log_audit", {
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

  return data.id;
}

// -----------------------------------------------------------------------------
// ADD ITEM — Adicionar serviço ou produto à comanda
// -----------------------------------------------------------------------------
export async function getComandaProducts() {
  await requireActionPermission("orders.edit");
  const org = await getOrg();
  if (!org) throw new Error("Organização não encontrada");
  const { data, error } = await queryAll(requireAdminClient()
    .from("products")
    .select("id,name,sale_price")
    .eq("organization_id", org.id)
    .eq("is_active", true)
    .eq("product_type", "physical")
    .order("name")
    .order("id"));
  if (error) throw error;
  return (data ?? []).map(product => ({ id: product.id, name: product.name, price: Number(product.sale_price) }));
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
    .select("subtotal,tax")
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
export async function getComandaStats(): Promise<ComandaStats> {
  await requireActionPermission("orders.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const today = new Date().toISOString().slice(0, 10);

  const [openResult, completedTodayResult] = await Promise.all([
    supabase
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", org.id)
      .in("status", ["open", "in_progress"]),
    supabase
      .from("orders")
      .select("total")
      .eq("organization_id", org.id)
      .eq("status", "completed")
      .gte("completed_at", `${today}T00:00:00`),
  ]);

  const totalOpen = openResult.count ?? 0;
  const completedToday = completedTodayResult.data ?? [];
  const revenueToday = completedToday.reduce((sum, r) => sum + (r.total ?? 0), 0);
  const avgTicket = completedToday.length > 0 ? revenueToday / completedToday.length : 0;

  return {
    total_open: totalOpen,
    total_completed_today: completedToday.length,
    revenue_today: revenueToday,
    avg_ticket: avgTicket,
  };
}

// -----------------------------------------------------------------------------
// HELPER — Recalcular totais do pedido
// -----------------------------------------------------------------------------

// -----------------------------------------------------------------------------
// PAYMENTS — Adicionar pagamento combinado à comanda via RPC
// -----------------------------------------------------------------------------
export async function addOrderPayment(input: {
  order_id: string;
  payment_method: "cash" | "pix" | "debit" | "credit" | "other";
  amount: number;
  change_amount?: number;
  reference?: string | null;
}): Promise<void> {
  await requireActionPermission("orders.create");
  const supabase = requireAdminClient();
  const adminSupabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  // Verificar se a comanda existe e pertence à org
  const { data: order } = await adminSupabase
    .from("orders")
    .select("id, status")
    .eq("id", input.order_id)
    .eq("organization_id", org.id)
    .single();

  if (!order) throw new Error("Comanda não encontrada");
  if (order.status === "cancelled")
    throw new Error("Não é possível adicionar pagamento a comanda cancelada");

  const { error } = await tenantRpc("add_payment_to_order", {
    p_order_id: input.order_id,
    p_payment_method: input.payment_method,
    p_amount: input.amount,
    p_change_amount: input.change_amount ?? 0,
    p_reference: input.reference ?? null,
  });

  if (error) {
    // Fallback: inserir diretamente se RPC não existir
    if (error.message?.includes("does not exist")) {
      const { error: insertError } = await supabase.from("order_payments").insert({
        organization_id: org.id,
        order_id: input.order_id,
        payment_method: input.payment_method,
        amount: input.amount,
        change_amount: input.change_amount ?? 0,
        reference: input.reference ?? null,
      });
      if (insertError) throw insertError;
    } else {
      throw new Error(error.message);
    }
  }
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
