const { createClient } = require('@supabase/supabase-js');

function requireEnv(name, env = process.env) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Configure ${name} no ambiente.`);
  return value;
}
function requireId(name, env = process.env) {
  const value = requireEnv(name, env);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) throw new Error(`${name} deve ser um UUID válido.`);
  return value;
}
function adminClient() {
  const key = process.env.SUPABASE_SECRET_KEY?.trim() || requireEnv('SUPABASE_SERVICE_ROLE_KEY');
  return createClient(requireEnv('NEXT_PUBLIC_SUPABASE_URL'), key, { auth: { persistSession: false, autoRefreshToken: false } });
}
function resultOrThrow(result, label) {
  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  return result.data;
}
async function requireOrganization(db, organizationId) {
  const data = resultOrThrow(await db.from('organizations').select('id,name,slug,created_by').eq('id', organizationId).single(), 'Organização');
  if (!data) throw new Error('Organização não encontrada.');
  return data;
}
async function requireAuthUser(db, userId) {
  const data = resultOrThrow(await db.auth.admin.getUserById(userId), 'Usuário de autenticação');
  if (!data?.user) throw new Error('Cadastre o usuário pelo fluxo de autenticação antes de criar vínculos.');
  return data.user;
}
function runMain(currentModule, task) {
  if (require.main === currentModule) Promise.resolve().then(() => task(adminClient(), process.env)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { requireEnv, requireId, resultOrThrow, requireOrganization, requireAuthUser, runMain };
