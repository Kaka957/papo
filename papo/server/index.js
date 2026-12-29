// Ponto de entrada: "npm start" executa este arquivo.
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`O Papo precisa do Node.js 22.13 ou mais novo. Você tem ${process.versions.node}.`);
  process.exit(1);
}

const { config, configProblems, getStorageNotice, getPlanNotices } = await import('./config.js');
const problems = configProblems();
if (problems.length) {
  console.error('Configuração inválida:\n - ' + problems.join('\n - '));
  process.exit(1);
}
const dbm = await import('./db.js'); // namespace: dbKind é um binding vivo (muda depois do initDb)
const { initDb, closeDb } = dbm;
try {
  await initDb();
} catch (e) {
  console.error('Não consegui preparar o banco de dados:', e.message);
  process.exit(1);
}
await (await import('./storage.js')).storage().init();
const { createServer } = await import('./app.js');

const server = createServer();
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`A porta ${config.port} já está em uso. Feche o outro programa ou defina PORT em config.env.`);
  else console.error(e);
  process.exit(1);
});
server.listen(config.port, config.host, () => {
  const { port } = server.address();
  const shown = config.host === '0.0.0.0' || config.host === '::' ? 'localhost' : config.host;
  console.log(`Papo rodando em http://${shown}:${port}`);
  console.log(`Banco: ${dbm.dbKind === 'postgres' ? 'PostgreSQL' : 'PGlite local (somente desenvolvimento) em ' + config.dataDir}`);
  console.log(`Arquivos: ${config.storage === 's3' ? 'S3 (' + config.s3.bucket + ')' : config.storage === 'db' ? 'PostgreSQL (persistente)' : 'disco local (' + config.dataDir + ')'}`);
  if (getStorageNotice()) console.log('Aviso: ' + getStorageNotice());
  for (const n of getPlanNotices()) console.log('Aviso: ' + n);
  if (!config.secureCookies) console.log('Modo local (sem HTTPS). Para publicar na internet, veja docs/PUBLICACAO.md.');
  console.log('Para parar, pressione Ctrl+C.');
});

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  console.log('\nEncerrando o Papo...');
  server.close();
  server.closeAllConnections?.();
  const force = setTimeout(() => process.exit(1), 8000);
  force.unref();
  try { await closeDb(); } catch { /* já fechado */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('unhandledRejection', (e) => console.error('[erro não tratado]', e));
