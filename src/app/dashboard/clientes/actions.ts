"use server";
import { queryAll } from "@/lib/query-all";
import { checkPermission, requireOrganizationPermission } from "@/lib/permissions";
import { getOrganizationTimeZone } from "@/lib/organizations";
import { monthBounds } from "@/lib/business-date";
import { summarizeCustomerServices, type ServiceAppointment, type ServiceComanda } from "@/lib/customer-service-history";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import type { Customer, CustomerType, CustomerStatus } from "@/types/crm";
import {
  createCustomerSchema,
  updateCustomerSchema,
  type CreateCustomerInput,
  type UpdateCustomerInput,
} from "./schemas";

// Schemas and types are exported from ./schemas.ts
// Re-exporting non-function values from a "use server" file is not allowed.

// --- Server Actions ---

export type CustomerListRow = Customer & { haircuts?: { total: number; thisMonth: number } };

export async function getCustomers(params: {
  search?: string;
  type?: string;
  category?: string;
  status?: string;
  page?: number;
  pageSize?: number;
  includeHaircuts?: boolean;
}) {
  const org = await requireOrganizationPermission("customers.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");

  const { search, type, category, status, page = 1 } = params;
  const pageSize = params.includeHaircuts ? Math.min(100, params.pageSize ?? 20) : params.pageSize ?? 20;
  const offset = (page - 1) * pageSize;

  const term = search?.trim();
  let query = (term
    ? supabase.rpc("search_customer_records", {
        p_org_id: org.id,
        p_user_id: org.membership.user_id,
        p_search: term,
      }, { count: "exact" })
    : supabase.from("customers").select("*", { count: "exact" })
        .eq("organization_id", org.id).is("archived_at", null))
    .order("name", { ascending: true })
    .order("id");

  if (type) {
    query = query.eq("customer_type", type as CustomerType);
  }

  if (category) {
    query = query.eq("category", category);
  }

  if (status) {
    query = query.eq("status", status as CustomerStatus);
  }

  query = query.range(offset, offset + pageSize - 1);

  const { data, count, error } = await query;

  if (error) {
    return { customers: [] as CustomerListRow[], total: 0, page, pageSize, error: error.message };
  }

  const customers = (data ?? []) as CustomerListRow[];
  if (params.includeHaircuts && customers.length) {
    const histories = await loadCustomerServiceHistories(org.id, customers.map(({ id }) => id), true)
      .catch(() => null);
    if (histories) {
      for (const customer of customers) {
        const history = histories.get(customer.id);
        if (history) {
          customer.haircuts = { total: history.haircuts, thisMonth: history.haircutsThisMonth };
        }
      }
    }
  }

  return {
    customers,
    total: count ?? 0,
    page,
    pageSize,
  };
}

export async function getCustomerById(id: string) {
  const org = await requireOrganizationPermission("customers.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");

  const { data, error } = await supabase
    .from("customers")
    .select("*")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  return data as Customer;
}

export async function searchCustomerOptions(input: string) {
  const org = await requireOrganizationPermission("customers.view");
  const term = input.trim().slice(0, 80);
  if (term.length < 2) return [];
  const { data, error } = await requireAdminClient()
    .rpc("search_customer_records", { p_org_id: org.id, p_user_id: org.membership.user_id, p_search: term })
    .select("id,name,phone")
    .order("name")
    .order("id")
    .limit(8);
  if (error) throw error;
  return data ?? [];
}

export async function getCustomerServiceHistory(id: string) {
  const org = await requireOrganizationPermission("customers.view");
  const histories = await loadCustomerServiceHistories(org.id, [id]);
  return histories?.get(id) ?? null;
}

