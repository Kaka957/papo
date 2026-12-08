// Teste do app desktop em Electron de verdade: primeiro uso, validação do endereço, abrir o servidor, tela offline, PAPO_API_URL.
//   npm run test:e2e   (na raiz; precisa de "npm install" feito e do Node 22.13+)
// Sobe um servidor Papo local (PGlite, pasta temporária) só para o teste.
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.PAPO_EXE || path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-desktop-e2e-'));
const free = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const results = [];
const check = (n, ok, x = '') => { results.push(!!ok); console.log(ok ? 'OK  ' : 'FALHOU', n, x); };

const port = await free();
const deadPort = await free();
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'papo', 'server', 'index.js')], {
  cwd: path.join(ROOT, 'papo'),
  env: { PATH: process.env.PATH, PAPO_IGNORE_ENV_FILE: '1', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: path.join(tmp, 'server') },
});
await new Promise((resolve, reject) => {
  let out = '';
  server.stdout.on('data', (d) => { out += d; if (/Papo rodando/.test(out)) resolve(); });
  server.on('exit', () => reject(new Error('servidor de teste não iniciou:\n' + out)));
  setTimeout(() => reject(new Error('servidor de teste demorou demais')), 30000);
});
const URL_OK = `http://127.0.0.1:${port}`;

async function launch(name, env = {}) {
  const e = { ...process.env };
  delete e.PAPO_API_URL; delete e.PAPO_APP_URL;
  return electron.launch({ executablePath: EXE, args: PAPO_EXE_IS_PACKAGED() ? [`--user-data-dir=${path.join(tmp, name)}`] : [ROOT, `--user-data-dir=${path.join(tmp, name)}`], env: { ...e, ...env } });
}
function PAPO_EXE_IS_PACKAGED() { return !!process.env.PAPO_EXE; }
const msg = (w, text) => w.waitForFunction((t) => document.getElementById('msg').textContent.includes(t), text, { timeout: 15000 });

try {
  const app1 = await launch('u1');
  const w1 = await app1.firstWindow();
  await w1.waitForSelector('h1:has-text("Conectar ao servidor")', { timeout: 20000 });
  check('primeiro uso mostra a tela de conectar', true);
  await w1.fill('#url', 'http://papo.exemplo.com.br');
  await w1.click('#go');
  await msg(w1, 'https');
  check('http fora do localhost é recusado', true);
  await w1.fill('#url', `http://127.0.0.1:${deadPort}`);
  await w1.click('#go');
  await msg(w1, 'Não consegui conectar');
  check('servidor inexistente dá erro claro', true);
  await w1.fill('#url', URL_OK);
  await w1.click('#go');
  await w1.waitForSelector('h1:has-text("Que bom te ver")', { timeout: 20000 });
  check('endereço válido abre o Papo pelo servidor central', true);
  check('o site remoto NÃO recebe a ponte papoDesktop', (await w1.evaluate(() => typeof window.papoDesktop)) === 'undefined');
  await app1.close();

  const app2 = await launch('u1');
  const w2 = await app2.firstWindow();
  await w2.waitForSelector('h1:has-text("Que bom te ver")', { timeout: 20000 });
  check('reabrir lembra o servidor escolhido', true);
  await app2.close();

  const app3 = await launch('u2', { PAPO_API_URL: `http://127.0.0.1:${deadPort}` });
  const w3 = await app3.firstWindow();
  await w3.waitForSelector('h1:has-text("Não foi possível conectar")', { timeout: 25000 });
  check('servidor fora do ar mostra a tela offline', true);
  await app3.close();

  const app4 = await launch('u3', { PAPO_API_URL: URL_OK });
  const w4 = await app4.firstWindow();
  await w4.waitForSelector('h1:has-text("Que bom te ver")', { timeout: 20000 });
  check('PAPO_API_URL abre direto o servidor', true);
  await app4.close();
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
server.kill();
await new Promise((r) => setTimeout(r, 800));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(results.length && results.every(Boolean) ? 0 : 1);
