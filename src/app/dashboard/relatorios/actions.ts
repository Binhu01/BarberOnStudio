"use server";
import { queryAll } from "@/lib/query-all";
import { requiredValue } from "@/lib/required-value";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient } from "@/lib/supabase/admin";
import { getOrganizationTimeZone } from "@/lib/organizations";
import { addCalendarDays, businessDate, dayStartISO, nextDayStartISO } from "@/lib/business-date";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { z } from "zod";
import { cache } from "react";
import { firstRelation } from "@/lib/relations";

const inventoryReportSchema = z.object({
  kpis:z.object({totalProducts:z.number().int(),lowStockProducts:z.number().int(),outOfStockProducts:z.number().int(),totalMovements:z.number().int(),totalInventoryValue:z.number().finite()}),
  alerts:z.array(z.object({productId:z.uuid(),productName:z.string(),quantityAvailable:z.number().finite(),minimumStock:z.number().finite()})),
});

const financialKPISchema = z.object({
  totalReceived:z.number().finite(),totalPaid:z.number().finite(),accountBalance:z.number().finite(),
  openReceivables:z.number().finite(),openPayables:z.number().finite(),overdueReceivables:z.number().finite(),overduePayables:z.number().finite(),
  netCashflow:z.number().finite(),previousReceived:z.number().finite().nullable(),previousPaid:z.number().finite().nullable(),
  receivedChange:z.number().finite().nullable(),paidChange:z.number().finite().nullable(),
});
import type {
  DateRange,
  SalesKPIs,
  SalesByChannel,
  SalesByPeriod,
  TopCustomer,
  TopProduct,
  CRMKPIs,
  PipelineFunnelStage,
  LeadsBySource,
  FinancialKPIs,
  CashflowMonthlyRow,
  AgingBucket,
  ExpenseByCategory,
  AccountBalanceSummary,
  InventoryKPIs,
  InventoryValuationRow,
  MovementSummary,
  TeamKPIs,
  TeamPerformanceRow,
  ExecutiveDashboardData,
} from "@/types/reports";

// ============================================================================
// CONTEXT HELPER
// ============================================================================

async function getCtx() {
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const userId = await getUserIdFromHeader();
  const activeData = await getOrgFromHeader();
  if (!activeData) throw new Error("Nenhuma organização ativa.");
  return { supabase, userId, orgId: activeData.org.id, timeZone: await getOrganizationTimeZone() };
}

// ============================================================================
// DATE HELPERS
// ============================================================================

// ============================================================================
// SALES REPORTS
// ============================================================================

export async function getSalesKPIs(
  dateRange: DateRange,
  previousRange?: DateRange,
): Promise<SalesKPIs> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return null as unknown as SalesKPIs;
  const { supabase, orgId, timeZone } = ctx;

  const { data: current } = await queryAll(
    supabase
      .from("v_sales_summary")
      .select("total, total_cost, status")
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone)),
  );

  const rows = current ?? [];
  const totalOrders = rows.length;
  const totalRevenue = rows.reduce((sum, r) => sum + Number(r.total), 0);
  const completedOrders = rows.filter((r) => r.status === "completed").length;
  const totalCost = rows.reduce((sum, r) => sum + Number(r.total_cost), 0);
  const grossMargin = totalRevenue - totalCost;
  const avgTicket = totalOrders > 0 ? totalRevenue / totalOrders : 0;
  const marginRate = totalRevenue > 0 ? (grossMargin / totalRevenue) * 100 : 0;

  let previousTotalOrders: number | null = null;
  let previousTotalRevenue: number | null = null;
  let ordersChange: number | null = null;
  let revenueChange: number | null = null;

  if (previousRange) {
    const { data: prev } = await queryAll(
      supabase
        .from("v_sales_summary")
        .select("total")
        .eq("organization_id", orgId)
        .gte("created_at", dayStartISO(previousRange.from, timeZone))
        .lt("created_at", nextDayStartISO(previousRange.to, timeZone)),
    );

    const prevRows = prev ?? [];
    previousTotalOrders = prevRows.length;
    previousTotalRevenue = prevRows.reduce((sum, r) => sum + Number(r.total), 0);
    ordersChange =
      previousTotalOrders > 0
        ? ((totalOrders - previousTotalOrders) / previousTotalOrders) * 100
        : null;
    revenueChange =
      previousTotalRevenue > 0
        ? ((totalRevenue - previousTotalRevenue) / previousTotalRevenue) * 100
        : null;
  }

  return {
    totalOrders,
    totalRevenue,
    completedOrders,
    avgTicket,
    grossMargin,
    marginRate,
    previousTotalOrders,
    previousTotalRevenue,
    ordersChange,
    revenueChange,
  };
}

