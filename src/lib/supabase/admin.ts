import 'server-only';
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from '@/types/database.generated';
import { getSupabaseSecretKey } from './secret-key';

/**
 * Cliente Supabase com service_role key para operações no servidor.
 * Bypassa RLS completamente — usar APENAS em server actions/rotas API
 * onde a sessão, a organização e a permissão foram verificadas no servidor.
 *
 * Retorna null se nenhuma chave privada estiver configurada,
 * permitindo fallback graceful em vez de crash.
 */
export function createAdminClient(): SupabaseClient<Database> | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = getSupabaseSecretKey();

  if (!url || !key) {
    console.warn(
      "[admin] Chave privada do Supabase não configurada — admin client indisponível"
    );
    return null;
  }

  return createClient<Database>(url, key, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

/**
 * Cria admin client ou lança erro descritivo.
 * Usar em contexts onde a ausência da chave é um erro fatal (ex: server actions).
 */
export function requireAdminClient(): SupabaseClient<Database> {
  const client = createAdminClient();
  if (!client) {
    throw new Error(
      "Configure SUPABASE_SECRET_KEY (ou SUPABASE_SERVICE_ROLE_KEY no ambiente legado/local) no servidor."
    );
  }
  return client;
}
