// Compartilhamento de tela no app do Windows, de ponta a ponta: o Papo em Electron (Ana) está numa chamada com um
// Chrome (Bia). Ana abre o seletor do Papo, vê miniaturas reais, escolhe a tela inteira → a Bia recebe o vídeo;
// depois escolhe uma JANELA específica → a Bia recebe; e cancelar não compartilha nada.
// Privacidade: as miniaturas e o vídeo da tela deste computador só trafegam entre os dois processos locais do teste
// e NÃO são salvos em lugar nenhum.
//   npm run test:e2e:tela   (na raiz; só Windows; precisa de Chrome ou Edge)
import { _electron as electron, chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
const CHROME = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft Edge/Application/msedge.exe', process.env.CHROME_PATH].filter(Boolean).find((p) => fs.existsSync(p));
const results = [];
const check = (n, ok, x = '') => { results.push(!!ok); console.log(ok ? 'OK  ' : 'FALHOU', n, x); };
if (process.platform !== 'win32') { console.log('Este teste só roda no Windows.'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-tela-e2e-'));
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
const BASE = `http://127.0.0.1:${port}`;
const H = { 'X-Papo': '1', Origin: BASE };
let app = null;
let browser = null;

try {
  // ---------------------------------------------------------------- Ana no app do Windows
  const env = { ...process.env, PAPO_API_URL: BASE };
  delete env.PAPO_APP_URL;
  app = await electron.launch({ executablePath: EXE, args: ['--use-fake-device-for-media-stream', ROOT, `--user-data-dir=${path.join(tmp, 'perfil')}`], env });
  const a = await app.firstWindow();
  // O app abre primeiro a tela local "Conectando…" e só então o servidor do Papo.
  await a.waitForURL((u) => u.href.startsWith(BASE), { timeout: 30000 });
  await a.waitForLoadState('domcontentloaded');
  const sfx = Date.now().toString(36).slice(-5);
  const setup = await a.evaluate(async (s) => {
    const j = (r) => r.json();
    const hd = { 'X-Papo': '1', 'Content-Type': 'application/json' };
    await fetch('/api/auth/register', { method: 'POST', headers: hd, body: JSON.stringify({ username: 'tela_ana_' + s, displayName: 'Ana Tela', password: 'senha-forte-123', acceptTerms: true, confirmAdult: true }) });
    const me = await fetch('/api/me', { headers: hd }).then(j);
    const h2 = { ...hd, 'X-CSRF-Token': me.csrf };
    const { server } = await fetch('/api/servers', { method: 'POST', headers: h2, body: JSON.stringify({ name: 'Tela ' + s }) }).then(j);
    const { invite } = await fetch(`/api/servers/${server.id}/invites`, { method: 'POST', headers: h2, body: '{}' }).then(j);
    return { server, code: invite.code };
  }, sfx);
  const voiceCh = setup.server.channels.find((c) => c.type === 'voice');
  const textCh = setup.server.channels.find((c) => c.type === 'text');

  // ---------------------------------------------------------------- Bia no Chrome
  browser = await chromium.launch({ executablePath: CHROME, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', permissions: ['microphone', 'camera'] });
  await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username: 'tela_bia_' + sfx, displayName: 'Bia Tela', password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  const bme = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  await ctx.request.post(`${BASE}/api/invites/${setup.code}`, { headers: { ...H, 'X-CSRF-Token': bme.csrf } });
  const b = await ctx.newPage();

  await a.goto(`${BASE}/app/${setup.server.id}/${textCh.id}`);
  await b.goto(`${BASE}/app/${setup.server.id}/${textCh.id}`);
  await a.waitForSelector(`[data-testid="channel-${voiceCh.id}"]`, { timeout: 20000 });
  await b.waitForSelector(`[data-testid="channel-${voiceCh.id}"]`, { timeout: 20000 });
  await a.click(`[data-testid="channel-${voiceCh.id}"]`);
  await a.waitForSelector('[data-testid="voice-panel"]');
  await b.click(`[data-testid="channel-${voiceCh.id}"]`);
  const connected = (p) => p.waitForFunction(() => { const i = window.__papo?.voice.info(); return i && i.peers.length === 1 && i.peers[0].state === 'connected'; }, null, { timeout: 30000 });
  await connected(a);
  await connected(b);
  check('app do Windows e navegador conectados na mesma chamada', true);
  const aId = await a.evaluate(() => window.__papo.S.me.id);

  const openPicker = async () => {
    const [pw] = await Promise.all([app.waitForEvent('window', { timeout: 15000 }), a.click('[data-testid="toggle-screen"]')]);
    await pw.waitForSelector('.pk-card[data-id]', { timeout: 15000 });
    return pw;
  };
  // O seletor fecha sozinho ao compartilhar/cancelar: "página fechada" durante o clique é o esperado.
  const closingAction = (promise) => promise.catch((e) => { if (!/closed/i.test(e.message)) throw e; });
  const framesFrom = async (min = 5) => {
    let s;
    for (let i = 0; i < 40; i++) { s = (await b.evaluate(() => window.__papo.voice.stats()))[0]; if (s && s.videoFrames > min) break; await b.waitForTimeout(500); }
    return s;
  };

  // ---------------------------------------------------------------- 1) tela inteira
  let pw = await openPicker();
  check('o seletor do Papo abre (no lugar do menu simples)', (await pw.title()).includes('Compartilhar tela'));
  const thumbs = await pw.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('.pk-card[data-id] .pk-thumb img')];
    return imgs.length > 0 && imgs.every((i) => i.complete && i.naturalWidth > 0) ? imgs.map((i) => `${i.naturalWidth}x${i.naturalHeight}`) : false;
  }, null, { timeout: 15000 }).then((x) => x.jsonValue()).catch(() => []);
  check('mostra miniaturas reais das telas', thumbs.length > 0, thumbs.join(', '));
  const counts = await pw.evaluate(() => ({ telas: Number(document.getElementById('count-screen').textContent), janelas: Number(document.getElementById('count-window').textContent) }));
  check('separa telas e janelas', counts.telas >= 1 && counts.janelas >= 1, JSON.stringify(counts));
  check('o próprio seletor não aparece na lista de janelas', !(await pw.evaluate(async () => (await window.papoPicker.sources()).some((s) => s.name.includes('Compartilhar tela')))));
  check('a primeira tela já vem escolhida', (await pw.locator('.pk-card[aria-selected="true"]').count()) === 1 && !(await pw.isDisabled('#share')));
  check('o site do Papo não tem acesso às miniaturas (ponte só no seletor)', await a.evaluate(() => typeof window.papoPicker === 'undefined'));
  await closingAction(pw.click('#share'));
  await pw.waitForEvent('close', { timeout: 10000 }).catch(() => {});
  const s1 = await framesFrom();
  check('tela inteira escolhida chega para a outra pessoa', s1?.videoFrames > 5, `quadros=${s1?.videoFrames} ${s1?.frameW}x${s1?.frameH}`);
  check('o palco da outra pessoa mostra a tela em destaque', await b.waitForSelector(`.stage-spotlight [data-testid="tile-${aId}:screen"] video`, { timeout: 15000 }).then(() => true, () => false));
  await a.click('[data-testid="toggle-screen"]');
  await b.waitForSelector(`[data-testid="tile-${aId}:screen"]`, { state: 'detached', timeout: 15000 });

  // ---------------------------------------------------------------- 2) cancelar não compartilha nada
  pw = await openPicker();
  await closingAction(pw.keyboard.press('Escape'));
  await pw.waitForEvent('close', { timeout: 10000 }).catch(() => {});
  await a.waitForTimeout(1200);
  const after = await a.evaluate(() => ({ local: window.__papo.voice.info().screen, server: window.__papo.S.voice.get(window.__papo.voice.info().channelId)?.get(window.__papo.S.me.id)?.screen }));
  check('Esc no seletor cancela: nada é compartilhado', after.local === false && !after.server, JSON.stringify(after));

  // ---------------------------------------------------------------- 3) uma janela específica
  const before = (await b.evaluate(() => window.__papo.voice.stats()))[0]?.videoFrames || 0;
  pw = await openPicker();
  await pw.click('#tab-window');
  const papoCard = pw.locator('.pk-card[data-id^="window"][aria-label="Papo"]');
  const target = (await papoCard.count()) ? papoCard.first() : pw.locator('.pk-card[data-id^="window"]').first();
  const chosen = await target.getAttribute('aria-label');
  await target.click();
  await closingAction(pw.click('#share'));
  await pw.waitForEvent('close', { timeout: 10000 }).catch(() => {});
  const s2 = await framesFrom(before + 5);
  check('uma janela específica escolhida chega para a outra pessoa', s2?.videoFrames > before + 5, `janela="${chosen}" quadros=${s2?.videoFrames} ${s2?.frameW}x${s2?.frameH}`);

  // ---------------------------------------------------------------- 4) maximizar e restaurar a janela do app durante a chamada
  // Os blocos do palco precisam continuar inteiros, dentro da área e na proporção do vídeo (antes quebrava ao maximizar).
  const stageOk = () => a.evaluate(() => {
    const body = document.querySelector('.call-stage .stage-body')?.getBoundingClientRect();
    const tiles = [...document.querySelectorAll('.call-stage .tile')].map((t) => t.getBoundingClientRect());
    const vids = [...document.querySelectorAll('.call-stage .tile video')];
    return {
      w: innerWidth, h: innerHeight, n: tiles.length,
      inside: !!body && tiles.every((r) => r.left >= body.left - 1 && r.right <= body.right + 1 && r.top >= body.top - 1 && r.bottom <= body.bottom + 1 && r.width > 100),
      playing: vids.every((v) => !v.paused && v.videoWidth > 0),
      controls: !!document.querySelector('.call-stage .stage-controls [aria-label="Desconectar"]')?.getBoundingClientRect().height,
    };
  });
  for (const [label, fn] of [['maximizada', (w) => w.maximize()], ['restaurada', (w) => w.unmaximize()], ['pequena (900x600)', (w) => w.setSize(900, 600)], ['maximizada de novo', (w) => w.maximize()]]) {
    await app.evaluate(({ BrowserWindow }, src) => { const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Papo'); new Function('w', 'return (' + src + ')(w)')(w); }, fn.toString());
    await a.waitForTimeout(700);
    const g = await stageOk();
    check(`janela ${label}: palco inteiro, vídeos tocando e controles visíveis`, g.n >= 2 && g.inside && g.playing && g.controls, JSON.stringify(g));
  }
  await a.click('[data-testid="toggle-screen"]'); // (a partir daqui nada da tela deste computador é capturado)

  // ---------------------------------------------------------------- 5) tela cheia de um compartilhamento recebido no app
  // A Bia (Chrome, captura de teste) compartilha; a Ana abre em tela cheia no app do Windows. A janela vira tela cheia do
  // sistema, a imagem preenche na proporção original e continua chegando; sair (botão ou Esc de verdade) volta a janela
  // ao tamanho de antes — maximizada ou pequena — com a chamada intacta. Inclui tela cheia "dentro" da tela cheia.
  const bId = await b.evaluate(() => window.__papo.S.me.id);
  const tileSel = `[data-testid="tile-${bId}:screen"]`;
  await b.click('[data-testid="toggle-screen"]');
  await a.waitForFunction((s) => document.querySelector(s + ' video')?.videoWidth > 0, tileSel, { timeout: 20000 });
  const win = () => app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Papo');
    const c = w.getContentBounds();
    return { full: w.isFullScreen(), max: w.isMaximized(), w: c.width, h: c.height };
  });
  const realEsc = () => app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Papo');
    w.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    w.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  });
  const fsVideo = () => a.evaluate(async () => {
    const fe = document.fullscreenElement; const v = fe?.querySelector('video');
    if (!v) return null;
    const r = v.getBoundingClientRect();
    const k = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    let frames = 0;
    await new Promise((res) => { const t0 = performance.now(); const step = () => { frames++; if (performance.now() - t0 < 1000) v.requestVideoFrameCallback(step); else res(); }; v.requestVideoFrameCallback(step); setTimeout(res, 1500); });
    return {
      box: [Math.round(r.width), Math.round(r.height)], page: [innerWidth, innerHeight], fit: getComputedStyle(v).objectFit,
      filled: Math.max((v.videoWidth * k) / r.width, (v.videoHeight * k) / r.height) > 0.995, frames,
    };
  });
  const enterTileFs = async () => {
    await a.hover(tileSel);
    await a.click(`${tileSel} .tile-tool.fs-tool`);
    await a.waitForFunction((k) => document.fullscreenElement?.dataset.key === k, `${bId}:screen`, { timeout: 5000 });
    await a.waitForTimeout(900); // a janela leva um instante para virar tela cheia do sistema
  };
  const settle = async () => { await a.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 }); await a.waitForTimeout(1000); };
  const stageBack = () => a.evaluate((k) => {
    const t = document.querySelector(`.stage-spotlight [data-testid="tile-${k}:screen"]`); const v = t?.querySelector('video');
    const r = t?.getBoundingClientRect();
    return { spot: !!t, playing: !!v && !v.paused && v.videoWidth > 0, ratioOk: !!r && Math.abs(r.width / r.height - v.videoWidth / v.videoHeight) < 0.04 };
  }, bId);

  const w0 = await win();
  await enterTileFs();
  let w1 = await win();
  let fv = await fsVideo();
  check('app: tela cheia do compartilhamento vira tela cheia da janela', w1.full, JSON.stringify(w1));
  check('app: em tela cheia a imagem preenche a tela na proporção original e continua chegando', fv && fv.fit === 'contain' && fv.filled && fv.box[0] >= fv.page[0] - 2 && fv.box[1] >= fv.page[1] - 2 && fv.frames >= 8, JSON.stringify(fv));
  await a.click(`${tileSel} .tile-tool.fs-tool`); // sair pelo botão
  await settle();
  let w2 = await win();
  let sb = await stageBack();
  check('app: sair pelo botão volta a janela ao estado anterior (maximizada) e à chamada', !w2.full && w2.max === w0.max && sb.spot && sb.playing && sb.ratioOk, JSON.stringify({ antes: w0, depois: w2, palco: sb }));

  // tela cheia aninhada + Esc de verdade (sai de tudo)
  await a.click('.stage-fs-btn');
  await a.waitForFunction(() => document.fullscreenElement?.classList.contains('call-stage'), null, { timeout: 5000 });
  await enterTileFs();
  w1 = await win();
  fv = await fsVideo();
  await realEsc();
  await settle();
  w2 = await win();
  sb = await stageBack();
  check('app: chamada em tela cheia → bloco em tela cheia → Esc sai de tudo e a janela volta maximizada', w1.full && fv?.filled && !w2.full && w2.max === w0.max && sb.playing, JSON.stringify({ dentro: w1, filled: fv?.filled, depois: w2 }));

  // janela pequena: entra e sai da tela cheia e volta ao mesmo tamanho
  await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'Papo'); w.unmaximize(); w.setContentSize(900, 600); });
  await a.waitForTimeout(700);
  const small = await win();
  await enterTileFs();
  fv = await fsVideo();
  await realEsc();
  await settle();
  w2 = await win();
  sb = await stageBack();
  check('app: janela pequena → tela cheia preenche → Esc volta ao mesmo tamanho, com a chamada intacta', fv?.filled && !w2.full && Math.abs(w2.w - small.w) <= 2 && Math.abs(w2.h - small.h) <= 2 && sb.playing && sb.ratioOk, JSON.stringify({ antes: small, filled: fv?.filled, depois: w2, palco: sb }));
  await b.click('[data-testid="toggle-screen"]');
} catch (err) {
  check('execução do roteiro', false, err.message.split('\n')[0]);
} finally {
  try { await browser?.close(); } catch { /* ignora */ }
  try { await app?.close(); } catch { /* ignora */ }
  server.kill();
  setTimeout(() => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* arquivos ainda em uso */ } }, 1500).unref();
}
const failed = results.filter((x) => !x).length;
console.log(failed ? `${failed} verificação(ões) falharam.` : 'Compartilhamento de tela no app do Windows: tudo certo.');
process.exit(failed ? 1 : 0);
