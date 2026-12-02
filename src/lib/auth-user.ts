import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';

/** Identity comes exclusively from the verified Supabase session. */
export const getAuthenticatedUser = cache(async () => {
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  return error ? null : user;
});

export async function requireAuthenticatedUser() {
  const user = await getAuthenticatedUser();
  if (!user) throw new Error('Usuário não autenticado');
  return user;
}

/** Compatibility name; request headers never establish identity. */
export async function getUserIdFromHeader(): Promise<string> {
  return (await requireAuthenticatedUser()).id;
}
