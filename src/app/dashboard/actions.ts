"use server";

import { cookies } from "next/headers";

import { requireAdminClient } from "@/lib/supabase/admin";
import { getUserIdFromHeader } from "@/lib/auth-user";

export async function switchOrganization(organizationId: string) {
  const supabase = requireAdminClient();

  const userId = await getUserIdFromHeader();

  const { data: membership, error } = await supabase
    .from("memberships")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (error) throw new Error("Não foi possível verificar o acesso à organização");

  if (!membership) {
    return { error: "Você não tem acesso a esta organização." };
  }

  const cookieStore = await cookies();
  cookieStore.set("barber_active_org", organizationId, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365, // 1 year
    path: "/",
  });

  return { success: true };
}
