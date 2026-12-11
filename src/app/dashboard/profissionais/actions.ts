"use server";
import { queryAll } from "@/lib/query-all";
import type { TableUpdate } from "@/types/database";

import { tenantRpc } from "@/lib/tenant-rpc";

import { requirePermission as requireActionPermission } from "@/lib/permissions";

import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getOrgFromHeader } from "@/lib/organizations";
import { getUserIdFromHeader } from "@/lib/auth-user";
import { updateBarberProfileSchema } from "./schemas";
import type { BarberProfileWithUser, UpdateBarberProfileInput } from "@/types/barber";

async function getOrg() {
  const result = await getOrgFromHeader();
  if (!result) return null;
  return result.org;
}

// -----------------------------------------------------------------------------
// GET — Listar profissionais
// -----------------------------------------------------------------------------
export async function getBarbers(): Promise<BarberProfileWithUser[]> {
  await requireActionPermission("professionals.view");
  const supabase = createAdminClient();
  if (!supabase) return [];
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("employee_profiles")
      .select(
        `
 *,
 membership:memberships!inner(
 user_id,
 role,
 profiles:user_id(
 full_name,
 email,
 avatar_url
 )
 )
 `,
      )
      .eq("organization_id", org.id)
      .eq("membership.status", "active")
      .order("created_at", { ascending: true })
      .order("id"),
  );

  return (data ?? []).map((row) => ({
    ...row,
    commission_rate: Number(row.commission_rate ?? 0),
    commission_type: row.commission_type ?? "none",
    is_available_for_booking: row.is_available_for_booking ?? false,
    total_appointments: Number(row.total_appointments ?? 0),
    total_revenue: Number(row.total_revenue ?? 0),
    full_name: row.membership?.profiles?.full_name ?? "Sem nome",
    email: row.professional_email ?? row.membership?.profiles?.email ?? "",
    avatar_url: row.membership?.profiles?.avatar_url ?? null,
    role: row.membership?.role ?? "EMPLOYEE",
  }));
}

