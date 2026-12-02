import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedUser } from "@/lib/auth-user";
import type { Organization, Membership } from "@/types/database";

export interface UserOrganization extends Organization {
  membership: Membership;
}

export const getUserOrganizations = cache(async (): Promise<UserOrganization[]> => {
  const user = await getAuthenticatedUser();
  if (!user) return [];
  const db = createAdminClient() ?? (await createClient());
  const { data, error } = await db
    .from("memberships")
    .select(
      "id, organization_id, user_id, role, status, created_at, organizations(id, name, slug, created_by, created_at, updated_at)",
    )
    .eq("user_id", user.id)
    .eq("status", "active")
    .order("created_at")
    .order("id");
  if (error) throw new Error("Não foi possível verificar as organizações");
  return (data ?? []).flatMap((row) => {
    const organization = (
      Array.isArray(row.organizations) ? row.organizations[0] : row.organizations
    ) as Organization | null;
    if (!organization) return [];
    const membership = {
      id: row.id,
      organization_id: row.organization_id,
      user_id: row.user_id,
      role: row.role,
      status: row.status,
      created_at: row.created_at,
    };
    return [{ ...organization, membership: membership as Membership }];
  });
});

export const getActiveOrganization = cache(async () => {
  const allOrgs = await getUserOrganizations();
  if (!allOrgs.length) return null;
  const selected = (await cookies()).get("barber_active_org")?.value;
  const org = allOrgs.find((item) => item.id === selected) ?? allOrgs[0];
  return { org, allOrgs };
});

/** Compatibility name. Only authenticated database records establish context. */
export const getOrgFromHeader = getActiveOrganization;

export const getOrganizationTimeZone = cache(async () => {
  const context = await getActiveOrganization();
  if (!context) throw new Error("Organização não encontrada");
  const db = createAdminClient() ?? (await createClient());
  const { data, error } = await db
    .from("barbershop_settings")
    .select("default_timezone")
    .eq("organization_id", context.org.id)
    .maybeSingle();
  if (error) throw error;
  const zone = data?.default_timezone ?? "America/Sao_Paulo";
  new Intl.DateTimeFormat("pt-BR", { timeZone: zone }).format();
  return zone;
});

export async function getOrganizationMemberCount(organizationId: string): Promise<number> {
  const context = await getActiveOrganization();
  if (!context || !context.allOrgs.some((org) => org.id === organizationId))
    throw new Error("Acesso negado");
  const db = createAdminClient() ?? (await createClient());
  const { count, error } = await db
    .from("memberships")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("status", "active");
  if (error) throw error;
  return count ?? 0;
}