export async function getSalesByChannel(dateRange: DateRange): Promise<SalesByChannel[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("v_sales_summary")
      .select("channel_name, total")
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone)),
  );

  const map = new Map<string, { count: number; revenue: number }>();
  for (const row of data ?? []) {
    const name = row.channel_name ?? "Sem canal";
    const entry = map.get(name) ?? { count: 0, revenue: 0 };
    entry.count += 1;
    entry.revenue += Number(row.total);
    map.set(name, entry);
  }

  const totalRevenue = [...map.values()].reduce((s, e) => s + e.revenue, 0);

  return [...map.entries()]
    .map(([channelName, { count, revenue }]) => ({
      channelName,
      orderCount: count,
      totalRevenue: revenue,
      avgTicket: count > 0 ? revenue / count : 0,
      percentage: totalRevenue > 0 ? (revenue / totalRevenue) * 100 : 0,
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue);
}

export async function getSalesByPeriod(dateRange: DateRange): Promise<SalesByPeriod[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("v_sales_summary")
      .select("created_at, total")
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone))
      .order("created_at"),
  );

  // Group by day
  const map = new Map<string, { count: number; revenue: number }>();
  for (const row of data ?? []) {
    const day = (row.created_at ?? "").slice(0, 10);
    const entry = map.get(day) ?? { count: 0, revenue: 0 };
    entry.count += 1;
    entry.revenue += Number(row.total);
    map.set(day, entry);
  }

  return [...map.entries()]
    .map(([period, { count, revenue }]) => ({ period, orderCount: count, totalRevenue: revenue }))
    .sort((a, b) => a.period.localeCompare(b.period));
}

