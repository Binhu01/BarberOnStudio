// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ results: {} as Record<string, { data: unknown; error: unknown }> }));
vi.mock('react', () => ({ cache: (fn: unknown) => fn }));
vi.mock('@/lib/organizations', () => ({ getOrgFromHeader: async () => ({ org: { id: 'org', membership: { id: 'member', role: 'MANAGER' } } }) }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) } }) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
  from: (table: string) => ({ select() { return this; }, eq() { return this; }, maybeSingle: async () => mock.results[table], then(resolve: (value: unknown) => unknown) { return Promise.resolve(mock.results[table]).then(resolve); } }),
}) }));
import { checkPermission } from '../permissions';

beforeEach(() => {
  mock.results = {
    organization_roles: { data: { id: 'role' }, error: null },
    role_permissions: { data: [{ granted: true, permissions: { permission_key: 'payments.reverse' } }], error: null },
    membership_permissions: { data: [], error: null },
  };
});
it('fails closed when individual overrides cannot be loaded', async () => {
  mock.results.membership_permissions = { data: null, error: { message: 'timeout' } };
  await expect(checkPermission('payments.reverse')).rejects.toThrow('verificar as permissões');
});
it('fails closed when role lookup or role permissions fail', async () => {
  mock.results.organization_roles.error = { message: 'timeout' };
  await expect(checkPermission('payments.reverse')).rejects.toThrow('verificar as permissões');
  mock.results.organization_roles.error = null;
  mock.results.role_permissions.error = { message: 'timeout' };
  await expect(checkPermission('payments.reverse')).rejects.toThrow('verificar as permissões');
});
it('applies an individual deny over a role grant, including array embeds', async () => {
  mock.results.membership_permissions.data = [{ effect: 'deny', permissions: [{ permission_key: 'payments.reverse' }] }];
  expect(await checkPermission('payments.reverse')).toBe(false);
});
it('allows a verified grant and denies permissions that are absent', async () => {
  expect(await checkPermission('payments.reverse')).toBe(true);
  expect(await checkPermission('roles.manage')).toBe(false);
});
