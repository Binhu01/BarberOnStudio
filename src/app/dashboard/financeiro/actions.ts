"use server";
import { queryAll } from "@/lib/query-all";
import { containsTextFilter } from "@/lib/postgrest-search";
import { businessDate, dateFilterStart, dateFilterEnd, addCalendarDays } from "@/lib/business-date";
import { getOrganizationTimeZone } from "@/lib/organizations";
import { requiredValue } from "@/lib/required-value";
import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { revalidatePath } from "next/cache";
import {
  createAccountSchema,
  updateAccountSchema,
  createCategorySchema,
  updateCategorySchema,
  createReceivableSchema,
  installmentReceivableSchema,
  createPayableSchema,
  installmentPayableSchema,
  registerPaymentSchema,
  transferSchema,
  generateFromOrderSchema,
  settleDocumentSchema,
  reversePaymentSchema,
} from "./schemas";

// ============================================================================
// CONTEXT HELPER (same pattern as estoque/actions.ts and vendas/order-actions.ts)
// ============================================================================

async function getCtx() {
  const supabase = requireAdminClient();
  const userId = await getUserIdFromHeader();
  const activeData = await getOrgFromHeader();
  if (!activeData) throw new Error("Nenhuma organização ativa");
  return { supabase, userId, orgId: activeData.org.id };
}

async function getAdminCtx() {
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  // orgId still needed for filtering; getOrgFromHeader reads from cookies/cache, not Supabase
  const activeData = await getOrgFromHeader();
  if (!activeData) return null;
  return { supabase, orgId: activeData.org.id };
}

function reval() {
  revalidatePath("/dashboard/financeiro", "layout");
}

// ============================================================================
// FINANCIAL ACCOUNTS
// ============================================================================

export async function getAccounts() {
  await requireActionPermission("accounts.view");
  const ctx = await getAdminCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;
  const { data } = await queryAll(
    supabase
      .from("financial_accounts")
      .select("*")
      .eq("organization_id", orgId)
      .order("name")
      .order("id"),
  );

  return data ?? [];
}

export async function getAccountBalance(accountId: string) {
  await requireActionPermission("accounts.view");
  const { orgId, userId } = await getCtx();
  const { data, error } = await tenantRpc("get_financial_account_balance", {
    p_org_id: orgId,
    p_user_id: userId,
    p_account_id: accountId,
  });
  if (error) throw error;
  return Number(requiredValue(data, "Saldo não retornado"));
}

export async function createAccount(input: unknown) {
  await requireActionPermission("accounts.manage");
  const parsed = createAccountSchema.parse(input);
  const { userId, orgId } = await getCtx();
  const { data, error } = await tenantRpc("create_financial_account_atomic", {
    p_org_id: orgId,
    p_user_id: userId,
    p_new_account_id: parsed.request_id ?? crypto.randomUUID(),
    p_name: parsed.name,
    p_account_type: parsed.account_type,
    p_institution_name: parsed.institution_name ?? null,
    p_description: parsed.description ?? null,
    p_opening_balance: parsed.opening_balance,
  });
  if (error) {
    if (error.code === "23505")
      return { success: false, error: "Já existe uma conta com esse nome." };
    throw error;
  }
  reval();
  return { success: true, id: requiredValue(data, "Conta não criada") };
}
export async function updateAccount(id: string, input: unknown) {
  await requireActionPermission("accounts.manage");
  const parsed = updateAccountSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx();

  const { error } = await supabase
    .from("financial_accounts")
    .update({
      name: parsed.name,
      account_type: parsed.account_type,
      institution_name: parsed.institution_name ?? null,
      description: parsed.description ?? null,
      is_active: parsed.is_active,
    })
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "account_updated",
    p_module: "accounts",
    p_resource_type: "financial_account",
    p_resource_id: id,
  });
  reval();
  return { success: true };
}

export async function archiveAccount(id: string) {
  await requireActionPermission("accounts.manage");
  const { userId, orgId } = await getCtx();
  const { error } = await tenantRpc("archive_financial_account", {
    p_org_id: orgId,
    p_user_id: userId,
    p_account_id: id,
  });
  if (error) throw error;
  reval();
  return { success: true };
}