// -----------------------------------------------------------------------------
// GET — Profissional por ID
// -----------------------------------------------------------------------------
export async function getBarberById(id: string): Promise<BarberProfileWithUser | null> {
  await requireActionPermission("professionals.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("employee_profiles")
    .select(
      `
 *,
 membership:memberships!inner(
 user_id,
 role,
 profiles:user_id(
 full_name,
 email,
 avatar_url
 )
 )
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
    commission_rate: Number(data.commission_rate ?? 0),
    commission_type: data.commission_type ?? "none",
    is_available_for_booking: data.is_available_for_booking ?? false,
    total_appointments: Number(data.total_appointments ?? 0),
    total_revenue: Number(data.total_revenue ?? 0),
    full_name: data.membership?.profiles?.full_name ?? "Sem nome",
    email: data.professional_email ?? data.membership?.profiles?.email ?? "",
    avatar_url: data.membership?.profiles?.avatar_url ?? null,
    role: data.membership?.role ?? "EMPLOYEE",
  };
}

// -----------------------------------------------------------------------------
// UPDATE — Atualizar perfil do profissional
// -----------------------------------------------------------------------------
export async function updateBarberProfile(
  id: string,
  input: UpdateBarberProfileInput,
): Promise<BarberProfileWithUser> {
  await requireActionPermission("professionals.manage");
  const parsed = updateBarberProfileSchema.parse(input);
  const supabase = requireAdminClient();
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");
  const userId = await getUserIdFromHeader();

  const existing = await getBarberById(id);
  if (!existing) {
    throw new Error("Profissional não encontrado");
  }

  const updateData: TableUpdate<"employee_profiles"> = {};
  if (parsed.specialties !== undefined) updateData.specialties = parsed.specialties;
  if (parsed.commission_type !== undefined) updateData.commission_type = parsed.commission_type;
  if (parsed.commission_rate !== undefined) updateData.commission_rate = parsed.commission_rate;
  if (parsed.bio !== undefined) updateData.bio = parsed.bio;
  if (parsed.instagram !== undefined) updateData.instagram = parsed.instagram;
  if (parsed.is_available_for_booking !== undefined)
    updateData.is_available_for_booking = parsed.is_available_for_booking;
  if (parsed.job_title !== undefined) updateData.job_title = parsed.job_title;
  if (parsed.professional_phone !== undefined)
    updateData.professional_phone = parsed.professional_phone;

  const { error: updateError } = await supabase
    .from("employee_profiles")
    .update(updateData)
    .eq("id", id)
    .eq("organization_id", org.id);

  if (updateError) throw updateError;

  const adminSupabase = requireAdminClient();
  const { data, error: fetchError } = await adminSupabase
    .from("employee_profiles")
    .select(
      `
 *,
 membership:memberships!inner(
 user_id,
 role,
 profiles:user_id(
 full_name,
 email,
 avatar_url
 )
 )
 `,
    )
    .eq("id", id)
    .eq("organization_id", org.id)
    .single();

  if (fetchError) throw fetchError;

  await tenantRpc("log_audit", {
    p_org_id: org.id,
    p_actor: userId,
    p_action: "barber_profile_updated",
    p_module: "barber_services",
    p_resource_type: "employee_profile",
    p_resource_id: data.id,
    p_metadata: { changes: Object.keys(updateData) },
  });

  return {
    ...data,
    commission_rate: Number(data.commission_rate ?? 0),
    commission_type: data.commission_type ?? "none",
    is_available_for_booking: data.is_available_for_booking ?? false,
    total_appointments: Number(data.total_appointments ?? 0),
    total_revenue: Number(data.total_revenue ?? 0),
    full_name: data.membership?.profiles?.full_name ?? "Sem nome",
    email: data.membership?.profiles?.email ?? "",
    avatar_url: data.membership?.profiles?.avatar_url ?? null,
    role: data.membership?.role ?? "EMPLOYEE",
  };
}

// -----------------------------------------------------------------------------
// GET — Desempenho individual do profissional (via view v_barber_performance)
// -----------------------------------------------------------------------------
export async function getBarberPerformance(membershipId: string): Promise<{
  monthly_appointments: number;
  monthly_revenue: number;
  monthly_commission: number;
  total_appointments: number;
  total_revenue: number;
  avg_rating: number | null;
  last_appointment_at: string | null;
} | null> {
  await requireActionPermission("professionals.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data, error } = await supabase
    .from("v_barber_performance")
    .select(
      "monthly_appointments, monthly_revenue, monthly_commission, total_appointments, total_revenue, avg_rating, last_appointment_at",
    )
    .eq("organization_id", org.id)
    .eq("membership_id", membershipId)
    .maybeSingle();

  if (error) throw error;
  return data
    ? {
        ...data,
        monthly_appointments: data.monthly_appointments ?? 0,
        monthly_revenue: data.monthly_revenue ?? 0,
        monthly_commission: data.monthly_commission ?? 0,
        total_appointments: data.total_appointments ?? 0,
        total_revenue: data.total_revenue ?? 0,
      }
    : null;
}

// -----------------------------------------------------------------------------
// STATS — Estatísticas dos profissionais
// -----------------------------------------------------------------------------
export async function getBarberStats(): Promise<{
  total: number;
  active: number;
  avg_commission: number;
}> {
  await requireActionPermission("professionals.view");
  const supabase = createAdminClient();
  if (!supabase) throw new Error("Configuração indisponível");
  const org = await getOrg();
  if (!org) throw new Error("Organização ou configuração indisponível");

  const { data } = await queryAll(
    supabase
      .from("employee_profiles")
      .select("is_available_for_booking, commission_rate")
      .eq("organization_id", org.id)
      .order("id"),
  );

  const profiles = data ?? [];
  const active = profiles.filter((p) => p.is_available_for_booking);

  return {
    total: profiles.length,
    active: active.length,
    avg_commission:
      active.length > 0
        ? active.reduce((sum: number, p) => sum + Number(p.commission_rate ?? 0), 0) / active.length
        : 0,
  };
}
