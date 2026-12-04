export function containsTextPattern(search: string) {
  const literal = search.trim().slice(0, 160).replace(/[\\%_*]/g, "\\$&");
  return `%${literal}%`;
}

export function quoteLogicalFilterValue(value: string) {
  return `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

export function containsTextFilter(search: string, columns: readonly string[]) {
  const value = quoteLogicalFilterValue(containsTextPattern(search));
  return columns.map((column) => `${column}.ilike.${value}`).join(",");
}