// ============================================================================
// FINANCIAL CATEGORIES
// ============================================================================

export async function getCategories(type?: "income" | "expense") {
  await requireActionPermission("categories.view");
  const ctx = await getAdminCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;
  let query = supabase
    .from("financial_categories")
    .select("*")
    .eq("organization_id", orgId)
    .order("name");
  if (type) query = query.eq("category_type", type);
  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;
  return data ?? [];
}

export async function createCategory(input: unknown) {
  await requireActionPermission("categories.manage");
  const parsed = createCategorySchema.parse(input);
  const { supabase, userId, orgId } = await getCtx();

  const { data, error } = await supabase
    .from("financial_categories")
    .insert({
      organization_id: orgId,
      name: parsed.name,
      category_type: parsed.category_type,
      parent_id: parsed.parent_id ?? null,
    })
    .select("id")
    .single();
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "category_created",
    p_module: "categories",
    p_resource_type: "financial_category",
    p_resource_id: data.id,
  });
  reval();
  return { success: true };
}

export async function updateCategory(id: string, input: unknown) {
  await requireActionPermission("categories.manage");
  const parsed = updateCategorySchema.parse(input);
  const { supabase, userId, orgId } = await getCtx();

  const { error } = await supabase
    .from("financial_categories")
    .update({
      name: parsed.name,
      category_type: parsed.category_type,
      parent_id: parsed.parent_id ?? null,
      is_active: parsed.is_active,
    })
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "category_updated",
    p_module: "categories",
    p_resource_type: "financial_category",
    p_resource_id: id,
  });
  reval();
  return { success: true };
}

export async function archiveCategory(id: string) {
  await requireActionPermission("categories.manage");
  const { supabase, userId, orgId } = await getCtx();
  const { error } = await supabase
    .from("financial_categories")
    .update({ is_active: false })
    .eq("id", id)
    .eq("organization_id", orgId);
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "category_archived",
    p_module: "categories",
    p_resource_type: "financial_category",
    p_resource_id: id,
  });
  reval();
  return { success: true };
}

// ============================================================================
// RECEIVABLES
// ============================================================================

export async function getReceivables(filters?: {
  status?: string;
  customer_id?: string;
  category_id?: string;
  date_from?: string;
  date_to?: string;
  search?: string;
  page?: number;
  perPage?: number;
}) {
  await requireActionPermission("receivables.view");
  const ctx = await getAdminCtx();
  if (!ctx) return { receivables: [], total: 0 };
  const { supabase, orgId } = ctx;
  const page = filters?.page ?? 1;
  const perPage = filters?.perPage ?? 20;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = supabase
    .from("receivables")
    .select(`*, customer:customers(id, name, email), category:financial_categories(id, name)`, {
      count: "exact",
    })
    .eq("organization_id", orgId)
    .order("due_date", { ascending: false })
    .range(from, to);

  if (filters?.status && filters.status !== "all")
    query = query.filter("status", "eq", filters.status);
  if (filters?.customer_id) query = query.eq("customer_id", filters.customer_id);
  if (filters?.category_id) query = query.eq("category_id", filters.category_id);
  if (filters?.date_from) query = query.gte("due_date", filters.date_from);
  if (filters?.date_to) query = query.lte("due_date", filters.date_to);
  if (filters?.search) query = query.ilike("description", `%${filters.search}%`);

  const { data, error, count } = await query;
  if (error) throw error;
  return { receivables: data ?? [], total: count ?? 0 };
}

export async function getReceivableById(id: string) {
  await requireActionPermission("receivables.view");
  const ctx = await getAdminCtx();
  if (!ctx) return null;
  const { supabase, orgId } = ctx;
  const { data, error } = await supabase
    .from("receivables")
    .select(
      `*, customer:customers(id, name, email), category:financial_categories(id, name), order:orders(id, document_number), allocations:payment_allocations(*, payment:financial_payments(id, payment_method, paid_at, description))`,
    )
    .eq("id", id)
    .eq("organization_id", orgId)
    .single();
  if (error) {
    if (error.code === "PGRST116") return null;
    throw error;
  }
  return data;
}

