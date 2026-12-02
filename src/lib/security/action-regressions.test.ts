// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  allowed: new Set<string>(),
  checks: [] as string[],
  tables: [] as string[],
  filters: [] as { op: string; key: string; value: unknown }[],
  rows: {} as Record<string, Record<string, unknown>[]>,
  rpc: vi.fn(),
}));
vi.mock("@/lib/permissions", () => ({
  requireOrganizationPermission: async (key: string) => {
    state.checks.push(key);
    if (!state.allowed.has(key)) throw new Error("Permissão negada");
    return { id: "org", membership: { id: "actor", user_id: "user", role: "ADMIN" } };
  },
  requirePermission: async (key: string) => {
    state.checks.push(key);
    if (!state.allowed.has(key)) throw new Error("Permissão negada");
  },
  checkPermission: async (key: string) => state.allowed.has(key),
  canManageRole: (actor: string, target: string) =>
    actor === "OWNER" ||
    ({ ADMIN: 3, MANAGER: 2, EMPLOYEE: 1 }[actor] ?? 0) >
      ({ OWNER: 4, ADMIN: 3, MANAGER: 2, EMPLOYEE: 1 }[target] ?? 0),
}));
vi.mock("@/lib/organizations", () => ({
  getOrgFromHeader: async () => ({ org: { id: "org" } }),
  getOrganizationTimeZone: async () => "America/Sao_Paulo",
}));
vi.mock("@/lib/auth-user", () => ({ getUserIdFromHeader: async () => "user" }));
vi.mock("@/lib/tenant-rpc", () => ({ tenantRpc: state.rpc }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => {
  const db = {
    from(table: string) {
      state.tables.push(table);
      let from = 0,
        to = Infinity,
        head = false;
      const equals: Record<string, unknown> = {};
      function result() {
        const rows = (state.rows[table] ?? []).filter((row) =>
          Object.entries(equals).every(([key, value]) => row[key] === value),
        );
        return { data: head ? null : rows.slice(from, to + 1), count: rows.length, error: null };
      }
      const builder = {
        select(_columns?: string, options?: { head?: boolean }) {
          head = options?.head ?? false;
          return this;
        },
        eq(key: string, value: unknown) {
          equals[key] = value;
          return this;
        },
        is() {
          return this;
        },
        order() {
          return this;
        },
        lt(key: string, value: unknown) {
          state.filters.push({ op: "lt", key, value });
          return this;
        },
        gte(key: string, value: unknown) {
          state.filters.push({ op: "gte", key, value });
          return this;
        },
        limit(count: number) {
          to = count - 1;
          return this;
        },
        range(a: number, b: number) {
          from = a;
          to = b;
          return this;
        },
        maybeSingle: async () => ({ ...result(), data: result().data?.[0] ?? null }),
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(result()).then(resolve);
        },
      };
      return builder;
    },
  };
  return { createAdminClient: () => db, requireAdminClient: () => db };
});
import {
  getTeamDashboard,
  getMembers,
  getMemberById,
  getDepartments,
  getInvitations,
  getRoles,
  getRolePermissions,
  getApprovalRequests,
  getPermissionsCatalog,
  getAuditLogs,
  suspendMember,
  removeMember,
} from "@/app/dashboard/equipe/actions";
import {
  cancelPayable,
  cancelReceivable,
  getFinancialDashboard,
  transferBetweenAccounts,
} from "@/app/dashboard/financeiro/actions";
beforeEach(() => {
  state.allowed.clear();
  state.checks = [];
  state.tables = [];
  state.filters = [];
  state.rows = {};
  state.rpc.mockReset();
});
it("authorizes every team reader before querying privileged data", async () => {
  for (const run of [
    () => getTeamDashboard(),
    () => getMembers(),
    () => getMemberById("id"),
    () => getDepartments(),
    () => getInvitations(),
    () => getRoles(),
    () => getRolePermissions("id"),
    () => getApprovalRequests(),
    () => getPermissionsCatalog(),
  ])
    await expect(run()).rejects.toThrow("Permissão negada");
  expect(state.tables).toEqual([]);
});
it("does not leak audit activities through the team dashboard and counts beyond 1000 rows", async () => {
  state.allowed.add("team.view");
  state.rows.memberships = Array.from({ length: 1105 }, () => ({
    organization_id: "org",
    status: "active",
    role: "EMPLOYEE",
  }));
  state.rows.audit_logs = [{ organization_id: "org", action: "private" }];
  const summary = await getTeamDashboard();
  expect(summary.total_active_members).toBe(1105);
  expect(summary.recent_activities).toEqual([]);
  expect(state.tables).not.toContain("audit_logs");
  state.allowed.add("audit.view");
  expect((await getTeamDashboard()).recent_activities).toHaveLength(1);
});
it("reads the one-to-one professional profile without losing its fields", async () => {
  state.allowed.add("team.view");
  state.rows.memberships = [
    {
      id: "member",
      organization_id: "org",
      user_id: "test",
      role: "EMPLOYEE",
      status: "active",
      created_at: "2026-12-01",
      profiles: { full_name: "Nome", email: "fake@example.invalid", avatar_url: null },
      employee_profiles: {
        department_id: "dept",
        job_title: "Barbeiro",
        departments: { name: "Cortes" },
      },
    },
  ];
  expect(await getMemberById("member")).toMatchObject({
    department_id: "dept",
    department_name: "Cortes",
    job_title: "Barbeiro",
  });
});
it("includes the whole final date in the audit filter in the shop timezone", async () => {
  state.allowed.add("audit.view");
  await getAuditLogs({ date_to: "2026-12-01" });
  expect(state.filters).toContainEqual({
    op: "lt",
    key: "created_at",
    value: "2026-12-02T03:00:00.000Z",
  });
});
it("does not let an administrator suspend or remove another administrator", async () => {
  state.allowed.add("team.suspend");
  state.allowed.add("team.remove");
  state.rows.memberships = [{ id: "peer", organization_id: "org", role: "ADMIN" }];
  await expect(suspendMember("peer")).rejects.toThrow("autoridade");
  await expect(removeMember("peer")).rejects.toThrow("autoridade");
});
it("requires edit permission to cancel financial records and transfer permission to transfer", async () => {
  state.allowed.add("receivables.view");
  state.allowed.add("payables.view");
  state.allowed.add("accounts.manage");
  await expect(cancelReceivable("id")).rejects.toThrow("Permissão negada");
  await expect(cancelPayable("id")).rejects.toThrow("Permissão negada");
  await expect(transferBetweenAccounts({})).rejects.toThrow("Permissão negada");
  expect(state.rpc).not.toHaveBeenCalled();
});
it("propagates a financial summary failure instead of reporting a zero balance", async () => {
  state.allowed.add("cashflow.view");
  state.rpc.mockResolvedValue({ data: null, error: new Error("DB unavailable") });
  await expect(getFinancialDashboard()).rejects.toThrow("DB unavailable");
});