export async function getTopCustomers(dateRange: DateRange, limit = 10): Promise<TopCustomer[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("v_sales_summary")
      .select("customer_id, customer_name, total")
      .eq("organization_id", orgId)
      .not("customer_id", "is", null)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone)),
  );

  const map = new Map<string, { name: string; count: number; revenue: number }>();
  for (const row of data ?? []) {
    if (!row.customer_id) continue;
    const entry = map.get(row.customer_id) ?? {
      name: row.customer_name ?? "Desconhecido",
      count: 0,
      revenue: 0,
    };
    entry.count += 1;
    entry.revenue += Number(row.total);
    map.set(row.customer_id, entry);
  }

  return [...map.entries()]
    .map(([customerId, { name, count, revenue }]) => ({
      customerId,
      customerName: name,
      orderCount: count,
      totalRevenue: revenue,
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue)
    .slice(0, limit);
}

export async function getTopProducts(dateRange: DateRange, limit = 10): Promise<TopProduct[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("order_items")
      .select("product_id, product_name_snapshot, product_sku_snapshot, quantity, total")
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone))
      .order("id"),
  );

  const map = new Map<string, { name: string; sku: string | null; qty: number; revenue: number }>();
  for (const row of data ?? []) {
    const pid = row.product_id ?? "manual";
    const entry = map.get(pid) ?? {
      name: row.product_name_snapshot ?? "Item manual",
      sku: row.product_sku_snapshot,
      qty: 0,
      revenue: 0,
    };
    entry.qty += Number(row.quantity);
    entry.revenue += Number(row.total);
    map.set(pid, entry);
  }

  return [...map.entries()]
    .map(([productId, { name, sku, qty, revenue }]) => ({
      productId,
      productName: name,
      sku,
      quantitySold: qty,
      totalRevenue: revenue,
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue)
    .slice(0, limit);
}

// ============================================================================
// CRM REPORTS
// ============================================================================

export async function getCRMKPIs(
  dateRange: DateRange,
  previousRange?: DateRange,
): Promise<CRMKPIs> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return null as unknown as CRMKPIs;
  const { supabase, orgId, timeZone } = ctx;

  // Active customers
  const { count: totalActiveCustomers } = await supabase
    .from("customers")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("status", "active")
    .is("archived_at", null);

  // New customers in period
  const { count: newCustomersInPeriod } = await supabase
    .from("customers")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .gte("created_at", dayStartISO(dateRange.from, timeZone))
    .lt("created_at", nextDayStartISO(dateRange.to, timeZone));

  // Leads in period
  const { data: leads } = await queryAll(
    supabase
      .from("leads")
      .select("id, converted_at, stage_id, pipeline_stages!inner(is_won, is_lost)")
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone))
      .is("archived_at", null)
      .order("id"),
  );

  const leadsList = leads ?? [];
  const totalLeads = leadsList.length;
  const wonLeads = leadsList.filter((l) => {
    const ps = Array.isArray(l.pipeline_stages) ? l.pipeline_stages[0] : l.pipeline_stages;
    return ps?.is_won;
  }).length;
  const lostLeads = leadsList.filter((l) => {
    const ps = Array.isArray(l.pipeline_stages) ? l.pipeline_stages[0] : l.pipeline_stages;
    return ps?.is_lost;
  }).length;
  const conversionRate = totalLeads > 0 ? (wonLeads / totalLeads) * 100 : 0;

  // Pipeline value (open leads)
  const { data: pipelineLeads } = await queryAll(
    supabase
      .from("leads")
      .select("estimated_value, pipeline_stages!inner(is_won, is_lost)")
      .eq("organization_id", orgId)
      .is("archived_at", null)
      .order("id"),
  );

  const pipelineValue = (pipelineLeads ?? [])
    .filter((l) => {
      const ps = Array.isArray(l.pipeline_stages) ? l.pipeline_stages[0] : l.pipeline_stages;
      return !ps?.is_won && !ps?.is_lost;
    })
    .reduce((sum, l) => sum + Number(l.estimated_value || 0), 0);

  let previousNewCustomers: number | null = null;
  let previousLeads: number | null = null;
  let customersChange: number | null = null;
  let leadsChange: number | null = null;

  if (previousRange) {
    const { count: prevCust } = await supabase
      .from("customers")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(previousRange.from, timeZone))
      .lt("created_at", nextDayStartISO(previousRange.to, timeZone));

    const { count: prevLeads } = await supabase
      .from("leads")
      .select("*", { count: "exact", head: true })
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(previousRange.from, timeZone))
      .lt("created_at", nextDayStartISO(previousRange.to, timeZone))
      .is("archived_at", null);

    previousNewCustomers = prevCust ?? 0;
    previousLeads = prevLeads ?? 0;
    customersChange =
      previousNewCustomers > 0
        ? (((newCustomersInPeriod ?? 0) - previousNewCustomers) / previousNewCustomers) * 100
        : null;
    leadsChange = previousLeads > 0 ? ((totalLeads - previousLeads) / previousLeads) * 100 : null;
  }

  return {
    totalActiveCustomers: totalActiveCustomers ?? 0,
    newCustomersInPeriod: newCustomersInPeriod ?? 0,
    totalLeads,
    wonLeads,
    lostLeads,
    conversionRate,
    pipelineValue,
    previousNewCustomers,
    previousLeads,
    customersChange,
    leadsChange,
  };
}

export async function getPipelineFunnel(): Promise<PipelineFunnelStage[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;

  const { data } = await queryAll(
    supabase.from("v_pipeline_funnel").select("*").eq("organization_id", orgId).order("position"),
  );

  return (data ?? []).map((row) => ({
    stageId: requiredValue(row.stage_id, "stage_id"),
    stageName: row.stage_name ?? "Sem nome",
    position: Number(row.position ?? 0),
    isWon: row.is_won ?? false,
    isLost: row.is_lost ?? false,
    leadCount: Number(row.lead_count ?? 0),
    totalValue: Number(row.total_value ?? 0),
    convertedCount: Number(row.converted_count ?? 0),
  }));
}

export async function getLeadsBySource(dateRange: DateRange): Promise<LeadsBySource[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("leads")
      .select("source, estimated_value")
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone))
      .is("archived_at", null)
      .order("id"),
  );

  const map = new Map<string, { count: number; value: number }>();
  for (const row of data ?? []) {
    const source = row.source ?? "Não informado";
    const entry = map.get(source) ?? { count: 0, value: 0 };
    entry.count += 1;
    entry.value += Number(row.estimated_value || 0);
    map.set(source, entry);
  }

  return [...map.entries()]
    .map(([source, { count, value }]) => ({ source, count, estimatedValue: value }))
    .sort((a, b) => b.count - a.count);
}

