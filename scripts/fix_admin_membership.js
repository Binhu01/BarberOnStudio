const { requireId, resultOrThrow, requireOrganization, requireAuthUser, runMain } = require('./lib/admin-support');
async function fixMembership(db, env) {
  const organizationId = requireId('ORG_ID', env), userId = requireId('ADMIN_USER_ID', env);
  await requireOrganization(db, organizationId);
  await requireAuthUser(db, userId);
  resultOrThrow(await db.from('memberships').upsert({ organization_id: organizationId, user_id: userId, role: 'OWNER', status: 'active' }, { onConflict: 'organization_id,user_id' }), 'Vínculo administrativo');
}
module.exports = { fixMembership };
runMain(module, async (db, env) => { await fixMembership(db, env); console.log('Vínculo administrativo atualizado.'); });
