import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { queryAll } from "@/lib/query-all";

export async function getPublicPlans() {
  const db = createAdminClient();
  if (!db) return [];

  const { data } = await queryAll(db.from("subscription_plans")
    .select(`
      id, name, slug, description, is_featured,
      versions:subscription_plan_versions!inner(
        monthly_price, annual_price, trial_days,
        entitlements:plan_entitlements(feature_key, is_enabled, limit_value, limit_unit)
      )
    `)
    .is("organization_id", null)
    .eq("is_active", true)
    .lte("versions.published_at", new Date().toISOString())
    .is("versions.valid_until", null)
    .order("display_order")
    .order("id")
    .order("version", { referencedTable: "versions", ascending: false })
    .limit(1, { referencedTable: "versions" })
    .order("feature_key", { referencedTable: "versions.entitlements" }));

  return data.flatMap(({ versions, ...plan }) => {
    const version = versions[0];
    if (!version) return [];
    const { entitlements, ...prices } = version;
    return [{ ...plan, current_version: prices, entitlements }];
  });
}
