"use server";
import { queryAll } from "@/lib/query-all";
import type { TableUpdate } from "@/types/database";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { tenantRpc } from "@/lib/tenant-rpc";
import { databaseJson } from "@/lib/database-json";
import { containsTextPattern } from "@/lib/postgrest-search";

import { createClient } from "@/lib/supabase/server";
import { requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { revalidatePath } from "next/cache";
import type { OrderWithDetails, OrderStatusHistoryEntry } from "@/types/sales";
import {
  createOrderSchema,
  updateOrderSchema,
  updateOrderStatusSchema,
  type CreateOrderInput,
  type UpdateOrderInput,
} from "./schemas";

async function getCtx() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Não autenticado");
  const activeData = await getOrgFromHeader();
  if (!activeData) throw new Error("Nenhuma organização ativa");
  return { supabase, user, orgId: activeData.org.id };
}

export async function getOrders(params?: {
  search?: string;
  status?: string;
  page?: number;
  perPage?: number;
}) {
  await requireActionPermission("orders.view");
  const { supabase, orgId } = await getCtx();
  const page = params?.page ?? 1;
  const perPage = params?.perPage ?? 20;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = supabase
    .from("orders")
    .select(
      `*, customer:customers!inner(id, name, email), channel:sales_channels(id, name), creator:profiles!inner(id, full_name), items:order_items(*)`,
      { count: "exact" },
    )
    .eq("organization_id", orgId)
    .order("issued_at", { ascending: false })
    .range(from, to);

  if (params?.status && params.status !== "all")
    query = query.filter("status", "eq", params.status);
  if (params?.search) query = query.ilike("document_number", containsTextPattern(params.search));

  const { data, error, count } = await query;
  if (error) throw error;
  return { orders: (data ?? []) as unknown as OrderWithDetails[], total: count ?? 0 };
}

export async function getOrderById(id: string) {
  await requireActionPermission("orders.view");
  const { supabase, orgId } = await getCtx();
  const { data, error } = await supabase
    .from("orders")
    .select(
      `*, customer:customers!inner(id, name, email), channel:sales_channels(id, name), creator:profiles!inner(id, full_name), items:order_items(*)`,
    )
    .eq("id", id)
    .eq("organization_id", orgId)
    .single();
  if (error) {
    if (error.code === "PGRST116") return null;
    throw error;
  }
  return data as unknown as OrderWithDetails;
}

export async function createOrder(input: CreateOrderInput) {
  await requireActionPermission("orders.create");
  const parsed = createOrderSchema.parse(input);
  const { orgId, user } = await getCtx();
  const { data: id, error } = await tenantRpc("save_sales_document", {
    p_org_id: orgId,
    p_user_id: user.id,
    p_kind: "order",
    p_document_id: null,
    p_document: databaseJson(parsed),
  });
  if (error) throw error;
  if (!id) throw new Error("Não foi possível salvar o documento");
  revalidatePath("/dashboard/vendas/pedidos");
  return { success: true, id };
}

export async function updateOrder(id: string, input: UpdateOrderInput) {
  await requireActionPermission("orders.edit");
  const parsed = updateOrderSchema.parse(input);
  const { orgId, user } = await getCtx();
  const { error } = await tenantRpc("save_sales_document", {
    p_org_id: orgId,
    p_user_id: user.id,
    p_kind: "order",
    p_document_id: id,
    p_document: databaseJson(parsed),
  });
  if (error) throw error;
  revalidatePath("/dashboard/vendas/pedidos");
  revalidatePath(`/dashboard/vendas/pedidos/${id}`);
  return { success: true };
}

export async function updateOrderStatus(id: string, input: { status: string; reason?: string }) {
  await requireActionPermission("orders.edit");
  const parsed = updateOrderStatusSchema.parse(input);
  const { orgId, user } = await getCtx();
  const supabase = requireAdminClient();

  const { data: current } = await supabase
    .from("orders")
    .select("status")
    .eq("id", id)
    .eq("organization_id", orgId)
    .single();
  if (!current) throw new Error("Pedido não encontrado");

  // Inventory integration: reserve on confirm, consume on complete, release on cancel
  if (parsed.status === "confirmed" && current.status !== "confirmed") {
    // Gather items with product_id for reservation
    const { data: orderItems } = await queryAll(
      supabase
        .from("order_items")
        .select("id, product_id, variant_id, quantity")
        .eq("order_id", id)
        .eq("organization_id", orgId)
        .not("product_id", "is", null)
        .order("id"),
    );

    if (orderItems && orderItems.length > 0) {
      // Get default warehouse
      const { data: defaultWh } = await supabase
        .from("warehouses")
        .select("id")
        .eq("organization_id", orgId)
        .eq("is_default", true)
        .maybeSingle();

      if (!defaultWh) {
        throw new Error(
          "Nenhum depósito padrão configurado. Configure um depósito padrão antes de confirmar pedidos com produtos de estoque.",
        );
      }

      {
        const itemsForReservation = orderItems.map((item) => ({
          order_item_id: item.id,
          warehouse_id: defaultWh.id,
          product_id: item.product_id,
          variant_id: item.variant_id,
          quantity: item.quantity,
        }));

        const { error: reserveErr } = await tenantRpc("reserve_stock", {
          p_org_id: orgId,
          p_order_id: id,
          p_items: itemsForReservation,
        });
        if (reserveErr) throw new Error(`Falha ao reservar estoque: ${reserveErr.message}`);
      }
    }
  } else if (parsed.status === "completed" && current.status !== "completed") {
    const { error: consumeErr } = await tenantRpc("consume_reservations", {
      p_org_id: orgId,
      p_order_id: id,
    });
    if (consumeErr) throw new Error(`Falha ao consumir estoque: ${consumeErr.message}`);
  } else if (parsed.status === "cancelled" && current.status !== "cancelled") {
    const { error: releaseErr } = await tenantRpc("release_reservations", {
      p_org_id: orgId,
      p_order_id: id,
    });
    if (releaseErr) throw new Error(`Falha ao liberar estoque: ${releaseErr.message}`);
  }

  const updateData: TableUpdate<"orders"> = { status: parsed.status };
  if (parsed.status === "completed") updateData.completed_at = new Date().toISOString();
  if (parsed.status === "cancelled") updateData.cancelled_at = new Date().toISOString();

  const { error } = await supabase
    .from("orders")
    .update(updateData)
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;

  await supabase.from("order_status_history").insert({
    order_id: id,
    organization_id: orgId,
    from_status: current.status,
    to_status: parsed.status,
    reason: parsed.reason ?? null,
    changed_by: user.id,
  });

  revalidatePath("/dashboard/vendas/pedidos");
  revalidatePath(`/dashboard/vendas/pedidos/${id}`);
  revalidatePath("/dashboard/estoque");
  return { success: true };
}

export async function getOrderStatusHistory(orderId: string): Promise<OrderStatusHistoryEntry[]> {
  await requireActionPermission("orders.view");
  const { supabase, orgId } = await getCtx();
  const { data } = await queryAll(
    supabase
      .from("order_status_history")
      .select("*")
      .eq("order_id", orderId)
      .eq("organization_id", orgId)
      .order("created_at", { ascending: false })
      .order("id"),
  );

  return (data ?? []) as OrderStatusHistoryEntry[];
}
