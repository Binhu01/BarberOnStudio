// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
const requireScript = createRequire(import.meta.url);
const { seedTestBarber } = requireScript('../../../scripts/seed_test_barber.js');
const { requireId } = requireScript('../../../scripts/lib/admin-support.js');
const { resetPassword } = requireScript('../../../scripts/reset_admin_password.js');
const org = '50000000-0000-4000-8000-000000000001';
const user = '50000000-0000-4000-8000-000000000002';
const env = { ORG_ID: org, TEST_BARBER_USER_ID: user };
const inserts = vi.fn(), upserts = vi.fn(), auth = vi.fn();
let membership: { id: string; status: string } | null;
const db = {
  auth: { admin: { getUserById: auth } },
  from(table: string) {
    return {
      select() { return this; }, eq() { return this; },
      insert(value: unknown) { inserts(table, value); return this; },
      upsert(value: unknown) { upserts(table, value); return this; },
      single: async () => ({ data: { id: table === 'organizations' ? org : 'membership' }, error: null }),
      maybeSingle: async () => ({ data: membership, error: null }),
      then(resolve: (value: unknown) => unknown) { return Promise.resolve({ data: null, error: null }).then(resolve); },
    };
  },
};
beforeEach(() => {
  membership = null;
  inserts.mockReset(); upserts.mockReset(); auth.mockReset();
  auth.mockResolvedValue({ data: { user: { id: user } }, error: null });
});
it('requires explicit valid IDs instead of embedded production targets', () => {
  expect(() => requireId('ORG_ID', {})).toThrow('Configure');
  expect(() => requireId('ORG_ID', { ORG_ID: 'invalid' })).toThrow('UUID');
});
it('requires an existing auth user and creates a valid EMPLOYEE membership', async () => {
  await seedTestBarber(db, env);
  expect(auth).toHaveBeenCalledWith(user);
  expect(inserts).toHaveBeenCalledWith('memberships', { organization_id: org, user_id: user, role: 'EMPLOYEE', status: 'active' });
  expect(inserts.mock.calls.some(([table]) => table === 'profiles')).toBe(false);
  expect(upserts).toHaveBeenCalledWith('employee_profiles', { organization_id: org, membership_id: 'membership', job_title: 'Barbeiro de teste' });
});
it('does not manufacture a profile when the auth user does not exist', async () => {
  auth.mockResolvedValue({ data: { user: null }, error: null });
  await expect(seedTestBarber(db, env)).rejects.toThrow('autenticação');
  expect(inserts).not.toHaveBeenCalled(); expect(upserts).not.toHaveBeenCalled();
});
it('preserves an existing membership and rejects an inactive one', async () => {
  membership = { id: 'existing-membership', status: 'active' };
  await seedTestBarber(db, env);
  expect(inserts).not.toHaveBeenCalled();
  membership.status = 'suspended';
  await expect(seedTestBarber(db, env)).rejects.toThrow('ativo');
});
it('resets only an explicitly selected existing user and propagates provider failure', async () => {
  const update = vi.fn().mockResolvedValue({ data: {}, error: null });
  const client = { auth: { admin: { getUserById: auth, updateUserById: update } } };
  const input = { ADMIN_USER_ID: user, ADMIN_PASSWORD: 'test-' + crypto.randomUUID() };
  await expect(resetPassword(client, { ...input, ADMIN_USER_ID: 'invalid' })).rejects.toThrow('UUID');
  expect(update).not.toHaveBeenCalled();
  await resetPassword(client, input);
  expect(update).toHaveBeenCalledWith(user, { password: input.ADMIN_PASSWORD });
  update.mockResolvedValue({ data: null, error: { message: 'Request rejected' } });
  await expect(resetPassword(client, input)).rejects.toThrow('Request rejected');
});
