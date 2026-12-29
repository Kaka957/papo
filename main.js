'use strict';
// Papo Desktop: janela que abre o servidor CENTRAL do Papo (o mesmo usado pelo navegador e pelo site).
// Nenhum banco de dados nem servidor roda neste computador. O endereço vem de PAPO_API_URL
// (variável de ambiente), da escolha da pessoa (primeiro uso) ou do instalador (app-config.json).
//
// Só para desenvolvimento: `npm run start:local` sobe o servidor da pasta ./papo (PGlite) e abre nele.
const { app, BrowserWindow, Menu, Tray, nativeImage, shell, session, desktopCapturer, dialog, ipcMain, net } = require('electron');
const { spawn, execFile } = require('node:child_process');
const path = require('node:path');
const net_ = require('node:net');
const fs = require('node:fs');
const crypto = require('node:crypto');
const os = require('node:os');
const { fileURLToPath } = require('node:url');
const { resolveAppUrl, OFFICIAL_SERVER } = require('./desktop/appurl.js');
const { setupUpdater } = require('./desktop/updater.js');
const { ActivityDetector } = require('./desktop/activity.js');

const LOCAL_MODE = !app.isPackaged && (process.argv.includes('--local') || process.env.PAPO_LOCAL === '1');
const PAGES_DIR = path.join(__dirname, 'desktop', 'pages');
// Cor da janela antes de a página pintar (evita o clarão): o fundo do tema padrão nos tokens (--bg-0 e, no seletor
// de tela, --bg-2 de papo/public/css/tokens.css). O teste desktop/test/design-tokens.test.js confere os valores.
const WINDOW_BG = { main: '#0b0e14', picker: '#151a23' };

let win = null;
let child = null; // servidor local (só no modo de desenvolvimento)
let appOrigin = ''; // origem do servidor Papo aberto na janela
let quitting = false;
let updater = null;
let tray = null;

// Windows só mostra notificações de um aplicativo que tenha identificador próprio (o mesmo appId do instalador).
app.setAppUserModelId('br.papo.desktop');

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.on('second-instance', () => showWindow());

// ------------------------------------------------------------------ configuração
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}
const bundled = readJson(path.join(__dirname, 'app-config.json'));
// Versões antigas guardavam um servidor escolhido à mão ("Trocar servidor") em config.json. Essa escolha não vale
// mais (o app sempre usa o servidor oficial); o arquivo antigo é limpo na abertura para não deixar lixo.
function forgetOldServerChoice() {
  const f = path.join(app.getPath('userData'), 'config.json');
  try {
    const cfg = readJson(f);
    if (!('appUrl' in cfg)) return;
    delete cfg.appUrl;
    if (Object.keys(cfg).length) fs.writeFileSync(f, JSON.stringify(cfg, null, 2));
    else fs.rmSync(f, { force: true });
  } catch { /* sem permissão: ignorar, o endereço antigo já não é lido */ }
}

// ------------------------------------------------------------------ modo do dono (menu Arquivo/Exibir/Ajuda, DevTools)
// Para as pessoas que instalam o Papo, a janela NÃO tem menu (apertar Alt não mostra nada) e as ferramentas de
// desenvolvedor ficam desligadas. O modo do dono liga isso, e só vale quando:
//  - o app roda direto do código-fonte (`npm start`, não instalado), ou
//  - o app instalado foi aberto com a senha do dono: variável PAPO_ADMIN_KEY=<sua senha>, cujo hash SHA-256
//    foi gravado no build (PAPO_ADMIN_KEY_HASH). Quem não tem a senha não consegue ligar, e o hash não revela a senha.
// Importante: isto protege contra o uso comum. Ninguém consegue impedir 100% quem tem controle total do próprio PC;
// por isso nada realmente sensível fica no app: administração e segredos ficam no SERVIDOR.
function isOwnerMode() {
  if (!app.isPackaged) return true;
  const expected = String(bundled.adminKeyHash || '').toLowerCase();
  const key = process.env.PAPO_ADMIN_KEY || '';
  if (!/^[a-f0-9]{64}$/.test(expected) || !key) return false;
  const got = crypto.createHash('sha256').update(key, 'utf8').digest();
  return crypto.timingSafeEqual(got, Buffer.from(expected, 'hex'));
}
const OWNER = isOwnerMode();

