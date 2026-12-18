// Atividade automática (Rich Presence) no app do Windows, em Electron de verdade:
//  - ligada por padrão numa instalação nova;
//  - um jogo aberto é reconhecido ("Jogando Factorio"), com a capa oficial do catálogo (servida pelo servidor do Papo;
//    aqui uma "loja" falsa local faz o papel do CDN) e o ícone do próprio programa;
//  - jogo fechado: aparece o aplicativo aberto ("Usando Blender"); a opção "Aplicativos" desliga isso;
//  - música tocando de verdade numa sessão de mídia do Windows (Chrome com Media Session): nome, artista e a capa do
//    álbum lida do Windows; sem duração informada, nada de tempo/barra inventados;
//  - "Mostrar imagens" desligado tira as imagens; desligar a detecção para tudo; reabrir respeita a escolha salva.
// Os "programas" são cópias do node.exe com o nome do executável (factorio.exe, blender.exe).
//   npm run test:e2e:atividade   (na raiz; só Windows; usa o Chrome instalado para a parte de música)
import { _electron as electron, chromium } from 'playwright-core';
import http from 'node:http';
import zlib from 'node:zlib';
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
// "loja" falsa para as capas (o servidor do Papo busca aqui em vez do CDN da Steam)
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const cdnHits = [];
const cdn = http.createServer((req, res) => { cdnHits.push(req.url); if (/^\/\d+\/header\.jpg$/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG_1X1); } res.writeHead(404); res.end(); });
await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
const port = await free();
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'papo', 'server', 'index.js')], {
  cwd: path.join(ROOT, 'papo'),
  env: { PATH: process.env.PATH, PAPO_IGNORE_ENV_FILE: '1', PORT: String(port), HOST: '127.0.0.1', DATA_DIR: path.join(tmp, 'server'), ACTIVITY_ART_CDN: `http://127.0.0.1:${cdn.address().port}` },
});
await new Promise((resolve, reject) => {
  let out = '';
  server.stdout.on('data', (d) => { out += d; if (/Papo rodando/.test(out)) resolve(); });
  server.on('exit', () => reject(new Error('servidor de teste não iniciou:\n' + out)));
  setTimeout(() => reject(new Error('servidor de teste demorou demais')), 30000);
});
const URL_OK = `http://127.0.0.1:${port}`;
const fakeGame = path.join(tmp, 'factorio.exe');
const fakeApp = path.join(tmp, 'blender.exe');
fs.copyFileSync(process.execPath, fakeGame);
fs.copyFileSync(process.execPath, fakeApp);
const runFake = (exe) => spawn(exe, ['-e', 'setTimeout(() => {}, 180000)'], { windowsHide: true });
let game = null;
let tool = null;
let app = null;
let chrome = null;
let media = null;
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe'].find((f) => fs.existsSync(f));