// ============================================================================
// FINANCIAL REPORTS
// ============================================================================

export async function getFinancialKPIs(
  dateRange: DateRange,
  previousRange?: DateRange,
): Promise<FinancialKPIs> {
  await requireActionPermission("reports.view");
  const { supabase, orgId } = await getCtx();
  const { data, error } = await supabase.rpc("get_financial_report_kpis", {
    p_org_id:orgId,p_from:dateRange.from,p_to:dateRange.to,
    p_previous_from:previousRange?.from??null,p_previous_to:previousRange?.to??null,
  });
  if (error) throw new Error("Não foi possível carregar os indicadores financeiros.", {cause:error});
  return financialKPISchema.parse(data);
}

export async function getCashflowMonthly(months = 12): Promise<CashflowMonthlyRow[]> {
  await requireActionPermission("reports.view");
  const { supabase, orgId } = await getCtx();
  const { data, error } = await supabase.rpc("get_report_monthly_cashflow",{p_org_id:orgId,p_months:months});
  if (error) throw new Error("Não foi possível carregar o fluxo mensal.",{cause:error});
  return (data??[]).map(row=>({...row,organization_id:orgId}));
}

export async function getReceivablesAging(): Promise<AgingBucket[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;

  const { data } = await queryAll(
    supabase
      .from("v_receivables_aging")
      .select("aging_bucket, outstanding_amount")
      .eq("organization_id", orgId),
  );

  const buckets: Record<string, { count: number; total: number }> = {
    current: { count: 0, total: 0 },
    "1_30": { count: 0, total: 0 },
    "31_60": { count: 0, total: 0 },
    "61_90": { count: 0, total: 0 },
    "90_plus": { count: 0, total: 0 },
  };

  for (const row of data ?? []) {
    const b = row.aging_bucket as keyof typeof buckets;
    if (buckets[b]) {
      buckets[b].count += 1;
      buckets[b].total += Number(row.outstanding_amount);
    }
  }

  const labels: Record<string, string> = {
    current: "A vencer",
    "1_30": "1-30 dias",
    "31_60": "31-60 dias",
    "61_90": "61-90 dias",
    "90_plus": "90+ dias",
  };

  return Object.entries(buckets).map(([bucket, { count, total }]) => ({
    bucket: bucket as AgingBucket["bucket"],
    label: labels[bucket] ?? bucket,
    count,
    totalAmount: total,
  }));

}

export async function getPayablesAging(): Promise<AgingBucket[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;

  const { data } = await queryAll(
    supabase
      .from("v_payables_aging")
      .select("aging_bucket, outstanding_amount")
      .eq("organization_id", orgId),
  );

  const buckets: Record<string, { count: number; total: number }> = {
    current: { count: 0, total: 0 },
    "1_30": { count: 0, total: 0 },
    "31_60": { count: 0, total: 0 },
    "61_90": { count: 0, total: 0 },
    "90_plus": { count: 0, total: 0 },
  };

  for (const row of data ?? []) {
    const b = row.aging_bucket as keyof typeof buckets;
    if (buckets[b]) {
      buckets[b].count += 1;
      buckets[b].total += Number(row.outstanding_amount);
    }
  }

  const labels: Record<string, string> = {
    current: "A vencer",
    "1_30": "1-30 dias",
    "31_60": "31-60 dias",
    "61_90": "61-90 dias",
    "90_plus": "90+ dias",
  };

  return Object.entries(buckets).map(([bucket, { count, total }]) => ({
    bucket: bucket as AgingBucket["bucket"],
    label: labels[bucket] ?? bucket,
    count,
    totalAmount: total,
  }));

}

export async function getExpensesByCategory(dateRange: DateRange): Promise<ExpenseByCategory[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("financial_transactions")
      .select("amount, financial_categories(name)")
      .eq("organization_id", orgId)
      .lt("amount", 0)
      .not("transaction_type", "in", '("opening_balance","transfer_in","transfer_out")')
      .gte("occurred_at", dayStartISO(dateRange.from, timeZone))
      .lt("occurred_at", nextDayStartISO(dateRange.to, timeZone))
      .order("id"),
  );

  const map = new Map<string, number>();
  for (const row of data ?? []) {
    const fc = Array.isArray(row.financial_categories)
      ? row.financial_categories[0]
      : row.financial_categories;
    const catName = (fc as { name: string } | null)?.name ?? "Sem categoria";
    map.set(catName, (map.get(catName) ?? 0) + Math.abs(Number(row.amount)));
  }

  const total = [...map.values()].reduce((s, v) => s + v, 0);

  return [...map.entries()]
    .map(([categoryName, totalAmount]) => ({
      categoryName,
      totalAmount,
      percentage: total > 0 ? (totalAmount / total) * 100 : 0,
    }))
    .sort((a, b) => b.totalAmount - a.totalAmount);

}