function configuredServer() {
  if (LOCAL_MODE) return { url: appOrigin, source: 'local' };
  return resolveAppUrl({ env: process.env, bundled });
}

// ------------------------------------------------------------------ páginas locais
function isLocalPage(url) {
  try {
    const p = fileURLToPath(url);
    return path.relative(PAGES_DIR, p).split(path.sep)[0] !== '..' && !path.isAbsolute(path.relative(PAGES_DIR, p));
  } catch { return false; }
}
function showOffline(reason) { connectGen++; win?.loadFile(path.join(PAGES_DIR, 'offline.html'), { query: { reason: String(reason || '') } }); }

// Abrir o Papo: mostra "Conectando…" e confere o servidor antes de abrir. O servidor oficial (plano gratuito do
// Render) dorme depois de um tempo sem uso e leva até ~1 minuto para acordar: por isso tenta de novo por até
// CONNECT_WAIT_MS antes de mostrar a tela "sem conexão". Uma tentativa nova cancela a anterior (connectGen).
const CONNECT_WAIT_MS = Number(process.env.PAPO_CONNECT_WAIT_MS) || 100_000;
let connectGen = 0;
async function openApp() {
  if (!win) return;
  if (!appOrigin) return showOffline('Endereço do servidor inválido na configuração do aplicativo.');
  const gen = ++connectGen;
  const origin = appOrigin;
  await win.loadFile(path.join(PAGES_DIR, 'loading.html')).catch(() => {});
  const deadline = Date.now() + CONNECT_WAIT_MS;
  let last = '';
  while (gen === connectGen && win) {
    try {
      await checkServer(origin, Math.max(3000, Math.min(30_000, deadline - Date.now())));
      if (gen === connectGen && win) win.loadURL(origin);
      return;
    } catch (e) {
      last = String(e.message || e);
      if (e.fatal || Date.now() + 2000 >= deadline) break; // respondeu mas não é o Papo, ou acabou o tempo
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  if (gen === connectGen && win) showOffline(last);
}

/**
 * Confere que no endereço existe mesmo um servidor Papo (usa a pilha de rede do Chromium: certificados do Windows, proxy).
 * Erro com fatal=true: o endereço respondeu, mas não é um Papo (não adianta tentar de novo).
 * Respostas 5xx (servidor acordando / reiniciando) contam como "ainda não": dá para tentar de novo.
 */
async function checkServer(origin, timeout = 8000) {
  let res;
  try {
    res = await net.fetch(origin + '/api/health', { redirect: 'error', signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    throw new Error(`Não consegui conectar a ${origin} (${String(e.message || e).replace(/^net::/, '').slice(0, 80)}).`);
  }
  if (res.status >= 500) throw new Error(`O servidor ${origin} ainda não respondeu (erro ${res.status}).`);
  let body = null;
  try { body = await res.json(); } catch { /* não é JSON */ }
  if (!res.ok || !body || body.ok !== true || body.service !== 'papo') {
    throw Object.assign(new Error(`O endereço ${origin} respondeu, mas não parece ser um servidor do Papo.`), { fatal: true });
  }
}

// IPC: só as telas locais (file://) podem chamar. O site do Papo, mesmo se tentasse, é recusado.
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isLocalPage(event.senderFrame?.url || '')) throw new Error('Não autorizado.');
    return fn(...args);
  });
}
handle('papo:get-state', () => ({ serverUrl: appOrigin || '', version: app.getVersion(), official: OFFICIAL_SERVER }));
handle('papo:retry', () => { appOrigin = configuredServer().url; openApp(); return { ok: true }; });
handle('papo:quit', () => { app.quit(); });

// Clique numa notificação: traz a janela do Papo para a frente. Só o site do Papo aberto na janela pode pedir isso,
// e a ponte (papoNative.focus) não aceita nenhum dado, só mostra a própria janela.
ipcMain.on('papo:focus-window', (event) => {
  if (!appOrigin || originOf(event.senderFrame?.url || '') !== appOrigin) return;
  showWindow();
});