/** Página com áudio tocando e Media Session (título, artista, álbum e capa): vira uma sessão de mídia do Windows. */
function startMediaServer() {
  const n = 8000 * 60;
  const wav = Buffer.alloc(44 + n * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(16000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) wav.writeInt16LE(Math.round(Math.sin((i / 8000) * 2 * Math.PI * 220) * 200), 44 + i * 2);
  const html = `<!doctype html><audio id=a src="/a.wav" loop></audio><script>
    document.getElementById('a').play().then(() => { navigator.mediaSession.metadata = new MediaMetadata({ title: 'Faixa de Teste Papo', artist: 'Artista Teste', album: 'Album Teste', artwork: [{ src: '/capa.png', sizes: '64x64', type: 'image/png' }] }); document.title = 'tocando'; }).catch((e) => { document.title = 'erro ' + e; });
  </script>`;
  // capa 64x64 (PNG gerado aqui)
  const cover = (() => {
    const w = 64; const row = Buffer.alloc(1 + w * 3); for (let x = 0; x < w; x++) { row[1 + x * 3] = 30; row[2 + x * 3] = 160; row[3 + x * 3] = 90; }
    const crcT = []; for (let k = 0; k < 256; k++) { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[k] = c >>> 0; }
    const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: w }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
  })();
  const srv = http.createServer((req, res) => {
    if (req.url === '/a.wav') { res.writeHead(200, { 'Content-Type': 'audio/wav' }); return res.end(wav); }
    if (req.url === '/capa.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(cover); }
    res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

try {
  const e = { ...process.env, PAPO_API_URL: URL_OK };
  delete e.PAPO_APP_URL;
  app = await electron.launch({ executablePath: EXE, args: [ROOT, `--user-data-dir=${path.join(tmp, 'perfil')}`], env: e });
  const w = await app.firstWindow();
  // O app abre primeiro a tela local "Conectando…" e só então o servidor do Papo.
  await w.waitForURL((u) => u.href.startsWith(URL_OK), { timeout: 30000 });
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
  const meId = await w.evaluate(() => window.__papo.S.me.id);
  const myActivity = () => w.evaluate(async (id) => (await (await fetch('/api/users/' + id, { headers: { 'X-Papo': '1' } })).json()).user.activity, meId);
  const until = async (fn, tries = 50) => { let v = null; for (let i = 0; i < tries; i++) { v = await fn(); if (v) return v; await w.waitForTimeout(500); } return v; };
  const st0 = await until(async () => { const s = await w.evaluate(() => window.papoNative.activity.state()); return s.enabled ? s : null; }, 20);
  check('instalação nova: detecção automática vem LIGADA por padrão', st0?.supported === true && st0?.enabled === true, JSON.stringify(st0));

  // ---- jogo + aplicativo abertos: o jogo tem prioridade; capa oficial + ícone do programa
  game = runFake(fakeGame);
  tool = runFake(fakeApp);
  let act = await until(async () => { const a = await myActivity(); return a?.name === 'Factorio' && a.image ? a : null; }, 60);
  check('jogo aberto é reconhecido: o servidor recebe "Jogando Factorio"', act?.type === 'playing' && act?.name === 'Factorio' && act?.source === 'auto', JSON.stringify(act)?.slice(0, 200));
  check('capa oficial do catálogo (pelo servidor do Papo)', act?.art === '/api/art/steam/427520');
  const artRes = await w.evaluate(async (u) => { const r = await fetch(u); return [r.status, r.headers.get('content-type')]; }, act?.art || '/x');
  check('a capa carrega pelo servidor do Papo (que buscou na "loja")', artRes[0] === 200 && artRes[1] === 'image/png' && cdnHits.includes('/427520/header.jpg'), JSON.stringify(artRes));
  const iconRes = await w.evaluate(async (u) => { const r = await fetch(u); return [r.status, r.headers.get('content-type')]; }, act?.image || '/x');
  check('ícone do programa (extraído do executável) é enviado e servido', /^\/api\/activity-art\/[a-f0-9]{32}$/.test(act?.image || '') && iconRes[0] === 200 && iconRes[1] === 'image/png', JSON.stringify(iconRes));
  await w.goto(URL_OK + '/app');
  await w.waitForSelector('[data-testid="me-button"]', { timeout: 20000 });
  await w.locator('.me-tools .icon-btn').last().click();
  await w.click('.settings-tab[data-tab="atividade"]');
  await w.waitForSelector('[data-testid="activity-auto"]', { state: 'attached' });
  check('configurações: o interruptor da detecção aparece ligado', await w.isChecked('[data-testid="activity-auto"]'));
  const artShown = await w.waitForFunction(() => [...document.querySelectorAll('[data-testid="activity-art"]')].some((i) => i.complete && i.naturalWidth > 0), null, { timeout: 10000 }).then(() => true, () => false);
  check('o cartão da atividade mostra a imagem (carregada, não quebrada)', artShown);
  const procs = await w.evaluate(() => window.papoNative.activity.processes());
  check('lista de programas (para adicionar jogos) traz o jogo e esconde processos do sistema', procs.includes('factorio.exe') && !procs.includes('svchost.exe'));

  // ---- fechou o jogo: aparece o aplicativo aberto
  game.kill(); game = null;
  // (outro programa conhecido aberto neste PC, como o VS Code, pode vir antes do Blender na prioridade: vale o detectado)
  act = await until(async () => { const a = await myActivity(); return a && ['using', 'developing'].includes(a.type) && a.image ? a : null; }, 60);
  const stApp = await w.evaluate(() => window.papoNative.activity.state());
  const procs2 = await w.evaluate(() => window.papoNative.activity.processes());
  check('jogo fechado: aparece o aplicativo aberto ("Usando Blender" ou outro programa reconhecido)', act?.source === 'auto' && stApp.app && act.name === stApp.app.name
    && (act.name === 'Blender' ? act.type === 'using' : !procs2.includes('blender.exe') || stApp.app.exe !== 'blender.exe'), `${JSON.stringify(act)?.slice(0, 160)} | detectado: ${stApp.app?.name}`);
  check('o Blender aberto é reconhecido pelo detector', procs2.includes('blender.exe'));
  check('aplicativo também leva o ícone do programa e não ganha capa de jogo', /^\/api\/activity-art\//.test(act?.image || '') && act?.art === null);
  await w.click('.toggle-row:has([data-testid="activity-apps"])');
  const noApp = await until(async () => ((await myActivity()) === null ? true : null), 20);
  check('"Aplicativos" desligado: a atividade do aplicativo some', noApp === true);
  await w.click('.toggle-row:has([data-testid="activity-apps"])');
  tool.kill(); tool = null;

  // ---- música tocando de verdade (sessão de mídia do Windows)
  if (CHROME) {
    media = await startMediaServer();
    chrome = await chromium.launch({ executablePath: CHROME, headless: false, args: ['--autoplay-policy=no-user-gesture-required', '--window-position=-2000,-2000'] });
    const mp = await chrome.newPage();
    await mp.goto(`http://127.0.0.1:${media.address().port}/`);
    await mp.waitForFunction(() => document.title !== '', null, { timeout: 15000 });
    check('Chrome tocando áudio com Media Session (sessão de mídia do Windows)', (await mp.title()) === 'tocando', await mp.title());
    await w.waitForTimeout(8000); // a leitura das sessões de mídia é a cada 5 s
    check('navegador não conta como música por padrão (privacidade)', (await myActivity())?.type !== 'listening');
    await w.click('.toggle-row:has(input[aria-label="Incluir navegadores e outros aplicativos"])');
    act = await until(async () => { const a = await myActivity(); return a?.type === 'listening' && a.image ? a : null; }, 40);
    check('música detectada: "Ouvindo Faixa de Teste Papo", de Artista Teste', act?.name === 'Faixa de Teste Papo' && act?.details === 'de Artista Teste' && act?.state === 'em Album Teste', JSON.stringify(act)?.slice(0, 220));
    const cov = await w.evaluate(async (u) => { const r = await fetch(u); return [r.status, r.headers.get('content-type')]; }, act?.image || '/x');
    check('capa do álbum lida do Windows, reduzida e servida pelo Papo', cov[0] === 200 && cov[1] === 'image/jpeg', JSON.stringify(cov));
    check('sem duração informada pelo app: nada de tempo ou barra inventados', act && act.startedAt == null && act.endsAt == null);
    await w.click('.toggle-row:has([data-testid="activity-images"])');
    act = await until(async () => { const a = await myActivity(); return a?.type === 'listening' && !a.image ? a : null; }, 20);
    check('"Mostrar imagens" desligado: a atividade vai sem imagem', act?.name === 'Faixa de Teste Papo' && act.image === null);
    await w.click('.toggle-row:has([data-testid="activity-images"])');
    await chrome.close(); chrome = null;
    const stopped = await until(async () => ((await myActivity())?.type !== 'listening' ? true : null), 30);
    check('a música parou: a atividade de música some', stopped === true);
  } else {
    console.log('(Chrome não encontrado: parte de música real pulada)');
  }

  // ---- desligar a detecção para de verdade, e a escolha fica salva neste aparelho
  await w.click('.toggle-row:has([data-testid="activity-auto"])');
  await w.waitForTimeout(800);
  const st1 = await w.evaluate(() => window.papoNative.activity.state());
  check('desligar a detecção para o detector no processo principal', st1.enabled === false, JSON.stringify(st1));
  await app.close();
  app = await electron.launch({ executablePath: EXE, args: [ROOT, `--user-data-dir=${path.join(tmp, 'perfil')}`], env: e });
  const w2 = await app.firstWindow();
  await w2.waitForURL((u) => u.href.startsWith(URL_OK), { timeout: 30000 });
  await w2.goto(URL_OK + '/app');
  await w2.waitForSelector('[data-testid="me-button"]', { timeout: 20000 });
  await w2.waitForTimeout(1500);
  const st2 = await w2.evaluate(() => window.papoNative.activity.state());
  check('reabrir o app respeita a escolha salva (continua desligada)', st2.enabled === false, JSON.stringify(st2));
} catch (err) {
  check('execução do roteiro', false, err.message.split('\n')[0]);
} finally {
  try { game?.kill(); } catch { /* ignora */ }
  try { tool?.kill(); } catch { /* ignora */ }
  try { await chrome?.close(); } catch { /* ignora */ }
  media?.close();
  cdn.close();
  try { await app?.close(); } catch { /* ignora */ }
  server.kill();
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* arquivos ainda em uso */ } }, 1500).unref();
}
const failed = results.filter((x) => !x).length;
console.log(failed ? `${failed} verificação(ões) falharam.` : 'Atividade automática no app do Windows: tudo certo.');
process.exit(failed ? 1 : 0);
