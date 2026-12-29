// Friend-PC no app do Windows, de ponta a ponta e com hardware de verdade (Etapa 10):
//   Ana usa o Papo em Electron e compartilha uma JANELA DE TESTE criada por este roteiro (nada da tela real do
//   computador é transmitido); Bia está no Chrome. O roteiro mede:
//   1. o seletor mostra a opção "Incluir o som do computador" quando o Windows permite;
//   2. SOM REAL do computador: um tom de 440 Hz tocado por OUTRO programa (o PowerShell) chega para a Bia pelo som da
//      tela; o tom de 1500 Hz que é a VOZ da Bia (microfone de teste), tocado pelo próprio Papo da Ana, NÃO volta para
//      a Bia (sem eco). A análise é feita com a Web Audio sobre a faixa recebida, no Chrome da Bia;
//   3. o som da tela não acende o indicador de "falando" da Ana;
//   4. com a opção desligada no seletor, nenhuma faixa de som é capturada;
//   5. ponteiro e marcação da Bia chegam ao app da Ana pelos canais de dados;
//   6. fechar de verdade a janela compartilhada encerra a transmissão para todos e desliga as faixas.
// O teste toca dois tons curtos (baixos) nos alto-falantes deste computador. Nada é gravado nem salvo.
// Os nomes das janelas reais deste computador não aparecem na saída.
//   npm run test:e2e:friendpc   (na raiz; só Windows; precisa de Chrome ou Edge e de uma saída de som ativa)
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'papo-fpc-e2e-'));
const TEST_WIN = 'Janela de teste Friend-PC';

// Tons de teste (PCM 16 bits, 48 kHz, mono).
function wav(file, { hz = 0, secs = 1, amp = 0.25 } = {}) {
  const rate = 48000; const n = Math.round(rate * secs);
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const fade = Math.min(1, i / 2400, (n - i) / 2400); // sem estalos no começo e no fim
    b.writeInt16LE(Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * amp * fade * 32767), 44 + i * 2);
  }
  fs.writeFileSync(file, b);
  return file;
}
const VOICE_BIA = wav(path.join(tmp, 'voz-bia-1500hz.wav'), { hz: 1500, secs: 4, amp: 0.3 });
const OTHER_APP = wav(path.join(tmp, 'outro-programa-440hz.wav'), { hz: 440, secs: 14, amp: 0.3 });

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
let player = null;

// Mede, numa página, quanto de cada frequência existe numa faixa de som (dB do pico em cada tom e do ruído de fundo).
const MEASURE = async ([kind, uid, secs]) => {
  const track = kind === 'local' ? window.__fpcLocal?.getAudioTracks()[0] || null : window.__papo.voice.remote(uid, kind)?.getAudioTracks()[0] || null;
  if (!track) return { err: 'sem faixa de som' };
  const ctx = new AudioContext(); await ctx.resume();
  const src = ctx.createMediaStreamSource(new MediaStream([track]));
  const an = ctx.createAnalyser(); an.fftSize = 8192; an.smoothingTimeConstant = 0;
  const mute = ctx.createGain(); mute.gain.value = 0;
  src.connect(an); an.connect(mute); mute.connect(ctx.destination);
  const buf = new Float32Array(an.frequencyBinCount);
  const binHz = ctx.sampleRate / an.fftSize;
  const peak = (f) => { const i = Math.round(f / binHz); let m = -200; for (let k = i - 3; k <= i + 3; k++) if (Number.isFinite(buf[k])) m = Math.max(m, buf[k]); return m; };
  const floorNow = () => { const v = []; for (let k = Math.round(250 / binHz); k < Math.round(4000 / binHz); k++) { const f = k * binHz; if (Math.abs(f - 440) > 40 && Math.abs(f - 880) > 40 && Math.abs(f - 1500) > 40 && Number.isFinite(buf[k])) v.push(buf[k]); } v.sort((p, q) => p - q); return v.length ? v[Math.floor(v.length / 2)] : -200; };
  let f440 = -200; let f1500 = -200; let f1700 = -200; const floors = [];
  const t0 = performance.now();
  while (performance.now() - t0 < secs * 1000) {
    await new Promise((r) => setTimeout(r, 100));
    an.getFloatFrequencyData(buf);
    f440 = Math.max(f440, peak(440)); f1500 = Math.max(f1500, peak(1500)); f1700 = Math.max(f1700, peak(1700)); floors.push(floorNow());
  }
  await ctx.close();
  floors.sort((p, q) => p - q);
  const r1 = (x) => Math.round(x * 10) / 10;
  return { f440: r1(f440), f1500: r1(f1500), f1700: r1(f1700), floor: r1(floors[Math.floor(floors.length / 2)] ?? -200), track: `${track.readyState}${track.muted ? '/mudo' : ''}${track.enabled ? '' : '/desligada'}` };
};

