import "server-only";
import { cache } from "react";
import { requireAuthenticatedUser } from "@/lib/auth-user";
import { requireAdminClient } from "@/lib/supabase/admin";

export type PlatformRole = "super_admin" | "billing_admin" | "support";
const getPlatformAdmin = cache(async () => {
  const user = await requireAuthenticatedUser();
  const db = requireAdminClient();
  const { data, error } = await db.from("platform_admins").select("id,internal_role")
    .eq("user_id",user.id).eq("is_active",true).maybeSingle();
  if (error || !data) throw new Error("Acesso administrativo não autorizado.");
  return { db, userId: user.id, role: data.internal_role as PlatformRole };
});
export async function requirePlatformAdmin(roles: readonly PlatformRole[] = ["super_admin","billing_admin","support"]) {
  const context = await getPlatformAdmin();
  if (!roles.includes(context.role)) throw new Error("Seu papel não permite esta operação administrativa.");
  return context;
}