export async function getAccountBalances(): Promise<AccountBalanceSummary[]> {
  await requireActionPermission("reports.view");
  const { supabase, orgId } = await getCtx();
  const { data, error } = await supabase.rpc("get_report_account_balances",{p_org_id:orgId});
  if (error) throw new Error("Não foi possível carregar os saldos.",{cause:error});
  return (data??[]).map(row=>({accountId:row.account_id,accountName:row.account_name,accountType:row.account_type,balance:row.balance}));
}

// ============================================================================
// INVENTORY REPORTS
// ============================================================================

const loadInventoryReport = cache(async () => {
  await requireActionPermission("reports.view");
  const { supabase, orgId } = await getCtx();
  const { data,error } = await supabase.rpc("get_inventory_report_snapshot",{p_org_id:orgId});
  if (error) throw new Error("Não foi possível carregar os indicadores do estoque.",{cause:error});
  return inventoryReportSchema.parse(data);
});
export async function getInventoryKPIs(): Promise<InventoryKPIs> {
  return (await loadInventoryReport()).kpis;
}

export async function getInventoryValuation(): Promise<InventoryValuationRow[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;

  const { data } = await queryAll(
    supabase
      .from("v_inventory_valuation")
      .select("*")
      .eq("organization_id", orgId)
      .gt("quantity_on_hand", 0)
      .order("product_name"),
  );

  return (data ?? []).map((row) => ({
    organization_id: orgId,
    warehouse_id: requiredValue(row.warehouse_id, "warehouse_id"),
    warehouse_name: row.warehouse_name ?? "Sem nome",
    product_id: requiredValue(row.product_id, "product_id"),
    product_name: row.product_name ?? "Sem nome",
    product_sku: row.product_sku,
    variant_id: row.variant_id,
    variant_name: row.variant_name,
    variant_sku: row.variant_sku,
    quantity_on_hand: Number(row.quantity_on_hand ?? 0),
    quantity_reserved: Number(row.quantity_reserved ?? 0),
    quantity_available: Number(row.quantity_available ?? 0),
    unit_cost: Number(row.unit_cost ?? 0),
    available_value: Number(row.available_value ?? 0),
    total_value: Number(row.total_value ?? 0),
  }));
}

export async function getMovementSummary(dateRange: DateRange): Promise<MovementSummary[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("inventory_movements")
      .select("movement_type, quantity_delta")
      .eq("organization_id", orgId)
      .gte("created_at", dayStartISO(dateRange.from, timeZone))
      .lt("created_at", nextDayStartISO(dateRange.to, timeZone))
      .order("id"),
  );

  const map = new Map<string, { count: number; qty: number }>();
  for (const row of data ?? []) {
    const entry = map.get(row.movement_type) ?? { count: 0, qty: 0 };
    entry.count += 1;
    entry.qty += Math.abs(Number(row.quantity_delta));
    map.set(row.movement_type, entry);
  }

  return [...map.entries()]
    .map(([movementType, { count, qty }]) => ({ movementType, count, totalQuantity: qty }))
    .sort((a, b) => b.count - a.count);
}

// ============================================================================
// TEAM REPORTS
// ============================================================================

