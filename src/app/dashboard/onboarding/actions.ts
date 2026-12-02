"use server";

import { z } from "zod";

import { requireAdminClient } from "@/lib/supabase/admin";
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

  const { data: organizationId, error: orgError } = await supabase.rpc('create_organization_with_owner', {
    p_user_id: userId, p_name: validated.name, p_slug: validated.slug,
  });

  if (orgError?.code === '23505') return { error: 'Este identificador já está em uso. Escolha outro.' };
  if (orgError || !organizationId) {
    console.error("[createOrganization] Erro ao inserir organização:", orgError);
    return { error: `Erro ao criar organização: ${orgError?.message ?? "desconhecido"}` };
  }

  // Ativar assinatura PRO diretamente (cobrança mensal manual)
  try {
    const { activateNewOrganizationSubscription } = await import("@/lib/billing/activation");
    await activateNewOrganizationSubscription(organizationId);
  } catch (subErr) {
    console.warn("[createOrganization] Erro ao ativar assinatura:", subErr);
    // Não bloquear onboarding
  }

  return { organizationId };
}
