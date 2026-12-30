// App instalado (PWA): service worker, convite de instalação do navegador e aviso de versão nova.
//  - O service worker (sw.js) não guarda páginas, scripts nem dados: só a tela "Sem conexão" e o push.
//  - O convite de instalação (beforeinstallprompt) fica guardado para o botão "Instalar" em Configurações >
//    Aplicativo e sistema. O botão só aparece quando o navegador oferece a instalação de verdade.
//  - Versão nova: quando a pessoa volta para o PAPO, ele confere a versão dos arquivos no servidor (/api/health, campo
//    build). Mudou: aparece um aviso discreto com "Atualizar". Nada é recarregado sem a pessoa pedir.
const ua = navigator.userAgent || '';
export const isDesktopApp = /Electron\//.test(ua);
export const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
export const isAndroid = !isIos && /Android/i.test(ua);
export const isStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;

// ---- convite de instalação
let deferred = null;
const listeners = new Set();
const emit = () => { for (const fn of listeners) { try { fn(); } catch { /* ignora */ } } };
// Sem preventDefault: o navegador continua mostrando o convite dele do jeito de sempre; o PAPO só guarda o evento.
window.addEventListener('beforeinstallprompt', (e) => { deferred = e; emit(); });
window.addEventListener('appinstalled', () => { deferred = null; emit(); });
/** O navegador ofereceu a instalação (e ela ainda não foi usada). */
export const canInstall = () => !!deferred && !isDesktopApp && !isStandalone();
export function onInstallChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
/** Abre a confirmação do navegador. Devolve 'accepted', 'dismissed' ou 'unavailable'. */
export async function promptInstall() {
  const ev = deferred;
  if (!ev) return 'unavailable';
  deferred = null; // o mesmo convite só pode ser usado uma vez
  emit();
  try {
    await ev.prompt();
    return (await ev.userChoice)?.outcome || 'dismissed';
  } catch { return 'unavailable'; }
}

// ---- service worker: registrado em toda abertura no navegador (no app do Windows, só pelo push, como antes)
export function registerServiceWorker() {
  if (isDesktopApp || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => { /* sem service worker: o PAPO funciona igual, só sem a tela "Sem conexão" */ });
}

// ---- versão nova
const MIN_GAP = 60_000; // no máximo uma conferência por minuto
async function currentBuild() {
  const r = await fetch('/api/health', { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
  if (!r.ok) return null;
  const { build } = await r.json();
  return typeof build === 'string' && build ? build : null;
}
/** Confere a versão ao voltar para o PAPO (aba visível, janela em foco, internet de volta) e a cada 30 minutos. */
export function watchForUpdates(onUpdate) {
  let mine = null;
  let last = 0;
  let found = false;
  let running = false;
  const check = async () => {
    if (found || running || document.visibilityState !== 'visible' || Date.now() - last < MIN_GAP) return;
    running = true;
    last = Date.now();
    try {
      const build = await currentBuild();
      if (!build) return;
      if (mine == null) { mine = build; return; } // a primeira resposta é a versão desta página
      if (build !== mine) { found = true; onUpdate(); }
    } catch { /* sem conexão: confere na próxima vez */ } finally { running = false; }
  };
  check();
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('online', check);
  setInterval(check, 30 * 60_000);
}
