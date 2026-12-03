import "server-only";
import { cache } from "react";
import { z } from "zod";
import { getActiveOrganization } from "@/lib/organizations";
import { requireAuthenticatedUser } from "@/lib/auth-user";
import { requireAdminClient } from "@/lib/supabase/admin";
const snapshot = z.object({ valid:z.boolean(),subscription:z.object({status:z.string(),permanent:z.boolean(),ends_at:z.string().nullable(),provider:z.string()}).nullable() });
export const getOrganizationLicenseState = cache(async()=>{
  const [context,user] = await Promise.all([getActiveOrganization(),requireAuthenticatedUser()]);
  if (!context) throw new Error("Empresa não encontrada.");
  const { data,error } = await requireAdminClient().rpc("organization_license_snapshot",{p_org_id:context.org.id,p_user_id:user.id});
  if (error) throw new Error("Não foi possível verificar a licença.");
  return snapshot.parse(data);
});
