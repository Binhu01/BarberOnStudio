const { requireId, resultOrThrow, requireOrganization, requireAuthUser, runMain } = require('./lib/admin-support');
async function seedTestBarber(db, env) {
  const organizationId = requireId('ORG_ID', env), userId = requireId('TEST_BARBER_USER_ID', env);
  await requireOrganization(db, organizationId);
  await requireAuthUser(db, userId);
  let membership = resultOrThrow(await db.from('memberships').select('id,status').eq('organization_id', organizationId).eq('user_id', userId).maybeSingle(), 'Vínculo');
  if (membership && membership.status !== 'active') throw new Error('O vínculo existente precisa estar ativo.');
  if (!membership) membership = resultOrThrow(await db.from('memberships').insert({ organization_id: organizationId, user_id: userId, role: 'EMPLOYEE', status: 'active' }).select('id').single(), 'Criar vínculo');
  resultOrThrow(await db.from('employee_profiles').upsert({ organization_id: organizationId, membership_id: membership.id, job_title: 'Barbeiro de teste' }, { onConflict: 'membership_id' }), 'Perfil profissional');
  return membership.id;
}
module.exports = { seedTestBarber };
runMain(module, async (db, env) => { await seedTestBarber(db, env); console.log('Profissional de teste vinculado com sucesso.'); });
