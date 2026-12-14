// Service worker do Papo: recebe notificações push com o app FECHADO (celular, Mac, Windows, Linux)
// e abre a conversa certa quando você toca na notificação.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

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
