"use server";
import { queryAll } from "@/lib/query-all";
import type { TableUpdate } from "@/types/database";

import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { createBarberServiceSchema, updateBarberServiceSchema } from "./schemas";
import type {
  BarberServiceWithCategory,
  CreateBarberServiceInput,
  UpdateBarberServiceInput,
} from "@/types/barber";

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// -----------------------------------------------------------------------------
// GET — Listar serviços
// -----------------------------------------------------------------------------
export async function getBarberServices(options?: {
  includeInactive?: boolean;
  categoryId?: string;
}): Promise<BarberServiceWithCategory[]> {
  await requireActionPermission("services.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  let query = supabase
    .from("barber_services")
    .select(
      `
      *,
      category:product_categories(name)
    `,
    )
    .eq("organization_id", org.id)
    .order("display_order", { ascending: true })
    .order("name", { ascending: true });

  if (!options?.includeInactive) {
    query = query.eq("is_active", true);
  }

  if (options?.categoryId) {
    query = query.eq("category_id", options.categoryId);
  }

  const { data, error } = await queryAll(query.order("id"));
  if (error) throw error;

  return (data ?? []).map((row) => ({
    ...row,
    price: Number(row.price),
    commission_value: Number(row.commission_value),
    buffer_minutes: Number(row.buffer_minutes ?? 0),
    display_order: Number(row.display_order ?? 0),
    commission_type: row.commission_type ?? "none",
    category_name: row.category?.name ?? null,
  }));
}

// -----------------------------------------------------------------------------
// GET — Serviço por ID
// -----------------------------------------------------------------------------
export async function getBarberServiceById(id: string): Promise<BarberServiceWithCategory | null> {
  await requireActionPermission("services.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("barber_services")
    .select(
      `
      *,
      category:product_categories(name)
    `,
    )
    .eq("id", id)
    .eq("organization_id", org.id)
    .single();

  if (error) {
    if (error.code === "PGRST116") return null;
    throw error;
  }

  return {
    ...data,
    price: Number(data.price),
    commission_value: Number(data.commission_value),
    buffer_minutes: Number(data.buffer_minutes ?? 0),
    display_order: Number(data.display_order ?? 0),
    commission_type: data.commission_type ?? "none",
    category_name: data.category?.name ?? null,
  };
}

// -----------------------------------------------------------------------------
// CREATE — Criar serviço
// -----------------------------------------------------------------------------
export async function createBarberService(
  input: CreateBarberServiceInput,
): Promise<BarberServiceWithCategory> {
  await requireActionPermission("services.manage");
  const parsed = createBarberServiceSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { data, error } = await supabase
    .from("barber_services")
    .insert({
      organization_id: org.id,
      name: parsed.name,
      description: parsed.description ?? null,
      category_id: parsed.category_id ?? null,
      duration_minutes: parsed.duration_minutes,
      buffer_minutes: parsed.buffer_minutes,
      price: parsed.price,
      commission_type: parsed.commission_type,
      commission_value: parsed.commission_value,
      is_active: parsed.is_active,
      display_order: parsed.display_order,
    })
    .select(
      `
      *,
      category:product_categories(name)
    `,
    )
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "barber_service_created",
    p_module: "barber_services",
    p_resource_type: "barber_service",
    p_resource_id: data.id,
    p_metadata: { name: data.name, price: data.price },
  });

  return {
    ...data,
    price: Number(data.price),
    commission_value: Number(data.commission_value),
    buffer_minutes: Number(data.buffer_minutes ?? 0),
    display_order: Number(data.display_order ?? 0),
    commission_type: data.commission_type ?? "none",
    category_name: data.category?.name ?? null,
  };
}

