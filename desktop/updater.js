'use strict';
// Atualização automática (opcional). Só liga quando TUDO isto é verdade:
//   - app instalado pelo instalador (não portátil, não em desenvolvimento);
//   - existe um endereço de atualização (PAPO_UPDATE_URL ou "updateUrl" em app-config.json),
//     onde estão o latest.yml e o instalador gerados pelo electron-builder (veja docs/DESKTOP.md);
//   - o módulo electron-updater está presente.
// Sem isso o app funciona normalmente, apenas sem atualizar sozinho. Nada é simulado.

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

function setupUpdater({ app, dialog, getWindow, updateUrl }) {
  const url = normalizeUpdateUrl(updateUrl);
  let reason = '';
  if (!app.isPackaged) reason = 'Você está no modo de desenvolvimento.';
  else if (process.env.PORTABLE_EXECUTABLE_FILE) reason = 'A versão portátil não se atualiza sozinha. Baixe a versão nova no site.';
  else if (!url) reason = 'Este aplicativo foi gerado sem endereço de atualização.';

  let autoUpdater = null;
  if (!reason) {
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

module.exports = { setupUpdater, normalizeUpdateUrl };
