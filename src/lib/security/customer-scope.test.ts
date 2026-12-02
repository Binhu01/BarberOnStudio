// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  active: true,
  authenticated: true,
  permissionError: false,
  permission: true,
  checked: [] as Record<string, unknown>[],
  writes: [] as {
    table: string;
    values: Record<string, unknown>;
    filters: Record<string, unknown>;
  }[],
}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "suspended-org" }) }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: state.authenticated ? { id: "user" } : null },
        error: null,
      }),
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => {
  const db = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      state.checked.push(args);
      return {
        data:
          name === "has_permission" &&
          args.p_org_id === "active-org" &&
          state.active &&
          state.authenticated &&
          state.permission,
        error: state.permissionError ? { message: "timeout" } : null,
      };
    },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      let values: Record<string, unknown> | undefined;
      const rows = () => {
        if (table === "memberships")
          return [
            {
              id: "member-a",
              organization_id: "active-org",
              user_id: "user",
              role: "OWNER",
              status: state.active ? "active" : "suspended",
              created_at: "2026-12-01",
              organizations: { id: "active-org", name: "A", slug: "a" },
            },
            {
              id: "member-b",
              organization_id: "suspended-org",
              user_id: "user",
              role: "OWNER",
              status: "suspended",
              created_at: "2026-11-01",
              organizations: { id: "suspended-org", name: "B", slug: "b" },
            },
          ].filter((row) =>
            Object.entries(filters).every(([key, value]) => row[key as keyof typeof row] === value),
          );
        if (table === "organization_roles") return [{ id: "owner-role" }];
        if (table === "role_permissions")
          return ["view", "create", "edit", "delete"].map((action) => ({
            granted: true,
            permissions: { permission_key: "customers." + action },
          }));
        if (table === "membership_permissions") return [];
        if (table === "customers") {
          if (values) {
            state.writes.push({ table, values, filters: { ...filters } });
            return [{ id: "customer-a", ...values }];
          }
          return [
            { id: "customer-a", organization_id: "active-org", status: "active" },
            { id: "customer-b", organization_id: "suspended-org", status: "inactive" },
          ].filter((row) =>
            Object.entries(filters).every(
              ([key, value]) => value === null || row[key as keyof typeof row] === value,
            ),
          );
        }
        throw new Error("Unexpected table: " + table);
      };
      const query = {
        select() {
          return this;
        },
        eq(key: string, value: unknown) {
          filters[key] = value;
          return this;
        },
        is(key: string, value: unknown) {
          filters[key] = value;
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
        insert(data: Record<string, unknown>) {
          values = data;
          return this;
        },
        update(data: Record<string, unknown>) {
          values = data;
          return this;
        },
        async single() {
          return { data: rows()[0] ?? null, error: null };
        },
        async maybeSingle() {
          return this.single();
        },
        then(resolve: (value: unknown) => unknown) {
          const data = rows();
          return Promise.resolve({ data, count: data.length, error: null }).then(resolve);
        },
      };
      return query;
    },
  };
  return { createAdminClient: () => db, requireAdminClient: () => db };
});
import {
  createCustomer,
  getCustomers,
  getCustomerById,
  getCustomerStats,
  updateCustomer,
  archiveCustomer,
} from "@/app/dashboard/clientes/actions";
import { createCustomerSchema, updateCustomerSchema } from "@/app/dashboard/clientes/schemas";
const input = {
  name: "Cliente de teste",
  customer_type: "pf" as const,
  status: "active" as const,
  email: "",
};
beforeEach(() => {
  state.active = true;
  state.authenticated = true;
  state.permissionError = false;
  state.permission = true;
  state.checked = [];
  state.writes = [];
});

it("uses the active authorized organization even when the cookie points at a suspended membership", async () => {
  await createCustomer(input);
  expect(state.writes).toHaveLength(1);
  expect(state.writes[0].values).toMatchObject({ organization_id: "active-org", email: null });
  expect((await getCustomers({})).customers.map((row) => row.id)).toEqual(["customer-a"]);
  expect(
    state.checked.every((args) => args.p_org_id === "active-org" && args.p_user_id === "user"),
  ).toBe(true);
});
it("fails closed if the scoped permission is denied or its lookup fails", async () => {
  state.permission = false;
  await expect(createCustomer(input)).rejects.toThrow("Permissão negada");
  state.permission = true;
  state.permissionError = true;
  await expect(createCustomer(input)).rejects.toThrow("verificar as permissões");
  expect(state.writes).toEqual([]);
});
it("does not authorize customer operations without an active membership or verified session", async () => {
  state.active = false;
  await expect(createCustomer(input)).rejects.toThrow("Permissão negada");
  state.active = true;
  state.authenticated = false;
  await expect(createCustomer(input)).rejects.toThrow("Permissão negada");
  expect(state.writes).toEqual([]);
});
it("rejects foreign statistics and customer IDs", async () => {
  await expect(getCustomerStats("suspended-org")).rejects.toThrow("Organização inválida");
  expect(await getCustomerById("customer-b")).toBeNull();
  expect(await updateCustomer("customer-b", { name: "Forbidden" })).toEqual({
    error: "Cliente não encontrado.",
  });
  expect(await archiveCustomer("customer-b")).toEqual({ error: "Cliente não encontrado." });
  expect(state.writes).toEqual([]);
});
it("scopes the update and archive statements themselves to the authorized organization", async () => {
  await updateCustomer("customer-a", { name: "Atualizado" });
  await archiveCustomer("customer-a");
  expect(state.writes).toHaveLength(2);
  expect(
    state.writes.every(
      (write) =>
        write.filters.organization_id === "active-org" && write.filters.id === "customer-a",
    ),
  ).toBe(true);
});
it("normalizes an empty optional email while rejecting malformed addresses", () => {
  for (const email of ["", "   ", null, undefined])
    expect(createCustomerSchema.parse({ ...input, email }).email).toBe(
      email === undefined ? undefined : null,
    );
  expect(createCustomerSchema.parse({ ...input, email: " teste@example.invalid " }).email).toBe(
    "teste@example.invalid",
  );
  expect(createCustomerSchema.safeParse({ ...input, email: "invalid" }).success).toBe(false);
  expect(updateCustomerSchema.parse({ name: "Atualizado" })).not.toHaveProperty("email");
});
