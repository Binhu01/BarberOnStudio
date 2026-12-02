/** Fail explicitly when a required report identifier is absent. */
export function requiredValue<T>(value: T | null | undefined, field: string): T {
  if (value === null || value === undefined) throw new Error(`Campo obrigatório ausente: ${field}`);
  return value;
}