export async function getReceivableCustomers(search = "") {
  await requireActionPermission("receivables.create");
  const { supabase, orgId } = await getCtx();
  let query = supabase
    .from("customers")
    .select("id,name")
    .eq("organization_id", orgId)
    .is("archived_at", null)
    .eq("status", "active")
    .order("name")
    .limit(50);
  if (search.trim()) query = query.ilike("name", `%${search.trim().slice(0, 100)}%`);
  const { data, error } = await query;
  if (error) throw error;
  return data ?? [];
}

export async function createReceivable(input: unknown) {
  await requireActionPermission("receivables.create");
  const parsed = createReceivableSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx();

  const { data, error } = await supabase
    .from("receivables")
    .insert({
      organization_id: orgId,
      customer_id: parsed.customer_id,
      order_id: parsed.order_id ?? null,
      description: parsed.description,
      original_amount: parsed.original_amount,
      issue_date: parsed.issue_date,
      due_date: parsed.due_date,
      category_id: parsed.category_id ?? null,
      created_by: userId,
    })
    .select("id")
    .single();
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "receivable_created",
    p_module: "receivables",
    p_resource_type: "receivable",
    p_resource_id: data.id,
  });
  reval();
  return { success: true, id: data.id };
}

export async function createInstallmentReceivables(input: unknown) {
  await requireActionPermission("receivables.create");
  const parsed = installmentReceivableSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx();

  const timeZone = await getOrganizationTimeZone();
  const groupId = crypto.randomUUID();
  const baseAmount = Math.trunc((parsed.total_amount / parsed.installments_count) * 100) / 100;
  const remainder =
    Math.round((parsed.total_amount - baseAmount * parsed.installments_count) * 100) / 100;

  const rows = [];
  for (let i = 1; i <= parsed.installments_count; i++) {
    const dueDate = addCalendarDays(parsed.first_due_date, (i - 1) * parsed.interval_days);
    const amount = i === parsed.installments_count ? baseAmount + remainder : baseAmount;

    rows.push({
      organization_id: orgId,
      customer_id: parsed.customer_id,
      order_id: parsed.order_id ?? null,
      description: `${parsed.description} (${i}/${parsed.installments_count})`,
      original_amount: amount,
      issue_date: businessDate(new Date(), timeZone),
      due_date: dueDate,
      category_id: parsed.category_id ?? null,
      installment_group_id: groupId,
      installment_number: i,
      status: "open" as const,
      created_by: userId,
    });
  }

  const { error } = await supabase.from("receivables").insert(rows);
  if (error) throw error;

  reval();
  return { success: true, group_id: groupId, count: rows.length };
}

export async function cancelReceivable(id: string) {
  return cancelFinancialDocument(id, "receivable");
}

// ============================================================================
// PAYABLES
// ============================================================================

export async function getPayables(filters?: {
  status?: string;
  category_id?: string;
  date_from?: string;
  date_to?: string;
  search?: string;
  page?: number;
  perPage?: number;
}) {
  await requireActionPermission("payables.view");
  const ctx = await getAdminCtx();
  if (!ctx) return { payables: [], total: 0 };
  const { supabase, orgId } = ctx;
  const page = filters?.page ?? 1;
  const perPage = filters?.perPage ?? 20;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = supabase
    .from("payables")
    .select(`*, category:financial_categories(id, name)`, { count: "exact" })
    .eq("organization_id", orgId)
    .order("due_date", { ascending: false })
    .range(from, to);

  if (filters?.status && filters.status !== "all")
    query = query.filter("status", "eq", filters.status);
  if (filters?.category_id) query = query.eq("category_id", filters.category_id);
  if (filters?.date_from) query = query.gte("due_date", filters.date_from);
  if (filters?.date_to) query = query.lte("due_date", filters.date_to);
  if (filters?.search)
    query = query.or(containsTextFilter(filters.search, ["counterparty_name", "description"]));

  const { data, error, count } = await query;
  if (error) throw error;
  return { payables: data ?? [], total: count ?? 0 };
}

