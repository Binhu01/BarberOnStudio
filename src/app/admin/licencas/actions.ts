"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { queryAll } from "@/lib/query-all";
import { licenseCommandSchema } from "@/lib/billing/license-command";

export async function getLicenseOrganizations() {
  const { db,userId } = await requirePlatformAdmin();
  const { data,error } = await db.rpc("list_platform_license_snapshots",{p_actor:userId});
  if(error) throw new Error("Não foi possível carregar as licenças.");
  return data??[];
}
export async function getLicenseDetails(organizationId: string) {
  const { db, role } = await requirePlatformAdmin();
  const id = z.uuid().parse(organizationId);
  const [org, sub, versions, overrides, operations, payments, owners] = await Promise.all([
    db.from("organizations").select("id,name,slug").eq("id",id).maybeSingle(),
    db.from("subscriptions").select("id,status,billing_provider,current_period_start,current_period_end,license_is_permanent,plan_version_id,manual_license_amount").eq("organization_id",id).maybeSingle(),
    queryAll(db.from("subscription_plan_versions").select("id,version,subscription_plans!inner(name,organization_id,is_active)").eq("subscription_plans.is_active",true).is("subscription_plans.organization_id",null).not("published_at","is",null).is("valid_until",null).order("id")),
    db.from("organization_entitlement_overrides").select("feature_key,is_enabled,limit_value,expires_at").eq("organization_id",id).order("feature_key"),
    db.from("license_admin_operations").select("request_id,operation,reason,created_at,actor_user_id").eq("organization_id",id).order("created_at",{ascending:false}).limit(50),
    db.from("license_external_payments").select("id,amount,paid_at,reference").eq("organization_id",id).order("paid_at",{ascending:false}).limit(50),
    db.from("memberships").select("id,status").eq("organization_id",id).eq("role","OWNER"),
  ]);
  for (const result of [org,sub,overrides,operations,payments,owners]) if (result.error) throw new Error("Não foi possível carregar o licenciamento.");
  if (!org.data) return null;
  const features = sub.data ? await db.from("plan_entitlements").select("feature_key").eq("plan_version_id",sub.data.plan_version_id).order("feature_key") : {data:[],error:null};
  if (features.error) throw new Error("Não foi possível carregar os recursos.");
  return { organization:org.data,subscription:sub.data,versions:versions.data,overrides:overrides.data??[],operations:operations.data??[],payments:payments.data??[],owners:owners.data??[],features:features.data??[],canWrite:role!=="support" };
}
export async function applyLicenseCommand(input: unknown) {
  const { db, userId } = await requirePlatformAdmin(["super_admin","billing_admin"]);
  const parsed = licenseCommandSchema.parse(input);
  const context = { p_org_id:parsed.organizationId,p_actor:userId,p_request_id:parsed.requestId,p_reason:parsed.reason };
  const { error } = parsed.command.operation === "set_terms"
    ? await db.rpc("set_manual_license_terms", { ...context, p_valid_through:parsed.command.payload.valid_through, p_amount:parsed.command.payload.amount })
    : await db.rpc("administer_organization_license",{ ...context, p_operation:parsed.command.operation,p_payload:parsed.command.payload });
  if (error) throw new Error(error.message);
  revalidatePath(`/admin/licencas/${parsed.organizationId}`);
  revalidatePath("/admin/licencas");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/billing");
  revalidatePath("/dashboard/billing/renew");
  return { success:true };
}
