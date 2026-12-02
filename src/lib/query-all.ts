/** Read every page before calculating totals; a failed page must not become a partial total. */
export async function queryAll<T>(query: {
  range(
    from: number,
    to: number,
  ): PromiseLike<{ data: T[] | null; error: unknown; count?: number | null }>;
}) {
  const data: T[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    const page = await query.range(offset, offset + pageSize - 1);
    if (page.error) throw page.error;
    if (!page.data) throw new Error("Consulta não retornou os dados esperados");
    data.push(...page.data);
    if (page.data.length < pageSize) return { data, error: null, count: page.count ?? data.length };
  }
}
