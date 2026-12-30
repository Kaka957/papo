'use strict';
// Atualização automática. Só liga quando TUDO isto é verdade:
//   - app instalado pelo instalador (não portátil, não em desenvolvimento);
//   - existe um endereço de atualização ("updateUrl" em app-config.json, gravado no build — veja resolveBuildUpdateUrl —,
//     ou PAPO_UPDATE_URL no ambiente), onde estão o latest.yml e o instalador gerados pelo electron-builder (docs/DESKTOP.md);
//   - o módulo electron-updater está presente.
// Sem isso o app funciona normalmente, apenas sem atualizar sozinho. Nada é simulado.

// Canal oficial: as versões publicadas no GitHub Releases do projeto — o mesmo repositório de onde o botão de download do
// site oficial baixa o instalador. "releases/latest/download/<arquivo>" sempre leva ao arquivo da versão marcada como a
// mais recente (rascunhos e pré-lançamentos ficam de fora), então o latest.yml de lá descreve a versão atual.
const OFFICIAL_REPO = 'Kaka957/papo';
const OFFICIAL_UPDATE_URL = `https://github.com/${OFFICIAL_REPO}/releases/latest/download`;
const UPDATE_OFF = new Set(['off', '0', 'false', 'none', 'nenhum', 'desligado', 'desligada']);

function normalizeUpdateUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  let u;
  try { u = new URL(raw); } catch { return ''; }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) return '';
  if (u.username || u.password) return '';
  return u.origin + u.pathname.replace(/\/+$/, '');
}

// Decide, na hora de gerar o instalador (scripts/build-desktop.js), de onde o app instalado vai buscar atualizações.
//   PAPO_UPDATE_URL=https://...  → esse endereço (pasta com latest.yml + instalador);
//   PAPO_UPDATE_URL=off          → sem atualização automática;
//   sem PAPO_UPDATE_URL:
//     build oficial (sem PAPO_API_URL)         → canal oficial (GitHub Releases do projeto);
//     build para outro servidor (PAPO_API_URL) → sem atualização: a versão oficial, ao se instalar por cima,
//                                                trocaria o servidor embutido por outro.
// Devolve { url, source } (source: 'env' | 'off' | 'custom-server' | 'official'); endereço inválido → erro.
function resolveBuildUpdateUrl(env = {}) {
  const raw = String(env.PAPO_UPDATE_URL ?? '').trim();
  if (raw) {
    if (UPDATE_OFF.has(raw.toLowerCase())) return { url: '', source: 'off' };
    const url = normalizeUpdateUrl(raw);
    if (!url) throw new Error('PAPO_UPDATE_URL precisa ser um endereço https (ex.: https://papo.seudominio.com.br/downloads) ou "off".');
    return { url, source: 'env' };
  }
  if (String(env.PAPO_API_URL ?? '').trim()) return { url: '', source: 'custom-server' };
  return { url: OFFICIAL_UPDATE_URL, source: 'official' };
}

// autoUpdater e env só são passados pelos testes; no app vêm do electron-updater e do processo.
function setupUpdater({ app, dialog, getWindow, updateUrl, autoUpdater = null, env = process.env }) {
  const url = normalizeUpdateUrl(updateUrl);
  let reason = '';
  if (!app.isPackaged) reason = 'Você está no modo de desenvolvimento.';
  else if (env.PORTABLE_EXECUTABLE_FILE) reason = 'A versão portátil não se atualiza sozinha. Baixe a versão nova no site.';
  else if (!url) reason = 'Este aplicativo foi gerado sem endereço de atualização.';

  if (!reason && !autoUpdater) {
    try { ({ autoUpdater } = require('electron-updater')); } catch (e) { reason = 'Módulo de atualização indisponível.'; }
  }
  if (reason) {
    return {
      enabled: false,
      reason,
      check: () => dialog.showMessageBox(getWindow() || undefined, { type: 'info', message: 'Atualização automática indisponível', detail: reason, buttons: ['OK'] }),
    };
  }

  autoUpdater.setFeedURL({ provider: 'generic', url });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.on('error', (e) => console.error('[atualização]', e?.message || e));
  autoUpdater.on('update-downloaded', async (info) => {
    const r = await dialog.showMessageBox(getWindow() || undefined, {
      type: 'info', buttons: ['Reiniciar e atualizar', 'Depois'], defaultId: 0, cancelId: 1,
      message: `Papo ${info.version} está pronto para instalar`,
      detail: 'O aplicativo será fechado e aberto de novo. Se preferir, a atualização é instalada quando você fechar o Papo.',
    });
    if (r.response === 0) autoUpdater.quitAndInstall();
  });

  const timer = setTimeout(() => autoUpdater.checkForUpdates().catch(() => {}), 15_000);
  timer.unref?.();
  return {
    enabled: true,
    reason: '',
    async check() {
      let found = false;
      const onAvail = () => { found = true; };
      autoUpdater.once('update-available', onAvail);
      try {
        await autoUpdater.checkForUpdates();
        if (!found) await dialog.showMessageBox(getWindow() || undefined, { type: 'info', message: 'Você já está na versão mais recente.', buttons: ['OK'] });
      } catch (e) {
        await dialog.showMessageBox(getWindow() || undefined, { type: 'warning', message: 'Não foi possível verificar atualizações.', detail: String(e?.message || e).slice(0, 300), buttons: ['OK'] });
      } finally { autoUpdater.removeListener('update-available', onAvail); }
    },
  };
}

module.exports = { setupUpdater, normalizeUpdateUrl, resolveBuildUpdateUrl, OFFICIAL_UPDATE_URL, OFFICIAL_REPO };
