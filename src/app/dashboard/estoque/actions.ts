"use server";
import { queryAll } from "@/lib/query-all";
import { z } from "zod";
const stockOperationResult=z.object({success:z.literal(true),delta:z.number().finite(),request_id:z.uuid()});
import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { revalidatePath } from "next/cache";
import type {
  Warehouse,
  InventoryBalance,
  MovementWithDetails,
  InventoryAlert,
  InventoryStats,
} from "@/types/inventory";
import {
  createWarehouseSchema,
  updateWarehouseSchema,
  stockEntrySchema,
  stockExitSchema,
  stockAdjustmentSchema,
  stockTransferSchema,
  type CreateWarehouseInput,
  type UpdateWarehouseInput,
  type StockEntryInput,
  type StockExitInput,
  type StockAdjustmentInput,
  type StockTransferInput,
} from "./schemas";

async function getCtx() {
  const supabase = requireAdminClient();
  const admin = supabase;
  const userId = await getUserIdFromHeader();
  const activeData = await getOrgFromHeader();
  if (!activeData) throw new Error("Nenhuma organização ativa");
  return { supabase, admin, userId, orgId: activeData.org.id };
}

// ============================================================================
// WAREHOUSES
// ============================================================================

export async function getWarehouses(): Promise<Warehouse[]> {
  await requireActionPermission("inventory.view");
  const admin = createAdminClient();
  if (!admin) return [];
  const activeData = await getOrgFromHeader();
  if (!activeData) return [];
  const orgId = activeData.org.id;
  const { data } = await queryAll(
    admin.from("warehouses").select("*").eq("organization_id", orgId).order("name").order("id"),
  );

  return (data ?? []) as Warehouse[];
}

export async function createWarehouse(input: CreateWarehouseInput) {
  await requireActionPermission("inventory.adjust");
  const parsed = createWarehouseSchema.parse(input);
  const { supabase, orgId } = await getCtx();

  // If setting as default, unset other defaults first
  if (parsed.is_default) {
    await supabase.from("warehouses").update({ is_default: false }).eq("organization_id", orgId);
  }

  const { error } = await supabase.from("warehouses").insert({
    organization_id: orgId,
    name: parsed.name,
    code: parsed.code,
    address: parsed.address ?? null,
    description: parsed.description ?? null,
    is_default: parsed.is_default,
  });
  if (error) throw error;
  revalidatePath("/dashboard/estoque/depositos");
  revalidatePath("/dashboard/estoque");
  return { success: true };
}

export async function updateWarehouse(id: string, input: UpdateWarehouseInput) {
  await requireActionPermission("inventory.adjust");
  const parsed = updateWarehouseSchema.parse(input);
  const { supabase, orgId } = await getCtx();

  if (parsed.is_default) {
    await supabase
      .from("warehouses")
      .update({ is_default: false })
      .eq("organization_id", orgId)
      .neq("id", id);
  }

  const { error } = await supabase
    .from("warehouses")
    .update({
      name: parsed.name,
      code: parsed.code,
      address: parsed.address ?? null,
      description: parsed.description ?? null,
      is_default: parsed.is_default,
      is_active: parsed.is_active,
    })
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;
  revalidatePath("/dashboard/estoque/depositos");
  revalidatePath("/dashboard/estoque");
  return { success: true };
}

export async function deleteWarehouse(id: string) {
  await requireActionPermission("inventory.adjust");
  const { supabase, orgId } = await getCtx();

  // Check for existing balances
  const { count } = await supabase
    .from("inventory_balances")
    .select("*", { count: "exact", head: true })
    .eq("warehouse_id", id)
    .eq("organization_id", orgId);
  if ((count ?? 0) > 0) {
    throw new Error("Não é possível excluir um depósito com saldo de estoque.");
  }

  // Check for movement history
  const { count: movCount } = await supabase
    .from("inventory_movements")
    .select("*", { count: "exact", head: true })
    .eq("warehouse_id", id)
    .eq("organization_id", orgId);
  if ((movCount ?? 0) > 0) {
    throw new Error("Não é possível excluir um depósito com histórico de movimentações.");
  }

  const { error } = await supabase
    .from("warehouses")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;
  revalidatePath("/dashboard/estoque/depositos");
  return { success: true };
}

