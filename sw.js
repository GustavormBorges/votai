// Service worker do Votaí: só serve pra mostrar notificações do sistema
// e trazer a aba de volta quando a pessoa toca nelas. Não guarda nada em cache.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if (c.url.split('#')[0] === url.split('#')[0] && 'focus' in c) return c.focus();
    }
    if (list[0] && 'focus' in list[0]) return list[0].focus();
    return self.clients.openWindow(url);
  }));
});
