'use strict';
// Papo Desktop: janela que abre o servidor CENTRAL do Papo (o mesmo usado pelo navegador e pelo site).
// Nenhum banco de dados nem servidor roda neste computador. O endereço vem de PAPO_API_URL
// (variável de ambiente), da escolha da pessoa (primeiro uso) ou do instalador (app-config.json).
//
// Só para desenvolvimento: `npm run start:local` sobe o servidor da pasta ./papo (PGlite) e abre nele.
const { app, BrowserWindow, Menu, shell, session, desktopCapturer, dialog, ipcMain, net } = require('electron');
const { spawn } = require('node:child_process');
const path = require('node:path');
const net_ = require('node:net');
const fs = require('node:fs');
const { fileURLToPath } = require('node:url');
const { normalizeAppUrl, resolveAppUrl } = require('./desktop/appurl.js');
const { setupUpdater } = require('./desktop/updater.js');

const LOCAL_MODE = !app.isPackaged && (process.argv.includes('--local') || process.env.PAPO_LOCAL === '1');
const PAGES_DIR = path.join(__dirname, 'desktop', 'pages');

let win = null;
let child = null; // servidor local (só no modo de desenvolvimento)
let appOrigin = ''; // origem do servidor Papo aberto na janela
let quitting = false;
let updater = null;

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

// ------------------------------------------------------------------ configuração
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}
const bundled = readJson(path.join(__dirname, 'app-config.json'));
const userConfigFile = () => path.join(app.getPath('userData'), 'config.json');
function saveUserConfig(patch) {
  const f = userConfigFile();
  const next = { ...readJson(f), ...patch };
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(next, null, 2));
  fs.renameSync(f + '.tmp', f);
}
const serverLocked = () => !!bundled.lockServer && !!resolveAppUrl({ bundled }).url;
function configuredServer() {
  if (LOCAL_MODE) return { url: appOrigin, source: 'local' };
  return resolveAppUrl({ env: process.env, user: readJson(userConfigFile()), bundled });
}

// ------------------------------------------------------------------ páginas locais
function isLocalPage(url) {
  try {
    const p = fileURLToPath(url);
    return path.relative(PAGES_DIR, p).split(path.sep)[0] !== '..' && !path.isAbsolute(path.relative(PAGES_DIR, p));
  } catch { return false; }
}
function showSetup() { win?.loadFile(path.join(PAGES_DIR, 'setup.html')); }
function showOffline(reason) { win?.loadFile(path.join(PAGES_DIR, 'offline.html'), { query: { reason: String(reason || '') } }); }
function openApp() {
  if (!win) return;
  if (!appOrigin) return showSetup();
  win.loadURL(appOrigin);
}

/** Confere que no endereço existe mesmo um servidor Papo (usa a pilha de rede do Chromium: certificados do Windows, proxy). */
async function checkServer(origin) {
  let res;
  try {
    res = await net.fetch(origin + '/api/health', { redirect: 'error', signal: AbortSignal.timeout(8000) });
  } catch (e) {
    throw new Error(`Não consegui conectar a ${origin} (${String(e.message || e).replace(/^net::/, '').slice(0, 80)}).`);
  }
  let body = null;
  try { body = await res.json(); } catch { /* não é JSON */ }
  if (!res.ok || !body || body.ok !== true || body.service !== 'papo') {
    throw new Error(`O endereço ${origin} respondeu, mas não parece ser um servidor do Papo.`);
  }
}