// -----------------------------------------------------------------------------
// UPDATE — Atualizar serviço
// -----------------------------------------------------------------------------
export async function updateBarberService(
  id: string,
  input: UpdateBarberServiceInput,
): Promise<BarberServiceWithCategory> {
  await requireActionPermission("services.manage");
  const parsed = updateBarberServiceSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const existing = await getBarberServiceById(id);
  if (!existing) {
    throw new Error("Serviço não encontrado");
  }

  const updateData: TableUpdate<"barber_services"> = {};
  if (parsed.name !== undefined) updateData.name = parsed.name;
  if (parsed.description !== undefined) updateData.description = parsed.description;
  if (parsed.category_id !== undefined) updateData.category_id = parsed.category_id;
  if (parsed.duration_minutes !== undefined) updateData.duration_minutes = parsed.duration_minutes;
  if (parsed.buffer_minutes !== undefined) updateData.buffer_minutes = parsed.buffer_minutes;
  if (parsed.price !== undefined) updateData.price = parsed.price;
  if (parsed.commission_type !== undefined) updateData.commission_type = parsed.commission_type;
  if (parsed.commission_value !== undefined) updateData.commission_value = parsed.commission_value;
  if (parsed.is_active !== undefined) updateData.is_active = parsed.is_active;
  if (parsed.display_order !== undefined) updateData.display_order = parsed.display_order;

  const { data, error } = await supabase
    .from("barber_services")
    .update(updateData)
    .eq("id", id)
    .eq("organization_id", org.id)
    .select(
      `
      *,
      category:product_categories(name)
    `,
    )
    .single();

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "barber_service_updated",
    p_module: "barber_services",
    p_resource_type: "barber_service",
    p_resource_id: data.id,
    p_metadata: { changes: Object.keys(updateData) },
  });

  return {
    ...data,
    price: Number(data.price),
    commission_value: Number(data.commission_value),
    buffer_minutes: Number(data.buffer_minutes ?? 0),
    display_order: Number(data.display_order ?? 0),
    commission_type: data.commission_type ?? "none",
    category_name: data.category?.name ?? null,
  };
}

// -----------------------------------------------------------------------------
// DELETE — Desativar serviço (soft delete)
// -----------------------------------------------------------------------------
export async function deactivateBarberService(id: string): Promise<void> {
  await requireActionPermission("services.manage");
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const { error } = await supabase
    .from("barber_services")
    .update({ is_active: false })
    .eq("id", id)
    .eq("organization_id", org.id);

  if (error) throw error;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "barber_service_deactivated",
    p_module: "barber_services",
    p_resource_type: "barber_service",
    p_resource_id: id,
  });
}

// -----------------------------------------------------------------------------
// STATS — Estatísticas de serviços
// -----------------------------------------------------------------------------
export async function getBarberServiceStats(): Promise<{
  total: number;
  active: number;
  inactive: number;
  avg_price: number;
  avg_duration: number;
}> {
  await requireActionPermission("services.view");
  const supabase = createAdminClient();
  if (!supabase) return { total: 0, active: 0, inactive: 0, avg_price: 0, avg_duration: 0 };
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("barber_services")
      .select("is_active, price, duration_minutes")
      .eq("organization_id", org.id)
      .order("id"),
  );

  const services = data ?? [];
  const active = services.filter((s) => s.is_active);

  return {
    total: services.length,
    active: active.length,
    inactive: services.length - active.length,
    avg_price:
      active.length > 0
        ? active.reduce((sum: number, s) => sum + Number(s.price), 0) / active.length
        : 0,
    avg_duration:
      active.length > 0
        ? Math.round(active.reduce((sum: number, s) => sum + s.duration_minutes, 0) / active.length)
        : 0,
  };
}

// -----------------------------------------------------------------------------
// CATEGORIES — Listar categorias de serviço
// -----------------------------------------------------------------------------
export async function getServiceCategories(): Promise<
  Array<{ id: string; name: string; description: string | null }>
> {
  await requireActionPermission("services.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("product_categories")
      .select("id, name, description")
      .eq("organization_id", org.id)
      .eq("is_active", true)
      .order("name", { ascending: true })
      .order("id"),
  );

  return data ?? [];
}