export async function getPayableById(id: string) {
  await requireActionPermission("payables.view");
  const ctx = await getAdminCtx();
  if (!ctx) return null;
  const { supabase, orgId } = ctx;
  const { data, error } = await supabase
    .from("payables")
    .select(
      `*, category:financial_categories(id, name), allocations:payment_allocations(*, payment:financial_payments(id, payment_method, paid_at, description))`,
    )
    .eq("id", id)
    .eq("organization_id", orgId)
    .single();
  if (error) {
    if (error.code === "PGRST116") return null;
    throw error;
  }
  return data;
}

export async function createPayable(input: unknown) {
  await requireActionPermission("payables.create");
  const parsed = createPayableSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx();

  const { data, error } = await supabase
    .from("payables")
    .insert({
      organization_id: orgId,
      counterparty_name: parsed.counterparty_name,
      description: parsed.description,
      original_amount: parsed.original_amount,
      issue_date: parsed.issue_date,
      due_date: parsed.due_date,
      category_id: parsed.category_id ?? null,
      created_by: userId,
    })
    .select("id")
    .single();
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "payable_created",
    p_module: "payables",
    p_resource_type: "payable",
    p_resource_id: data.id,
  });
  reval();
  return { success: true, id: data.id };
}

export async function createInstallmentPayables(input: unknown) {
  await requireActionPermission("payables.create");
  const parsed = installmentPayableSchema.parse(input);
  const { supabase, userId, orgId } = await getCtx();

  const timeZone = await getOrganizationTimeZone();
  const groupId = crypto.randomUUID();
  const baseAmount = Math.trunc((parsed.total_amount / parsed.installments_count) * 100) / 100;
  const remainder =
    Math.round((parsed.total_amount - baseAmount * parsed.installments_count) * 100) / 100;

  const rows = [];
  for (let i = 1; i <= parsed.installments_count; i++) {
    const dueDate = addCalendarDays(parsed.first_due_date, (i - 1) * parsed.interval_days);
    const amount = i === parsed.installments_count ? baseAmount + remainder : baseAmount;

    rows.push({
      organization_id: orgId,
      counterparty_name: parsed.counterparty_name,
      description: `${parsed.description} (${i}/${parsed.installments_count})`,
      original_amount: amount,
      issue_date: businessDate(new Date(), timeZone),
      due_date: dueDate,
      category_id: parsed.category_id ?? null,
      installment_group_id: groupId,
      installment_number: i,
      status: "open" as const,
      created_by: userId,
    });
  }

  const { error } = await supabase.from("payables").insert(rows);
  if (error) throw error;

  reval();
  return { success: true, group_id: groupId, count: rows.length };
}

export async function cancelPayable(id: string) {
  return cancelFinancialDocument(id, "payable");
}

// ============================================================================
// PAYMENTS
// ============================================================================

export async function registerInboundPayment(input: unknown) {
  await requireActionPermission("payments.register_inbound");
  const parsed = registerPaymentSchema.parse(input);
  const { userId, orgId } = await getCtx();

  const { data, error } = await tenantRpc("register_payment", {
    p_org_id: orgId,
    p_account_id: parsed.account_id,
    p_direction: "inbound",
    p_method: parsed.payment_method,
    p_gross_amount: parsed.gross_amount,
    p_fee_amount: parsed.fee_amount ?? 0,
    p_paid_at: parsed.paid_at,
    p_description: parsed.description ?? null,
    p_user_id: userId,
    p_idempotency_key: parsed.idempotency_key ?? null,
  });
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "payment_registered_inbound",
    p_module: "payments",
    p_resource_type: "financial_payment",
    p_resource_id: data,
  });
  reval();
  return { success: true, payment_id: data };
}

export async function registerOutboundPayment(input: unknown) {
  await requireActionPermission("payments.register_outbound");
  const parsed = registerPaymentSchema.parse(input);
  const { userId, orgId } = await getCtx();

  const { data, error } = await tenantRpc("register_payment", {
    p_org_id: orgId,
    p_account_id: parsed.account_id,
    p_direction: "outbound",
    p_method: parsed.payment_method,
    p_gross_amount: parsed.gross_amount,
    p_fee_amount: parsed.fee_amount ?? 0,
    p_paid_at: parsed.paid_at,
    p_description: parsed.description ?? null,
    p_user_id: userId,
    p_idempotency_key: parsed.idempotency_key ?? null,
  });
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "payment_registered_outbound",
    p_module: "payments",
    p_resource_type: "financial_payment",
    p_resource_id: data,
  });
  reval();
  return { success: true, payment_id: data };
}

