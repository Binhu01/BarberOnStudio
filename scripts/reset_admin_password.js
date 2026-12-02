const { requireId, requireEnv, requireAuthUser, resultOrThrow, runMain } = require('./lib/admin-support');

async function resetPassword(db, env) {
  const userId = requireId('ADMIN_USER_ID', env);
  const password = requireEnv('ADMIN_PASSWORD', env);
  await requireAuthUser(db, userId);
  resultOrThrow(await db.auth.admin.updateUserById(userId, { password }), 'Atualizar senha');
}

module.exports = { resetPassword };
runMain(module, async (db, env) => { await resetPassword(db, env); console.log('Senha atualizada.'); });
