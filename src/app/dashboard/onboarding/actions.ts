"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient, requireAdminClient } from "@/lib/supabase/admin";
import { getUserIdFromHeader } from "@/lib/auth-user";

const createOrgSchema = z.object({
  name: z.string().min(2, "Nome deve ter pelo menos 2 caracteres").max(100),
  slug: z
    .string()
    .min(2, "Identificador deve ter pelo menos 2 caracteres")
    .max(50)
    .regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
      "Use apenas letras minúsculas, números e hífens"
    ),
});

export type CreateOrgInput = z.infer<typeof createOrgSchema>;

export async function createOrganization(input: CreateOrgInput) {
  const validated = createOrgSchema.parse(input);

  const supabase = requireAdminClient();

  let userId: string;
  try {
    userId = await getUserIdFromHeader();
  } catch {
    return { error: "Usuário não autenticado." };
  }

  // Check if slug already exists (use admin client to bypass RLS on read)
  const adminSupabase = requireAdminClient();
  const { data: existing } = await adminSupabase
    .from("organizations")
    .select("id")
    .eq("slug", validated.slug)
    .maybeSingle();

  if (existing) {
    return { error: "Este identificador já está em uso. Escolha outro." };
  }

  // Create organization
  const { data: org, error: orgError } = await supabase
    .from("organizations")
    .insert({
      name: validated.name,
      slug: validated.slug,
      created_by: userId,
    })
    .select()
    .single();

  if (orgError || !org) {
    console.error("[createOrganization] Erro ao inserir organização:", orgError);
    return { error: `Erro ao criar organização: ${orgError?.message ?? "desconhecido"}` };
  }

  // Create OWNER membership
  const { error: memberError } = await supabase.from("memberships").insert({
    organization_id: org.id,
    user_id: userId,
    role: "OWNER",
  });

  if (memberError) {
    // Rollback: delete the org if membership fails
    await supabase.from("organizations").delete().eq("id", org.id);
    return { error: "Erro ao vincular usuário à organização." };
  }

  // Ativar assinatura PRO diretamente (cobrança mensal manual)
  try {
    const { activateSubscription } = await import("@/app/dashboard/billing/actions");
    const subResult = await activateSubscription(org.id);
    if (subResult.error) {
      console.warn("[createOrganization] Assinatura não ativada:", subResult.error);
      // Não bloquear onboarding se ativação falhar — org já criada com sucesso
    }
  } catch (subErr) {
    console.warn("[createOrganization] Erro ao ativar assinatura:", subErr);
    // Não bloquear onboarding
  }

  return { organizationId: org.id };
}