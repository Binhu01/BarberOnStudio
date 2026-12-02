import "server-only";
import { randomUUID } from "node:crypto";
import { requireAuthenticatedUser } from "@/lib/auth-user";
import { getActiveOrganization } from "@/lib/organizations";
import { requireAdminClient } from "@/lib/supabase/admin";
import { requireFeatureAccess } from "@/lib/billing/feature-access";

/** Reserve a request before incurring provider costs; repeated IDs are rejected. */
export async function reserveAiRequest(requestId: string = randomUUID()): Promise<boolean> {
  const [active, user] = await Promise.all([getActiveOrganization(), requireAuthenticatedUser()]);
  if (!active) throw new Error("Organização não encontrada");
  await requireFeatureAccess("ai.assistant", active.org.id);
  const { data, error } = await requireAdminClient().rpc("consume_ai_quota", {
    p_org_id: active.org.id,
    p_user_id: user.id,
    p_request_id: requestId,
  });
  if (error) throw new Error("Não foi possível reservar a quota da IA");
  return data === true;
}
