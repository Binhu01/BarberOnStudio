import "server-only";
import { getActiveOrganization } from "@/lib/organizations";
import { requireAuthenticatedUser } from "@/lib/auth-user";
import { requireAdminClient } from "@/lib/supabase/admin";
import type { Database } from "@/types/database.generated";
type RpcName = keyof Database["public"]["Functions"];
type RpcArgs<Name extends RpcName> = Database["public"]["Functions"][Name]["Args"];
const resources = {
  p_order_id: "orders",
  p_order_item_id: "order_items",
  p_event_id: "calendar_events",
  p_appointment_id: "calendar_events",
  p_payment_id: "financial_payments",
  p_receivable_id: "receivables",
  p_payable_id: "payables",
  p_receipt_id: "goods_receipts",
  p_card_id: "loyalty_cards",
  p_loyalty_card_id: "loyalty_cards",
  p_subscription_id: "client_subscriptions",
  p_customer_id: "customers",
  p_customer_profile_id: "customers",
  p_barber_id: "memberships",
  p_barber_membership_id: "memberships",
  p_assigned_barber_id: "memberships",
  p_membership_id: "memberships",
  p_request_id: "approval_requests",
  p_account_id: "financial_accounts",
  p_from_account_id: "financial_accounts",
  p_to_account_id: "financial_accounts",
  p_product_id: "products",
  p_warehouse_id: "warehouses",
  p_from_warehouse_id: "warehouses",
  p_to_warehouse_id: "warehouses",
  p_campaign_id: "campaigns",
  p_reactivation_campaign_id: "reactivation_campaigns",
} as const;
/** Service-role RPCs still validate every caller-supplied resource within the verified tenant. */
export async function tenantRpc<Name extends RpcName>(
  name: Name,
  ...parameters: Record<never, never> extends RpcArgs<Name>
    ? [args?: RpcArgs<Name>]
    : [args: RpcArgs<Name>]
) {
  const args = (parameters[0] ?? {}) as RpcArgs<Name>;
  const supplied = args as Record<string, unknown>;
  const [context, user] = await Promise.all([getActiveOrganization(), requireAuthenticatedUser()]);
  if (!context) throw new Error("Organização não encontrada");
  const orgId = context.org.id,
    db = requireAdminClient();
  for (const key of ["p_org_id", "p_organization_id"])
    if (supplied[key] != null && supplied[key] !== orgId) throw new Error("Organização inválida");
  if (name === "process_subscription_renewals" || name === "process_subscription_renewals_enhanced")
    supplied.p_org_id = orgId;
  for (const key of ["p_user_id", "p_actor", "p_changed_by", "p_created_by"])
    if (supplied[key] != null && supplied[key] !== user.id) {
      throw new Error("Autor inválido");
    }
  if (name === "create_notification" && supplied.p_recipient_id != null) {
    const { data, error } = await db
      .from("memberships")
      .select("id")
      .eq("organization_id", orgId)
      .eq("user_id", String(supplied.p_recipient_id))
      .eq("status", "active")
      .maybeSingle();
    if (error || !data) throw new Error("Destinatário fora da organização");
  }
  for (const [key, table] of Object.entries(resources)) {
    if (supplied[key] == null) continue;
    // Loyalty request IDs identify retries, not approval-request records.
    if (key === "p_request_id" && name === "mutate_loyalty_points") continue;
    const { data, error } = await db
      .from(table)
      .select("id")
      .eq("id", String(supplied[key]))
      .eq("organization_id", orgId)
      .maybeSingle();
    if (error || !data) throw new Error("Recurso fora da organização: " + key);
  }
  return await db.rpc(name, args);
}
