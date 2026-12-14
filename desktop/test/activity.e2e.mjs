// Atividade automática (Rich Presence) no app do Windows, em Electron de verdade:
// desligada por padrão → a pessoa liga nas configurações → um jogo aberto é reconhecido → o servidor recebe
// "Jogando …" → desligar apaga. Usa um "jogo" de mentira (uma cópia do node.exe chamada factorio.exe).
//   npm run test:e2e:atividade   (na raiz; só Windows)
import { _electron as electron } from 'playwright-core';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const results = [];
const check = (n, ok, x = '') => { results.push(!!ok); console.log(ok ? 'OK  ' : 'FALHOU', n, x); };
if (process.platform !== 'win32') { console.log('Este teste só roda no Windows.'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-atividade-e2e-'));
const free = () => new Promise((r) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const port = await free();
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
const fakeGame = path.join(tmp, 'factorio.exe');
fs.copyFileSync(process.execPath, fakeGame);
let game = null;
let app = null;

try {
  const e = { ...process.env, PAPO_API_URL: URL_OK };
  delete e.PAPO_APP_URL;
  app = await electron.launch({ executablePath: EXE, args: [ROOT, `--user-data-dir=${path.join(tmp, 'perfil')}`], env: e });
  const w = await app.firstWindow();
  await w.waitForLoadState('domcontentloaded');
  // cria a conta pela própria página (mesma origem) e entra no app
  const reg = await w.evaluate(async () => {
    const r = await fetch('/api/auth/register', { method: 'POST', headers: { 'X-Papo': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'jogador_' + Date.now().toString(36).slice(-5), displayName: 'Jogador', password: 'senha-forte-123', acceptTerms: true, confirmAdult: true }) });
    return r.status;
  });
  if (reg !== 200 && reg !== 201) throw new Error('cadastro falhou: ' + reg);
  await w.goto(URL_OK + '/app');
  await w.waitForSelector('[data-testid="me-button"]', { timeout: 20000 });

  check('a ponte de atividade existe no app do Windows', await w.evaluate(() => typeof window.papoNative?.activity?.configure === 'function'));
  const st0 = await w.evaluate(() => window.papoNative.activity.state());
  check('detecção automática vem DESLIGADA por padrão', st0.supported === true && st0.enabled === false, JSON.stringify(st0));

  game = spawn(fakeGame, ['-e', 'setTimeout(() => {}, 120000)'], { windowsHide: true });
  await new Promise((r) => setTimeout(r, 1500));
  const meId = await w.evaluate(() => window.__papo.S.me.id);
  const myActivity = () => w.evaluate(async (id) => (await (await fetch('/api/users/' + id, { headers: { 'X-Papo': '1' } })).json()).user.activity, meId);
  check('com a detecção desligada, nada é enviado mesmo com o jogo aberto', (await myActivity()) === null);

  // liga pela tela de configurações
  await w.locator('.me-tools .icon-btn').last().click();
  await w.click('.settings-tab[data-tab="atividade"]');
  await w.waitForSelector('[data-testid="activity-auto"]', { state: 'attached' });
  await w.click('.toggle-row:has([data-testid="activity-auto"])');
  let act = null;
  for (let i = 0; i < 30 && !act; i++) { await w.waitForTimeout(500); act = await myActivity(); }
  check('ligou: o jogo aberto é reconhecido e o servidor recebe "Jogando Factorio"', act?.type === 'playing' && act?.name === 'Factorio' && act?.source === 'auto', JSON.stringify(act));
  check('a tela mostra o que foi detectado neste computador', (await w.textContent('.settings-content')).includes('Factorio'));
  const procs = await w.evaluate(() => window.papoNative.activity.processes());
  check('lista de programas (para adicionar jogos) traz o jogo e esconde processos do sistema', procs.includes('factorio.exe') && !procs.includes('svchost.exe'));

  // fechou o jogo: some (a leitura de processos é a cada 15 s)
  game.kill(); game = null;
  let gone = false;
  for (let i = 0; i < 40 && !gone; i++) { await w.waitForTimeout(500); gone = (await myActivity()) === null; }
  check('fechou o jogo: a atividade some', gone);

  // desligar a detecção para de verdade
  await w.click('.toggle-row:has([data-testid="activity-auto"])');
  await w.waitForTimeout(600);
  const st1 = await w.evaluate(() => window.papoNative.activity.state());
  check('desligar a detecção para o detector no processo principal', st1.enabled === false, JSON.stringify(st1));
} catch (err) {
  check('execução do roteiro', false, err.message.split('\n')[0]);
} finally {
  try { game?.kill(); } catch { /* ignora */ }
  try { await app?.close(); } catch { /* ignora */ }
  server.kill();
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* arquivos ainda em uso */ } }, 1500).unref();
}
const failed = results.filter((x) => !x).length;
console.log(failed ? `${failed} verificação(ões) falharam.` : 'Atividade automática no app do Windows: tudo certo.');
process.exit(failed ? 1 : 0);
