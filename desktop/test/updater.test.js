'use strict';
// Atualização automática (desktop/updater.js): de onde o app instalado busca versões novas e quando o atualizador liga.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setupUpdater, resolveBuildUpdateUrl, normalizeUpdateUrl, OFFICIAL_UPDATE_URL, OFFICIAL_REPO } = require('../updater.js');

test('canal oficial: GitHub Releases do projeto, versão marcada como a mais recente', () => {
  assert.equal(OFFICIAL_REPO, 'Kaka957/papo');
  assert.equal(OFFICIAL_UPDATE_URL, 'https://github.com/Kaka957/papo/releases/latest/download');
  assert.equal(normalizeUpdateUrl(OFFICIAL_UPDATE_URL), OFFICIAL_UPDATE_URL, 'o endereço oficial passa na mesma validação dos outros');
});

test('build oficial (sem PAPO_API_URL e sem PAPO_UPDATE_URL) liga a atualização pelo canal oficial', () => {
  assert.deepEqual(resolveBuildUpdateUrl({}), { url: OFFICIAL_UPDATE_URL, source: 'official' });
  assert.deepEqual(resolveBuildUpdateUrl({ PAPO_UPDATE_URL: '   ', PAPO_API_URL: '' }), { url: OFFICIAL_UPDATE_URL, source: 'official' });
  assert.deepEqual(resolveBuildUpdateUrl(), { url: OFFICIAL_UPDATE_URL, source: 'official' });
});

test('build para outro servidor não recebe a versão oficial (ela trocaria o servidor embutido)', () => {
  assert.deepEqual(resolveBuildUpdateUrl({ PAPO_API_URL: 'https://papo.exemplo.com.br' }), { url: '', source: 'custom-server' });
  assert.deepEqual(
    resolveBuildUpdateUrl({ PAPO_API_URL: 'https://papo.exemplo.com.br', PAPO_UPDATE_URL: 'https://papo.exemplo.com.br/downloads/' }),
    { url: 'https://papo.exemplo.com.br/downloads', source: 'env' },
    'com PAPO_UPDATE_URL próprio, liga nesse endereço',
  );
});

test('PAPO_UPDATE_URL=off desliga a atualização, também no build oficial', () => {
  for (const off of ['off', 'OFF', '0', 'false', 'none', 'desligado', ' Desligada ']) {
    assert.deepEqual(resolveBuildUpdateUrl({ PAPO_UPDATE_URL: off }), { url: '', source: 'off' }, off);
  }
});

test('PAPO_UPDATE_URL inválido interrompe o build em vez de gerar um app que não se atualiza', () => {
  for (const bad of ['http://papo.exemplo.com.br/downloads', 'ftp://papo.exemplo.com.br', 'https://u:p@papo.exemplo.com.br/dl', 'lixo', 'javascript:alert(1)']) {
    assert.throws(() => resolveBuildUpdateUrl({ PAPO_UPDATE_URL: bad }), /https/, bad);
  }
  assert.deepEqual(resolveBuildUpdateUrl({ PAPO_UPDATE_URL: 'http://localhost:8080/dl' }), { url: 'http://localhost:8080/dl', source: 'env' }, 'http só em localhost (testes)');
});

function fakeUpdater() {
  const u = new EventEmitter();
  u.feeds = []; u.checks = 0; u.installs = 0; u.next = null;
  u.setFeedURL = (opts) => u.feeds.push(opts);
  u.checkForUpdates = async () => { u.checks++; if (u.next) return u.next(u); return null; };
  u.quitAndInstall = () => { u.installs++; };
  return u;
}
function fakeDialog(responses = []) {
  const shown = [];
  return { shown, showMessageBox: async (_w, opts) => { shown.push(opts); return { response: responses.shift() ?? 0 }; } };
}
const packaged = { isPackaged: true };

test('app instalado com o canal oficial: o atualizador liga com esse endereço e não pede nada na hora', () => {
  const au = fakeUpdater();
  const dialog = fakeDialog();
  const r = setupUpdater({ app: packaged, dialog, getWindow: () => null, updateUrl: OFFICIAL_UPDATE_URL, autoUpdater: au, env: {} });
  assert.equal(r.enabled, true);
  assert.deepEqual(au.feeds, [{ provider: 'generic', url: OFFICIAL_UPDATE_URL }]);
  assert.equal(au.autoDownload, true);
  assert.equal(au.allowPrerelease, false, 'pré-lançamentos nunca são instalados');
  assert.equal(au.checks, 0, 'a primeira checagem fica para depois da abertura (15 s)');
  assert.equal(dialog.shown.length, 0);
});

test('o atualizador fica desligado (com o motivo) em desenvolvimento, na versão portátil e sem endereço válido', () => {
  const cases = [
    [{ app: { isPackaged: false }, updateUrl: OFFICIAL_UPDATE_URL, env: {} }, /desenvolvimento/],
    [{ app: packaged, updateUrl: OFFICIAL_UPDATE_URL, env: { PORTABLE_EXECUTABLE_FILE: 'C:\\Papo-portatil.exe' } }, /portátil/],
    [{ app: packaged, updateUrl: '', env: {} }, /sem endereço/],
    [{ app: packaged, updateUrl: 'http://papo.exemplo.com.br/dl', env: {} }, /sem endereço/],
  ];
  for (const [opts, reason] of cases) {
    const au = fakeUpdater();
    const r = setupUpdater({ dialog: fakeDialog(), getWindow: () => null, autoUpdater: au, ...opts });
    assert.equal(r.enabled, false);
    assert.match(r.reason, reason);
    assert.equal(au.feeds.length, 0, 'não configura o electron-updater');
  }
});

test('"Verificar atualizações": avisa quando já está na última versão e quando a checagem falha', async () => {
  const au = fakeUpdater();
  const dialog = fakeDialog();
  const r = setupUpdater({ app: packaged, dialog, getWindow: () => null, updateUrl: OFFICIAL_UPDATE_URL, autoUpdater: au, env: {} });

  await r.check();
  assert.equal(au.checks, 1);
  assert.match(dialog.shown.at(-1).message, /versão mais recente/);

  au.next = (u) => { u.emit('update-available', { version: '9.9.9' }); return { updateInfo: { version: '9.9.9' } }; };
  await r.check();
  assert.equal(dialog.shown.length, 1, 'com versão nova não diz "mais recente" (o download começa sozinho)');

  au.next = async () => { throw new Error('Cannot find channel "latest.yml" update info: HttpError: 404 ' + 'x'.repeat(500)); };
  await r.check();
  const warn = dialog.shown.at(-1);
  assert.equal(warn.type, 'warning');
  assert.match(warn.message, /Não foi possível verificar/);
  assert.ok(warn.detail.length <= 300, 'detalhe curto');
  assert.equal(au.listenerCount('update-available'), 0, 'não acumula ouvintes');
});

test('versão baixada: só reinicia e instala se a pessoa escolher', async () => {
  const au = fakeUpdater();
  const dialog = fakeDialog([1, 0]);
  setupUpdater({ app: packaged, dialog, getWindow: () => null, updateUrl: OFFICIAL_UPDATE_URL, autoUpdater: au, env: {} });
  const downloaded = async () => {
    const before = dialog.shown.length;
    au.emit('update-downloaded', { version: '2.2.0' });
    while (dialog.shown.length === before) await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  };
  await downloaded();
  assert.match(dialog.shown.at(-1).message, /Papo 2\.2\.0 está pronto/);
  assert.equal(au.installs, 0, '"Depois" não reinicia');
  await downloaded();
  assert.equal(au.installs, 1, '"Reiniciar e atualizar" instala');
});
