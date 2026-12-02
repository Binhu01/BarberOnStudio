// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({
  tables: [] as string[],
  insert: vi.fn(),
  rows: [] as Record<string, unknown>[],
}));
vi.mock("@/lib/permissions", () => ({ requirePermission: async () => {} }));
vi.mock("@/lib/organizations", () => ({
  getActiveOrganization: async () => ({
    org: { id: "org-a", membership: { id: "member", user_id: "user", role: "OWNER" } },
  }),
}));
vi.mock("@/lib/ai/provider", () => ({ isAiConfigured: () => false }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  requireAdminClient: () => ({
    from: (table: string) => {
      mock.tables.push(table);
      if (table !== "ai_conversations") throw new Error("Unexpected table " + table);
      const filters: Record<string, unknown> = {};
      const result = () => ({
        data: mock.rows.filter((row) =>
          Object.entries(filters).every(([key, value]) => row[key] === value),
        ),
        error: null,
      });
      const query = {
        select() {
          return this;
        },
        eq(key: string, value: unknown) {
          filters[key] = value;
          return this;
        },
        is() {
          return this;
        },
        order() {
          return this;
        },
        limit() {
          return this;
        },
        delete() {
          return this;
        },
        insert: mock.insert,
        single: async () => ({ ...result(), data: result().data[0] ?? null }),
        maybeSingle: async () => ({ ...result(), data: result().data[0] ?? null }),
        then(resolve: (value: unknown) => unknown) {
          return Promise.resolve(result()).then(resolve);
        },
      };
      return query;
    },
  }),
}));
import {
  getConversations,
  getConversationById,
  getMessages,
  deleteConversation,
  saveUserMessage,
} from "@/app/dashboard/intelligence/actions";
beforeEach(() => {
  mock.tables = [];
  mock.insert.mockReset();
  mock.rows = [
    { id: "own-a", organization_id: "org-a", user_id: "user" },
    { id: "own-b", organization_id: "org-b", user_id: "user" },
    { id: "other", organization_id: "org-a", user_id: "other" },
  ];
});
it("uses the selected organization rather than requiring a single membership", async () => {
  expect((await getConversations()).map((row) => row.id)).toEqual(["own-a"]);
});
it("fetches a conversation directly while still rejecting a foreign tenant", async () => {
  expect((await getConversationById("own-a"))?.id).toBe("own-a");
  expect(await getConversationById("own-b")).toBeNull();
});
it("rejects messages from another organization before reading their content", async () => {
  await expect(getMessages("own-b")).rejects.toThrow("Conversa não encontrada");
  expect(mock.tables).toEqual(["ai_conversations"]);
});
it("does not delete messages of a conversation belonging to another user", async () => {
  await expect(deleteConversation("other")).rejects.toThrow("Conversa não encontrada");
  expect(mock.tables).toEqual(["ai_conversations"]);
});
it("deletes the authorized conversation and relies on the database cascade for messages", async () => {
  await deleteConversation("own-a");
  expect(mock.tables).toEqual(["ai_conversations"]);
});
it("rejects blank content before any write", async () => {
  await expect(saveUserMessage("10000000-0000-4000-8000-000000000001", "   ")).rejects.toThrow();
  expect(mock.insert).not.toHaveBeenCalled();
});
