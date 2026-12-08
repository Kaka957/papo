'use strict';
// Ponte mínima entre as telas locais do app (primeiro uso / sem conexão) e o processo principal.
// O site do Papo em si NÃO recebe nada daqui: este preload só é usado nas telas locais.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') contextBridge.exposeInMainWorld('papoDesktop', {
  /** { serverUrl, locked, version } */
  getState: () => ipcRenderer.invoke('papo:get-state'),
  /** Valida (consulta /api/health), salva e abre o servidor. Devolve { ok } ou { ok:false, error }. */
  saveServer: (url) => ipcRenderer.invoke('papo:save-server', String(url ?? '')),
  /** Tenta abrir de novo o servidor já configurado. */
  retry: () => ipcRenderer.invoke('papo:retry'),
  quit: () => ipcRenderer.invoke('papo:quit'),
});
