/** Keep literal NEXT_PUBLIC_ lookups so Next.js can inline the public key. */
export function getSupabasePublicKey(): string {
  return process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || "";
}
