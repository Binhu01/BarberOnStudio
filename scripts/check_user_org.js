const { requireId, resultOrThrow, requireAuthUser, runMain } = require('./lib/admin-support');
async function check(db, env) {
  const userId = requireId('ADMIN_USER_ID', env);
  await requireAuthUser(db, userId);
  return resultOrThrow(await db.from('memberships').select('role,status,organizations(name,slug)').eq('user_id', userId).eq('status', 'active'), 'Consultar vínculos');
}
module.exports = { check };
runMain(module, async (db, env) => { console.log(await check(db, env)); });