try {
  // ---------------------------------------------------------------- Ana no app do Windows
  // SEM "--use-fake-device-for-media-stream": essa opção troca TODAS as entradas de som do Chromium por um dispositivo
  // falso, inclusive a captura do som do Windows (o teste mediria silêncio). O microfone da Ana é trocado, só nesta
  // página, por uma faixa silenciosa gerada pela Web Audio: o microfone real deste computador não é aberto.
  const env = { ...process.env, PAPO_API_URL: BASE };
  delete env.PAPO_APP_URL;
  app = await electron.launch({ executablePath: EXE, args: [ROOT, `--user-data-dir=${path.join(tmp, 'perfil')}`], env });
  const a = await app.firstWindow();
  await a.waitForURL((u) => u.href.startsWith(BASE), { timeout: 30000 });
  await a.waitForLoadState('domcontentloaded');
  const sfx = Date.now().toString(36).slice(-5);
  const setup = await a.evaluate(async (s) => {
    const j = (r) => r.json();
    const hd = { 'X-Papo': '1', 'Content-Type': 'application/json' };
    await fetch('/api/auth/register', { method: 'POST', headers: hd, body: JSON.stringify({ username: 'fpc_ana_' + s, displayName: 'Ana FPC', password: 'senha-forte-123', acceptTerms: true, confirmAdult: true }) });
    const me = await fetch('/api/me', { headers: hd }).then(j);
    const h2 = { ...hd, 'X-CSRF-Token': me.csrf };
    const { server } = await fetch('/api/servers', { method: 'POST', headers: h2, body: JSON.stringify({ name: 'FPC ' + s }) }).then(j);
    const { invite } = await fetch(`/api/servers/${server.id}/invites`, { method: 'POST', headers: h2, body: '{}' }).then(j);
    return { server, code: invite.code };
  }, sfx);
  const voiceCh = setup.server.channels.find((c) => c.type === 'voice');
  const textCh = setup.server.channels.find((c) => c.type === 'text');

  // ---------------------------------------------------------------- Bia no Chrome (voz de teste: tom de 1500 Hz)
  browser = await chromium.launch({ executablePath: CHROME, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-audio-capture=${VOICE_BIA}`, '--autoplay-policy=no-user-gesture-required'] });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', permissions: ['microphone', 'camera'] });
  // Diagnóstico: guarda as conexões para contar os pacotes de som recebidos.
  await ctx.addInitScript(() => { const O = window.RTCPeerConnection; window.__pcs = []; window.RTCPeerConnection = class extends O { constructor(...x) { super(...x); window.__pcs.push(this); } }; });
  await ctx.request.post(BASE + '/api/auth/register', { headers: H, data: { username: 'fpc_bia_' + sfx, displayName: 'Bia FPC', password: 'senha-forte-123', acceptTerms: true, confirmAdult: true } });
  const bme = await (await ctx.request.get(BASE + '/api/me', { headers: H })).json();
  await ctx.request.post(`${BASE}/api/invites/${setup.code}`, { headers: { ...H, 'X-CSRF-Token': bme.csrf } });
  const b = await ctx.newPage();

  await a.goto(`${BASE}/app/${setup.server.id}/${textCh.id}`);
  await b.goto(`${BASE}/app/${setup.server.id}/${textCh.id}`);
  await a.waitForSelector(`[data-testid="channel-${voiceCh.id}"]`, { timeout: 20000 });
  const micPatched = await a.evaluate(() => {
    const md = navigator.mediaDevices; const real = md.getUserMedia.bind(md);
    md.getUserMedia = async (c) => {
      if (c && c.audio && !c.video) { const ac = new AudioContext(); const dst = ac.createMediaStreamDestination(); const g = ac.createGain(); g.gain.value = 0; const o = ac.createOscillator(); o.connect(g); g.connect(dst); o.start(); return dst.stream; }
      return real(c);
    };
    return true;
  });
  await b.waitForSelector(`[data-testid="channel-${voiceCh.id}"]`, { timeout: 20000 });
  await a.click(`[data-testid="channel-${voiceCh.id}"]`);
  await a.waitForSelector('[data-testid="voice-panel"]');
  await b.click(`[data-testid="channel-${voiceCh.id}"]`);
  const connected = (p) => p.waitForFunction(() => { const i = window.__papo?.voice.info(); return i && i.peers.length === 1 && i.peers[0].state === 'connected' && i.peers[0].dc === 'open'; }, null, { timeout: 30000 });
  await connected(a);
  await connected(b);
  check('app do Windows e Chrome na mesma chamada, com os canais de dados do Friend-PC abertos (microfone da Ana: faixa silenciosa de teste)', micPatched);
  const aId = await a.evaluate(() => window.__papo.S.me.id);
  const bId = await b.evaluate(() => window.__papo.S.me.id);
  const caps = await a.evaluate(() => window.papoNative?.screen?.caps());
  check('o app responde que sabe enviar o som do computador sem o eco da chamada', caps?.systemAudio === 'exclude-self', JSON.stringify(caps));

  // Diagnóstico: guarda a captura local da Ana para medir o som ANTES da rede.
  await a.evaluate(() => { const md = navigator.mediaDevices; const o = md.getDisplayMedia.bind(md); md.getDisplayMedia = async (c) => { const s = await o(c); window.__fpcLocal = s; return s; }; });
  // Janela de teste: é ela (e só ela) que a Ana compartilha.
  const testWinId = await app.evaluate(({ BrowserWindow }, title) => {
    const w = new BrowserWindow({ width: 640, height: 400, x: 40, y: 40, title, show: true, autoHideMenuBar: true, backgroundColor: '#1f6f4a', webPreferences: { sandbox: true } });
    w.on('page-title-updated', (e) => e.preventDefault());
    w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<title>${title}</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:#1f6f4a;color:#fff;font:600 36px system-ui">Friend-PC · janela de teste</body>`));
    return w.id;
  }, TEST_WIN);
  await a.waitForTimeout(800);

  const openPicker = async () => {
    const [pw] = await Promise.all([app.waitForEvent('window', { timeout: 15000 }), a.click('[data-testid="toggle-screen"]')]);
    await pw.waitForSelector('.pk-card[data-id]', { timeout: 15000 });
    return pw;
  };
  const closingAction = (promise) => promise.catch((e) => { if (!/closed/i.test(e.message)) throw e; });
  const shareTestWindow = async (withAudio) => {
    const pw = await openPicker();
    const row = await pw.evaluate(() => { const r = document.getElementById('audio-row'); const x = document.getElementById('audio'); return { visible: !!r && !r.hidden, disabled: !!x?.disabled, label: r?.textContent.replace(/\s+/g, ' ').trim() }; });
    await pw.click('#tab-window');
    const card = pw.locator(`.pk-card[data-id^="window"][aria-label="${TEST_WIN}"]`);
    await card.first().waitFor({ timeout: 10000 });
    await card.first().click();
    // O interruptor é um <input> estilizado: clica-se no rótulo, como a pessoa faz.
    if (row.visible && !row.disabled && (await pw.isChecked('#audio')) !== withAudio) await pw.click('#audio-row .pk-audio-text');
    check(`seletor: som do computador ${withAudio ? 'ligado' : 'desligado'} antes de compartilhar`, !row.visible || (await pw.isChecked('#audio')) === withAudio);
    await closingAction(pw.click('#share'));
    await pw.waitForEvent('close', { timeout: 10000 }).catch(() => {});
    await a.waitForSelector('[data-testid="fpc-sharebar"]', { timeout: 15000 });
    await b.waitForFunction((k) => document.querySelector(`[data-testid="tile-${k}:screen"] video`)?.videoWidth > 0, aId, { timeout: 20000 });
    return row;
  };

  // ---------------------------------------------------------------- 1) seletor com a opção de som; som ligado
  const row = await shareTestWindow(true);
  check('o seletor mostra "Incluir o som do computador" (Windows 10 2004 ou mais recente)', row.visible && !row.disabled && /som do computador/i.test(row.label), row.label);
  const ia = await a.evaluate(() => window.__papo.voice.info());
  check('compartilhando a janela de teste (o que é compartilhado fica claro: "uma janela")', ia.screenSurface === 'window' && /uma janela/.test(await a.textContent('[data-testid="fpc-what"]')));
  check('som do app do Windows: ligado direto, sem o aviso de eco (o Papo fica de fora da captura)', ia.screenAudio?.status === 'on' && ia.screenAudio.sending === true && !(await a.$('.modal-backdrop:not(.out) .modal')), JSON.stringify(ia.screenAudio));
  check('a Bia vê "com som" no bloco da tela', await b.waitForFunction((k) => document.querySelector(`[data-testid="tile-${k}:screen"] .fpc-audio-ind`)?.dataset.state === 'on', aId, { timeout: 10000 }).then(() => true, () => false));

  // ---------------------------------------------------------------- 2) som real: outro programa entra, a voz da Bia não volta
  // A Bia silencia o som da tela só para ela (opção do próprio Papo): senão o Chrome dela tocaria o tom de volta nos
  // alto-falantes DESTE computador e a captura do Windows o pegaria de novo — algo que não acontece entre computadores
  // diferentes. A faixa continua chegando e é ela que se mede.
  await b.hover(`[data-testid="tile-${aId}:screen"]`);
  await b.click(`[data-testid="screen-audio-${aId}"]`);
  await b.click('[data-testid="screen-local-mute"]');
  await b.keyboard.press('Escape');
  // Antes: a voz da Bia (1500 Hz) chega e é tocada pelo app da Ana? (sem isso o teste de eco não provaria nada)
  const atAna = await a.evaluate(MEASURE, ['mic', bId, 2]);
  check('a voz de teste da Bia (1500 Hz) chega e é tocada pelo app da Ana', atAna.f1500 > atAna.floor + 25, JSON.stringify(atAna));
  // Agora um outro programa toca 440 Hz nos alto-falantes.
  player = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(New-Object System.Media.SoundPlayer '${OTHER_APP.replace(/'/g, "''")}').PlaySync()`], { stdio: 'ignore' });
  await b.waitForTimeout(1500);
  const speakingSeen = b.evaluate(async (k) => { let seen = false; let found = 0; const t0 = Date.now(); while (Date.now() - t0 < 4500) { const t = document.querySelector(`[data-testid="tile-${k}:cam"]`); if (t) found++; if (t?.classList.contains('speaking')) seen = true; await new Promise((r) => setTimeout(r, 100)); } return { seen, found }; }, aId);
  const [atBia, local] = await Promise.all([b.evaluate(MEASURE, ['screen', aId, 4]), a.evaluate(MEASURE, ['local', 0, 4])]);
  const inbound = await b.evaluate(async (k) => {
    const tid = window.__papo.voice.remote(k, 'screen')?.getAudioTracks()[0]?.id; const out = [];
    for (const pc of window.__pcs || []) (await pc.getStats()).forEach((r) => { if (r.type === 'inbound-rtp' && r.kind === 'audio') out.push({ tela: r.trackIdentifier === tid, pacotes: r.packetsReceived }); });
    return out;
  }, aId);
  console.log('  (diagnóstico) som capturado no app da Ana, antes da rede:', JSON.stringify(local), '· som recebido pela Bia:', JSON.stringify(inbound));
  check('SOM REAL: o tom de 440 Hz de outro programa chega para a Bia pelo som da tela', atBia.f440 > atBia.floor + 25, JSON.stringify(atBia));
  const sp = await speakingSeen;
  check('o som da tela não acende o "falando" da Ana (microfone dela em silêncio)', sp.found > 10 && !sp.seen, JSON.stringify(sp));
  // Controle: a Bia desliga o microfone (o app da Ana para de tocar os 1500 Hz) e mede de novo, com o tom de 440 Hz
  // ainda tocando. Se a voz dela voltasse pelo som da tela, os 1500 Hz cairiam aqui; se não muda, não era eco.
  await b.click('.stage-controls [aria-label="Silenciar microfone"]');
  await b.waitForTimeout(1200);
  const control = await b.evaluate(MEASURE, ['screen', aId, 3.5]);
  await b.click('.stage-controls [aria-label="Ativar microfone"]');
  const echoDb = Math.round((atBia.f1500 - control.f1500) * 10) / 10;
  console.log(`  (diagnóstico) controle sem a voz da Bia: ${JSON.stringify(control)} · diferença em 1500 Hz com e sem a voz: ${echoDb} dB · voz tocada pela Ana: ${atAna.f1500} dB`);
  // Só vale se a medição funcionou (o tom de 440 Hz foi visto na mesma faixa, nas duas medidas).
  check('SEM ECO: a voz da própria Bia (1500 Hz), tocada pelo app da Ana, não volta pelo som da tela (comparado com o controle sem a voz)',
    atBia.f440 > atBia.floor + 25 && control.f440 > control.floor + 25 && echoDb < 6, `com a voz: ${atBia.f1500} dB · sem a voz: ${control.f1500} dB · vizinho 1700 Hz: ${atBia.f1700} dB`);
  await new Promise((r) => { if (player.exitCode !== null) r(); else { player.on('exit', r); setTimeout(r, 6000); } });
  player = null;
  const pb = (await b.evaluate(() => window.__papo.voice.info())).peers[0];
  check('a Bia tem um player para a voz e outro para o som da tela (sem duplicar)', JSON.stringify(pb.audio.map((x) => x.kind).sort()) === '["mic","screen"]', JSON.stringify(pb.audio.map((x) => x.kind)));

  // ---------------------------------------------------------------- 3) ponteiro e marcação da Bia chegam ao app da Ana
  await a.click('[data-testid="fpc-interact"]');
  const toolsUp = await b.waitForFunction((k) => !!document.querySelector(`[data-testid="fpc-tools-${k}"] [data-testid="fpc-tool-ping"]`), aId, { timeout: 10000 }).then(() => true, () => false);
  if (!toolsUp) {
    const d = { ana: await a.evaluate(() => window.__papo.voice.info().screenInteract), bia: await b.evaluate((k) => ({ srv: window.__papo.S.voice.get(window.__papo.voice.info().channelId)?.get(k)?.screenInteract, layers: window.__papo.fpc.state().layers, tools: [...document.querySelectorAll('[data-testid^="fpc-tools-"] [data-testid]')].map((x) => x.dataset.testid) }), aId) };
    check('Bia passa a ver as ferramentas quando a Ana liga a interação', false, JSON.stringify(d));
  }
  await b.hover(`[data-testid="tile-${aId}:screen"]`);
  await b.click(`[data-testid="fpc-tools-${aId}"] [data-testid="fpc-tool-ping"]`);
  const bx = await b.evaluate((k) => { const q = document.querySelector(`[data-testid="fpc-layer-${k}"] canvas`).getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; }, aId);
  await b.mouse.click(bx.x + bx.w * 0.5, bx.y + bx.h * 0.5);
  const markAtAna = await a.waitForFunction(([s, x]) => (window.__papo.fpc.state().screens.find((q) => q.sharer === s)?.marks.find((m) => m.author === x)?.kinds || []).includes('a'), [aId, bId], { timeout: 8000 }).then(() => true, () => false);
  check('a marcação da Bia chega ao app do Windows da Ana (canal de dados real)', markAtAna);
  await b.keyboard.press('Escape');
  await a.click('[data-testid="stop-screen"]');
  await b.waitForSelector(`[data-testid="tile-${aId}:screen"]`, { state: 'detached', timeout: 15000 });
  const afterStop = await a.evaluate(() => { const i = window.__papo.voice.info(); return { screen: i.screen, audio: i.screenAudio, senders: i.peers.map((p) => p.senders) }; });
  check('parar: nenhuma faixa de tela ou de som sobra no app da Ana', afterStop.screen === false && !afterStop.audio?.live, JSON.stringify(afterStop));

  // ---------------------------------------------------------------- 4) som desligado no seletor: nenhuma faixa de som
  const row2 = await shareTestWindow(false);
  const ia2 = await a.evaluate(() => window.__papo.voice.info());
  check('opção do som desligada: nenhuma faixa de som é capturada nem enviada', row2.visible && !ia2.screenAudio?.live && ia2.screenAudio?.status === 'none', JSON.stringify(ia2.screenAudio));
  check('a Bia vê "sem som" e não recebe player de som da tela', await b.waitForFunction((k) => document.querySelector(`[data-testid="tile-${k}:screen"] .fpc-audio-ind`)?.dataset.state === 'off' && !window.__papo.voice.info().peers[0].audio.some((x) => x.kind === 'screen'), aId, { timeout: 10000 }).then(() => true, () => false));
  await a.evaluate(() => document.querySelectorAll('.toast').forEach((t) => t.remove()));

  // ---------------------------------------------------------------- 5) a janela compartilhada é fechada de verdade
  const t0 = Date.now();
  await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), testWinId);
  const stopped = await a.waitForFunction(() => window.__papo.voice.info().screen === false, null, { timeout: 10000 }).then(() => true, () => false);
  const ms = Date.now() - t0;
  const toast = await a.evaluate(() => [...document.querySelectorAll('.toast')].map((t) => t.textContent).join(' | '));
  check('fechar a janela compartilhada encerra a transmissão e avisa o motivo', stopped && /compartilhamento terminou/i.test(toast), `${ms} ms · aviso="${toast.slice(0, 90)}"`);
  check('a Bia deixa de ver a tela', await b.waitForSelector(`[data-testid="tile-${aId}:screen"]`, { state: 'detached', timeout: 10000 }).then(() => true, () => false));
  const srv = await b.evaluate((k) => { const st = window.__papo.S.voice.get(window.__papo.voice.info().channelId)?.get(k); return { screen: st?.screen, audio: st?.screenAudio, interact: st?.screenInteract }; }, aId);
  check('o servidor zera a transmissão (tela, som e interação)', !srv.screen && !srv.audio && !srv.interact, JSON.stringify(srv));
  check('a chamada continua depois disso', await a.evaluate(() => window.__papo.voice.info().peers[0]?.state === 'connected'));
} catch (e) {
  check('execução do roteiro', false, String(e.message).split('\n')[0]);
} finally {
  try { player?.kill(); } catch { /* ignora */ }
  await browser?.close().catch(() => {});
  await app?.close().catch(() => {});
  server.kill();
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignora */ }
}
const ok = results.length > 0 && results.every(Boolean);
console.log(`\n${results.filter(Boolean).length}/${results.length} verificações passaram.`);
process.exit(ok ? 0 : 1);
