// @vitest-environment node
import { expect, it } from "vitest";
import { queryAll } from "./query-all";
it("reads all pages, including an exact page boundary", async () => {
  for (const count of [0, 500, 1105]) {
    const rows = Array.from({ length: count }, (_, id) => ({ id }));
    const result = await queryAll({
      range: async (from, to) => ({ data: rows.slice(from, to + 1), error: null }),
    });
    expect(result.data).toEqual(rows);
  }
});
it("rejects an error on a later page instead of returning a partial total", async () => {
  const failure = new Error("DB unavailable");
  await expect(
    queryAll({
      range: async (from) =>
        from === 0
          ? { data: Array(500).fill(1) as number[], error: null }
          : { data: null, error: failure },
    }),
  ).rejects.toThrow("DB unavailable");
});
