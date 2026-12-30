// Teste do app desktop em Electron de verdade: abre direto no servidor oficial (não existe tela de endereço), ignora o
// servidor salvo por versões antigas, servidor dormindo, tela offline com "Tentar de novo", PAPO_API_URL.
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

const OFFICIAL_HOST = 'papo-api-u1wu.onrender.com';
const OWNER = !PAPO_EXE_IS_PACKAGED(); // rodando do código-fonte = modo do dono (tem menu)
const userCfg = (name) => path.join(tmp, name, 'config.json');
const startServer = (p, dir) => {
  const s = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'papo', 'server', 'index.js')], {
    cwd: path.join(ROOT, 'papo'),
    env: { PATH: process.env.PATH, PAPO_IGNORE_ENV_FILE: '1', PORT: String(p), HOST: '127.0.0.1', DATA_DIR: path.join(tmp, dir) },
  });
  return s;
};
let late = null;
let revived = null;

try {
  // ---- primeiro uso: NÃO pede endereço; vai direto ao servidor oficial
  const app1 = await launch('u1');
  const w1 = await app1.firstWindow();
  await w1.waitForSelector('h1:has-text("Conectando ao Papo")', { timeout: 20000 });
  await w1.waitForFunction((h) => document.getElementById('server')?.textContent === h, OFFICIAL_HOST, { timeout: 5000 });
  check('primeiro uso: sem tela de endereço, conecta sozinho ao servidor oficial', (await w1.locator('input').count()) === 0);
  const menuLabels = await app1.evaluate(({ Menu }) => {
    const out = [];
    const walk = (m) => { for (const it of m?.items || []) { out.push(it.label); walk(it.submenu); } };
    walk(Menu.getApplicationMenu());
    return out;
  });
  check(`menu ${OWNER ? 'do dono' : '(sem menu para quem não é o dono)'} não tem "Trocar servidor"`, !menuLabels.some((l) => /servidor/i.test(l || '')), menuLabels.join(', '));
  check('a tela de endereço não existe mais no app', !fs.existsSync(path.join(ROOT, 'desktop', 'pages', 'setup.html')));
  await app1.close();

  // ---- servidor salvo por uma versão antiga ("Trocar servidor"): é ignorado e limpo; abre o oficial
  fs.mkdirSync(path.join(tmp, 'u5'), { recursive: true });
  fs.writeFileSync(userCfg('u5'), JSON.stringify({ appUrl: URL_OK, outra: 1 }));
  const app7 = await launch('u5');
  const w7 = await app7.firstWindow();
  await w7.waitForSelector('h1:has-text("Conectando ao Papo")', { timeout: 20000 });
  await w7.waitForFunction((h) => document.getElementById('server')?.textContent === h, OFFICIAL_HOST, { timeout: 5000 });
  const cfgAfter = JSON.parse(fs.readFileSync(userCfg('u5'), 'utf8'));
  check('endereço salvo por versão antiga é ignorado: usa o servidor oficial', true);
  check('e é apagado do config.json (o resto fica)', !('appUrl' in cfgAfter) && cfgAfter.outra === 1, JSON.stringify(cfgAfter));
  await app7.close();

  // ---- servidor fora do ar: tela offline clara, só com "Tentar de novo" e "Sair"
  const app2 = await launch('u2', { PAPO_API_URL: `http://127.0.0.1:${deadPort}`, PAPO_CONNECT_WAIT_MS: '3000' });
  const w2 = await app2.firstWindow();
  await w2.waitForSelector('h1:has-text("Não foi possível conectar")', { timeout: 25000 });
  check('servidor fora do ar mostra a tela offline (depois de tentar de novo)', true);
  await w2.waitForFunction(() => document.getElementById('server').textContent !== '');
  check('tela offline: sem campo de endereço nem "Trocar servidor"', (await w2.locator('input, #change, #official').count()) === 0);
  check('tela offline: explica o problema e oferece "Tentar de novo"', (await w2.isVisible('#retry')) && (await w2.innerText('main')).includes('Confira sua internet'));
  // o servidor volta: "Tentar de novo" abre o Papo
  revived = startServer(deadPort, 'revived');
  await new Promise((resolve) => {
    let out = '';
    revived.stdout.on('data', (d) => { out += d; if (/Papo rodando/.test(out)) resolve(); });
    setTimeout(resolve, 30000);
  });
  await w2.click('#retry');
  const back = await w2.waitForSelector('h1:text-matches("Que bom te ver|De volta ao papo")', { timeout: 30000 }).then(() => true, () => false);
  check('"Tentar de novo" conecta quando o servidor volta', back);
  if (back) check('o site remoto NÃO recebe a ponte papoDesktop', (await w2.evaluate(() => typeof window.papoDesktop)) === 'undefined');
  await app2.close();

  // ---- servidor "dormindo" (como o Render gratuito): o app espera acordar, sem mostrar erro
  const sleepyPort = await free();
  const app5 = await launch('u3', { PAPO_API_URL: `http://127.0.0.1:${sleepyPort}` });
  const w5 = await app5.firstWindow();
  await w5.waitForSelector('h1:has-text("Conectando ao Papo")', { timeout: 20000 });
  await new Promise((r) => setTimeout(r, 6000));
  check('enquanto o servidor acorda, explica a espera', await w5.isVisible('#slow'));
  late = startServer(sleepyPort, 'late');
  let sawOffline = false;
  w5.on('framenavigated', (f) => { if (f === w5.mainFrame() && f.url().includes('offline.html')) sawOffline = true; });
  await w5.waitForSelector('h1:text-matches("Que bom te ver|De volta ao papo")', { timeout: 60000 });
  check('quando o servidor acorda, o Papo abre sozinho (sem tela de erro)', !sawOffline);
  await app5.close();

  const app6 = await launch('u4', { PAPO_API_URL: URL_OK });
  const w6 = await app6.firstWindow();
  await w6.waitForSelector('h1:text-matches("Que bom te ver|De volta ao papo")', { timeout: 20000 });
  check('PAPO_API_URL abre direto o servidor', true);
  await app6.close();
} catch (e) {
  check('execução do roteiro', false, e.message.split('\n')[0]);
}
server.kill();
late?.kill();
revived?.kill();
await new Promise((r) => setTimeout(r, 800));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(results.length && results.every(Boolean) ? 0 : 1);
