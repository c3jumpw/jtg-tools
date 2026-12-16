/* MKC Core's service worker: push notifications only (lib/push.js).
 *
 * A push from MKC Core carries no text. When one arrives, this asks MKC Core
 * what to show (GET /api/push?op=next, with the person's own sign-in) and
 * shows it. Tapping a notification opens MKC Core at the right page. It
 * caches nothing and never touches other requests. */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let list = [];
    try {
      const res = await fetch('/api/push?op=next', { credentials: 'include', cache: 'no-store' });
      if (res.ok) list = (await res.json()).notifications || [];
    } catch { /* offline: say something general */ }
    // A push must show something; if MKC Core can't say what (signed out, offline), keep it plain.
    if (!list.length) list = [{ id: 'mkc', title: 'MKC Core', body: 'Something new is waiting for you.', url: '/' }];
    await Promise.all(list.map((n) => self.registration.showNotification(n.title, {
      body: n.body || '',
      tag: n.id,
      icon: '/assets/brand/icon-192.png',
      badge: '/assets/brand/favicon-64.png',
      data: { url: n.url || '/' }
    })));
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || '/';
  const target = new URL(raw.startsWith('#') ? `/${raw}` : raw, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const open = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (open) { await open.focus(); return open.navigate(target.href).catch(() => null); }
    return self.clients.openWindow(target.href);
  })());
});