export async function getTeamKPIs(): Promise<TeamKPIs> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return null as unknown as TeamKPIs;
  const { supabase, orgId } = ctx;

  // Active members
  const { count: activeMembers } = await supabase
    .from("memberships")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("status", "active");

  // Members by department
  const { data: deptMembers } = await queryAll(
    supabase
      .from("employee_profiles")
      .select("department_id, departments!inner(name)")
      .eq("organization_id", orgId)
      .order("id"),
  );

  const membersByDepartment: Record<string, number> = {};
  for (const dm of deptMembers ?? []) {
    const dept = Array.isArray(dm.departments) ? dm.departments[0] : dm.departments;
    const deptName = (dept as { name: string } | null)?.name ?? "Sem departamento";
    membersByDepartment[deptName] = (membersByDepartment[deptName] ?? 0) + 1;
  }

  // Pending invitations
  const { count: pendingInvitations } = await supabase
    .from("invitations")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .is("accepted_at", null)
    .is("revoked_at", null);

  // Accepted invitations
  const { count: acceptedInvitations } = await supabase
    .from("invitations")
    .select("*", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .not("accepted_at", "is", null);

  return {
    activeMembers: activeMembers ?? 0,
    membersByDepartment,
    pendingInvitations: pendingInvitations ?? 0,
    acceptedInvitations: acceptedInvitations ?? 0,
  };
}

export async function getTeamPerformance(dateRange: DateRange): Promise<TeamPerformanceRow[]> {
  await requireActionPermission("reports.view");
  const ctx = await getCtx();
  if (!ctx) return [];
  const { supabase, orgId, timeZone } = ctx;

  const { data } = await queryAll(
    supabase
      .from("v_team_performance")
      .select("*")
      .eq("organization_id", orgId)
      .gte("first_order_at", dayStartISO(dateRange.from, timeZone))
      .lt("last_order_at", nextDayStartISO(dateRange.to, timeZone))
      .order("total_revenue", { ascending: false }),
  );

  return (data ?? []).map((row) => ({
    organization_id: orgId,
    user_id: requiredValue(row.user_id, "user_id"),
    full_name: row.full_name,
    email: requiredValue(row.email, "email"),
    role: requiredValue(row.role, "role"),
    department_id: row.department_id,
    department_name: row.department_name,
    order_count: Number(row.order_count ?? 0),
    total_revenue: Number(row.total_revenue ?? 0),
    avg_ticket: Number(row.avg_ticket ?? 0),
    first_order_at: row.first_order_at,
    last_order_at: row.last_order_at,
  }));
}

// ============================================================================
// EXECUTIVE DASHBOARD
// ============================================================================

export async function getExecutiveDashboard(dateRange: DateRange): Promise<ExecutiveDashboardData> {
  await requireActionPermission("reports.view");
  const { supabase,orgId,timeZone } = await getCtx();
  const today = businessDate(new Date(),timeZone);
  const nextWeek = addCalendarDays(today,7);
  const [sales,crm,financial,stock,ordersResult,incomingResult,outgoingResult] = await Promise.all([
    getSalesKPIs(dateRange),getCRMKPIs(dateRange),getFinancialKPIs(dateRange),loadInventoryReport(),
    supabase.from("orders").select("id,document_number,total,status,created_at,customers(name)")
      .eq("organization_id",orgId).order("created_at",{ascending:false}).order("id").limit(5),
    supabase.from("receivables").select("id,description,original_amount,amount_received,due_date")
      .eq("organization_id",orgId).in("status",["open","overdue","partially_received"])
      .gte("due_date",today).lte("due_date",nextWeek).order("due_date").order("id").limit(5),
    supabase.from("payables").select("id,description,original_amount,amount_paid,due_date")
      .eq("organization_id",orgId).in("status",["open","overdue","partially_paid"])
      .gte("due_date",today).lte("due_date",nextWeek).order("due_date").order("id").limit(5),
  ]);
  if (ordersResult.error || incomingResult.error || outgoingResult.error)
    throw new Error("Não foi possível carregar o resumo executivo.");
  const recentOrders = (ordersResult.data??[]).map(order=>({
    id:order.id,documentNumber:order.document_number,customerName:firstRelation(order.customers)?.name??null,
    total:Number(order.total),status:order.status,createdAt:order.created_at,
  }));
  const upcomingDue = [
    ...(incomingResult.data??[]).map(row=>({id:row.id,description:row.description,amount:Number(row.original_amount)-Number(row.amount_received),dueDate:row.due_date,type:"receivable" as const})),
    ...(outgoingResult.data??[]).map(row=>({id:row.id,description:row.description,amount:Number(row.original_amount)-Number(row.amount_paid),dueDate:row.due_date,type:"payable" as const})),
  ].filter(row=>row.amount>0).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||a.id.localeCompare(b.id)).slice(0,5);
  return {sales,crm,financial,inventory:stock.kpis,recentOrders,upcomingDue,stockAlerts:stock.alerts};
}
