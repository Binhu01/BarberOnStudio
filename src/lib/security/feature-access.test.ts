// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  active: true,
  permission: true,
  enabled: true,
  error: false,
  throws: false,
  useAdmin: true,
  rpc: vi.fn(),
  writes: vi.fn(),
}));
vi.mock("react", () => ({ cache: (fn: unknown) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/organizations", () => {
  const getActiveOrganization = async () => state.active ? {
    org: { id: "verified-org", membership: { id: "member", user_id: "user", role: "OWNER" } },
  } : null;
  return { getActiveOrganization, getOrgFromHeader: getActiveOrganization };
});
vi.mock("@/lib/auth-user", () => ({ getUserIdFromHeader: async () => "user", getAuthenticatedUser: async () => ({ id: "user" }) }));
vi.mock("@/lib/tenant-rpc", () => ({ tenantRpc: async () => ({ data: null, error: null }) }));
vi.mock("next/server", async (original) => ({
  ...await original<typeof import("next/server")>(), connection: async () => {},
}));
vi.mock("@/lib/supabase/admin", () => {
  const db = {
    rpc: state.rpc,
    from(table: string) {
      const rows: Record<string, unknown> = {
        organization_roles: { id: "owner-role" },
        role_permissions: ["ai.view", "reports.view", "automations.manage", "integrations.manage", "customers.view"].map((key) => ({
          granted: state.permission, permissions: { permission_key: key },
        })),
        membership_permissions: [],
        subscriptions: { plan_version_id: "plan" },
        plan_entitlements: [{ feature_key: "ai.assistant", is_enabled: true, limit_value: 50, limit_unit: "queries_day" }],
      };
      const query = {
        select() { return this; }, eq() { return this; }, in() { return this; }, limit() { return this; },
        insert: state.writes, upsert: state.writes,
        single: async () => ({ data: rows[table], error: null }),
        maybeSingle: async () => ({ data: rows[table], error: null }),
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve({ data: rows[table], error: null }).then(resolve);
        },
      };
      return query;
    },
  };
  return { createAdminClient: () => state.useAdmin ? db : null, requireAdminClient: () => db, db };
});
vi.mock("@/lib/supabase/server", async () => {
  const { db } = await import("@/lib/supabase/admin") as unknown as {
    db: { rpc: typeof state.rpc; from: unknown };
  };
  return { createClient: async () => ({
    ...db, auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
  }) };
});

import { featureForPermission, hasFeatureAccess, requireFeatureAccess } from "@/lib/billing/feature-access";
import { checkPermission, requireOrganizationPermission } from "@/lib/permissions";
import { getOrganizationEntitlements } from "@/lib/billing/entitlements";
import { createIntegrationConnection } from "@/app/dashboard/integracoes/actions";
import { POST as configureWhatsapp } from "@/app/api/whatsapp/config/route";
import { POST as testWhatsapp } from "@/app/api/whatsapp/test-connection/route";

beforeEach(() => {
  state.active = true; state.permission = true; state.enabled = true;
  state.error = false; state.throws = false; state.useAdmin = true;
  state.writes.mockReset();
  state.rpc.mockReset();
  state.rpc.mockImplementation(async (name: string) => {
    if (state.throws) throw new Error("Unavailable database");
    if (name === "get_organization_entitlements") return { data: state.enabled ? [{feature_key:"ai.assistant",is_enabled:true,limit_value:50,limit_unit:"queries_day"}] : [], error: state.error ? new Error("Unavailable") : null };
    return { data: name === "has_permission" ? state.permission : state.enabled, error: state.error ? new Error("Unavailable") : null };
  });
});

it("maps premium permission groups without restricting unrelated modules", async () => {
  expect(featureForPermission("ai.view")).toBe("ai.assistant");
  expect(featureForPermission("whatsapp.manage")).toBe("integrations.whatsapp");
  expect(featureForPermission("automations.manage")).toBe("automations.rules");
  expect(featureForPermission("reports.export")).toBe("reports.basic");
  expect(featureForPermission("customers.view")).toBeUndefined();
  state.enabled = false;
  expect(await checkPermission("customers.view")).toBe(true);
  expect(state.rpc).not.toHaveBeenCalled();
});

it("checks the entitlement for the verified organization using the session client fallback", async () => {
  state.useAdmin = false;
  expect(await hasFeatureAccess("ai.assistant")).toBe(true);
  expect(state.rpc).toHaveBeenCalledWith("check_entitlement", { p_org_id: "verified-org", p_feature_key: "ai.assistant" });
});

it("never queries an entitlement for a caller-selected foreign tenant or absent membership", async () => {
  expect(await hasFeatureAccess("ai.assistant", "foreign-org")).toBe(false);
  state.active = false;
  expect(await hasFeatureAccess("ai.assistant")).toBe(false);
  expect(state.rpc).not.toHaveBeenCalled();
});

it("fails closed for disabled, expired, unavailable, or malformed entitlement results", async () => {
  state.enabled = false;
  expect(await hasFeatureAccess("ai.assistant")).toBe(false);
  await expect(requireFeatureAccess("ai.assistant")).rejects.toThrow("assinatura atual");
  state.enabled = true; state.error = true;
  expect(await hasFeatureAccess("ai.assistant")).toBe(false);
  state.error = false; state.throws = true;
  expect(await hasFeatureAccess("ai.assistant")).toBe(false);
  state.throws = false;
  state.rpc.mockResolvedValue({ data: "true", error: null });
  expect(await hasFeatureAccess("ai.assistant")).toBe(false);
});

it("requires both role permission and the subscribed feature in both server permission helpers", async () => {
  state.enabled = false;
  expect(await checkPermission("ai.view")).toBe(false);
  await expect(requireOrganizationPermission("ai.view")).rejects.toThrow("assinatura atual");
  state.enabled = true;
  expect(await checkPermission("ai.view")).toBe(true);
  expect((await requireOrganizationPermission("ai.view")).id).toBe("verified-org");
  state.permission = false;
  expect(await checkPermission("ai.view")).toBe(false);
  await expect(requireOrganizationPermission("ai.view")).rejects.toThrow("Permissão negada");
});

it("does not expose expired entitlements from a stale subscription status", async () => {
  state.enabled = false;
  expect(await getOrganizationEntitlements()).toEqual({});
  state.enabled = true;
  expect((await getOrganizationEntitlements())["ai.assistant"]).toMatchObject({ is_enabled: true, limit_value: 50 });
});

for (const provider of ["whatsapp_meta", "instagram"] as const) {
  it(`rejects ${provider} activation before writing when its feature is disabled`, async () => {
    state.enabled = false;
    await expect(createIntegrationConnection({ provider, name: "Test", config: {}, is_active: true })).rejects.toThrow("assinatura atual");
    expect(state.writes).not.toHaveBeenCalled();
  });
}

it("blocks WhatsApp configuration and provider requests before effects when its feature is disabled", async () => {
  state.enabled = false;
  const fetch = vi.spyOn(globalThis, "fetch");
  try {
    expect((await configureWhatsapp(new Request("http://localhost/api/whatsapp/config", { method: "POST", body: "{}" }))).status).toBe(403);
    const response = await testWhatsapp(new Request("http://localhost/api/whatsapp/test-connection", { method: "POST", body: "{}" }));
    expect(response.ok).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(state.writes).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});