// ============================================================================
// INVENTORY BALANCES
// ============================================================================

export async function getInventoryBalances(warehouseId?: string) {
  await requireActionPermission("inventory.view");
  const admin = createAdminClient();
  if (!admin) return [];
  const activeData = await getOrgFromHeader();
  if (!activeData) return [];
  const orgId = activeData.org.id;

  let query = admin
    .from("inventory_balances")
    .select(
      `
      *,
      product:products(id, name, sku, unit, track_inventory, minimum_stock),
      variant:product_variants(id, name, sku),
      warehouse:warehouses(id, name, code)
    `,
    )
    .eq("organization_id", orgId)
    .order("updated_at", { ascending: false });

  if (warehouseId && warehouseId !== "all") {
    query = query.eq("warehouse_id", warehouseId);
  }

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;
  return (data ?? []) as unknown as Array<
    InventoryBalance & {
      product: {
        id: string;
        name: string;
        sku: string | null;
        unit: string;
        track_inventory: boolean;
        minimum_stock: number;
      };
      variant: { id: string; name: string; sku: string | null } | null;
      warehouse: { id: string; name: string; code: string };
    }
  >;
}

// ============================================================================
// STOCK OPERATIONS
// ============================================================================

async function mutateStock(operation:"entry"|"exit"|"count"|"transfer",input:unknown) {
  await requireActionPermission(operation==="transfer"?"inventory.transfer":"inventory.adjust");
  const schema={entry:stockEntrySchema,exit:stockExitSchema,count:stockAdjustmentSchema,transfer:stockTransferSchema}[operation];
  const {request_id,...payload}=schema.parse(input);
  const {userId,orgId}=await getCtx();
  const {data,error}=await tenantRpc("mutate_stock_atomic",{
    p_org_id:orgId,p_user_id:userId,p_operation_id:request_id??crypto.randomUUID(),p_operation:operation,p_payload:payload,
  });
  if(error) throw error;
  const result=stockOperationResult.parse(data);
  revalidatePath("/dashboard/estoque");
  revalidatePath("/dashboard/estoque/movimentacoes");
  revalidatePath("/dashboard/produtos");
  return result;
}
export async function recordStockEntry(input:StockEntryInput) { return mutateStock("entry",input); }
export async function recordStockExit(input:StockExitInput) { return mutateStock("exit",input); }
export async function recordStockAdjustment(input:StockAdjustmentInput) { return mutateStock("count",input); }
export async function transferStock(input:StockTransferInput) { return mutateStock("transfer",input); }

export async function getStockOperationOptions() {
  await requireActionPermission("inventory.view");
  const {supabase,orgId}=await getCtx();
  const [products,variants,warehouses]=await Promise.all([
    queryAll(supabase.from("products").select("id,name,sku").eq("organization_id",orgId).eq("track_inventory",true).eq("is_active",true).is("archived_at",null).order("name").order("id")),
    queryAll(supabase.from("product_variants").select("id,product_id,name,sku").eq("organization_id",orgId).eq("is_active",true).order("name").order("id")),
    queryAll(supabase.from("warehouses").select("id,name,code").eq("organization_id",orgId).eq("is_active",true).order("name").order("id")),
  ]);
  return {products:products.data,variants:variants.data,warehouses:warehouses.data};
}

// ============================================================================
// MOVEMENT HISTORY
// ============================================================================

