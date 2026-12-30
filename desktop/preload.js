'use strict';
// Ponte mínima entre as telas locais do app ("Conectando…" / sem conexão) e o processo principal.
// O site do Papo em si NÃO recebe nada daqui: este preload só é usado nas telas locais.
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'file:') contextBridge.exposeInMainWorld('papoDesktop', {
  /** { serverUrl, version, official } */
  getState: () => ipcRenderer.invoke('papo:get-state'),
  /** Tenta conectar de novo ao servidor do Papo. */
  retry: () => ipcRenderer.invoke('papo:retry'),
  quit: () => ipcRenderer.invoke('papo:quit'),
});

// No site do Papo (http/https): trazer a janela para a frente (clique numa notificação) e a detecção automática de
// atividade (Rich Presence), que é desligada por padrão. O processo principal confere que cada pedido vem do
// servidor do Papo aberto na janela. Nada aqui dá acesso a arquivos nem executa comandos escolhidos pelo site.
if (location.protocol === 'http:' || location.protocol === 'https:') contextBridge.exposeInMainWorld('papoNative', {
  focus: () => ipcRenderer.send('papo:focus-window'),
  /** Compartilhamento de tela (Friend-PC): este app envia o som do computador sem o eco da chamada? Só lê. */
  screen: {
    /** { systemAudio: 'exclude-self' | 'unsupported', reason } */
    caps: () => ipcRenderer.invoke('papo:screen:caps'),
  },
  activity: {
    /** Liga/desliga e ajusta a detecção: { enabled, games, music, musicOthers, customGames: [{ exe, name }] }. */
    configure: (opts) => ipcRenderer.invoke('papo:activity:configure', opts),
    /** Estado atual: { supported, enabled, game, music, error }. */
    state: () => ipcRenderer.invoke('papo:activity:state'),
    /** Nomes dos programas abertos (para escolher um jogo que não está na lista). Não sai deste computador. */
    processes: () => ipcRenderer.invoke('papo:activity:processes'),
    /** Avisa quando o jogo ou a música detectados mudam. Devolve uma função para parar de ouvir. */
    onChange: (fn) => {
      const h = (_e, state) => fn(state);
      ipcRenderer.on('papo:activity', h);
      return () => ipcRenderer.removeListener('papo:activity', h);
    },
  },
});
