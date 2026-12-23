/* MKC Core — Settings, a tab of My Profile (MK, Dec 23, 2026: "enabling push
 * notifications on the profile settings, in addition to other standardized
 * settings … suitable for desktop and responsive devices").
 *
 * Everything saves as you change it. What follows you to every device is kept
 * on your profile (lib/people.js, api/push.js); text size, notifications and
 * the app itself belong to the phone or computer you're on. The notification
 * part is js/notify-settings.js, shared with the client portal. */

import { THEMES, applyTheme, applyTimeZone, applyClock, applyTextSize, textSize, TEXT_SIZES, validZone, myZone } from './look.js';
import { setWeekStart } from './calendar.js';
import { settingsKit, notifySettings, installCard, notifyNudge, deviceName, ago } from './notify-settings.js';
import { pushState } from './push-client.js';
import { withIcon, TAB_ICONS } from './icons.js';
import { calendarSettings } from './my-calendars.js';

export const CORE_APP = { name: 'MKC Core', icon: '/assets/brand/icon-192.png' };
const ZONES_FALLBACK = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage', 'Pacific/Honolulu', 'America/Puerto_Rico', 'America/Toronto', 'Europe/London', 'Europe/Paris', 'Africa/Lagos', 'Africa/Johannesburg', 'Asia/Dubai', 'Asia/Kolkata', 'Asia/Manila', 'Asia/Singapore', 'Australia/Sydney'];
const place = (z) => z.replace(/_/g, ' ');

/** Which page can open first: only ones in this person's menu. */
const STARTS = [['dashboard', 'Dashboard', null], ['work', 'My Work', 'work'], ['work/t/input', 'Needs Input', 'work'], ['work/t/calendar', 'My Work: Calendar', 'work'], ['inbox', 'Inbox', 'inbox'], ['leads', 'Leads', 'leads'], ['pipeline', 'Pipeline', 'pipeline'], ['clients', 'Accounts', null]];
export const startPages = (has) => STARTS.filter((s) => !s[2] || has(s[2]));

/** What the notification parts need from this app. */
export const pushKit = (x) => ({ h: x.h, fill: x.fill, api: x.api, toast: x.toast, fail: x.fail, app: CORE_APP, team: true, icon: x.icon, zone: () => myZone(), href: '#/profile/settings' });
export const pushOffer = (x) => notifyNudge(pushKit(x));

