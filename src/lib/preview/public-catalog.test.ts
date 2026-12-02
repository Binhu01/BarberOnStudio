// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const admin = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ requireAdminClient: admin }));
import { getPublicCatalogPreview, isLocalPublicPreview } from './public-catalog';
import { createPublicBookingFromLanding, getAvailableSlotsForLanding, getLandingData, getNextAvailableSlots } from '@/app/actions';

beforeEach(() => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('BARBER_LOCAL_PREVIEW', '1');
  admin.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

it('requires explicit development mode and never enables the snapshot in production', () => {
  expect(isLocalPublicPreview()).toBe(true);
  vi.stubEnv('BARBER_LOCAL_PREVIEW', '');
  expect(getPublicCatalogPreview()).toBeNull();
  vi.stubEnv('BARBER_LOCAL_PREVIEW', '1');
  vi.stubEnv('NODE_ENV', 'production');
  expect(getPublicCatalogPreview()).toBeNull();
});

it('renders the public catalog snapshot without connecting to Supabase', async () => {
  const data = await getLandingData();
  expect(data.barbers.map(barber => barber.full_name)).toEqual(['Lucas', 'Ruan']);
  expect(data.services).toHaveLength(16);
  expect(admin).not.toHaveBeenCalled();
});

it('does not query or invent live availability in a visual preview', async () => {
  const { services, barbers } = getPublicCatalogPreview()!;
  const slots = await getAvailableSlotsForLanding({ serviceId: services[0].id, date: '2026-12-03' });
  expect(slots.slots).toEqual([]);
  expect(slots.error).toContain('reservas estão desativadas');
  expect(await getNextAvailableSlots(barbers.map(barber => barber.id))).toEqual(Object.fromEntries(barbers.map(barber => [barber.id, null])));
  expect(admin).not.toHaveBeenCalled();
});

it('blocks booking before any privileged client is created', async () => {
  await expect(createPublicBookingFromLanding({ serviceId: 'preview', date: '', timeSlot: '', customerName: '', customerPhone: '' }))
    .rejects.toThrow('reservas estão desativadas');
  expect(admin).not.toHaveBeenCalled();
});
