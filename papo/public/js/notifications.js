// Notificações do sistema (Windows, macOS, Android, iPhone/iPad, Linux).
//  - Com o Papo ABERTO (app de Windows ou navegador): notificação nativa assim que chega uma mensagem e você não está olhando.
//  - Com o Papo FECHADO (celular, Mac, navegador): Web Push, via service worker (/sw.js) e servidor.
//  - iPhone/iPad: o Safari só permite push com o Papo adicionado à Tela de Início (Compartilhar > Adicionar à Tela de Início).
import { S } from './state.js';
import { GET, POST } from './api.js';

const MODE_KEY = 'papo.notifyMode';          // all | mentions | off
const ASKED_KEY = 'papo.notifyAsked';
export const isDesktopApp = /Electron\//.test(navigator.userAgent);
export const supported = 'Notification' in window;
export const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && !isDesktopApp;
export const isIos = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

let swReg = null;
let pushActive = false; // este aparelho está inscrito no push do servidor (então o aviso vem de lá, sem repetir)
export const hasPush = () => pushActive;

export function getMode() {
  try { const m = localStorage.getItem(MODE_KEY); return m === 'mentions' || m === 'off' ? m : 'all'; } catch { return 'all'; }
}
export async function setMode(mode) {
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* ignora */ }
  await syncPush();
}
export const permission = () => (supported ? Notification.permission : 'unsupported');

async function registration() {
  if (swReg) return swReg;
  if (!('serviceWorker' in navigator)) return null;
  try { swReg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; } catch { swReg = null; }
  return swReg;
}

const urlB64 = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const b = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };

/** Liga/desliga a inscrição de push conforme a permissão e o modo escolhido. */
export async function syncPush() {
  if (!pushSupported) { pushActive = false; return false; }
  const reg = await registration();
  if (!reg) { pushActive = false; return false; }
  try {
    let sub = await reg.pushManager.getSubscription();
    if (getMode() === 'off' || permission() !== 'granted') {
      if (sub) { await POST('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
      pushActive = false;
      return false;
    }
    const { key } = await GET('/api/push/key');
    if (!key) { pushActive = false; return false; } // servidor sem push
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(key) });
    await POST('/api/push/subscribe', { subscription: sub.toJSON(), mode: getMode() });
    pushActive = true;
    return true;
  } catch (e) {
    console.warn('[push]', e.message);
    pushActive = false;
    return false;
  }
}

/** Pede a permissão (precisa vir de um clique no navegador) e liga o push. */
export async function enable() {
  if (!supported) throw new Error('Este navegador não suporta notificações.');
  const p = await Notification.requestPermission();
  try { localStorage.setItem(ASKED_KEY, '1'); } catch { /* ignora */ }
  if (p !== 'granted') throw new Error(p === 'denied' ? 'As notificações estão bloqueadas. Libere nas configurações do navegador/aparelho.' : 'Permissão não concedida.');
  if (getMode() === 'off') await setMode('all'); else await syncPush();
  return p;
}

/** Ao sair da conta: o aparelho para de receber as mensagens desta conta. */
export async function disable() {
  pushActive = false;
  if (!pushSupported) return;
  try {
    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await POST('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); }
  } catch { /* ignora */ }
}

/** Mostra uma notificação nativa agora. onClick roda ao clicar. */
export async function show(title, { body, tag, data }, onClick) {
  if (permission() !== 'granted') return;
  // Android e iOS só aceitam notificação criada pelo service worker; nele o clique chega por mensagem (veja init).
  if (!isDesktopApp && swReg) {
    try { await swReg.showNotification(title, { body, tag, renotify: !!tag, icon: '/img/icon-192.png', badge: '/img/icon-192.png', data }); return; } catch { /* tenta o jeito simples */ }
  }
  try {
    const n = new Notification(title, { body, tag, icon: '/img/icon-192.png', silent: true });
    n.onclick = () => { try { window.papoNative?.focus(); } catch { /* ignora */ } window.focus(); onClick?.(); n.close(); };
  } catch { /* ignora */ }
}

/** Chamado uma vez depois do login. */
export async function init({ openChannel }) {
  await registration();
  navigator.serviceWorker?.addEventListener('message', (e) => {
    if (e.data?.type === 'open-channel' && e.data.channelId) openChannel(e.data.channelId, e.data.messageId);
  });
  if (permission() === 'granted') { await syncPush(); return; }
  if (!supported || permission() === 'denied' || getMode() === 'off') return;
  // App de Windows: o Electron libera na hora. Navegador: o pedido só é aceito depois de um clique.
  const ask = () => enable().catch(() => {});
  if (isDesktopApp) { ask(); return; }
  let asked = false; try { asked = localStorage.getItem(ASKED_KEY) === '1'; } catch { /* ignora */ }
  if (!asked) {
    const once = () => { document.removeEventListener('pointerdown', once, true); ask(); };
    document.addEventListener('pointerdown', once, true);
  }
}
export const meId = () => S.me?.id;