async function loadCustomerServiceHistories(orgId: string, customerIds: string[], requireBoth = false) {
  const [canViewAppointments, canViewOrders] = await Promise.all([
    checkPermission("appointments.view"),
    checkPermission("orders.view"),
  ]);
  if (!canViewAppointments && !canViewOrders) return null;
  const partial = !canViewAppointments || !canViewOrders;
  if (requireBoth && partial) return null;

  const db = requireAdminClient();
  const [appointments, orders, timeZone] = await Promise.all([
    canViewAppointments ? queryAll(db.from("calendar_events")
      .select("id,customer_id,start_at,linked_order_id,service:barber_service_id(name)")
      .eq("organization_id", orgId).eq("service.organization_id", orgId)
      .in("customer_id", customerIds).eq("status", "completed").order("id"))
      .then(({ data }) => data) : [],
    canViewOrders ? queryAll(db.from("orders")
      .select("id,customer_id,appointment_id,linked_appointment_id,completed_at,issued_at,items:order_items!inner(description,quantity,product_id)")
      .eq("organization_id", orgId).eq("items.organization_id", orgId)
      .in("customer_id", customerIds).eq("status", "completed")
      .like("document_number", "COM-%").is("items.product_id", null).order("id"))
      .then(({ data }) => data) : [],
    getOrganizationTimeZone(),
  ]);
  const grouped = new Map<string, { appointments: ServiceAppointment[]; orders: ServiceComanda[] }>(
    customerIds.map((id) => [id, { appointments: [], orders: [] }]),
  );
  for (const { customer_id, service, ...appointment } of appointments) {
    if (customer_id) grouped.get(customer_id)?.appointments.push({ ...appointment, serviceName: service?.name ?? null });
  }
  for (const { customer_id, ...order } of orders) {
    if (customer_id) grouped.get(customer_id)?.orders.push(order);
  }
  const month = monthBounds(new Date(), timeZone);
  return new Map([...grouped].map(([id, records]) => [id, {
    ...summarizeCustomerServices(records.appointments, records.orders, month), timeZone, partial,
  }]));
}

export async function createCustomer(data: CreateCustomerInput) {
  const org = await requireOrganizationPermission("customers.create");
  const validated = createCustomerSchema.safeParse(data);

  if (!validated.success) {
    return { error: validated.error.issues[0].message };
  }

  const supabase = requireAdminClient();

  const { data: inserted, error } = await supabase
    .from("customers")
    .insert({
      ...validated.data,
      organization_id: org.id,
    })
    .select()
    .single();

  if (error) {
    return { error: error.message };
  }

  return { customer: inserted as Customer };
}

export async function updateCustomer(id: string, data: UpdateCustomerInput) {
  const org = await requireOrganizationPermission("customers.edit");
  const validated = updateCustomerSchema.safeParse(data);

  if (!validated.success) {
    return { error: validated.error.issues[0].message };
  }

  const supabase = requireAdminClient();

  // Verify customer belongs to user's org
  const { data: existing } = await supabase
    .from("customers")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();

  if (!existing) {
    return { error: "Cliente não encontrado." };
  }

  const { data: updated, error } = await supabase
    .from("customers")
    .update(validated.data)
    .eq("id", id)
    .eq("organization_id", org.id)
    .select()
    .single();

  if (error) {
    return { error: error.message };
  }

  return { customer: updated as Customer };
}

export async function archiveCustomer(id: string) {
  const org = await requireOrganizationPermission("customers.delete");
  const supabase = requireAdminClient();

  // Verify customer belongs to user's org
  const { data: existing } = await supabase
    .from("customers")
    .select("id")
    .eq("id", id)
    .eq("organization_id", org.id)
    .maybeSingle();

  if (!existing) {
    return { error: "Cliente não encontrado." };
  }

  const { error } = await supabase
    .from("customers")
    .update({ archived_at: new Date().toISOString(), status: "inactive" })
    .eq("id", id)
    .eq("organization_id", org.id);

  if (error) {
    return { error: error.message };
  }

  return { success: true as const };
}

export async function getCustomerStats(orgId?: string) {
  const org = await requireOrganizationPermission("customers.view");

  if (orgId && orgId !== org.id) throw new Error("Organização inválida");
  const supabase = createAdminClient();
  if (!supabase) return { active: 0, inactive: 0, total: 0 };

  const { data } = await queryAll(
    supabase
      .from("customers")
      .select("status")
      .eq("organization_id", org.id)
      .is("archived_at", null)
      .order("id"),
  );

  const active = data?.filter((c) => c.status === "active").length ?? 0;
  const inactive = data?.filter((c) => c.status === "inactive").length ?? 0;

  return { active, inactive, total: active + inactive };
}
