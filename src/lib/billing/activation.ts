import 'server-only';
import { z } from 'zod';
import { requireAuthenticatedUser } from '@/lib/auth-user';
import { requireAdminClient } from '@/lib/supabase/admin';
const activationResult = z.object({ subscriptionId: z.uuid(), alreadyExisted: z.boolean() });
/** Initial provisioning is atomic and never reactivates an existing subscription. */
export async function activateNewOrganizationSubscription(organizationId: string) {
  const user = await requireAuthenticatedUser();
  const { data, error } = await requireAdminClient().rpc('activate_initial_subscription', { p_org_id: organizationId, p_user_id: user.id });
  if (error) throw new Error('Não foi possível ativar a assinatura inicial', { cause: error });
  return activationResult.parse(data);
}
