const { requireId, requireEnv, resultOrThrow, requireAuthUser, runMain } = require('./lib/admin-support');
async function setupAdmin(db, env) {
  const userId = requireId('ADMIN_USER_ID', env);
  await requireAuthUser(db, userId);
  const slug = requireEnv('ORG_SLUG', env), name = requireEnv('ORG_NAME', env);
  const existing = resultOrThrow(await db.from('organizations').select('id,created_by').eq('slug', slug).maybeSingle(), 'Buscar organização');
  if (existing) {
    if (existing.created_by !== userId) throw new Error('A organização existente pertence a outro criador.');
    return existing.id;
  }
  return resultOrThrow(await db.rpc('create_organization_with_owner', { p_user_id: userId, p_name: name, p_slug: slug }), 'Criar organização e proprietário');
}
module.exports = { setupAdmin };
runMain(module, async (db, env) => { await setupAdmin(db, env); console.log('Organização e proprietário configurados.'); });