// ------------------------------------------------------------------ atividade automática (Rich Presence)
// O detector só é criado quando o site do Papo pede (Configurações > Atividades: ligada por padrão, e quem desligou
// continua desligado). Só o site do Papo aberto na janela pode configurar ou receber o que foi detectado.
let detector = null;
const getDetector = () => (detector ??= new ActivityDetector({ onChange: sendActivity, getIcon: exeIcon, processThumb: albumCover }));

const IMG_MAX = 24 * 1024; // o servidor recusa imagens maiores que isso
/**
 * Ícone do programa detectado (o mesmo do Explorador de Arquivos), como PNG pequeno. O caminho do executável vem do
 * próprio Windows (Get-Process); o nome passa por uma validação antes de ir para o PowerShell.
 */
function exeIcon(exe) {
  const base = String(exe || '').replace(/\.exe$/i, '');
  if (!/^[\w .()+!&'\-]{1,120}$/.test(base)) return Promise.resolve(null);
  const cmd = `(Get-Process -Name '${base.replace(/'/g, "''")}' -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1).Path`;
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 10_000 }, (err, out) => resolve(err ? '' : String(out).trim()));
  }).then(async (file) => {
    if (!file || !/\.exe$/i.test(file) || !fs.existsSync(file)) return null;
    const img = await app.getFileIcon(file, { size: 'large' });
    if (img.isEmpty()) return null;
    const png = img.toPNG();
    return png.length && png.length <= IMG_MAX ? 'data:image/png;base64,' + png.toString('base64') : null;
  }).catch(() => null);
}
/** Capa do álbum (vem do Windows em tamanho original): reduz para 128 px e JPEG, abaixo do limite do servidor. */
async function albumCover(buf) {
  const img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) return null;
  const { width, height } = img.getSize();
  if (width < 16 || height < 16) return null;
  const scale = 128 / Math.max(width, height);
  const small = scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'good' }) : img;
  for (const q of [82, 65, 50]) {
    const jpg = small.toJPEG(q);
    if (jpg.length && jpg.length <= IMG_MAX) return 'data:image/jpeg;base64,' + jpg.toString('base64');
  }
  return null;
}
function sendActivity(state) {
  if (!win || win.isDestroyed() || !appOrigin || originOf(win.webContents.getURL()) !== appOrigin) return;
  win.webContents.send('papo:activity', state);
}
function appHandle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!appOrigin || originOf(event.senderFrame?.url || '') !== appOrigin) throw new Error('Não autorizado.');
    return fn(...args);
  });
}
appHandle('papo:activity:configure', (opts) => getDetector().configure(opts && typeof opts === 'object' ? opts : {}));
appHandle('papo:activity:state', () => (detector ? detector.state() : { supported: process.platform === 'win32', enabled: false, game: null, music: null, app: null, error: null }));
appHandle('papo:activity:processes', () => getDetector().processNames());
app.on('will-quit', () => { detector?.dispose(); detector = null; });