// IPC: só as telas locais (file://) podem chamar. O site do Papo, mesmo se tentasse, é recusado.
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isLocalPage(event.senderFrame?.url || '')) throw new Error('Não autorizado.');
    return fn(...args);
  });
}
handle('papo:get-state', () => ({ serverUrl: appOrigin || '', locked: serverLocked() || LOCAL_MODE, version: app.getVersion() }));
handle('papo:save-server', async (input) => {
  try {
    if (serverLocked() || LOCAL_MODE) throw new Error('Este aplicativo está fixo em um servidor.');
    const origin = normalizeAppUrl(input);
    await checkServer(origin);
    saveUserConfig({ appUrl: origin });
    appOrigin = origin;
    setTimeout(openApp, 400);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});
handle('papo:retry', () => { appOrigin = configuredServer().url; openApp(); return { ok: true }; });
handle('papo:quit', () => { app.quit(); });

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
function setupSession() {
  const ses = session.defaultSession;
  const allowed = new Set(['media', 'display-capture', 'notifications', 'fullscreen']);
  // Câmera, microfone, tela e notificações: só para o servidor do Papo aberto na janela. Nenhum outro site, nenhuma tela local.
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(allowed.has(permission) && !!appOrigin && originOf(details?.requestingUrl || wc.getURL()) === appOrigin);
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin) => allowed.has(permission) && !!appOrigin && requestingOrigin === appOrigin);

  // Compartilhar tela: o Electron não tem seletor nativo no Windows, então mostramos um menu simples.
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    let done = false;
    const finish = (arg) => { if (done) return; done = true; try { callback(arg); } catch { /* ignorar */ } };
    if (originOf(request.securityOrigin || '') !== appOrigin) return finish({});
    try {
      const sources = (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 48, height: 48 } }))
        .filter((s) => s.name).slice(0, 15);
      if (!sources.length) return finish({});
      const pick = (s) => () => {
        const res = { video: s };
        if (request.audioRequested) res.audio = 'loopback';
        finish(res);
      };
      const template = sources.map((s) => ({
        label: (s.id.startsWith('screen') ? '🖥 ' : '🗔 ') + s.name.slice(0, 60),
        click: pick(s),
      }));
      template.push({ type: 'separator' }, { label: 'Cancelar', click: () => finish({}) });
      Menu.buildFromTemplate(template).popup({ window: win || undefined, callback: () => setTimeout(() => finish({}), 0) });
    } catch { finish({}); }
  }, { useSystemPicker: false });
}

// ------------------------------------------------------------------ menu e janela
function setupMenu() {
  const canChange = !serverLocked() && !LOCAL_MODE;
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Arquivo', submenu: [
      canChange && { label: 'Trocar servidor…', click: () => showSetup() },
      appOrigin && { label: 'Abrir no navegador', click: () => shell.openExternal(appOrigin) },
      { type: 'separator' },
      { label: 'Sair', role: 'quit' },
    ].filter(Boolean) },
    { label: 'Exibir', submenu: [
      { role: 'reload', label: 'Recarregar' }, { role: 'togglefullscreen', label: 'Tela cheia' },
      { type: 'separator' }, { role: 'resetZoom', label: 'Zoom padrão' }, { role: 'zoomIn', label: 'Aumentar' }, { role: 'zoomOut', label: 'Diminuir' },
    ] },
    { label: 'Ajuda', submenu: [
      { label: 'Verificar atualizações', click: () => updater?.check() },
      { label: 'Sobre o Papo Desktop', click: () => dialog.showMessageBox(win || undefined, {
        type: 'info', buttons: ['OK'], title: 'Papo Desktop', message: `Papo Desktop ${app.getVersion()}`,
        detail: `Servidor: ${appOrigin || '(não configurado)'}${LOCAL_MODE ? ' (modo de desenvolvimento local)' : ''}\nElectron ${process.versions.electron} · Chromium ${process.versions.chrome}`,
      }) },
    ] },
  ]));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200, height: 800, minWidth: 800, minHeight: 560,
    backgroundColor: '#20212e',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    title: 'Papo',
    webPreferences: { preload: path.join(__dirname, 'desktop', 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true },
  });
  win.setMenuBarVisibility(false);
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
  win.on('closed', () => { win = null; });
}

app.whenReady().then(async () => {
  try {
    if (LOCAL_MODE) {
      const port = await pickPort('127.0.0.1', Number(process.env.PORT) || 3000);
      await startLocalServer(port);
      appOrigin = `http://127.0.0.1:${port}`;
    } else {
      appOrigin = configuredServer().url;
    }
    setupSession();
    setupMenu();
    createWindow();
    updater = setupUpdater({ app, dialog, getWindow: () => win, updateUrl: process.env.PAPO_UPDATE_URL || bundled.updateUrl });
    openApp();
  } catch (e) {
    dialog.showErrorBox('Papo', String(e.message || e));
    app.quit();
  }
});

app.on('before-quit', () => { quitting = true; if (child && !child.killed) child.kill(); });
app.on('window-all-closed', () => app.quit());
