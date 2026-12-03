"use server";
import { switchOrganization } from "@/app/dashboard/actions";
import { requireAuthenticatedUser } from "@/lib/auth-user";
import { requireAdminClient } from "@/lib/supabase/admin";
import { redirect } from "next/navigation";

export async function acceptInvitation(data: FormData) {
  const user = await requireAuthenticatedUser();
  const code = String(data.get("code") ?? "").trim();
  if (code.length < 32 || code.length > 256) return { error: "Informe o código completo do convite." };
  const db = requireAdminClient();
  const accepted = await db.rpc("accept_invitation", { p_token: code, p_user_id: user.id });
  if (accepted.error || !accepted.data) return { error: "Não foi possível aceitar o convite. Confira o código, o e-mail confirmado da conta e a validade com quem enviou o convite." };
  const { data: member } = await db.from("memberships").select("organization_id")
    .eq("id", accepted.data).eq("user_id", user.id).eq("status","active").single();
  if (member) await switchOrganization(member.organization_id);
  redirect("/dashboard");
}