// ------------------------------------------------------------------ servidor local (só desenvolvimento)
function portFree(port, host) {
  return new Promise((resolve) => {
    const s = net_.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port, host);
  });
}
async function pickPort(host, first) {
  for (let p = first; p < first + 50; p++) if (await portFree(p, host)) return p;
  throw new Error(`Nenhuma porta livre entre ${first} e ${first + 49}.`);
}
function startLocalServer(port) {
  return new Promise((resolve, reject) => {
    const serverDir = path.join(__dirname, 'papo');
    child = spawn('node', ['--disable-warning=ExperimentalWarning', path.join(serverDir, 'server', 'index.js')], {
      cwd: serverDir,
      windowsHide: true,
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: path.join(app.getPath('userData'), 'dev-data') },
    });
    let log = '';
    let ready = false;
    const onData = (b) => { log += b.toString(); if (!ready && /Papo rodando/.test(log)) { ready = true; resolve(); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('error', (e) => reject(new Error(`Não consegui iniciar o servidor local: ${e.message}`)));
    child.once('exit', (code) => {
      if (!ready) reject(new Error(`O servidor local encerrou (código ${code}).\n\n${log.slice(-800)}`));
      else if (!quitting) { dialog.showErrorBox('Papo', 'O servidor local parou inesperadamente. O app será fechado.'); app.quit(); }
    });
    setTimeout(() => { if (!ready) reject(new Error('O servidor local demorou demais para iniciar.\n\n' + log.slice(-800))); }, 20000);
  });
}

// ------------------------------------------------------------------ permissões e compartilhamento de tela
function originOf(url) { try { return new URL(url).origin; } catch { return ''; } }

// Som do computador no compartilhamento (Friend-PC, Etapa 10). O Chromium do Electron captura o som de TODO o
// Windows ("loopback"), inclusive o que o próprio Papo toca: as vozes das outras pessoas da chamada voltariam para
// elas como eco. O dispositivo "loopbackWithoutChrome" usa a captura por processo do Windows (WASAPI process loopback,
// modo "excluir esta árvore de processos") e deixa de fora tudo o que sai do Papo. Medido neste projeto: o som do
// próprio Papo cai de -45 dB ("loopback") para o ruído de fundo (-88 dB), e o de outro programa continua (-30 dB).
// A captura por processo existe a partir do Windows 10 versão 2004 (build 19041); antes disso o som não é oferecido.
// O valor não está nos tipos do Electron (só "loopback"/"loopbackWithMute"): é o id do dispositivo do Chromium, que o
// Electron repassa. O teste desktop/test/friendpc.e2e.mjs mede a exclusão de verdade a cada versão do Electron.
const SYSTEM_AUDIO_DEVICE = 'loopbackWithoutChrome';
const WIN_BUILD = process.platform === 'win32' ? Number(String(os.release()).split('.')[2]) || 0 : 0;
const SYSTEM_AUDIO_OK = WIN_BUILD >= 19041;
const systemAudioCaps = () => (SYSTEM_AUDIO_OK
  ? { systemAudio: 'exclude-self', reason: '' }
  : { systemAudio: 'unsupported', reason: process.platform === 'win32' ? 'Enviar o som do computador exige o Windows 10 versão 2004 ou mais recente.' : 'Enviar o som do computador só funciona no Windows.' });

// Seletor de compartilhamento (janela local, modal sobre o Papo). Só uma escolha por vez.
let picker = null; // { win, sources: Map(id -> DesktopCapturerSource), resolve, audioRequested }
function pickScreenSource({ audioRequested = false } = {}) {
  if (picker) { picker.win.focus(); return Promise.resolve(null); }
  return new Promise((resolve) => {
    const pw = new BrowserWindow({
      parent: win || undefined, modal: !!win, show: false, width: 860, height: 620, minWidth: 560, minHeight: 440,
      backgroundColor: WINDOW_BG.picker, title: 'Compartilhar tela — Papo', icon: path.join(__dirname, 'build', 'icon.png'),
      minimizable: false, maximizable: false, autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'desktop', 'picker-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: OWNER },
    });
    pw.removeMenu();
    picker = { win: pw, sources: new Map(), resolve, audioRequested: !!audioRequested };
    // end({ source, audio }) ao compartilhar; end(null) ao cancelar.
    const end = (choice) => {
      if (!picker || picker.win !== pw) return;
      picker = null;
      resolve(choice?.source ? choice : null);
      if (!pw.isDestroyed()) pw.close();
    };
    picker.end = end;
    pw.on('closed', () => end(null)); // fechou no X = cancelar
    pw.webContents.on('will-navigate', (e) => e.preventDefault());
    pw.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    pw.once('ready-to-show', () => pw.show());
    pw.loadFile(path.join(PAGES_DIR, 'picker.html'));
  });
}
// IPC do seletor: só a própria janela do seletor pode chamar.
function pickerHandle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!picker || event.sender !== picker.win.webContents) throw new Error('Não autorizado.');
    return fn(...args);
  });
}
pickerHandle('papo:picker:sources', async () => {
  const own = picker.win.getMediaSourceId?.(); // o próprio seletor não aparece na lista
  const list = (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 480, height: 270 }, fetchWindowIcons: true }))
    .filter((s) => s.name && s.id !== own);
  if (!picker) return [];
  picker.sources = new Map(list.map((s) => [s.id, s]));
  const screens = list.filter((s) => s.id.startsWith('screen'));
  return list.map((s) => {
    const kind = s.id.startsWith('screen') ? 'screen' : 'window';
    const name = kind === 'screen' ? (screens.length > 1 ? `Tela ${screens.indexOf(s) + 1}` : 'Tela inteira') : s.name.slice(0, 120);
    return {
      id: s.id, kind, name,
      thumbnail: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : null,
      icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.resize({ width: 32, height: 32 }).toDataURL() : null,
    };
  });
});
// O que o seletor precisa saber para mostrar (ou não) a opção do som do computador.
pickerHandle('papo:picker:info', () => ({ audio: { requested: picker.audioRequested, ...systemAudioCaps() } }));
// O som só vai junto quando o site pediu, o Windows permite e a pessoa deixou a opção marcada no seletor.
pickerHandle('papo:picker:choose', (id, opts) => {
  const s = picker.sources.get(String(id || ''));
  if (s) picker.end({ source: s, audio: !!(opts && opts.audio === true) && picker.audioRequested && SYSTEM_AUDIO_OK });
  return !!s;
});
pickerHandle('papo:picker:cancel', () => { picker.end(null); return true; });