export async function getInventoryMovements(params?: {
  product_id?: string;
  warehouse_id?: string;
  movement_type?: string;
  page?: number;
  perPage?: number;
}) {
  await requireActionPermission("inventory.view");
  const admin = createAdminClient();
  if (!admin) return { movements: [] as unknown as MovementWithDetails[], total: 0 };
  const activeData = await getOrgFromHeader();
  if (!activeData) return { movements: [] as unknown as MovementWithDetails[], total: 0 };
  const orgId = activeData.org.id;
  const page = params?.page ?? 1;
  const perPage = params?.perPage ?? 20;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = admin
    .from("inventory_movements")
    .select(
      `*,
      product:products(id, name, sku),
      variant:product_variants(id, name),
      warehouse:warehouses(id, name, code),
      creator:profiles(id, full_name)`,
      { count: "exact" },
    )
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false })
    .range(from, to);

  if (params?.product_id && params.product_id !== "all") {
    query = query.eq("product_id", params.product_id);
  }
  if (params?.warehouse_id && params.warehouse_id !== "all") {
    query = query.eq("warehouse_id", params.warehouse_id);
  }
  if (params?.movement_type && params.movement_type !== "all") {
    query = query.filter("movement_type", "eq", params.movement_type);
  }

  const { data, error, count } = await query;
  if (error) throw error;
  return { movements: (data ?? []) as unknown as MovementWithDetails[], total: count ?? 0 };
}

// ============================================================================
// ALERTS
// ============================================================================

export async function getInventoryAlerts(): Promise<InventoryAlert[]> {
  await requireActionPermission("inventory.view");
  const admin = createAdminClient();
  if (!admin) return [];
  const activeData = await getOrgFromHeader();
  if (!activeData) return [];
  const orgId = activeData.org.id;

  const { data: products } = await queryAll(
    admin
      .from("products")
      .select("id, name, sku, minimum_stock, variants:product_variants(id, name, minimum_stock)")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .eq("track_inventory", true)
      .order("id"),
  );

  if (!products || products.length === 0) return [];

  const productIds = products.map((p) => p.id);
  const { data: balances } = await queryAll(
    admin
      .from("inventory_balances")
      .select("*, warehouse:warehouses(id, name)")
      .in("product_id", productIds)
      .eq("organization_id", orgId)
      .order("id"),
  );

  const alerts: InventoryAlert[] = [];

  for (const product of products) {
    const productBalances = (balances ?? []).filter((b) => b.product_id === product.id);

    if (productBalances.length === 0) {
      alerts.push({
        product_id: product.id,
        product_name: product.name,
        product_sku: product.sku,
        variant_id: null,
        variant_name: null,
        warehouse_id: "",
        warehouse_name: "Todos",
        quantity_on_hand: 0,
        quantity_reserved: 0,
        quantity_available: 0,
        minimum_stock: product.minimum_stock,
        alert_type: "out_of_stock",
      });
      continue;
    }

    for (const bal of productBalances) {
      const onHand = Number(bal.quantity_on_hand);
      const reserved = Number(bal.quantity_reserved);
      const available = onHand - reserved;
      const minStock = product.minimum_stock;

      let alertType: InventoryAlert["alert_type"] | null = null;
      if (available <= 0) alertType = "out_of_stock";
      else if (available <= minStock) alertType = "low_stock";

      if (alertType) {
        alerts.push({
          product_id: product.id,
          product_name: product.name,
          product_sku: product.sku,
          variant_id: bal.variant_id,
          variant_name: null,
          warehouse_id: bal.warehouse_id,
          warehouse_name: (bal.warehouse as { name: string }).name,
          quantity_on_hand: onHand,
          quantity_reserved: reserved,
          quantity_available: available,
          minimum_stock: minStock,
          alert_type: alertType,
        });
      }
    }
  }

  return alerts;
}

// ============================================================================
// STATS
// ============================================================================

export async function getInventoryStats(orgId: string): Promise<InventoryStats> {
  await requireActionPermission("inventory.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");

  const { count: warehouseCount } = await supabase
    .from("warehouses")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("is_active", true);

  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const { count: movementCount } = await supabase
    .from("inventory_movements")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .gte("created_at", monthStart);

  const { data: reservations } = await queryAll(
    supabase
      .from("stock_reservations")
      .select("quantity, product_id")
      .eq("organization_id", orgId)
      .eq("status", "active")
      .order("id"),
  );

  const totalReserved = (reservations ?? []).reduce((sum, r) => sum + Number(r.quantity), 0);
  const itemsWithReservations = new Set((reservations ?? []).map((r) => r.product_id)).size;

  return {
    total_warehouses: warehouseCount ?? 0,
    total_movements_month: movementCount ?? 0,
    items_with_reservations: itemsWithReservations,
    total_reserved_quantity: totalReserved,
  };
}