export async function allocateToReceivable(
  paymentId: string,
  receivableId: string,
  amount: number,
) {
  await requireActionPermission("receivables.edit");
  const { orgId } = await getCtx();

  const { data, error } = await tenantRpc("allocate_payment", {
    p_org_id: orgId,
    p_payment_id: paymentId,
    p_receivable_id: receivableId,
    p_payable_id: null,
    p_amount: amount,
  });
  if (error) throw error;

  reval();
  return { success: true, allocation_id: data };
}

export async function allocateToPayable(paymentId: string, payableId: string, amount: number) {
  await requireActionPermission("payables.edit");
  const { orgId } = await getCtx();

  const { data, error } = await tenantRpc("allocate_payment", {
    p_org_id: orgId,
    p_payment_id: paymentId,
    p_receivable_id: null,
    p_payable_id: payableId,
    p_amount: amount,
  });
  if (error) throw error;

  reval();
  return { success: true, allocation_id: data };
}

export async function reversePayment(paymentId: string, reason: string) {
  await requireActionPermission("payments.reverse");
  const validated=reversePaymentSchema.parse({payment_id:paymentId,reason:reason.trim()});
  const { userId, orgId } = await getCtx();

  const { data, error } = await tenantRpc("reverse_payment", {
    p_org_id: orgId,
    p_payment_id: validated.payment_id,
    p_reason: validated.reason,
    p_user_id: userId,
  });
  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "payment_reversed",
    p_module: "payments",
    p_resource_type: "financial_payment",
    p_resource_id: paymentId,
    p_metadata: { reason },
  });

  reval();
  return { success: true, reversal_id: data };
}

export async function getPaymentHistory(targetId:string,targetType:"receivable"|"payable") {
  await requireActionPermission("cashflow.view");
  const {orgId,userId}=await getCtx();
  const {data,error}=await tenantRpc("get_financial_document_history",{p_org_id:orgId,p_user_id:userId,p_document_id:targetId,p_kind:targetType});
  if(error) throw error;
  return data??[];
}

export async function getFinancialOperationAccounts(kind:"receivable"|"payable"|"transfer") {
  const permission={receivable:"payments.register_inbound",payable:"payments.register_outbound",transfer:"transfers.execute"}[kind];
  if(!permission) throw new Error("Operação inválida");
  await requireActionPermission(permission);
  const {supabase,orgId}=await getCtx();
  return (await queryAll(supabase.from("financial_accounts").select("id,name").eq("organization_id",orgId).eq("is_active",true).order("name").order("id"))).data;
}

// ============================================================================
// TRANSFERS
// ============================================================================

export async function transferBetweenAccounts(input: unknown) {
  await requireActionPermission("transfers.execute");
  const parsed = transferSchema.parse(input);
  const { userId, orgId } = await getCtx();

  const {request_id,...payload}=parsed;
  const { data, error } = await tenantRpc("execute_financial_operation", {
    p_org_id: orgId,
    p_user_id: userId,
    p_operation_id:request_id??crypto.randomUUID(),p_operation:"transfer",p_payload:payload,
  });
  if (error) throw error;

  reval();
  return { success: true, transfer_group_id: data };
}

export async function settleFinancialDocument(input:unknown) {
  const parsed=settleDocumentSchema.parse(input);
  await requireActionPermission(parsed.kind==="receivable"?"payments.register_inbound":"payments.register_outbound");
  await requireActionPermission(parsed.kind==="receivable"?"receivables.edit":"payables.edit");
  const {userId,orgId}=await getCtx();
  const {request_id,kind,...payload}=parsed;
  const {data,error}=await tenantRpc("execute_financial_operation",{p_org_id:orgId,p_user_id:userId,p_operation_id:request_id,
    p_operation:kind==="receivable"?"receive_document":"pay_document",p_payload:payload});
  if(error) throw error;
  reval();
  return {success:true,payment_id:data};
}

// ============================================================================
// GENERATE RECEIVABLES FROM ORDER
// ============================================================================