function setupSession() {
  const ses = session.defaultSession;
  const allowed = new Set(['media', 'display-capture', 'notifications', 'fullscreen', 'speaker-selection']);
  // Câmera, microfone, tela e notificações: só para o servidor do Papo aberto na janela. Nenhum outro site, nenhuma tela local.
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(allowed.has(permission) && !!appOrigin && originOf(details?.requestingUrl || wc.getURL()) === appOrigin);
  });
  // O Electron entrega a origem de quem pergunta às vezes com "/" no fim ("https://site/"). Comparar o texto cru
  // fazia a checagem falhar: o Chromium achava que não havia permissão de microfone e escondia os nomes e a lista
  // de dispositivos de áudio. Por isso comparamos só a origem normalizada.
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    if (!allowed.has(permission) || !appOrigin) return false;
    return originOf(requestingOrigin || details?.requestingUrl || wc?.getURL?.() || '') === appOrigin;
  });

  // Compartilhar tela: o Electron não tem seletor nativo no Windows, então abrimos o seletor do Papo
  // (desktop/pages/picker.html) com miniaturas reais. As miniaturas ficam nessa tela local; o site só recebe
  // a tela/janela que a pessoa escolher.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    let done = false;
    const finish = (arg) => { if (done) return; done = true; try { callback(arg); } catch { /* ignorar */ } };
    if (originOf(request.securityOrigin || '') !== appOrigin) return finish({});
    try {
      const choice = await pickScreenSource({ audioRequested: !!request.audioRequested });
      if (!choice) return finish({});
      const res = { video: choice.source };
      // Nunca "loopback" puro (traria o eco das vozes da chamada): ou o som sem o Papo, ou nenhum som.
      if (choice.audio) res.audio = SYSTEM_AUDIO_DEVICE;
      finish(res);
    } catch { finish({}); }
  }, { useSystemPicker: false });
}
// O site do Papo pergunta se este app sabe enviar o som do computador sem o eco da chamada (versões antigas do app
// não respondem: o site então não pede som). Só o servidor do Papo aberto na janela pode perguntar.
appHandle('papo:screen:caps', () => systemAudioCaps());

