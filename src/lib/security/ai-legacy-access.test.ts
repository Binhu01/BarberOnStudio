// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  allowed: true, checks: [] as string[], reserve: vi.fn(), complete: vi.fn(), from: vi.fn(),
}));
vi.mock("@/lib/permissions", () => ({
  requireOrganizationPermission: async (key: string) => {
    state.checks.push(key);
    if (!state.allowed) throw new Error("Recurso indisponível na assinatura atual");
    return { id: "org" };
  },
}));
vi.mock("@/lib/organizations", () => ({
  getActiveOrganization: async () => ({ org: { id: "org", membership: { id: "member" } } }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
  from: state.from, rpc: async () => ({ data: null, error: null }),
}) }));
vi.mock("@/lib/ai/quota", () => ({ reserveAiRequest: state.reserve }));
vi.mock("@/lib/ai/provider", () => ({
  isAiConfigured: () => true, chatCompletion: state.complete, streamChatCompletion: vi.fn(),
}));
import { generateInsight } from "@/lib/ai/chat-service";
import { executeAiTool } from "@/lib/ai/tools";

beforeEach(() => {
  state.allowed = true; state.checks = [];
  state.reserve.mockReset(); state.complete.mockReset(); state.from.mockReset();
  state.reserve.mockResolvedValue(true);
  state.complete.mockResolvedValue({ content: "Insight", inputTokens: 1, outputTokens: 1 });
});

it("gates legacy insights and exported tools before provider costs or business queries", async () => {
  state.allowed = false;
  await expect(generateInsight("test", "org", "user")).rejects.toThrow("assinatura atual");
  await expect(executeAiTool("get_customers", {})).rejects.toThrow("assinatura atual");
  expect(state.reserve).not.toHaveBeenCalled();
  expect(state.complete).not.toHaveBeenCalled();
  expect(state.from).not.toHaveBeenCalled();
});

it("rejects caller-supplied insight identities that differ from the verified session", async () => {
  await expect(generateInsight("test", "foreign-org", "user")).rejects.toThrow("Contexto da IA inválido");
  await expect(generateInsight("test", "org", "foreign-user")).rejects.toThrow("Contexto da IA inválido");
  expect(state.reserve).not.toHaveBeenCalled();
  expect(state.complete).not.toHaveBeenCalled();
});

it("reserves atomic quota before generating an insight and blocks exhausted quota", async () => {
  state.reserve.mockResolvedValue(false);
  await expect(generateInsight("test", "org", "user")).rejects.toThrow("Limite de uso atingido");
  expect(state.complete).not.toHaveBeenCalled();
  state.reserve.mockResolvedValue(true);
  expect(await generateInsight("test", "org", "user")).toBe("Insight");
  expect(state.reserve).toHaveBeenCalledTimes(2);
  expect(state.complete).toHaveBeenCalledTimes(1);
  expect(state.checks).toEqual(["ai.view", "ai.manage", "ai.view", "ai.manage"]);
});
