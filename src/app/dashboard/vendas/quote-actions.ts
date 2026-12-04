"use server";
import { queryAll } from "@/lib/query-all";
import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { tenantRpc } from "@/lib/tenant-rpc";
import { databaseJson } from "@/lib/database-json";
import { containsTextPattern } from "@/lib/postgrest-search";

import { createClient } from "@/lib/supabase/server";
import { requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { revalidatePath } from "next/cache";
import type { QuoteWithDetails, SalesStats, QuoteStats } from "@/types/sales";
import {
  createQuoteSchema,
  updateQuoteSchema,
  updateQuoteStatusSchema,
  type CreateQuoteInput,
  type UpdateQuoteInput,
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

export async function getQuotes(params?: {
  search?: string;
  status?: string;
  page?: number;
  perPage?: number;
}) {
  await requireActionPermission("quotes.view");
  const { supabase, orgId } = await getCtx();
  const page = params?.page ?? 1;
  const perPage = params?.perPage ?? 20;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = supabase
    .from("quotes")
    .select(
      `*, customer:customers!inner(id, name, email), channel:sales_channels(id, name), creator:profiles!inner(id, full_name), items:quote_items(*)`,
      { count: "exact" },
    )
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false })
    .range(from, to);

  if (params?.status && params.status !== "all")
    query = query.filter("status", "eq", params.status);
  if (params?.search) query = query.ilike("document_number", containsTextPattern(params.search));

  const { data, error, count } = await query;
  if (error) throw error;
  return { quotes: (data ?? []) as unknown as QuoteWithDetails[], total: count ?? 0 };
}

export async function getQuoteById(id: string) {
  await requireActionPermission("quotes.view");
  const { supabase, orgId } = await getCtx();
  const { data, error } = await supabase
    .from("quotes")
    .select(
      `*, customer:customers!inner(id, name, email), channel:sales_channels(id, name), creator:profiles!inner(id, full_name), items:quote_items(*)`,
    )
    .eq("id", id)
    .eq("organization_id", orgId)
    .single();
  if (error) {
    if (error.code === "PGRST116") return null;
    throw error;
  }
  return data as unknown as QuoteWithDetails;
}

export async function createQuote(input: CreateQuoteInput) {
  await requireActionPermission("quotes.create");
  const parsed = createQuoteSchema.parse(input);
  const { orgId, user } = await getCtx();
  const { data: id, error } = await tenantRpc("save_sales_document", {
    p_org_id: orgId,
    p_user_id: user.id,
    p_kind: "quote",
    p_document_id: null,
    p_document: databaseJson(parsed),
  });
  if (error) throw error;
  if (!id) throw new Error("Não foi possível salvar o documento");
  revalidatePath("/dashboard/vendas/orcamentos");
  return { success: true, id };
}

export async function updateQuote(id: string, input: UpdateQuoteInput) {
  await requireActionPermission("quotes.edit");
  const parsed = updateQuoteSchema.parse(input);
  const { orgId, user } = await getCtx();
  const { error } = await tenantRpc("save_sales_document", {
    p_org_id: orgId,
    p_user_id: user.id,
    p_kind: "quote",
    p_document_id: id,
    p_document: databaseJson(parsed),
  });
  if (error) throw error;
  revalidatePath("/dashboard/vendas/orcamentos");
  revalidatePath(`/dashboard/vendas/orcamentos/${id}`);
  return { success: true };
}

export async function updateQuoteStatus(id: string, input: { status: string; reason?: string }) {
  await requireActionPermission("quotes.edit");
  const parsed = updateQuoteStatusSchema.parse(input);
  const { orgId } = await getCtx();
  const supabase = requireAdminClient();

  const { data: current } = await supabase
    .from("quotes")
    .select("status")
    .eq("id", id)
    .eq("organization_id", orgId)
    .single();
  if (!current) throw new Error("Orçamento não encontrado");

  const { error } = await supabase
    .from("quotes")
    .update({ status: parsed.status })
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;

  revalidatePath("/dashboard/vendas/orcamentos");
  revalidatePath(`/dashboard/vendas/orcamentos/${id}`);
  return { success: true };
}

export async function convertQuoteToOrder(quoteId: string) {
  await requireActionPermission("quotes.edit");
  await requireActionPermission("orders.create");
  const { orgId, user } = await getCtx();
  const { data: orderId, error } = await tenantRpc("convert_quote_to_order_atomic", {
    p_org_id: orgId,
    p_user_id: user.id,
    p_quote_id: quoteId,
  });
  if (error) throw error;
  if (!orderId) throw new Error("Não foi possível converter o orçamento");
  revalidatePath("/dashboard/vendas/orcamentos");
  revalidatePath("/dashboard/vendas/pedidos");
  return { success: true, orderId };
}

// ============================================================================
// STATS
// ============================================================================
export async function getSalesStats(orgId: string): Promise<SalesStats> {
  await requireActionPermission("quotes.view");
  const supabase = await createClient();
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();

  const { data: allOrders } = await queryAll(
    supabase
      .from("orders")
      .select("status, total, issued_at")
      .eq("organization_id", orgId)
      .order("id"),
  );

  const orders = allOrders ?? [];
  const completed = orders.filter((o) => o.status === "completed");
  const revenueTotal = completed.reduce((sum, o) => sum + Number(o.total), 0);
  const revenueMonth = completed
    .filter((o) => o.issued_at >= monthStart)
    .reduce((sum, o) => sum + Number(o.total), 0);

  return {
    total_orders: orders.length,
    draft_orders: orders.filter((o) => o.status === "draft").length,
    confirmed_orders: orders.filter((o) => o.status === "confirmed" || o.status === "preparing")
      .length,
    completed_orders: completed.length,
    cancelled_orders: orders.filter((o) => o.status === "cancelled").length,
    revenue_total: revenueTotal,
    revenue_month: revenueMonth,
    avg_ticket: completed.length > 0 ? revenueTotal / completed.length : 0,
  };
}

export async function getQuoteStats(orgId: string): Promise<QuoteStats> {
  await requireActionPermission("quotes.view");
  const supabase = await createClient();
  const { data: allQuotes } = await queryAll(
    supabase.from("quotes").select("status, total").eq("organization_id", orgId).order("id"),
  );

  const quotes = allQuotes ?? [];
  const converted = quotes.filter((q) => q.status === "converted").length;
  const totalValue = quotes.reduce((sum, q) => sum + Number(q.total), 0);

  return {
    total_quotes: quotes.length,
    draft_quotes: quotes.filter((q) => q.status === "draft").length,
    sent_quotes: quotes.filter((q) => q.status === "sent").length,
    accepted_quotes: quotes.filter((q) => q.status === "accepted").length,
    rejected_quotes: quotes.filter((q) => q.status === "rejected").length,
    expired_quotes: quotes.filter((q) => q.status === "expired").length,
    converted_quotes: converted,
    total_value: totalValue,
    conversion_rate: quotes.length > 0 ? Math.round((converted / quotes.length) * 100) : 0,
  };
}