// ------------------------------------------------------------------ bandeja do sistema
// Fechar a janela NÃO encerra o Papo: ele fica na bandeja (ao lado do relógio) para continuar avisando de novas mensagens.
function showWindow() {
  if (!win) { createWindow(); openApp(); return; }
  if (!win.isVisible()) win.show();
  if (win.isMinimized()) win.restore();
  win.focus();
}
function setupTray() {
  try {
    const img = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 16, height: 16 });
    tray = new Tray(img);
  } catch { return; }
  tray.setToolTip('Papo');
  const build = () => Menu.buildFromTemplate([
    { label: 'Abrir o Papo', click: showWindow },
    { label: 'Iniciar com o Windows', type: 'checkbox', checked: app.getLoginItemSettings().openAtLogin,
      click: (it) => app.setLoginItemSettings({ openAtLogin: it.checked, args: ['--hidden'] }) },
    { type: 'separator' },
    { label: 'Sair do Papo', click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(build());
  tray.on('click', showWindow);
  tray.on('right-click', () => tray?.setContextMenu(build()));
}

// ------------------------------------------------------------------ menu e janela
function setupMenu() {
  // Pessoas comuns: sem menu nenhum (e sem os atalhos que vêm com ele, como Ctrl+R e zoom por menu).
  if (!OWNER) { Menu.setApplicationMenu(null); return; }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Arquivo', submenu: [
      appOrigin && { label: 'Abrir no navegador', click: () => shell.openExternal(appOrigin) },
      { type: 'separator' },
      { label: 'Sair', role: 'quit' },
    ].filter(Boolean) },
    { label: 'Exibir', submenu: [
      { role: 'reload', label: 'Recarregar' }, { role: 'togglefullscreen', label: 'Tela cheia' },
      { type: 'separator' }, { role: 'resetZoom', label: 'Zoom padrão' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' },
      { type: 'separator' }, { role: 'toggleDevTools', label: 'Ferramentas do desenvolvedor (dono)' },
    ] },
    { label: 'Ajuda', submenu: [
      { label: 'Verificar atualizações', click: () => updater?.check() },
      { label: 'Sobre o Papo Desktop', click: () => dialog.showMessageBox(win || undefined, {
        type: 'info', buttons: ['OK'], title: 'Papo Desktop', message: `Papo Desktop ${app.getVersion()} (modo do dono)`,
        detail: `Servidor: ${appOrigin || '(não configurado)'}${LOCAL_MODE ? ' (modo de desenvolvimento local)' : ''}\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}`,
      }) },
    ] },
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 800, minHeight: 560,
    backgroundColor: WINDOW_BG.main,
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: !process.argv.includes('--hidden'), // iniciado com o Windows: abre direto na bandeja
    title: 'Papo',
    webPreferences: { preload: path.join(__dirname, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, devTools: OWNER },
  });
  win.setMenuBarVisibility(false);
  if (!OWNER) {
    win.removeMenu(); // sem barra de menu: Alt não mostra nada
    // Atalhos de ferramentas do desenvolvedor (F12, Ctrl+Shift+I/J/C) também ficam bloqueados.
    win.webContents.on('before-input-event', (e, input) => {
      const k = String(input.key || '').toLowerCase();
      if (k === 'f12' || (input.control && input.shift && ['i', 'j', 'c'].includes(k))) e.preventDefault();
    });
  }
  const external = (url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: 'deny' }; });
  // A janela só navega dentro do servidor do Papo ou nas telas locais; qualquer outro endereço abre no navegador do sistema.
  const guard = (e, url) => {
    if (originOf(url) === appOrigin || isLocalPage(url)) return;
    e.preventDefault();
    external(url);
  };
  win.webContents.on('will-navigate', guard);
  win.webContents.on('will-redirect', guard);
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 /* ABORTED: navegação trocada */ || isLocalPage(url)) return;
    showOffline(desc);
  });
  win.webContents.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && !quitting) showOffline('o processo da janela encerrou (' + d.reason + ')'); });
  win.on('page-title-updated', (e) => e.preventDefault()); // título fixo "Papo"
  // Fechar (X) esconde na bandeja; para encerrar de verdade use "Sair do Papo" na bandeja.
  win.on('close', (e) => { if (!quitting && tray && !win.isDestroyed()) { e.preventDefault(); win.hide(); } });
  win.on('closed', () => { win = null; });
}

app.whenReady().then(async () => {
  try {
    if (LOCAL_MODE) {
      const port = await pickPort('127.0.0.1', Number(process.env.PORT) || 3000);
      await startLocalServer(port);
      appOrigin = `http://127.0.0.1:${port}`;
    } else {
      forgetOldServerChoice();
      appOrigin = configuredServer().url;
    }
    setupSession();
    setupMenu();
    setupTray();
    createWindow();
    updater = setupUpdater({ app, dialog, getWindow: () => win, updateUrl: process.env.PAPO_UPDATE_URL || bundled.updateUrl });
    openApp();
  } catch (e) {
    dialog.showErrorBox('Papo', String(e.message || e));
    app.quit();
  }
});

app.on('session-end', () => { quitting = true; }); // desligar/sair do Windows não pode ser barrado pelo "fechar para a bandeja"
app.on('before-quit', () => { quitting = true; tray?.destroy(); if (child && !child.killed) child.kill(); });
app.on('window-all-closed', () => { if (!tray) app.quit(); });
