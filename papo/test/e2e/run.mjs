// Roda os testes de ponta a ponta em navegador real contra um Papo temporário (PostgreSQL nativo embutido).
//   npm run test:e2e
// Precisa de Chrome ou Edge instalado (ou CHROME_PATH). Não mexe nos seus dados.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startApp } from '../helpers.js';

const app = await startApp({}, { mail: false });
console.log(`Papo de teste em ${app.base} (banco: ${app.kind})\n`);
let failed = 0;
for (const f of ['friends.e2e.mjs', 'layout.e2e.mjs', 'social.e2e.mjs', 'messages.e2e.mjs', 'webrtc.e2e.mjs']) {
  console.log(`▶ ${f}`);
  const code = await new Promise((resolve) => {
    const c = spawn(process.execPath, [fileURLToPath(new URL('./' + f, import.meta.url))], { stdio: 'inherit', env: { ...process.env, PAPO_URL: app.base } });
    c.on('exit', resolve);
  });
  if (code !== 0) failed++;
  console.log('');
}
await app.stop();
console.log(failed ? `${failed} arquivo(s) de teste com falha.` : 'Todos os testes de navegador passaram.');
process.exit(failed ? 1 : 0);
