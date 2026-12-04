"use server";
import { queryAll } from "@/lib/query-all";
import { requireOrganizationPermission } from "@/lib/permissions";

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

export async function getCustomers(params: {
  search?: string;
  type?: string;
  category?: string;
  status?: string;
  page?: number;
  pageSize?: number;
}) {
  const org = await requireOrganizationPermission("customers.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");

  const { search, type, category, status, page = 1, pageSize = 20 } = params;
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
    return { customers: [] as Customer[], total: 0, page, pageSize, error: error.message };
  }

  return {
    customers: (data as Customer[]) ?? [],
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
