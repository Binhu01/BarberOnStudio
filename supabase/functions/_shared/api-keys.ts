type ReadEnv = (name: string) => string | undefined;

/** New hosted keys are JSON maps; old local stacks still expose plain JWTs. */
export function readSupabaseApiKey(read: ReadEnv, kind: "publishable" | "secret"): string {
  const mapVariable = kind === "secret" ? "SUPABASE_SECRET_KEYS" : "SUPABASE_PUBLISHABLE_KEYS";
  const nameVariable = kind === "secret" ? "BARBER_SUPABASE_SECRET_KEY_NAME" : "BARBER_SUPABASE_PUBLISHABLE_KEY_NAME";
  const legacyVariable = kind === "secret" ? "SUPABASE_SERVICE_ROLE_KEY" : "SUPABASE_ANON_KEY";
  const name = read(nameVariable)?.trim() || "default";
  const encoded = read(mapVariable)?.trim();
  if (encoded) {
    let keys: unknown;
    try { keys = JSON.parse(encoded); }
    catch { throw new Error(`Configuração inválida: ${mapVariable}`); }
    if (keys && typeof keys === "object" && !Array.isArray(keys) && Object.hasOwn(keys, name)) {
      const value = (keys as Record<string, unknown>)[name];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    // A configured map must not silently reuse a compromised legacy key.
    throw new Error(`Chave selecionada indisponível em ${mapVariable}`);
  }
  if (name !== "default") throw new Error(`Configure ${mapVariable} para selecionar uma chave por nome`);
  const legacy = read(legacyVariable)?.trim();
  if (!legacy) throw new Error(`Configure ${mapVariable} ou ${legacyVariable}`);
  return legacy;
}
