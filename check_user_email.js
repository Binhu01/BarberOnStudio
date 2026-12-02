// Legacy entry point: inspect an explicitly selected user without changing roles.
const { check } = require('./scripts/check_user_org');
const { runMain } = require('./scripts/lib/admin-support');

module.exports = { check };
runMain(module, async (db, env) => { console.log(await check(db, env)); });
