// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  allowed: true,
  insert: vi.fn(),
  audit: vi.fn(async () => ({ data: null, error: null })),
  filters: {} as Record<string, unknown>,
}));
vi.mock("@/lib/permissions", () => ({ requirePermission: async () => {}, requireOrganizationPermission: async () => {} }));
vi.mock("@/lib/organizations", () => ({
  getOrgFromHeader: async () => ({ org: { id: "active-org" } }),
}));
vi.mock("@/lib/auth-user", () => ({ getUserIdFromHeader: async () => "user" }));
vi.mock("@/lib/tenant-rpc", () => ({ tenantRpc: state.audit }));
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
      is() { return this; },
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
          data: table === "customers" ? { id: "customer" } : table === "memberships" && state.allowed ? { id: "member" } : null,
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
  ).resolves.toEqual({ error: "Profissional indisponível para esta barbearia." });
  expect(state.insert).not.toHaveBeenCalled();
});

function mockOrder(result: unknown) {
  state.insert.mockReturnValue({ select: () => ({ single: async () => result }) });
}

it("explains the monthly order limit without exposing database errors", async () => {
  mockOrder({ error: { code: "23514", message: "Limite do plano atingido para sales.orders: 20" } });
  expect(await createComanda({
    customer_id: "94000000-0000-4000-8000-000000000002",
    assigned_barber_id: "94000000-0000-4000-8000-000000000001",
    notes: null,
    appointment_id: null,
  })).toEqual({ error: expect.stringContaining("Limite mensal") });
  expect(state.insert).toHaveBeenCalledTimes(1);
});

it("returns the saved order id", async () => {
  mockOrder({ data: { id: "order" }, error: null });
  expect(await createComanda({})).toEqual({ id: "order" });
});

it("confirms the saved order even if audit logging fails", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mockOrder({ data: { id: "saved" }, error: null });
    state.audit.mockRejectedValueOnce(new Error("audit unavailable"));
    expect(await createComanda({})).toEqual({ id: "saved" });
    expect(log).toHaveBeenCalledOnce();
    expect(state.insert).toHaveBeenCalledOnce();
  } finally {
    log.mockRestore();
  }
});