export async function generateReceivablesFromOrder(input: unknown) {
  await requireActionPermission("receivables.create");
  const parsed = generateFromOrderSchema.parse(input);
  const { userId, orgId } = await getCtx();

  const { data, error } = await tenantRpc("generate_receivables_from_order", {
    p_org_id: orgId,
    p_order_id: parsed.order_id,
    p_installments: parsed.installments,
    p_first_due_date: parsed.first_due_date,
    p_interval_days: parsed.interval_days,
    p_category_id: parsed.category_id ?? null,
    p_user_id: userId,
  });
  if (error) throw error;

  reval();
  revalidatePath("/dashboard/vendas/pedidos");
  return { success: true, receivable_ids: data };
}

// ============================================================================
// TRANSACTIONS & CASH FLOW
// ============================================================================

export async function getTransactions(filters?: {
  account_id?: string;
  category_id?: string;
  transaction_type?: string;
  date_from?: string;
  date_to?: string;
  page?: number;
  perPage?: number;
}) {
  await requireActionPermission("cashflow.view");
  const ctx = await getAdminCtx();
  if (!ctx) return { transactions: [], total: 0 };
  const { supabase, orgId } = ctx;
  const page = filters?.page ?? 1;
  const perPage = filters?.perPage ?? 50;
  const from = (page - 1) * perPage;
  const to = from + perPage - 1;

  let query = supabase
    .from("financial_transactions")
    .select(`*, account:financial_accounts(id, name), category:financial_categories(id, name)`, {
      count: "exact",
    })
    .eq("organization_id", orgId)
    .order("occurred_at", { ascending: false })
    .range(from, to);

  if (filters?.account_id) query = query.eq("financial_account_id", filters.account_id);
  if (filters?.category_id) query = query.eq("category_id", filters.category_id);
  if (filters?.transaction_type && filters.transaction_type !== "all")
    query = query.filter("transaction_type", "eq", filters.transaction_type);
  const zone = await getOrganizationTimeZone();
  if (filters?.date_from)
    query = query.gte("occurred_at", dateFilterStart(filters.date_from, zone));
  if (filters?.date_to) query = query.lt("occurred_at", dateFilterEnd(filters.date_to, zone));

  const { data, error, count } = await query;
  if (error) throw error;
  return { transactions: data ?? [], total: count ?? 0 };
}

