'use strict';
// Ponte do seletor de compartilhamento de tela (desktop/pages/picker.html). Só esta tela local usa este preload:
// as miniaturas das telas e janelas ficam aqui, no computador; o site do Papo recebe apenas o que a pessoa escolher.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') contextBridge.exposeInMainWorld('papoPicker', {
  /** Telas e janelas disponíveis: [{ id, kind: 'screen'|'window', name, thumbnail, icon }]. */
  sources: () => ipcRenderer.invoke('papo:picker:sources'),
  /** Compartilhar a fonte escolhida. */
  choose: (id) => ipcRenderer.invoke('papo:picker:choose', String(id || '')),
  /** Desistir (fecha sem compartilhar nada). */
  cancel: () => ipcRenderer.invoke('papo:picker:cancel'),
});
