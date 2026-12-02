const { requireId, requireOrganization, runMain } = require('./lib/admin-support');
async function verify(db, env) { return requireOrganization(db, requireId('ORG_ID', env)); }
module.exports = { verify };
runMain(module, async (db, env) => { console.log(await verify(db, env)); });
