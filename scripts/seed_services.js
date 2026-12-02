const { requireId, resultOrThrow, requireOrganization, runMain } = require('./lib/admin-support');
const services = [
  { name: 'Corte Masculino', description: 'Corte completo com acabamento', price: 35, duration_minutes: 30 },
  { name: 'Barba', description: 'Modelagem e acabamento da barba', price: 25, duration_minutes: 20 },
  { name: 'Corte + Barba', description: 'Combo completo de corte e barba', price: 50, duration_minutes: 45 },
  { name: 'Sobrancelha', description: 'Design e limpeza de sobrancelha', price: 15, duration_minutes: 15 },
];
async function seedServices(db, env) {
  const organizationId = requireId('ORG_ID', env);
  await requireOrganization(db, organizationId);
  const existing = resultOrThrow(await db.from('barber_services').select('name').eq('organization_id', organizationId).in('name', services.map(service => service.name)), 'Consultar serviços');
  const names = new Set((existing ?? []).map(service => service.name));
  const missing = services.filter(service => !names.has(service.name)).map(service => ({ ...service, organization_id: organizationId, is_active: true }));
  if (missing.length) resultOrThrow(await db.from('barber_services').insert(missing), 'Criar serviços');
  return missing.length;
}
module.exports = { seedServices };
runMain(module, async (db, env) => { const count = await seedServices(db, env); console.log(count + ' serviços criados.'); });
