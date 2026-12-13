import 'server-only';
import { isClubPlanService } from './club-on';
import type { requireAdminClient } from './supabase/admin';

export async function isPublicBookingService(
  client: ReturnType<typeof requireAdminClient>,
  organizationId: string,
  serviceId: string,
): Promise<boolean> {
  const { data } = await client.from('barber_services').select('name')
    .eq('organization_id', organizationId)
    .eq('id', serviceId)
    .eq('is_active', true)
    .maybeSingle();

  return data !== null && !isClubPlanService(data.name);
}
