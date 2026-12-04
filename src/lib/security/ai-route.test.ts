// @vitest-environment node
import { beforeEach, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
const conversation = "10000000-0000-4000-8000-000000000001",
  messageId = "10000000-0000-4000-8000-000000000002";
const mock = vi.hoisted(() => ({
  allowed: true,
  manage: true,
  found: false,
  saveError: false,
  eq: vi.fn(),
  order: vi.fn(),
  configured: vi.fn(),
  stream: vi.fn(),
  tool: vi.fn(),
  reserve: vi.fn(),
  inserts: [] as Record<string, unknown>[],
  history: [] as { role: string; content: unknown }[],
}));
vi.mock("@/lib/supabase/admin", () => ({
  requireAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      expect(name).toBe("save_ai_assistant_message");
      mock.inserts.push(args);
      return { error: mock.saveError ? new Error("db failed") : null };
    },
  }),
}));
vi.mock("@/lib/permissions", () => ({
  checkPermission: async (key: string) => mock.allowed && (key !== "ai.manage" || mock.manage),
}));
vi.mock("@/lib/organizations", () => ({
  getActiveOrganization: async () => ({ org: { id: "local-org" } }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: "local-user" } } }) },
    rpc: async () => ({ data: true, error: null }),
    from: (table: string) => {
      let excluded: unknown;
      const query = {
        select() {
          return this;
        },
        eq(...args: unknown[]) {
          mock.eq(...args);
          return this;
        },
        neq(_key: string, id: unknown) {
          excluded = id;
          return this;
        },
        lte() {
          return this;
        },
        is() {
          return this;
        },
        order(...args: unknown[]) {
          mock.order(...args);
          return this;
        },
        limit() {
          return this;
        },
        single: async () => ({
          data: mock.found
            ? table === "ai_conversations"
              ? { id: "conversation", organization_id: "local-org" }
              : {
                  id: "10000000-0000-4000-8000-000000000002",
                  content: "Local test",
                  created_at: "2026-12-01T12:00:00Z",
                }
            : null,
          error: null,
        }),
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(
            {
                  data: [
                    {
                      id: "10000000-0000-4000-8000-000000000002",
                      role: "user",
                      content: "Local test",
                    },
                    { id: "older-assistant", role: "assistant", content: "Older response", assistant_verified_at: "2026-12-01T11:00:00Z" },
                    { id: "unknown-assistant", role: "assistant", content: "Previous unverified response", assistant_verified_at: null },
                    { id: "older-user", role: "user", content: "Older question" },
                  ].filter((row) => row.id !== excluded),
                  error: null,
                },
          ).then(resolve);
        },
      };
      return query;
    },
  }),
}));
vi.mock("@/lib/ai/provider", () => ({
  isAiConfigured: mock.configured,
  streamChatCompletion: mock.stream,
}));
vi.mock("@/lib/ai/tools", () => ({ AI_TOOLS: [], executeAiTool: mock.tool }));
vi.mock("@/lib/ai/quota", () => ({ reserveAiRequest: mock.reserve }));
import { POST } from "@/app/api/intelligence/chat/route";
beforeEach(() => {
  mock.allowed = true;
  mock.manage = true;
  mock.found = false;
  mock.saveError = false;
  mock.inserts = [];
  mock.history = [];
  mock.eq.mockReset();
  mock.order.mockReset();
  mock.stream.mockReset();
  mock.tool.mockReset();
  mock.reserve.mockReset().mockResolvedValue(true);
  mock.configured.mockReturnValue(true);
  mock.stream.mockImplementation(async ({ messages, callbacks }) => {
    mock.history = structuredClone(messages);
    callbacks.onTextDelta("Resposta local");
  });
});
function request(body: unknown) {
  return new NextRequest("http://localhost/api/intelligence/chat", {
    method: "POST",
    body: JSON.stringify(body),
  });
}
const input = { conversation_id: conversation, user_message_id: messageId, message: "Local test" };
it("rejects chat without AI permission before contacting the provider", async () => {
  mock.allowed = false;
  expect((await POST(request({}))).status).toBe(403);
  expect(mock.stream).not.toHaveBeenCalled();
});
it("requires the management permission to send, even when viewing is allowed", async () => {
  mock.manage = false;
  expect((await POST(request(input))).status).toBe(403);
  expect(mock.stream).not.toHaveBeenCalled();
});
it("rejects oversized chat requests", async () => {
  expect((await POST(request({ message: "x".repeat(70000) }))).status).toBe(413);
  expect(mock.stream).not.toHaveBeenCalled();
});
it("validates identifiers and text", async () => {
  expect((await POST(request({ conversation_id: "bad", message: "" }))).status).toBe(400);
  expect(mock.stream).not.toHaveBeenCalled();
});
it("scopes ownership to the selected organization", async () => {
  expect((await POST(request(input))).status).toBe(404);
  expect(mock.eq).toHaveBeenCalledWith("user_id", "local-user");
  expect(mock.eq).toHaveBeenCalledWith("organization_id", "local-org");
  expect(mock.stream).not.toHaveBeenCalled();
});
it("uses recent chronological history, includes the current message once and saves one response", async () => {
  mock.found = true;
  const response = await POST(request(input));
  expect(response.status).toBe(200);
  expect(await response.text()).toContain('"type":"done"');
  expect(mock.history).toEqual([
    { role: "user", content: "Older question" },
    { role: "assistant", content: "Older response" },
    { role: "user", content: "Local test" },
  ]);
  expect(mock.order).toHaveBeenCalledWith("created_at", { ascending: false });
  expect(mock.inserts).toHaveLength(1);
  expect(mock.inserts[0]).toMatchObject({ p_org_id: "local-org", p_user_id: "local-user", p_conversation_id: conversation, p_content: "Resposta local" });
});
it("reports persistence failure instead of claiming that the answer completed", async () => {
  mock.found = true;
  mock.saveError = true;
  const response = await POST(request(input));
  const body = await response.text();
  expect(body).toContain("Não foi possível concluir a resposta da IA.");
  expect(body).not.toContain('"type":"done"');
});
it("pairs a tool call and its data using the provider protocol", async () => {
  mock.found = true;
  const result = [{ id: "local-client", name: "Cliente Local" }];
  mock.tool.mockResolvedValue({ result });
  mock.stream.mockImplementationOnce(async ({ callbacks }) => {
    callbacks.onToolUse("get_customers", "toolu_local", { search: "Cliente Local" });
  });
  const response = await POST(request(input));
  expect(await response.text()).toContain('"type":"done"');
  expect(mock.history.slice(-2)).toEqual([
    { role: "assistant", content: [{ type: "tool_use", id: "toolu_local", name: "get_customers", input: { search: "Cliente Local" } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_local", content: JSON.stringify(result) }] },
  ]);
});
it("rejects exhausted or replayed requests before contacting the provider", async () => {
  mock.found = true;
  mock.reserve.mockResolvedValue(false);
  expect((await POST(request(input))).status).toBe(429);
  expect(mock.reserve).toHaveBeenCalledWith(messageId);
  expect(mock.stream).not.toHaveBeenCalled();
});
