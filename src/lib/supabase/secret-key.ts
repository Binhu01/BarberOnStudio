import "server-only";

/** Prefer the independently rotatable key; retain local/legacy compatibility. */
export function getSupabaseSecretKey(): string | undefined {
  return process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || undefined;
}
