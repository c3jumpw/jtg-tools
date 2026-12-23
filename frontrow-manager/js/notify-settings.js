/* The notification settings, and the pieces other settings are made of.
 * Shared by MKC Core (js/my-settings.js) and the client portal (copied; a
 * test keeps the copies identical), so both look and work the same.
 *
 *   settingsKit(h)            row, toggle, section, steps
 *   notifySettings(opts)      this device's switch, what to hear about, quiet hours, privacy, devices
 *   notifyNudge(opts)         one card that offers it, until turned on or dismissed on this device
 *
 * opts: { h, fill, api, app: { name, icon }, toast, fail, zone(), team,
 *         icon(name, size) puts one in front of each title, where the app has them } */

import { deviceName, isPhone, isIos, isAndroid, pushState, turnOn, turnOff, installSteps, unblockSteps, canInstall, askInstall, onInstallChange } from './push-client.js';

const thing = () => (isPhone() ? 'phone' : /iPad/.test(navigator.userAgent) || (isIos() && !isPhone()) ? 'iPad' : isAndroid() ? 'tablet' : 'computer');
const clockOf = (hhmm) => { const [a, b] = hhmm.split(':').map(Number); return new Date(2020, 0, 1, a, b).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }); };
const ago = (iso) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (min < 2) return 'just now';
  if (min < 60) return `${min} min ago`;
  if (min < 24 * 60) return `${Math.round(min / 60)} hr ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
export { ago };

const titled = (o, name, words) => (o.icon ? [o.icon(name, 18), words] : words);

let ids = 0;
export function settingsKit(h) {
  /** A setting: what it is on the left, its control on the right. */
  const row = (title, hint, control, attrs = {}) => {
    const id = `st-${++ids}`;
    const field = control && (control.matches && control.matches('input, select') ? control : control && control.querySelector ? control.querySelector('input, select') : null);
    if (field && !field.id) field.id = id;
    return h('div', { class: 'st-row', ...attrs }, [
      h('div', { class: 'st-text' }, [field ? h('label', { for: field.id }, title) : h('span', { class: 'st-title' }, title), hint ? h('span', { class: 'st-hint' }, hint) : null]),
      control ? h('div', { class: 'st-control' }, control) : null
    ]);
  };
  /** An on/off switch. change(on) may return a promise; if it fails, the switch goes back. */
  const toggle = (on, change, { fail = () => null, disabled = false } = {}) => {
    const input = h('input', { type: 'checkbox', role: 'switch', checked: on || null, disabled: disabled || null });
    input.checked = Boolean(on);
    input.addEventListener('change', async () => {
      input.disabled = true;
      try { await change(input.checked); } catch (e) { input.checked = !input.checked; fail(e); }
      input.disabled = disabled;
    });
    return h('span', { class: 'st-switch' }, [input, h('span', { 'aria-hidden': 'true' })]);
  };
  const section = (title, sub, kids, attrs = {}) => h('section', { class: 'st-card', ...attrs }, [title ? h('h2', {}, title) : null, sub ? h('p', { class: 'st-sub' }, sub) : null, ...[].concat(kids)]);
  const steps = (list) => (list.length > 1 ? h('ol', { class: 'st-steps' }, list.map((s) => h('li', {}, s))) : h('p', { class: 'st-hint' }, list[0]));
  return { row, toggle, section, steps };
}

/** This device: a switch, or what has to happen first. redraw() after a change. */
function thisDevice(o, d, here, redraw) {
  const { h, api, app, toast, fail } = o;
  const { row, toggle, steps } = settingsKit(h);
  const it = thing();
  const test = h('button', { class: 'btn btn-secondary btn-ghost btn-sm', type: 'button', onclick: async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try { const r = await api('/api/push', { method: 'POST', body: { op: 'test' } }); toast(r.pushed ? `Sent to ${r.pushed} ${r.pushed === 1 ? 'device' : 'devices'}. It can take a few seconds.` : 'No device took it. Turn it off and on again here.'); } catch (err) { fail(err); }
    b.disabled = false;
  } }, 'Send a Test');
  if (here.state === 'on' || here.state === 'off') {
    return [
      row(`Notifications on this ${it}`, here.state === 'on' ? 'On.' : 'Off. Turn it on and choose Allow when asked.', toggle(here.state === 'on', async (on) => {
        if (on) { await turnOn(api, app); toast('On. Sending a test now.'); await api('/api/push', { method: 'POST', body: { op: 'test' } }); } else { await turnOff(api); toast(`Off on this ${it}.`); }
        redraw();
      }, { fail: (e) => { fail(e); if (e && e.blocked) redraw(); } }), { class: 'st-row st-main' }),
      d.devices.length ? h('div', { class: 'st-actions' }, test) : null
    ];
  }
  const say = {
    'home-screen': [`One step first: add ${app.name} to your Home Screen`, 'Apple only allows notifications from an app on your Home Screen. It takes about ten seconds:', [...installSteps(app).slice(0, 2), `Open ${app.name} from its new icon, ${o.team ? 'sign in with the code from the email' : 'sign in with your password'}, and come back to Settings to turn them on.`]],
    'old-ios': ['This needs a newer iOS', 'Notifications work from iOS 16.4 onward.', ['Open the Settings app, then General, then Software Update.', 'Update, then come back here.']],
    blocked: [`Notifications are blocked on this ${it}`, 'You can allow them again:', unblockSteps(app)],
    none: ['This browser can’t show notifications', `Open ${app.name} in Chrome, Edge, Firefox or Safari and turn them on there.`, null]
  }[here.state];
  return [h('div', { class: `st-first st-first-${here.state}` }, [h('b', {}, say[0]), h('p', {}, say[1]), say[2] ? steps(say[2]) : null]), d.devices.length ? h('div', { class: 'st-actions' }, test) : null];
}

export function notifySettings(o) {
  const { h, fill, api, toast, fail, app } = o;
  const { row, toggle, section } = settingsKit(h);
  const box = h('div', { class: 'st-stack' }, h('div', { class: 'loading boot' }, 'Loading…'));
  const save = async (b, say = 'Saved.') => { const d = await api('/api/push', { method: 'POST', body: { op: 'choices', ...b } }); toast(say); return d; };
  (async function draw() {
    let d;
    try { d = await api('/api/push'); } catch (e) { fill(box, h('p', { class: 'form-err error', role: 'alert' }, e.message || 'Couldn’t load your notifications.')); return; }
    const here = await pushState(d.devices);
    const zone = (o.zone && o.zone()) || Intl.DateTimeFormat().resolvedOptions().timeZone;
    let quiet = { ...d.quiet, tz: zone };
    const from = h('input', { type: 'time', value: quiet.from, 'aria-label': 'Quiet hours start' });
    const to = h('input', { type: 'time', value: quiet.to, 'aria-label': 'Quiet hours end' });
    from.value = quiet.from; to.value = quiet.to;
    const hold = h('p', { class: 'st-hint' });
    const times = h('div', { class: 'st-times' }, [h('span', {}, 'From'), from, h('span', {}, 'to'), to]);
    const showQuiet = () => { times.hidden = hold.hidden = !quiet.on; hold.textContent = `Anything new waits until ${clockOf(quiet.to)} (${zone.replace(/_/g, ' ')} time).`; };
    const keepTimes = async () => {
      if (!from.value || !to.value) return;
      const was = quiet;
      quiet = { ...quiet, from: from.value, to: to.value };
      try { await save({ quiet }); } catch (e) { quiet = was; from.value = was.from; to.value = was.to; fail(e); }
      showQuiet();
    };
    from.addEventListener('change', keepTimes);
    to.addEventListener('change', keepTimes);
    showQuiet();
    fill(box, [
      section(titled(o, 'bell', 'Notifications'), o.team ? 'When something needs you, your phone or computer tells you.' : 'Hear on your phone or computer when your team posts something new.', thisDevice(o, d, here, draw), { 'data-tour': 'settings-push' }),
      section(titled(o, 'checks', 'Tell Me About'), d.devices.length ? null : 'These count once a device is on.', d.kinds.map((k) => row(k.label, null, toggle(k.on, (on) => save({ notify: { [k.kind]: on } }), { fail })))),
      section(titled(o, 'later', 'Quiet Hours and Privacy'), null, [
        row('Quiet hours', 'No notifications while you’re off.', toggle(quiet.on, async (on) => { const next = { ...quiet, on }; await save({ quiet: next }); quiet = next; showQuiet(); }, { fail })),
        times, hold,
        row('Show names and messages', 'Off: the lock screen only says something is new.', toggle(d.details, (on) => save({ details: on }), { fail })),
        o.team ? row('Number on the app’s icon', 'How many questions are waiting on you.', toggle(d.badge, (on) => save({ badge: on }), { fail })) : null
      ]),
      d.devices.length ? section(titled(o, 'devices', 'Devices That Get Notifications'), null, h('ul', { class: 'st-list' }, d.devices.map((v) => h('li', {}, [
        h('div', {}, [h('b', {}, v.label), here.endpoint && v.endpoint === here.endpoint ? h('span', { class: 'st-here' }, 'This one') : null, h('span', { class: 'st-hint' }, v.last_sent_at ? `Last notified ${ago(v.last_sent_at)}` : 'Not notified yet')]),
        here.endpoint && v.endpoint === here.endpoint ? null : h('button', { class: 'btn btn-link link btn-sm', type: 'button', 'aria-label': `Remove ${v.label}`, onclick: async () => { try { await api('/api/push', { method: 'POST', body: { op: 'unsubscribe', id: v.id } }); toast('Removed.'); draw(); } catch (err) { fail(err); } } }, 'Remove')
      ])))) : null,
      d.recent && d.recent.length ? h('details', { class: 'st-card st-fold' }, [h('summary', {}, 'Recent Notifications'), h('ul', { class: 'st-list' }, d.recent.map((n) => h('li', {}, h('a', { href: String(n.url).replace(/^\//, '') || '#/' }, [h('b', {}, n.title), h('span', { class: 'st-hint' }, [n.body, n.body ? ' · ' : '', ago(n.at)].join(''))]))))]) : null
    ]);
  })();
  return box;
}

/* ---- the offer ---- */

const NUDGE = 'push.nudge';
const dismissed = () => { try { return Boolean(localStorage.getItem(NUDGE)); } catch { return true; } };

/** Offers notifications once on each device: turn on, add to the Home Screen first, or not now. Returns null when there is nothing to offer. */
export function notifyNudge(o) {
  const { h, fill, api, app, toast, fail, href } = o;
  if (dismissed()) return null;
  const box = h('div', { class: 'st-nudge-wrap', hidden: true });
  const done = () => { try { localStorage.setItem(NUDGE, '1'); } catch { /* fine */ } box.remove(); };
  (async () => {
    let d;
    try { d = await api('/api/push'); } catch { return; }
    const here = await pushState(d.devices);
    if (!['off', 'home-screen'].includes(here.state)) return;
    const first = here.state === 'home-screen';
    const why = o.team ? 'Hear right away when someone needs your input, assigns you work or texts.' : 'Hear right away when your team posts an update or replies.';
    const go = first
      ? h('a', { class: 'btn btn-primary btn-sm', href }, 'Show Me How')
      : h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try { await turnOn(api, app); await api('/api/push', { method: 'POST', body: { op: 'test' } }); toast('Notifications are on. Choose what you hear about in Settings.'); done(); } catch (err) { fail(err); b.disabled = false; if (err && err.blocked) { done(); location.hash = href; } }
      } }, 'Turn On');
    fill(box, h('div', { class: 'st-nudge', role: 'note' }, [
      h('div', {}, [h('b', {}, first ? `Get notifications on your ${isPhone() ? 'iPhone' : 'iPad'}` : `Turn on notifications on this ${thing()}?`), h('p', {}, why)]),
      h('div', { class: 'st-nudge-go' }, [go, h('button', { class: 'btn btn-link link btn-sm', type: 'button', onclick: done }, 'Not Now')])
    ]));
    box.hidden = false;
  })();
  return box;
}

/** Add to Home Screen, or install on a computer: a button where the browser allows one, else the steps. */
export function installCard(o) {
  const { h, fill, app } = o;
  const { section, steps } = settingsKit(h);
  const standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  if (standalone) return section(titled(o, 'phone', `The ${app.name} App`), null, h('p', { class: 'st-hint' }, `You’re using the app on this ${thing()}.`));
  const box = h('div', {});
  const draw = () => fill(box, canInstall()
    ? h('div', { class: 'st-actions' }, h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async () => { await askInstall(); draw(); } }, `Install ${app.name}`))
    : steps(installSteps(app)));
  onInstallChange(draw);
  draw();
  return section(titled(o, 'phone', `Get the ${app.name} App`), isPhone() || isIos() ? 'Its own icon on your Home Screen, full screen, with notifications.' : 'Its own window and icon on this computer.', box);
}
export { deviceName };