/** ctx: { at: a part to open at, note: what Google said on the way back, get(): the person, set(fields): saves and returns the person } */
export function mySettings(x, ctx) {
  const { h, fill } = x;
  const { row, section } = settingsKit(h);
  const person = ctx.get();
  const prefs = { start: 'dashboard', clock: '12', week: 'sun', ...(person.prefs || {}) };
  const select = (pairs, value, change, label) => {
    const s = h('select', { 'aria-label': label }, pairs.map(([v, l]) => h('option', { value: v }, l)));
    let was = value;
    s.value = value;
    s.addEventListener('change', async () => {
      s.disabled = true;
      try { await change(s.value); was = s.value; x.toast('Saved.'); } catch (e) { s.value = was; x.fail(e); }
      s.disabled = false;
    });
    return s;
  };
  const pref = (key) => async (v) => { await ctx.set({ prefs: { [key]: v } }); x.me().prefs = { ...(x.me().prefs || {}), [key]: v }; };

  /* ---- look ---- */
  const cards = h('div', { class: 'theme-cards', role: 'radiogroup', 'aria-label': 'Theme' });
  const AUTO = { id: 'auto', name: 'Match My Device', what: 'Sky by day and Midnight when your phone or computer goes dark.' };
  const picture = (t) => h('span', { class: 'theme-pic', style: `background:${t.paper};border-color:${t.line}` }, [
    h('span', { class: 'tp-side', style: `background:${t.side}` }, [h('i', { style: `background:${t.accent}` }), h('i', { style: `background:${t.line}` }), h('i', { style: `background:${t.line}` })]),
    h('span', { class: 'tp-sheet', style: `background:${t.surface};border-color:${t.line}` }, [h('b', { style: `background:${t.ink}` }), h('i', { style: `background:${t.line}` }), h('i', { style: `background:${t.line}` }), h('u', { style: `background:${t.accent}` })])
  ]);
  const drawThemes = () => fill(cards, [...THEMES, AUTO].map((t) => h('button', {
    type: 'button', class: 'theme-card', role: 'radio', 'aria-checked': String((ctx.get().theme || 'sky') === t.id),
    onclick: async () => {
      const was = ctx.get().theme || 'sky';
      applyTheme(t.id);
      try { await ctx.set({ theme: t.id }); x.me().theme = t.id; x.toast(`${t.name} it is.`); drawThemes(); } catch (err) { applyTheme(was); x.fail(err); }
    }
  }, [t.id === 'auto' ? h('span', { class: 'theme-pair', 'aria-hidden': 'true' }, [picture(THEMES[0]), picture(THEMES[1])]) : picture(t), h('span', { class: 'theme-name' }, t.name), h('span', { class: 'theme-what' }, t.what)])));
  drawThemes();
  const size = h('div', { class: 'seg st-seg', role: 'group', 'aria-label': 'Text size' });
  const drawSize = () => fill(size, TEXT_SIZES.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(textSize() === v), onclick: () => { applyTextSize(v); drawSize(); } }, l)));
  drawSize();

  /* ---- time ---- */
  let zones = ZONES_FALLBACK;
  try { if (Intl.supportedValuesOf) zones = Intl.supportedValuesOf('timeZone'); } catch { /* older browser */ }
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (person.timezone && validZone(person.timezone) && !zones.includes(person.timezone)) zones = [person.timezone, ...zones];
  const now = h('p', { class: 'st-hint', role: 'status' });
  const showNow = () => { now.textContent = `Right now that’s ${new Date().toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}.`; };
  showNow();

  /* ---- where you're signed in ---- */
  const signins = h('div', {}, h('p', { class: 'st-hint' }, 'Loading…'));
  const drawSignins = (d) => {
    const others = d.sessions.filter((s) => !s.here).length;
    const li = (s) => h('li', {}, [
      h('div', {}, [h('b', {}, deviceName(s.ua, CORE_APP.name)), s.here ? h('span', { class: 'st-here' }, 'This one') : null, h('span', { class: 'st-hint' }, s.here ? 'Open now' : `Last used ${ago(s.seen)} · signed in ${new Date(s.since).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`)]),
      s.here ? null : h('button', { class: 'btn btn-link btn-sm', type: 'button', 'aria-label': `Sign out ${deviceName(s.ua, CORE_APP.name)}`, onclick: async (e) => { e.target.disabled = true; try { drawSignins(await x.api('/api/profile', { method: 'POST', body: { op: 'signout', id: s.id } })); x.toast('Signed out there.'); } catch (err) { x.fail(err); e.target.disabled = false; } } }, 'Sign Out')
    ]);
    const shown = d.sessions.slice(0, 4), more = d.sessions.slice(4);
    fill(signins, [
      h('ul', { class: 'st-list' }, shown.map(li)),
      more.length ? h('details', { class: 'st-more' }, [h('summary', {}, `${more.length} more`), h('ul', { class: 'st-list' }, more.map(li))]) : null,
      others ? h('div', { class: 'st-actions' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => x.modal({
        title: 'Sign out everywhere else?', sub: `${others === 1 ? 'The other device goes' : `The other ${others} go`} back to the sign-in page, and ${others === 1 ? 'its' : 'their'} notifications stop. You stay signed in here.`, submitLabel: 'Sign Them Out',
        onSubmit: async () => { const st = await pushState([]); const r = await x.api('/api/profile', { method: 'POST', body: { op: 'signout-others', endpoint: st.endpoint } }); drawSignins(r); x.toast('Signed out everywhere else.'); }
      }) }, 'Sign Out Everywhere Else')) : null
    ]);
  };
  x.api('/api/profile?op=sessions').then(drawSignins).catch((e) => fill(signins, h('p', { class: 'form-err' }, e.message || 'Couldn’t load your devices.')));

  const pushBox = h('div', {}, notifySettings(pushKit(x)));
  const has = (id) => ['work', 'inbox', 'leads', 'pipeline'].includes(id) ? x.canOpen(id) : true;
  const starts = startPages(has).map(([v, l]) => [v, l]);
  const parts = [
    ['notifications', 'Notifications', pushBox],
    // Super admins only for now (lib/calendars.js).
    x.isSuper && x.isSuper() ? ['calendars', 'Calendars', calendarSettings(x, ctx.note)] : null,
    ['appearance', 'Appearance', section(withIcon('colors', 'Appearance', 18), null, [cards, row('Text size', 'On this device only.', size, { class: 'st-row st-wide' })], { 'data-tour': 'settings-look' })],
    ['time', 'Dates and Times', section(withIcon('clock', 'Dates and Times', 18), 'Every date and time MKC Core shows you, and the times you pick. Daily emails and due days still follow New York time, as the team does.', [
      row('Time zone', null, select([['', `This device’s (${place(here)})`], ...zones.map((z) => [z, place(z)])], person.timezone || '', async (v) => { await ctx.set({ timezone: v }); applyTimeZone(v); x.me().timezone = v; showNow(); fill(pushBox, notifySettings(pushKit(x))); }, 'Time zone'), { class: 'st-row st-wide' }),
      row('Clock', null, select([['12', '3:00 PM'], ['24', '15:00']], prefs.clock, async (v) => { await pref('clock')(v); applyClock(v); showNow(); }, 'Clock')),
      row('Weeks start on', null, select([['sun', 'Sunday'], ['mon', 'Monday']], prefs.week, async (v) => { await pref('week')(v); setWeekStart(v); }, 'Weeks start on')),
      now
    ])],
    ['start', 'Start Page', section(withIcon('home', 'Start Page', 18), null, row('Open MKC Core on', 'The page you see first.', select(starts, starts.some((s) => s[0] === prefs.start) ? prefs.start : 'dashboard', pref('start'), 'Start page')))],
    ['app', 'The App', installCard(pushKit(x))],
    ['devices', 'Where You’re Signed In', section(withIcon('devices', 'Where You’re Signed In', 18), 'Don’t know one? Sign it out.', signins)]
  ].filter(Boolean).map(([id, label, el]) => { const wrap = h('div', { class: 'st-part', id: `set-${id}` }, el); return { id, label, el: wrap }; });

  const jump = (id) => { const el = document.getElementById(`set-${id}`); if (el) el.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); };
  const at = ctx.at === 'theme' ? 'appearance' : ctx.at;
  if (at && at !== 'notifications') setTimeout(() => { const el = document.getElementById(`set-${at}`); if (el) el.scrollIntoView({ block: 'start' }); }, 400);
  return h('div', { class: 'st-page' }, [
    h('nav', { class: 'st-nav', 'aria-label': 'Settings' }, parts.map((p) => h('button', { type: 'button', onclick: () => jump(p.id) }, withIcon(TAB_ICONS.settings[p.id], p.label)))),
    h('div', { class: 'st-parts' }, parts.map((p) => p.el))
  ]);
}
