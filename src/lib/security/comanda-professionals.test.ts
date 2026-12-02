// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  allowed: true,
  insert: vi.fn(),
  filters: {} as Record<string, unknown>,
}));
vi.mock("@/lib/permissions", () => ({ requirePermission: async () => {} }));
vi.mock("@/lib/organizations", () => ({
  getOrgFromHeader: async () => ({ org: { id: "active-org" } }),
}));
vi.mock("@/lib/auth-user", () => ({ getUserIdFromHeader: async () => "user" }));
vi.mock("@/lib/tenant-rpc", () => ({ tenantRpc: async () => ({ data: null, error: null }) }));
vi.mock("@/lib/supabase/admin", () => {
  const db = {
    from: (table: string) => ({
      select() {
        return this;
      },
      eq(key: string, value: unknown) {
        if (table === "memberships") state.filters[key] = value;
        return this;
      },
      in() {
        return this;
      },
      order() {
        return this;
      },
      limit() {
        return this;
      },
      range() {
        return this;
      },
      insert: state.insert,
      async maybeSingle() {
        return {
          data: table === "memberships" && state.allowed ? { id: "member" } : null,
          error: null,
        };
      },
      then(resolve: (value: unknown) => unknown) {
        return Promise.resolve({
          data: [{ id: "member", profiles: { full_name: "Profissional ativo" } }],
          error: null,
        }).then(resolve);
      },
    }),
  };
  return { createAdminClient: () => db, requireAdminClient: () => db };
});
import { createComanda, getComandaProfessionals } from "@/app/dashboard/comandas/actions";
beforeEach(() => {
  state.allowed = true;
  state.filters = {};
  state.insert.mockReset();
});
it("offers only professionals from the active organization and active memberships", async () => {
  expect(await getComandaProfessionals()).toEqual([{ id: "member", name: "Profissional ativo" }]);
  expect(state.filters).toMatchObject({ organization_id: "active-org", status: "active" });
});
it("rejects an unavailable or foreign professional before inserting an order", async () => {
  state.allowed = false;
  await expect(
    createComanda({ assigned_barber_id: "94000000-0000-4000-8000-000000000001" }),
  ).rejects.toThrow("Profissional indisponível");
  expect(state.insert).not.toHaveBeenCalled();
});
