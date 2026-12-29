// Service worker do PAPO.
//  1. Push: recebe notificações com o app FECHADO (celular, Mac, Windows, Linux) e abre a conversa certa quando você
//     toca na notificação.
//  2. Sem conexão: se a internet cair, a abertura de uma página do PAPO mostra a tela "Sem conexão" em vez do erro do
//     navegador. Com a internet de volta, a tela recarrega sozinha.
//
// Regras de segurança (não afrouxe sem rever docs/RELATORIO-PWA-DOWNLOADS.md):
//  - A API (/api/), os arquivos enviados (/files/), os instaladores (/downloads/) e qualquer pedido que não seja GET
//    NÃO passam por aqui: o service worker nem responde, e o navegador segue como se ele não existisse. Nada de
//    mensagens, conversas, arquivos, sessão ou cookies fica guardado pelo PAPO no aparelho.
//  - As páginas e os scripts do app também não ficam guardados: cada abertura busca a versão atual no servidor
//    (os cabeçalhos no-cache e ETag continuam valendo). Assim, uma atualização nunca deixa código antigo em uso, o
//    logout e a revogação de sessão valem na hora, e uma pessoa não vê nada de quem usou o aparelho antes.
//  - Só a tela "Sem conexão" e o que ela usa (estilos, símbolo, fonte) ficam no cache. Ela não tem dado de ninguém.
//  - Cada versão tem um cache com nome próprio; ao ativar, os caches de versões anteriores do PAPO são apagados.
//    Mudou a tela "Sem conexão" ou a lista abaixo? Aumente VERSION.
//  - No app do Windows (Electron) a tela "Sem conexão" é a do próprio aplicativo: aqui só o push vale.
//  - Sem "navigation preload": com ele, os endereços que o service worker deixa passar (ex.: /downloads/) poderiam
//    ser pedidos duas vezes.
const VERSION = '1';
const CACHE = 'papo-offline-v' + VERSION;
const OFFLINE_URL = '/offline.html';
const OFFLINE_ASSETS = [OFFLINE_URL, '/css/tokens.css', '/css/offline.css', '/js/offline.js', '/img/logo.svg', '/fonts/inter-latin-wght-normal.woff2'];
const NEVER = /^\/(api|files|downloads)(\/|$)/;
const isDesktopApp = /Electron\//.test(self.navigator.userAgent);

/** Guarda a tela "Sem conexão" (sempre da rede, sem passar pelo cache HTTP). Falhou: tenta de novo na próxima abertura. */
async function storeOffline() {
  const cache = await caches.open(CACHE);
  await cache.addAll(OFFLINE_ASSETS.map((u) => new Request(u, { cache: 'reload', credentials: 'omit' })));
}
let stored = null;
const ensureOffline = () => (stored ||= caches.open(CACHE)
  .then((c) => c.match(OFFLINE_URL))
  .then((hit) => (hit ? undefined : storeOffline()))
  .catch(() => { stored = null; }));

self.addEventListener('install', (e) => {
  self.skipWaiting();
  // Sem internet na instalação: o push continua funcionando, e a tela "Sem conexão" é guardada depois.
  e.waitUntil(storeOffline().catch(() => {}));
});

self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('papo-') && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

async function offlinePage() {
  const page = await caches.match(OFFLINE_URL, { cacheName: CACHE });
  if (page) return page;
  // Nem a tela guardada existe (instalou sem internet): uma página mínima, sem script.
  return new Response('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sem conexão — PAPO</title><p>Sem conexão com a internet. Abra o PAPO de novo quando a conexão voltar.</p></html>', {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" },
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (isDesktopApp || req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || NEVER.test(url.pathname)) return;
  if (req.mode === 'navigate') {
    // Rede sempre. O cache só entra quando a rede falha, e só com a tela "Sem conexão".
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        e.waitUntil(ensureOffline());
        return res;
      } catch {
        return offlinePage();
      }
    })());
    return;
  }
  // Estilos, símbolo e fonte da tela "Sem conexão": da rede quando há rede; do cache só quando ela falha.
  if (OFFLINE_ASSETS.includes(url.pathname) && url.search === '') {
    e.respondWith(fetch(req).catch(async () => (await caches.match(url.pathname, { cacheName: CACHE })) || Response.error()));
  }
});

// Safari (iPhone/Mac) exige mostrar uma notificação a cada push; os outros navegadores permitem pular
// quando você já está olhando o Papo.
const isSafari = () => /AppleWebKit/.test(self.navigator.userAgent) && !/Chrome|Chromium|Edg|Firefox|FxiOS|CriOS/.test(self.navigator.userAgent);

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const looking = wins.some((w) => w.visibilityState === 'visible' && w.focused);
    if (looking && d.tag !== 'teste' && !isSafari()) return;
    await self.registration.showNotification(d.title || 'Papo', {
      body: d.body || '',
      tag: d.tag || undefined,
      renotify: !!d.tag,
      icon: '/img/icon-192.png',
      badge: '/img/icon-192.png',
      data: { url: d.url || '/app', channelId: d.channelId || null, messageId: d.messageId || null },
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const data = e.notification.data || {};
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins.find((x) => new URL(x.url).origin === self.location.origin);
    if (w) {
      await w.focus();
      w.postMessage({ type: 'open-channel', channelId: data.channelId, messageId: data.messageId });
    } else {
      await self.clients.openWindow(data.url || '/app');
    }
  })());
});
