/* The service worker: push notifications only. Shared by MKC Core and the
 * client portal (copied; a test keeps the copies identical). The page names
 * the app when it registers this: /sw.js?name=MKC%20Core&icon=/assets/…
 *
 * A push carries no text. When one arrives, this asks the app what to show
 * (POST /api/push { op: 'next' }, with the person's own sign-in) and shows
 * it. Tapping a notification opens the app at the right page. The only other
 * site a tap may open is OFFICE, for a team meeting in MKC Core; everything
 * else is ignored. It caches nothing and never touches other requests. */

const named = new URL(self.location.href).searchParams;
const APP = named.get('name') || 'MKC';
const own = (v) => (/^\/assets\/[a-z0-9/._-]+$/i.test(v || '') ? v : '/assets/brand/icon-192.png');
const ICON = own(named.get('icon'));
const OFFICE = 'https://mkp-office.mkcworkspace.com';
/** Apple's browsers and Home Screen apps: they can open the app's front page in place of another site. */
const APPLE = /AppleWebKit\//.test(self.navigator.userAgent) && !/Chrom(e|ium)\/|Edg/.test(self.navigator.userAgent);

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let d = {};
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const res = await fetch('/api/push', { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'next', endpoint: sub ? sub.endpoint : '' }) });
      if (res.ok) d = await res.json();
    } catch { /* offline: say something general */ }
    let list = d.notifications || [];
    // A push must show something; if the app can't say what (signed out, offline), keep it plain.
    if (!list.length) list = [{ id: 'new', title: APP, body: 'Something new is waiting for you.', url: d.home || '/' }];
    await Promise.all(list.map((n) => self.registration.showNotification(n.title, {
      body: n.body || '',
      tag: String(n.id),
      icon: own(n.icon || ICON),
      badge: '/assets/brand/badge-96.png',
      data: { url: n.url || '/', page: n.page || '' }
    })));
    if (typeof d.badge === 'number' && self.navigator.setAppBadge) await (d.badge ? self.navigator.setAppBadge(d.badge) : self.navigator.clearAppBadge()).catch(() => null);
  })());
});

/** Asks an open window to go there itself (it keeps its place and unsaved work); false when it doesn't answer. */
const askPage = (win, url) => new Promise((done) => {
  const line = new MessageChannel();
  const late = setTimeout(() => done(false), 800);
  line.port1.onmessage = () => { clearTimeout(late); done(true); };
  win.postMessage({ type: 'open', url }, [line.port2]);
});

/** Goes to a page of this app: in a window that's open, or a new one. */
async function openHere(target) {
  const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const open = wins.find((w) => w.focused) || wins.find((w) => new URL(w.url).pathname === target.pathname) || wins[0];
  if (open) {
    await open.focus().catch(() => null);
    if (await askPage(open, target.pathname + target.search + target.hash)) return;
    if (await open.navigate(target.href).catch(() => null)) return;
  }
  await self.clients.openWindow(target.href);
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const d = event.notification.data || {};
  const link = (raw) => new URL(raw.startsWith('#') ? `/${raw}` : raw, self.location.origin);
  const target = link(d.url || '/');
  if (target.origin === self.location.origin) { event.waitUntil(openHere(target)); return; }
  if (target.origin !== OFFICE) return;
  // The office: straight there, or by this app's own page with a Join button where that can't be counted on.
  const page = link(d.page || '/');
  const join = page.origin === self.location.origin ? page : link('/');
  event.waitUntil(APPLE ? openHere(join) : self.clients.openWindow(target.href).catch(() => openHere(join)));
});

// The browser renewed this device's address: tell the app, so nothing is missed.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const old = event.oldSubscription;
    const sub = event.newSubscription || (old && await self.registration.pushManager.subscribe(old.options).catch(() => null));
    if (sub) await fetch('/api/push', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ op: 'subscribe', subscription: sub.toJSON(), replaces: old ? old.endpoint : '' }) }).catch(() => null);
  })());
});
