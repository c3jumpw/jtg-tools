/* This device's side of push notifications (sw.js, api/push.js). Shared by
 * MKC Core and the client portal (copied; a test keeps the copies identical).
 *
 *   deviceName(ua, app)     "Chrome on Windows", "MKC Core app on iPhone"
 *   reach()                 ok | home-screen (iPhone: add it first) | old-ios | none
 *   pushState(devices)      { state: on | off | blocked | home-screen | old-ios | none, endpoint }
 *   turnOn / turnOff        with the app's api() and its name and icon
 *   keepOn                  each time the app opens: puts back an address the browser renewed
 *   onTap(go)               a tapped notification, while the app is open
 *   setBadge(n)             the number on the app's icon */

const ua = () => (typeof navigator === 'undefined' ? '' : navigator.userAgent || '');
export const isIos = () => /iPhone|iPad|iPod/.test(ua()) || (/Macintosh/.test(ua()) && navigator.maxTouchPoints > 1);
export const isAndroid = () => /Android/.test(ua());
export const isStandalone = () => Boolean((window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true);
export const isPhone = () => /iPhone|iPod|Android.+Mobile/.test(ua());

export function deviceName(agent = ua(), app = '') {
  const os = /iPhone/.test(agent) ? 'iPhone' : /iPad/.test(agent) ? 'iPad' : /Android/.test(agent) ? 'Android' : /CrOS/.test(agent) ? 'Chromebook' : /Mac OS X/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : '';
  const browser = /Edg(e|A|iOS)?\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera' : /SamsungBrowser\//.test(agent) ? 'Samsung Internet' : /FxiOS\/|Firefox\//.test(agent) ? 'Firefox' : /CriOS\/|Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : '';
  // On an iPhone or iPad, an app opened from the Home Screen leaves Safari's name out.
  const name = browser || ((os === 'iPhone' || os === 'iPad') && app ? `${app} app` : 'Browser');
  return os ? `${name} on ${os}` : name;
}

export function reach() {
  if ('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window) return 'ok';
  if (isIos()) return isStandalone() ? 'old-ios' : 'home-screen';
  return 'none';
}

const saved = {
  get() { try { return localStorage.getItem('push.on') || ''; } catch { return ''; } },
  set(v) { try { if (v) localStorage.setItem('push.on', v); else localStorage.removeItem('push.on'); } catch { /* private mode */ } }
};
const bytes = (b64) => { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64.length % 4)) % 4)); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
const script = (app) => `/sw.js?name=${encodeURIComponent(app.name)}&icon=${encodeURIComponent(app.icon)}`;
const label = (app) => (isStandalone() ? `${app.name} app on ${deviceName().replace(/^.* on /, '')}` : deviceName(ua(), app.name));
async function current() {
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}
/** The worker, ready; browsers can leave `ready` waiting for ever, so not for longer than ten seconds. */
async function worker(app) {
  const reg = await navigator.serviceWorker.register(script(app), { scope: '/' });
  await Promise.race([navigator.serviceWorker.ready, new Promise((ok, no) => { setTimeout(() => no(new Error('This browser didn’t start notifications. Close MKC Core, open it again and try once more.'.replace('MKC Core', app.name))), 10000); })]);
  return reg;
}

export async function pushState(devices = []) {
  const can = reach();
  if (can !== 'ok') return { state: can, endpoint: '' };
  let sub = null;
  try { sub = await current(); } catch { /* not started here yet */ }
  if (Notification.permission === 'denied') return { state: 'blocked', endpoint: '' };
  const on = Boolean(sub) && Notification.permission === 'granted' && devices.some((d) => d.endpoint === sub.endpoint);
  return { state: on ? 'on' : 'off', endpoint: sub ? sub.endpoint : '' };
}

/** Asks the person first (an iPhone only allows that straight from a tap), then signs this device up. */
export async function turnOn(api, app) {
  const said = await Notification.requestPermission();
  if (said === 'denied') throw Object.assign(new Error(`Notifications are blocked for ${app.name} on this device. The steps to allow them are below.`), { blocked: true });
  if (said !== 'granted') throw new Error('Not turned on: the question was closed without an answer. Try again and choose Allow.');
  const reg = await worker(app);
  const { publicKey } = await api('/api/push?op=key');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) });
  await api('/api/push', { method: 'POST', body: { op: 'subscribe', subscription: sub.toJSON(), label: label(app) } });
  saved.set(sub.endpoint);
  return sub.endpoint;
}

