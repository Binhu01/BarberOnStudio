// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  allowed: new Set<string>(),
  checks: [] as string[],
  queries: [] as { table: string; filters: Record<string, unknown> }[],
  writes: [] as { table: string; filters: Record<string, unknown>; values: unknown }[],
  rows: {} as Record<string, Record<string, unknown>[]>,
  rpc: vi.fn(),
}));

vi.mock("@/lib/permissions", () => {
  async function requirePermission(key: string) {
    state.checks.push(key);
    if (!state.allowed.has(key)) throw new Error("Permissão negada");
  }
  return {
    requirePermission,
    requireOrganizationPermission: async (key: string) => {
      await requirePermission(key);
      return { id: "active-org", membership: { user_id: "user" } };
    },
  };
});
vi.mock("@/lib/organizations", () => ({
  getOrgFromHeader: async () => ({ org: { id: "active-org" } }),
}));
vi.mock("@/lib/auth-user", () => ({ getUserIdFromHeader: async () => "user" }));
vi.mock("@/lib/tenant-rpc", () => ({ tenantRpc: state.rpc }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => {
  const db = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const conditions: ((row: Record<string, unknown>) => boolean)[] = [];
      state.queries.push({ table, filters });
      let head = false;
      let first = 0;
      let last = Infinity;
      let values: unknown;
      const query = {
        select(_columns?: string, options?: { head?: boolean }) {
          head = options?.head ?? false;
          return this;
        },
        eq(key: string, value: unknown) {
          filters[key] = value;
          conditions.push((row) => row[key] === value);
          return this;
        },
        is(key: string, value: unknown) {
          conditions.push((row) => row[key] === value);
          return this;
        },
        lt(key: string, value: string) {
          conditions.push((row) => String(row[key]) < value);
          return this;
        },
        not(key: string, _operator: string, value: unknown) {
          conditions.push((row) => row[key] !== value);
          return this;
        },
        in(key: string, allowed: unknown[]) {
          conditions.push((row) => allowed.includes(row[key]));
          return this;
        },
        order() {
          return this;
        },
        range(from: number, to: number) {
          first = from;
          last = to;
          return this;
        },
        update(input: unknown) {
          values = input;
          return this;
        },
        then(resolve: (value: unknown) => unknown) {
          const matching = (state.rows[table] ?? []).filter((row) =>
            conditions.every((condition) => condition(row)),
          );
          if (values !== undefined)
            state.writes.push({ table, filters: { ...filters }, values });
          return Promise.resolve({
            data: head ? null : matching.slice(first, last + 1),
            count: matching.length,
            error: null,
          }).then(resolve);
        },
      };
      return query;
    },
  };
  return { createAdminClient: () => db, requireAdminClient: () => db };
});

import { getProductStats } from "@/app/dashboard/produtos/actions";
import { getLeadStats } from "@/app/dashboard/leads/actions";
import {
  cancelComanda,
  cancelComandaWithStock,
  releaseStockForOrder,
} from "@/app/dashboard/comandas/actions";

beforeEach(() => {
  state.allowed.clear();
  state.checks = [];
  state.queries = [];
  state.writes = [];
  state.rows = {};
  state.rpc.mockReset();
  state.rpc.mockResolvedValue({ data: null, error: null });
});

for (const [permission, getStats] of [
  ["products.view", getProductStats],
  ["leads.view", getLeadStats],
] as const) {
  it(`${permission}: denies statistics before a privileged query without permission`, async () => {
    await expect(getStats("active-org")).rejects.toThrow("Permissão negada");
    expect(state.queries).toEqual([]);
  });

  it(`${permission}: rejects a different tenant before querying service role`, async () => {
    state.allowed.add(permission);
    await expect(getStats("foreign-org")).rejects.toThrow("Organização inválida");
    expect(state.queries).toEqual([]);
    expect(state.checks).toEqual([permission]);
  });
}

it("calculates product and inventory statistics only for the authorized organization", async () => {
  state.allowed.add("products.view");
  state.rows.products = [
    { id: "product-a", organization_id: "active-org", is_active: true, track_inventory: true, minimum_stock: 3 },
    { id: "service-a", organization_id: "active-org", is_active: true, product_type: "service" },
    { id: "product-b", organization_id: "foreign-org", is_active: true, track_inventory: true },
  ];
  state.rows.inventory_balances = [
    { product_id: "product-a", organization_id: "active-org", quantity_on_hand: 3, quantity_reserved: 1 },
    { product_id: "product-a", organization_id: "foreign-org", quantity_on_hand: 999, quantity_reserved: 0 },
  ];
  const expected = { total_products: 2, active_products: 2, services_count: 1, low_stock_count: 1, out_of_stock_count: 0 };
  expect(await getProductStats("active-org")).toEqual(expected);
  expect(await getProductStats()).toEqual(expected);
  expect(state.queries.every((query) => query.filters.organization_id === "active-org")).toBe(true);
});

it("excludes another tenant's lead counts and financial values", async () => {
  state.allowed.add("leads.view");
  state.rows.leads = [
    { id: "a", organization_id: "active-org", status: "open", estimated_value: 100, archived_at: null, expected_return_at: "2000-01-01" },
    { id: "b", organization_id: "active-org", status: "won", archived_at: null },
    { id: "c", organization_id: "active-org", status: "lost", archived_at: null },
    { id: "foreign", organization_id: "foreign-org", status: "open", estimated_value: 9000, archived_at: null, expected_return_at: "2000-01-01" },
  ];
  const expected = { open: 1, won: 1, lost: 1, overdue: 1, totalValue: 100 };
  expect(await getLeadStats("active-org")).toEqual(expected);
  expect(await getLeadStats()).toEqual(expected);
  expect(state.queries.every((query) => query.filters.organization_id === "active-org")).toBe(true);
});

for (const cancel of [cancelComanda, cancelComandaWithStock, releaseStockForOrder]) {
  it(`${cancel.name}: viewing or editing orders cannot cancel or release stock`, async () => {
    state.allowed.add("orders.view");
    state.allowed.add("orders.edit");
    await expect(cancel("order-a")).rejects.toThrow("Permissão negada");
    expect(state.checks).toEqual(["orders.delete"]);
    expect(state.queries).toEqual([]);
    expect(state.writes).toEqual([]);
    expect(state.rpc).not.toHaveBeenCalled();
  });
}

it("uses the atomic cancellation boundary with the verified tenant and actor", async () => {
  state.allowed.add("orders.delete");
  await cancelComandaWithStock("order-a");
  expect(state.checks).toEqual(["orders.delete"]);
  expect(state.rpc).toHaveBeenCalledExactlyOnceWith("cancel_comanda_atomic", {
    p_org_id: "active-org", p_user_id: "user", p_order_id: "order-a",
  });
  expect(state.writes).toEqual([]);
  expect(state.queries).toEqual([]);
});

it("propagates a rejected atomic cancellation without an independent stock release or status write", async () => {
  state.allowed.add("orders.delete");
  state.rpc.mockResolvedValue({ data: null, error: new Error("Comanda não encontrada") });
  await expect(cancelComandaWithStock("foreign-order")).rejects.toThrow("Comanda não encontrada");
  expect(state.rpc).toHaveBeenCalledExactlyOnceWith("cancel_comanda_atomic", {
    p_org_id: "active-org", p_user_id: "user", p_order_id: "foreign-order",
  });
  expect(state.writes).toEqual([]);
});
