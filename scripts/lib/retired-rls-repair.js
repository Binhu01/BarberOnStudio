function refuseLegacyRlsRepair(scriptModule) {
  if (require.main !== scriptModule) return;
  console.error('Reparo legado desativado: estas políticas poderiam expor dados. Use as migrações oficiais; para testes isolados, npm run local:migrate.');
  process.exitCode = 1;
}

module.exports = { refuseLegacyRlsRepair };
