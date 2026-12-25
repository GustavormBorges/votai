// Service worker do Votaí:
//  - mostra as notificações (inclusive as que chegam com o app fechado, via push)
//  - traz o app de volta quando a pessoa toca na notificação
//  - deixa o app instalável e mostra a última página salva se a internet cair
const VERSION = 'v31';
const CACHE = 'votai-' + VERSION;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.add(new Request('./', { cache: 'reload' }))).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('votai-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Páginas: sempre confere com o servidor (no-cache pula os ~10 min de cache do GitHub Pages); sem internet, usa a cópia salva.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.mode !== 'navigate' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(fetch(req, { cache: 'no-cache' }).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put('./', copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.match('./').then(r => r || Response.error())));
});

// Push vindo do servidor (funciona com o app fechado)
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const title = d.title || 'Votaí';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || '',
    tag: d.tag || 'votai-aviso',
    renotify: true,
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    vibrate: [200, 100, 200],
    data: { url: d.url || './' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.location.href).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    const same = list.find(c => c.url.split('#')[0] === url.split('#')[0]);
    if (same && 'focus' in same) return same.focus();
    const any = list.find(c => 'navigate' in c);
    if (any) { try { await any.navigate(url); return any.focus(); } catch {} }
    return self.clients.openWindow(url);
  }));
});