export async function getCashFlow(params: {
  date_from: string;
  date_to: string;
  account_id?: string;
  mode?: "realized" | "projected";
}) {
  await requireActionPermission("cashflow.view");
  const ctx = await getAdminCtx();
  if (!ctx)
    return {
      entries: [],
      opening_balance: 0,
      closing_balance: 0,
      total_income: 0,
      total_expense: 0,
      net_flow: 0,
      projected_receivables: 0,
      projected_payables: 0,
      projected_balance: 0,
    };
  const { supabase, orgId } = ctx;

  const zone = await getOrganizationTimeZone();
  const periodStart = dateFilterStart(params.date_from, zone);
  const periodEnd = dateFilterEnd(params.date_to, zone);

  // Realized: sum of financial_transactions in period
  let txQuery = supabase
    .from("financial_transactions")
    .select(
      "amount, occurred_at, transaction_type, description, category:financial_categories(id, name)",
    )
    .eq("organization_id", orgId)
    .gte("occurred_at", periodStart)
    .lt("occurred_at", periodEnd)
    .order("occurred_at", { ascending: true });

  if (params.account_id) txQuery = txQuery.eq("financial_account_id", params.account_id);

  const { data: transactions } = await queryAll(txQuery.order("id"));

  // Opening balance: sum of all transactions before date_from
  let openQuery = supabase
    .from("financial_transactions")
    .select("amount")
    .eq("organization_id", orgId)
    .lt("occurred_at", periodStart);
  if (params.account_id) openQuery = openQuery.eq("financial_account_id", params.account_id);

  const { data: openData } = await queryAll(openQuery.order("id"));

  const openingBalance = (openData ?? []).reduce((sum, t) => sum + Number(t.amount), 0);

  let runningBalance = openingBalance;
  const entries = (transactions ?? []).map((t) => {
    runningBalance += Number(t.amount);
    return {
      date: t.occurred_at,
      type: t.transaction_type,
      amount: Number(t.amount),
      running_balance: runningBalance,
      category_name: (t.category as unknown as { name: string } | null)?.name ?? null,
      description: t.description,
    };
  });

  const totalIncome = entries.filter((e) => e.amount > 0).reduce((s, e) => s + e.amount, 0);
  const totalExpense = entries
    .filter((e) => e.amount < 0)
    .reduce((s, e) => s + Math.abs(e.amount), 0);

  // Projected: add open receivables/payables with due_date in period
  let projectedReceivables = 0;
  let projectedPayables = 0;

  if (params.mode === "projected") {
    const { data: recvs } = await queryAll(
      supabase
        .from("receivables")
        .select("original_amount, amount_received")
        .eq("organization_id", orgId)
        .in("status", ["open", "partially_received"])
        .gte("due_date", businessDate(new Date(periodStart), zone))
        .lte("due_date", businessDate(new Date(new Date(periodEnd).getTime() - 1), zone))
        .order("id"),
    );
    projectedReceivables = (recvs ?? []).reduce(
      (s, r) => s + Number(r.original_amount) - Number(r.amount_received),
      0,
    );

    const { data: pays } = await queryAll(
      supabase
        .from("payables")
        .select("original_amount, amount_paid")
        .eq("organization_id", orgId)
        .in("status", ["open", "partially_paid"])
        .gte("due_date", businessDate(new Date(periodStart), zone))
        .lte("due_date", businessDate(new Date(new Date(periodEnd).getTime() - 1), zone))
        .order("id"),
    );
    projectedPayables = (pays ?? []).reduce(
      (s, p) => s + Number(p.original_amount) - Number(p.amount_paid),
      0,
    );
  }

  return {
    entries,
    opening_balance: openingBalance,
    closing_balance: runningBalance,
    total_income: totalIncome,
    total_expense: totalExpense,
    net_flow: totalIncome - totalExpense,
    projected_receivables: projectedReceivables,
    projected_payables: projectedPayables,
    projected_balance: runningBalance + projectedReceivables - projectedPayables,
  };
}

// ============================================================================
// FINANCIAL DASHBOARD
// ============================================================================

export async function getFinancialDashboard() {
  await requireActionPermission("cashflow.view");
  const { orgId, userId } = await getCtx();
  const { data, error } = await tenantRpc("get_financial_dashboard_summary", {
    p_org_id: orgId,
    p_user_id: userId,
  });
  if (error) throw error;
  if (!data) throw new Error("Não foi possível consultar o resumo financeiro");
  return data as unknown as {
    total_balance: number;
    income_this_month: number;
    expense_this_month: number;
    net_flow_this_month: number;
    receivables_open: number;
    receivables_overdue: number;
    payables_open: number;
    payables_overdue: number;
    receivables_amount_open: number;
    payables_amount_open: number;
    projected_balance: number;
  };
}

// ============================================================================
// MONTHLY CLOSING — Fechamento mensal automatizado
// ============================================================================

export async function generateMonthlyClosing(params: {
  year: number;
  month: number;
}): Promise<{ success: true; closing_id: string }> {
  await requireActionPermission("payments.register_inbound");
  const { orgId } = await getCtx();

  const { data, error } = await tenantRpc("generate_monthly_closing", {
    p_org_id: orgId,
    p_year: params.year,
    p_month: params.month,
  });

  if (error) throw error;

  reval();
  return { success: true, closing_id: data };
}

export async function getMonthlyClosings(params?: { year?: number }): Promise<
  {
    id: string;
    period_year: number;
    period_month: number;
    period_label: string;
    total_income: number;
    total_expense: number;
    net_flow: number;
    commissions_total: number;
    orders_count: number;
    appointments_count: number;
    closing_balance: number;
    status: string;
    closed_at: string | null;
    net_margin_pct: number;
    avg_ticket: number;
  }[]
