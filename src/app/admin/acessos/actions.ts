"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requirePlatformAdmin } from "@/lib/platform-admin";
import { queryAll } from "@/lib/query-all";

export async function listAdministrativeAccesses() {
  const {db}=await requirePlatformAdmin(["super_admin"]);
  return (await queryAll(db.from("platform_admins").select("id,user_id,internal_role,is_active,profiles!user_id(full_name,email)").order("created_at").order("id"))).data;
}
const accessSchema=z.object({email:z.email().trim().toLowerCase(),role:z.enum(["super_admin","billing_admin","support"]),active:z.boolean(),reason:z.string().trim().min(5).max(1000),requestId:z.uuid()}).strict();
export async function changeAdministrativeAccess(input:unknown) {
  const {db,userId}=await requirePlatformAdmin(["super_admin"]);
  const parsed=accessSchema.parse(input);
  const {data:profile,error}=await db.from("profiles").select("id").eq("email",parsed.email).maybeSingle();
  if(error||!profile) throw new Error("Conta não encontrada. O usuário precisa cadastrar e confirmar seu e-mail antes de receber acesso administrativo.");
  const {data:auth,error:authError}=await db.auth.admin.getUserById(profile.id);
  if(authError||!auth.user.email_confirmed_at) throw new Error("A conta precisa confirmar seu e-mail antes de receber acesso administrativo.");
  const {error:writeError}=await db.rpc("set_platform_admin_access",{p_actor:userId,p_target:profile.id,p_role:parsed.role,p_active:parsed.active,p_reason:parsed.reason,p_request_id:parsed.requestId});
  if(writeError) throw new Error(writeError.message);
  revalidatePath("/admin/acessos");
  return {success:true};
}
