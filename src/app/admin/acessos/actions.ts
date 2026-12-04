"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { queryAll } from "@/lib/query-all";

export async function listAdministrativeAccesses() {
  const { db, userId } = await requirePlatformAdmin(["super_admin"]);
  return (await queryAll(db.rpc("list_platform_admin_accesses", { p_actor: userId }))).data;
}
const accessSchema=z.object({email:z.email().trim().toLowerCase(),role:z.enum(["super_admin","billing_admin","support"]),active:z.boolean(),reason:z.string().trim().min(5).max(1000),requestId:z.uuid()}).strict();
export async function changeAdministrativeAccess(input:unknown) {
  const {db,userId}=await requirePlatformAdmin(["super_admin"]);
  const parsed=accessSchema.parse(input);
  const { error: writeError } = await db.rpc("set_platform_admin_access_by_email", {
    p_actor: userId,
    p_confirmed_email: parsed.email,
    p_role: parsed.role,
    p_active: parsed.active,
    p_reason: parsed.reason,
    p_request_id: parsed.requestId,
  });
  if(writeError) throw new Error(writeError.message);
  revalidatePath("/admin/acessos");
  return {success:true};
}
