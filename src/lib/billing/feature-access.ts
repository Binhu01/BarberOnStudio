import "server-only";
import { cache } from "react";
import { getActiveOrganization } from "@/lib/organizations";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const PERMISSION_FEATURES: Record<string, string> = {
  ai: "ai.assistant",
  whatsapp: "integrations.whatsapp",
  automations: "automations.rules",
  reports: "reports.basic",
};

export function featureForPermission(permissionKey: string): string | undefined {
  return PERMISSION_FEATURES[permissionKey.split(".")[0]];
}

// React cache is scoped to one server request, never shared across accounts.
const checkEntitlement = cache(async (orgId: string, featureKey: string) => {
  const db = createAdminClient() ?? (await createClient());
  const { data, error } = await db.rpc("check_entitlement", {
    p_org_id: orgId,
    p_feature_key: featureKey,
  });
  return !error && data === true;
});

/** Membership comes from the verified session; callers cannot select another tenant. */
export async function hasFeatureAccess(featureKey: string, requestedOrgId?: string): Promise<boolean> {
  try {
    const active = await getActiveOrganization();
    if (!active || (requestedOrgId !== undefined && requestedOrgId !== active.org.id)) return false;
    return await checkEntitlement(active.org.id, featureKey);
  } catch {
    return false;
  }
}

export async function requireFeatureAccess(featureKey: string, requestedOrgId?: string): Promise<void> {
  if (!(await hasFeatureAccess(featureKey, requestedOrgId)))
    throw new Error("Recurso indisponível na assinatura atual.");
}
