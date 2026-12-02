// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const sdk = vi.hoisted(() => ({ server: vi.fn(), browser: vi.fn() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: sdk.server }));
vi.mock("@supabase/ssr", () => ({ createBrowserClient: sdk.browser }));
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/client";
import { getSupabasePublicKey } from "@/lib/supabase/public-key";
import { getSupabaseSecretKey } from "@/lib/supabase/secret-key";
import { readSupabaseApiKey } from "../../../supabase/functions/_shared/api-keys";

beforeEach(() => {
  sdk.server.mockReset(); sdk.browser.mockReset();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "old-public");
  vi.stubEnv("SUPABASE_SECRET_KEY", "");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "old-private");
});
afterEach(() => vi.unstubAllEnvs());

it("switches browser and backend independently without copying the private key to the client", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "new-public");
  vi.stubEnv("SUPABASE_SECRET_KEY", "new-private");
  createClient(); createAdminClient();
  expect(sdk.browser.mock.calls[0]).toEqual(["http://127.0.0.1:54321", "new-public"]);
  expect(sdk.server.mock.calls[0]).toEqual([
    "http://127.0.0.1:54321", "new-private", { auth: { autoRefreshToken: false, persistSession: false } },
  ]);
});
it("preserves old local stacks and ignores blank replacement variables", () => {
  vi.stubEnv("SUPABASE_SECRET_KEY", "  ");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "  ");
  expect(getSupabasePublicKey()).toBe("old-public");
  expect(getSupabaseSecretKey()).toBe("old-private");
});
it("never substitutes a backend credential when the public configuration is missing", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
  vi.stubEnv("SUPABASE_SECRET_KEY", "private-only");
  expect(getSupabasePublicKey()).toBe("");
});
it("selects named Edge keys ahead of the legacy runtime values", () => {
  const env: Record<string, string> = {
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: "old-default", rotated: "new-private" }),
    SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: "new-public" }),
    BARBER_SUPABASE_SECRET_KEY_NAME: "rotated",
    SUPABASE_SERVICE_ROLE_KEY: "old-private",
    SUPABASE_ANON_KEY: "old-public",
  };
  expect(readSupabaseApiKey(name => env[name], "secret")).toBe("new-private");
  expect(readSupabaseApiKey(name => env[name], "publishable")).toBe("new-public");
});
it("allows legacy Edge keys only when no replacement map or named selection was configured", () => {
  const env: Record<string, string> = { SUPABASE_SERVICE_ROLE_KEY: "local-private", SUPABASE_ANON_KEY: "local-public" };
  expect(readSupabaseApiKey(name => env[name], "secret")).toBe("local-private");
  expect(readSupabaseApiKey(name => env[name], "publishable")).toBe("local-public");
  env.BARBER_SUPABASE_SECRET_KEY_NAME = "rotated";
  expect(() => readSupabaseApiKey(name => env[name], "secret")).toThrow("Configure SUPABASE_SECRET_KEYS");
});
it("fails closed on malformed, absent or empty selected replacement keys without exposing values", () => {
  for (const encoded of ["sensitive-input", "null", "[]", "{}", '{"default":false}', '{"default":" "}']) {
    const env: Record<string, string> = { SUPABASE_SECRET_KEYS: encoded, SUPABASE_SERVICE_ROLE_KEY: "old-private" };
    let message = "";
    try { readSupabaseApiKey(name => env[name], "secret"); }
    catch (error) { message = (error as Error).message; }
    expect(message).toMatch(/Configuração inválida|Chave selecionada indisponível/);
    expect(message).not.toContain("sensitive-input");
    expect(message).not.toContain("old-private");
  }
});
