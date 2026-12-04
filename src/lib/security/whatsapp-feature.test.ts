// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.generated";
import { encryptSecret } from "@/lib/security/secrets";

const state = vi.hoisted(() => ({
  jobOrg: "job-org", enabled: true, error: false, rpc: vi.fn(),
}));
vi.mock("@/lib/security/local-test-mode", () => ({ requireExternalServices: () => {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({
  rpc: state.rpc,
  from: () => ({
    select() { return this; }, eq() { return this; },
    maybeSingle: async () => ({ data: { organization_id: state.jobOrg }, error: null }),
  }),
}) }));
import { processNotificationLog } from "@/lib/notifications/whatsapp-sender";

const job = {
  id: "job", organization_id: "job-org", channel: "whatsapp", recipient_phone: "11999999999",
  recipient_email: null, metadata: { message_body: "Local test" }, retry_count: 0, max_retries: 3,
};
let updates: Record<string, unknown>[];
let configReads: number;
const provider = vi.fn();
let notice: { name: string; phone: string; parameters: string[] } | null;
const dbFetch = vi.fn(async (request: RequestInfo | URL, init?: RequestInit) => {
  const url = String(request);
  if (url.includes("/rpc/claim_notification")) return Response.json(true);
  if (url.includes("/rpc/get_whatsapp_notice_payload")) return Response.json(notice);
  if (url.includes("/notification_logs") && init?.method === "PATCH") {
    updates.push(JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  }
  if (url.includes("/whatsapp_config")) {
    configReads++;
    return Response.json({ access_token_encrypted: encryptSecret("local-token"), phone_number_id: "123", is_active: true });
  }
  throw new Error("Unexpected test database request: " + url);
});
function database() {
  return createClient<Database>("http://127.0.0.1:54321", "local-only", {
    global: { fetch: dbFetch }, auth: { persistSession: false, autoRefreshToken: false },
  });
}
beforeEach(() => {
  state.jobOrg = "job-org"; state.enabled = true; state.error = false;
  state.rpc.mockReset();
  state.rpc.mockImplementation(async () => ({ data: state.enabled, error: state.error ? new Error("Unavailable") : null }));
  updates = []; configReads = 0;
  notice = null;
  provider.mockReset(); provider.mockResolvedValue(Response.json({ messages: [{ id: "message" }] }));
});

it("does not send or decrypt configuration for an expired or unavailable plan", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(provider);
  try {
    for (const unavailable of ["disabled", "error"]) {
      state.enabled = unavailable !== "disabled"; state.error = unavailable === "error";
      expect((await processNotificationLog(database(), job)).success).toBe(false);
    }
    expect(provider).not.toHaveBeenCalled();
    expect(configReads).toBe(0);
    expect(updates).toHaveLength(2);
    expect(updates.every((update) => update.status === "failed")).toBe(true);
  } finally { fetch.mockRestore(); }
});

it("binds the entitlement to the persisted job tenant instead of trusting a changed argument", async () => {
  state.jobOrg = "foreign-org";
  expect((await processNotificationLog(database(), job)).success).toBe(false);
  expect(state.rpc).not.toHaveBeenCalled();
  expect(configReads).toBe(0);
});

it("sends an authorized queued message after checking the job's subscribed feature", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(provider);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"));
  try {
    expect(await processNotificationLog(database(), job)).toEqual({ success: true });
    expect(state.rpc).toHaveBeenCalledWith("check_entitlement", { p_org_id: "job-org", p_feature_key: "integrations.whatsapp" });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(updates).toContainEqual(expect.objectContaining({ status: "sent", provider_message_id: "message" }));
  } finally { fetch.mockRestore(); vi.unstubAllEnvs(); }
});

it("sends a transactional template with positional parameters and records Meta's acceptance", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(provider);
  vi.stubEnv("INTEGRATION_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"));
  notice = { name: "reserva_confirmada", phone: "5511999999999", parameters: ["Cliente", "Corte", "03/12 às 15:00"] };
  try {
    expect(await processNotificationLog(database(), { ...job, event_type: "appointment_confirmed", whatsapp_notice_key: "confirm:test" })).toEqual({ success: true });
    const [url, request] = provider.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v25.0/123/messages");
    expect(JSON.parse(request.body)).toEqual({
      messaging_product: "whatsapp", recipient_type: "individual", to: notice.phone, type: "template",
      template: { name: notice.name, language: { code: "pt_BR" },
        components: [{ type: "body", parameters: notice.parameters.map(text => ({ type: "text", text })) }] },
    });
    expect(updates).toContainEqual(expect.objectContaining({status:"sent",provider_message_id:"message"}));
  } finally { fetch.mockRestore(); vi.unstubAllEnvs(); }
});

it("cancels a revoked or legacy transactional notice without free-text fallback", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(provider);
  try {
    expect((await processNotificationLog(database(), { ...job, event_type: "appointment_confirmed", whatsapp_notice_key: "confirm:test" })).success).toBe(false);
    expect((await processNotificationLog(database(), { ...job, event_type: "subscription_expiring" })).success).toBe(false);
    expect(provider).not.toHaveBeenCalled();
    expect(configReads).toBe(0);
    expect(updates).toEqual([expect.objectContaining({status:"cancelled"}),expect.objectContaining({status:"cancelled"})]);
  } finally { fetch.mockRestore(); }
});