export async function turnOff(api) {
  saved.set('');
  if (reach() !== 'ok') return;
  const sub = await current().catch(() => null);
  if (!sub) return;
  await api('/api/push', { method: 'POST', body: { op: 'unsubscribe', endpoint: sub.endpoint } }).catch(() => null);
  await sub.unsubscribe().catch(() => null);
  setBadge(0);
}

export async function keepOn(api, app) {
  try {
    const was = saved.get();
    if (!was || reach() !== 'ok' || Notification.permission !== 'granted') return;
    const reg = await worker(app);
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.endpoint === was) return;
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes((await api('/api/push?op=key')).publicKey) });
    await api('/api/push', { method: 'POST', body: { op: 'subscribe', subscription: sub.toJSON(), label: label(app), replaces: was } });
    saved.set(sub.endpoint);
  } catch (e) { console.warn('notifications not renewed', e && e.message); }
}

export function onTap(go) {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (!e.data || e.data.type !== 'open') return;
    const to = new URL(String(e.data.url || '/'), location.origin);
    if (to.origin !== location.origin) return;
    if (e.ports && e.ports[0]) e.ports[0].postMessage('ok');
    go(to);
  });
}

export function setBadge(n) {
  try { if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => null); } catch { /* not on this device */ }
}

/* ---- Add to Home Screen ---- */

let install = null;
const waiting = new Set();
if (typeof window !== 'undefined' && window.addEventListener) {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); install = e; waiting.forEach((f) => f()); });
  window.addEventListener('appinstalled', () => { install = null; waiting.forEach((f) => f()); });
}
export const canInstall = () => Boolean(install);
export const onInstallChange = (f) => { waiting.add(f); return () => waiting.delete(f); };
export async function askInstall() {
  if (!install) return false;
  install.prompt();
  const r = await install.userChoice.catch(() => null);
  install = null;
  waiting.forEach((f) => f());
  return Boolean(r && r.outcome === 'accepted');
}

/** How to add it by hand, for this device: a list of steps. */
export function installSteps(app) {
  if (isIos()) return ['Tap the Share button: the square with an arrow pointing up. On some iPhones it’s under the three dots.', 'Scroll down and tap Add to Home Screen, then Add.', `Open ${app.name} from its new icon.`];
  if (isAndroid()) return ['Tap the menu: the three dots at the top right.', 'Tap Install app or Add to Home screen.', `Open ${app.name} from its new icon.`];
  if (/Macintosh/.test(ua()) && /Safari\//.test(ua()) && !/Chrome\//.test(ua())) return ['In the menu bar, choose File, then Add to Dock.', `Open ${app.name} from the Dock.`];
  if (/Firefox\//.test(ua())) return [`Firefox can’t install web apps on a computer. Bookmark this page, or open ${app.name} in Chrome or Edge to install it.`];
  return ['Click the install icon at the right end of the address bar.', `Or open the browser’s menu and choose Install ${app.name}.`];
}

/** How to allow notifications again after they were blocked, for this device. */
export function unblockSteps(app) {
  if (isIos()) return ['Open the iPhone’s Settings app.'.replace('iPhone', /iPad|Macintosh/.test(ua()) ? 'iPad' : 'iPhone'), `Tap Notifications, then ${app.name}.`, 'Turn on Allow Notifications, then come back here.'];
  if (isAndroid()) return isStandalone() ? [`Hold down the ${app.name} icon and tap App info.`, 'Tap Notifications and turn them on, then come back here.'] : ['Tap the icon at the left of the address.', 'Tap Permissions, then Notifications, and allow them.', 'Reload this page.'];
  if (/Firefox\//.test(ua())) return ['Click the icon at the left of the address.', 'Next to Send notifications, clear Blocked.', 'Reload this page and turn it on again.'];
  if (/Macintosh/.test(ua()) && !/Chrome\//.test(ua())) return ['In the menu bar, choose Safari, then Settings.', 'Open Websites, then Notifications.', `Set ${location.hostname} to Allow, then reload this page.`];
  return ['Click the icon at the left of the address.', 'Turn Notifications on.', 'Reload this page.'];
}
