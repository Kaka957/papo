// Roda os testes de ponta a ponta em navegador real contra um Papo temporário (PostgreSQL nativo embutido).
//   npm run test:e2e                         todos
//   npm run test:e2e -- webrtc.e2e.mjs       só os arquivos indicados
// Precisa de Chrome ou Edge instalado (ou CHROME_PATH). Não mexe nos seus dados.
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { startApp, PNG_1X1 } from '../helpers.js';

// "Loja" falsa para as capas de jogos do Rich Presence (o servidor busca aqui em vez do CDN da Steam): sem internet.
const artHits = [];
const cdn = http.createServer((req, res) => {
  artHits.push(req.url);
  if (/^\/\d+\/header\.jpg$/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG_1X1); }
  res.writeHead(404); res.end();
});
await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
const app = await startApp({ ACTIVITY_ART_CDN: `http://127.0.0.1:${cdn.address().port}` }, { mail: false });
console.log(`Papo de teste em ${app.base} (banco: ${app.kind})\n`);
let failed = 0;
const ALL = ['friends.e2e.mjs', 'layout.e2e.mjs', 'social.e2e.mjs', 'messages.e2e.mjs', 'profile.e2e.mjs', 'webrtc.e2e.mjs', 'call-layout.e2e.mjs', 'plus-admin.e2e.mjs', 'moderation.e2e.mjs', 'activity-art.e2e.mjs', 'frames.e2e.mjs', 'channels.e2e.mjs', 'errors.e2e.mjs', 'design-system.e2e.mjs', 'redesign.e2e.mjs', 'conversas.e2e.mjs', 'perfis.e2e.mjs', 'configuracoes.e2e.mjs', 'plus.e2e.mjs', 'denuncias.e2e.mjs', 'envio-atividades.e2e.mjs', 'friendpc.e2e.mjs', 'auditoria-final.e2e.mjs', 'identidade.e2e.mjs', 'pwa.e2e.mjs', 'site-downloads.e2e.mjs'];
const chosen = process.argv.slice(2).filter((a) => a.endsWith('.mjs'));
for (const f of chosen.length ? chosen : ALL) {
  console.log(`▶ ${f}`);
  const code = await new Promise((resolve) => {
    const c = spawn(process.execPath, [fileURLToPath(new URL('./' + f, import.meta.url))], { stdio: 'inherit', env: { ...process.env, PAPO_URL: app.base } });
    c.on('exit', resolve);
  });
  if (code !== 0) failed++;
  console.log('');
}
await app.stop();
cdn.close();
console.log(failed ? `${failed} arquivo(s) de teste com falha.` : 'Todos os testes de navegador passaram.');
process.exit(failed ? 1 : 0);
