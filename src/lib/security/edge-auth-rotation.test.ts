// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
type Handler = (request: Request) => Promise<Response>;
const mock = vi.hoisted(() => ({ client: vi.fn(), getUser: vi.fn(), single: vi.fn(), rpc: vi.fn(), network: vi.fn() }));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({ createClient: mock.client }));
let checkout: Handler, webhook: Handler;
const env: Record<string, string> = {
  SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "replacement-public" }),
  SUPABASE_SECRET_KEYS: JSON.stringify({ rotated: "replacement-private" }),
  BARBER_SUPABASE_SECRET_KEY_NAME: "rotated",
  MP_WEBHOOK_SECRET: "local-signing-fixture", MP_ACCESS_TOKEN: "local-provider-fixture",
};
beforeAll(async () => {
  let handler: Handler;
  vi.stubGlobal("Deno", { env: { get: (name: string) => env[name] }, serve: (value: Handler) => { handler = value; } });
  const checkoutModule = "../../../supabase/functions/criar-pagamento/index.ts";
  const webhookModule = "../../../supabase/functions/pagamento-webhook/index.ts";
  await import(checkoutModule); checkout = handler!;
  await import(webhookModule); webhook = handler!;
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  mock.client.mockReset(); mock.getUser.mockReset(); mock.single.mockReset(); mock.rpc.mockReset(); mock.network.mockReset();
  vi.stubGlobal("fetch", mock.network);
  mock.client.mockImplementation(() => ({
    auth: { getUser: mock.getUser }, rpc: mock.rpc,
    from: () => ({ select() { return this; }, eq() { return this; }, single: mock.single }),
  }));
  mock.getUser.mockResolvedValue({ data: { user: null }, error: null });
  mock.rpc.mockResolvedValue({ error: null });
});
function request(authorization?: string, extra = {}) {
  return new Request("http://localhost/functions/criar-pagamento", {
    method: "POST", headers: authorization ? { Authorization: authorization } : {},
    body: JSON.stringify({ pedido_id: "local-order", retorno_url: "http://localhost:3000/return", ...extra }),
  });
}
it("rejects missing authorization and a public API key without consulting the database or provider", async () => {
  expect((await checkout(request())).status).toBe(401);
  expect((await checkout(request("replacement-public"))).status).toBe(401);
  expect(mock.client).not.toHaveBeenCalled(); expect(mock.network).not.toHaveBeenCalled();
});
it("verifies a bearer session instead of trusting its presence or a replacement API key", async () => {
  expect((await checkout(request("Bearer fabricated"))).status).toBe(401);
  expect(mock.getUser).toHaveBeenCalledOnce(); expect(mock.network).not.toHaveBeenCalled();
  expect(mock.client).toHaveBeenCalledWith(env.SUPABASE_URL, "replacement-public", { global: { headers: { Authorization: "Bearer fabricated" } } });
});
it("rejects an inaccessible order even for an authenticated caller", async () => {
  mock.getUser.mockResolvedValue({ data: { user: { id: "local-user" } }, error: null });
  mock.single.mockResolvedValue({ data: null, error: { message: "RLS denied" } });
  expect((await checkout(request("Bearer verified-user"))).status).toBe(404);
  expect(mock.network).not.toHaveBeenCalled();
});
it("keeps the authoritative amount when checkout uses the new public key", async () => {
  mock.getUser.mockResolvedValue({ data: { user: { id: "local-user" } }, error: null });
  mock.single.mockResolvedValue({ data: { id: "local-order", total: 35, status: "draft", document_number: "LOCAL" }, error: null });
  mock.network.mockResolvedValue(Response.json({ init_point: "http://localhost:3000/provider-fixture" }));
  expect((await checkout(request("Bearer verified-user", { total: 1 }))).status).toBe(200);
  expect(JSON.parse(mock.network.mock.calls[0][1].body).items[0].unit_price).toBe(35);
});
it("rejects unsigned provider notifications before creating a privileged client", async () => {
  expect((await webhook(new Request("http://localhost/functions/webhook", { method: "POST", body: '{"data":{"id":"123"}}' }))).status).toBe(401);
  expect(mock.network).not.toHaveBeenCalled(); expect(mock.client).not.toHaveBeenCalled();
});
it("accepts a real HMAC without a Supabase bearer and uses the selected replacement secret", async () => {
  const ts = String(Math.floor(Date.now() / 1000));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.MP_WEBHOOK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`id:123;request-id:local-request;ts:${ts};`));
  const signature = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, "0")).join("");
  mock.network.mockResolvedValue(Response.json({ id: 123, external_reference: "local-order", transaction_amount: 35, currency_id: "BRL", status: "approved" }));
  const response = await webhook(new Request("http://localhost/functions/webhook?data.id=123", {
    method: "POST", headers: { "x-signature": `ts=${ts},v1=${signature}`, "x-request-id": "local-request" }, body: '{"data":{"id":"123"}}',
  }));
  expect(response.status).toBe(200);
  expect(mock.client).toHaveBeenCalledWith(env.SUPABASE_URL, "replacement-private", { auth: { persistSession: false, autoRefreshToken: false } });
  expect(mock.rpc).toHaveBeenCalledWith("apply_order_provider_payment", expect.objectContaining({ p_amount: 35, p_order_id: "local-order" }));
});