> {
  await requireActionPermission("cashflow.view");
  const ctx = await getAdminCtx();
  if (!ctx) return [];
  const { supabase, orgId } = ctx;

  let query = supabase
    .from("v_financial_dre")
    .select("*")
    .eq("organization_id", orgId)
    .order("period_year", { ascending: false })
    .order("period_month", { ascending: false })
    .limit(24);

  if (params?.year) {
    query = query.eq("period_year", params.year);
  }

  const { data, error } = await query;
  if (error) {
    // View pode não existir se migration pendente
    if (error.code === "42P01") return [];
    throw error;
  }

  return (data ?? []).map((row) => ({
    ...row,
    id: requiredValue(row.id, "closing.id"),
    period_year: requiredValue(row.period_year, "closing.year"),
    period_month: requiredValue(row.period_month, "closing.month"),
    period_label: requiredValue(row.period_label, "closing.label"),
    status: requiredValue(row.status, "closing.status"),
    orders_count: Number(row.orders_count ?? 0),
    appointments_count: Number(row.appointments_count ?? 0),
    total_income: Number(row.total_income ?? 0),
    total_expense: Number(row.total_expense ?? 0),
    net_flow: Number(row.net_flow ?? 0),
    commissions_total: Number(row.commissions_total ?? 0),
    closing_balance: Number(row.closing_balance ?? 0),
    net_margin_pct: Number(row.net_margin_pct ?? 0),
    avg_ticket: Number(row.avg_ticket ?? 0),
  }));
}

export async function closeMonthlyPeriod(params: {
  closing_id: string;
  notes?: string | null;
}): Promise<{ success: true }> {
  await requireActionPermission("payments.register_inbound");
  const { supabase, userId, orgId } = await getCtx();

  const { error } = await supabase
    .from("financial_monthly_closings")
    .update({
      status: "closed",
      closed_by: userId,
      closed_at: new Date().toISOString(),
      notes: params.notes ?? null,
    })
    .eq("id", params.closing_id)
    .eq("organization_id", orgId);

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "monthly_closing_closed",
    p_module: "financial",
    p_resource_type: "financial_monthly_closing",
    p_resource_id: params.closing_id,
  });

  reval();
  return { success: true };
}

export async function reopenMonthlyPeriod(closingId: string): Promise<{ success: true }> {
  await requireActionPermission("payments.register_inbound");
  const { supabase, userId, orgId } = await getCtx();

  const { error } = await supabase
    .from("financial_monthly_closings")
    .update({
      status: "reopened",
      closed_by: null,
      closed_at: null,
    })
    .eq("id", closingId)
    .eq("organization_id", orgId);

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: orgId,
    p_actor: userId,
    p_action: "monthly_closing_reopened",
    p_module: "financial",
    p_resource_type: "financial_monthly_closing",
    p_resource_id: closingId,
  });

  reval();
  return { success: true };
}

// ============================================================================
// ORDER → RECEIVABLE — Geração manual de recebível a partir de comanda
// ============================================================================

export async function generateReceivableFromOrder(
  orderId: string,
): Promise<{ success: true; receivable_id: string | null }> {
  await requireActionPermission("receivables.create");
  const { supabase, orgId } = await getCtx();

  // Verificar se a comanda existe e está completada
  const { data: order } = await supabase
    .from("orders")
    .select("id, status, total, receivable_generated")
    .eq("id", orderId)
    .eq("organization_id", orgId)
    .single();

  if (!order) throw new Error("Comanda não encontrada");
  if (order.status !== "completed")
    throw new Error("Apenas comandas finalizadas podem gerar recebíveis");
  if (order.receivable_generated) throw new Error("Recebível já foi gerado para esta comanda");

  const { data, error } = await tenantRpc("generate_receivable_from_completed_order", {
    p_order_id: orderId,
  });

  if (error) {
    throw new Error(error.message);
  }

  reval();
  return { success: true, receivable_id: data };
}

async function cancelFinancialDocument(id: string, kind: "receivable" | "payable") {
  await requireActionPermission(kind === "receivable" ? "receivables.edit" : "payables.edit");
  const { orgId, userId } = await getCtx();
  const { error } = await tenantRpc("cancel_financial_document", {
    p_org_id: orgId,
    p_user_id: userId,
    p_document_id: id,
    p_kind: kind,
  });
  if (error) throw error;
  reval();
  return { success: true };
}
