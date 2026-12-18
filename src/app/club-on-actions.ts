"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isLocalPublicPreview } from "@/lib/preview/public-catalog";
import { publicBookingName, publicBookingPhone } from "@/lib/public-booking-result";
import { getLandingOrganizationSlug } from "@/lib/public-site";
import { requireAdminClient } from "@/lib/supabase/admin";

const clubRequest = z.object({
  planId: z.uuid("Selecione novamente o plano."),
  packageId: z.string({ error: "Selecione um pacote do plano." }).max(40).regex(/^[a-z]+(?:-[a-z]+)*$/, "Selecione um pacote do plano."),
  name: publicBookingName,
  phone: publicBookingPhone.refine(
    phone => /^(?:[1-9]\d{9,10}|55[1-9]\d{9,10})$/.test(phone),
    "Informe um telefone brasileiro com DDD.",
  ),
});

const unavailable = "Não foi possível registrar a solicitação. Tente novamente em instantes.";

export async function submitClubRequest(request: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  if (isLocalPublicPreview()) return { ok: false, error: unavailable };
  const input = clubRequest.safeParse(request);
  if (!input.success) return { ok: false, error: input.error.issues[0]?.message ?? unavailable };

  try {
    const db = requireAdminClient();
    const { data: organization, error: organizationError } = await db.from("organizations").select("id")
      .eq("slug", getLandingOrganizationSlug()).maybeSingle();
    if (organizationError || !organization) return { ok: false, error: unavailable };

    const { data, error } = await db.rpc("request_club_subscription", {
      p_org_id: organization.id,
      p_plan_id: input.data.planId,
      p_package_id: input.data.packageId,
      p_name: input.data.name,
      p_phone: input.data.phone,
    });
    if (error || !data) return { ok: false, error: unavailable };
  } catch {
    return { ok: false, error: unavailable };
  }

  revalidatePath("/dashboard/assinaturas/solicitacoes");
  return { ok: true };
}
