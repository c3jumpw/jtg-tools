/* Events and trips in My Work (lib/events.js): the Calendar tab, the day's
 * schedule on Today, and the window that shows, makes and changes one. What
 * comes from Google Calendar and what's made here are the same entries. */

import { monthCalendar, monthWeeks, shownMonth } from './calendar.js';
import { zonedToIso } from './look.js';
import { mkcId } from './mkc-id.js';

const DAY = 864e5;
// In the person's own time zone (js/look.js): what these two show follows My Profile → Settings.
const dayIn = (iso) => new Date(iso).toLocaleDateString('en-CA');
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
/** "9:30a", "2p": for a day's box on a wide screen, where a title has little room. */
const brief = (iso) => clock(iso).replace(/:00(?= [AP]M)/, '').replace(/ ([AP])M$/, (m, a) => a.toLowerCase());
const localValue = (iso) => { const d = new Date(iso); return `${d.toLocaleDateString('en-CA')}T${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).slice(0, 5)}`; };
const plus = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const named = (day, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });

/** The days an event is on: an all-day one's are New York's days as recorded, a timed one's are the reader's. */
export function daysOf(e) {
  const from = e.all_day ? e.day : dayIn(e.starts_at), to = e.all_day ? e.last_day : dayIn(Math.max(Date.parse(e.starts_at), Date.parse(e.ends_at) - 1000));
  const out = [];
  for (let d = from; d <= to && out.length < 400; d = plus(d, 1)) out.push(d);
  return out;
}

/** "Tue, Jan 5, 3:00 – 4:00 PM" and the like. */
export function whenText(e) {
  const days = daysOf(e), a = days[0], b = days[days.length - 1];
  if (e.all_day) return a === b ? `${named(a)}, all day` : `${named(a)} to ${named(b)}`;
  const s = clock(e.starts_at), t = clock(e.ends_at);
  if (a !== b) return `${named(a)}, ${s} to ${named(b)}, ${t}`;
  if (s === t) return `${named(a)}, ${s}`;
  const [, half] = /( [AP]M)$/.exec(s) || [];
  return `${named(a)}, ${half && t.endsWith(half) ? s.slice(0, -half.length) : s} – ${t}`;
}

const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'link'; } };
const isMeeting = (url) => /(^|\.)(meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com)$/.test(hostOf(url));
const joinLink = (x, e, cls) => (e.link ? x.h('a', { class: cls, href: e.link, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${isMeeting(e.link) ? 'Join' : 'Open the link for'} ${e.title}` }, isMeeting(e.link) ? 'Join' : 'Open Link') : null);
/** A calendar's own color, only when it is one. */
const tint = (e) => (e.google && /^#[0-9a-f]{6}$/i.test(e.google.color || '') ? `--ev:${e.google.color}` : null);

/* ---------- the Calendar tab ---------- */

const NOTE = {
  connect: ['See your Google calendars here', 'Connect once and both stay in step.', 'Connect Google Calendar'],
  start: ['Your Google calendars are connected', 'Look them over and start.', 'Finish'],
  stuck: ['Google Calendar has stopped updating', '', 'Fix It'],
  setup: ['See your Google calendars here', 'It needs a one-time setup with Google first.', 'Set Up']
};
export function googleNote(x, google, only) {
  const n = google && NOTE[google.state];
  if (!n || (only && !only.includes(google.state))) return null;
  const { h } = x;
  return h('div', { class: `ev-note${google.state === 'stuck' ? ' ev-stuck' : ''}`, role: google.state === 'stuck' ? 'alert' : null }, [
    h('div', {}, [h('b', {}, n[0]), h('span', {}, google.state === 'stuck' ? google.error : n[1])]),
    h('a', { class: 'btn btn-secondary btn-sm', href: google.state === 'setup' ? '#/admin/setup/google' : '#/profile/settings/calendars' }, n[2])
  ]);
}

/** opts: { tasks (with due_day), taskChip(item), moveTask(item, day), stale() } */
export function viewCalendar(body, x, opts) {
  const { h, fill } = x;
  const box = h('div', { 'data-tour': 'mywork-events' });
  let events = [], google = null, loaded = '', all = x.readPref ? x.readPref('cal-all', '') === '1' : false;
  const range = () => { const { y, m } = shownMonth('my-work'); const w = monthWeeks(y, m); return [w[0][0].key, w[w.length - 1][6].key]; };
  const load = async (again) => {
    const [from, to] = range(), key = `${from} ${to}`;
    if (key === loaded && !again) return draw();
    draw(true);
    try {
      const d = await x.api(`/api/events?from=${from}&to=${to}`);
      if (opts.stale() || range().join(' ') !== key) return;
      events = d.events; google = d.google; loaded = key;
    } catch (e) { if (!opts.stale()) x.fail(e); }
    draw();
  };
  const move = async (e, day) => {
    const f = e.all_day ? { all_day: true, first_day: day, last_day: day } : (() => { const s = zonedToIso(`${day}T${localValue(e.starts_at).slice(11)}`); return { starts_at: s, ends_at: new Date(Date.parse(s) + Date.parse(e.ends_at) - Date.parse(e.starts_at)).toISOString() }; })();
    try { const r = await x.api('/api/events', { method: 'POST', body: { op: 'save', id: e.id, ...f } }); x.toast(said(r, `Moved to ${named(day)}.`)); await load(true); } catch (err) { x.fail(err); draw(); }
  };
  const chip = (i) => {
    if (!i.event) return opts.taskChip(i);
    const e = i.event, first = i.day === i.days[0];
    return h('button', { type: 'button', class: `cal-item ev-chip${e.mine ? '' : ' ev-other'}${e.all_day || i.days.length > 1 ? ' ev-day' : ''}`, style: tint(e), title: [e.title, whenText(e), e.place].filter(Boolean).join(' · '), onclick: () => showEvent(x, e, () => load(true)) }, [
      ...(e.all_day || !first ? [] : [h('span', { class: 'ev-time ev-long' }, clock(e.starts_at)), h('span', { class: 'ev-time ev-short', 'aria-hidden': 'true' }, brief(e.starts_at)), ' ']), h('span', { class: 'ev-t' }, e.title), e.mine || !e.owner ? null : h('span', { class: 'ev-who' }, e.owner.split(' ')[0])
    ]);
  };
  const draw = (busy) => {
    const others = events.filter((e) => !e.mine), shown = all ? events : events.filter((e) => e.mine);
    const spread = shown.flatMap((e) => { const days = daysOf(e); return days.map((day) => ({ id: `${e.id}:${day}`, event: e, day, days, due_at: `${day}T12:00:00` })); });
    const rank = (i) => (i.event.all_day ? '0' : i.day === i.days[0] ? i.event.starts_at : '1');
    spread.sort((a, b) => rank(a).localeCompare(rank(b)));
    const tasks = opts.tasks.map((i) => ({ ...i, due_at: `${i.due_day}T12:00:00` }));
    fill(box, [
      googleNote(x, google),
      h('section', { class: 'card', 'aria-busy': busy ? 'true' : null }, monthCalendar(x, {
        scope: 'my-work', items: [...spread, ...tasks], redraw: () => load(), chip,
        tally: (list) => { const n = new Set(list.filter((i) => i.event).map((i) => i.event.id)).size, t = list.filter((i) => !i.event).length; return [n ? `${n} event${n === 1 ? '' : 's'}` : '', t ? `${t} due` : ''].filter(Boolean).join(' · ') || (busy ? 'Loading…' : 'Nothing yet'); },
        canMove: (i) => !i.event || (i.days.length === 1 && !(i.event.google && i.event.google.locked)),
        onMove: (i, key) => (i.event ? key && move(i.event, key) : opts.moveTask(i, key || '')),
        onDay: (day) => editEvent(x, null, { day, done: () => load(true) }),
        foldPast: true,
        extra: [
          others.length || all ? h('div', { class: 'seg ev-seg', role: 'group', 'aria-label': 'Whose events' }, [[false, 'Mine'], [true, 'Everyone’s']].map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(all === v), onclick: () => { all = v; if (x.writePref) x.writePref('cal-all', v ? '1' : ''); draw(); } }, l))) : null,
          h('button', { type: 'button', class: 'btn btn-primary btn-sm ev-new', 'data-tour': 'mywork-new-event', onclick: () => editEvent(x, null, { done: () => load(true) }) }, [x.icon('plus', 16), 'New Event'])
        ]
      }))
    ]);
  };
  fill(body, box);
  return load();
}

/** What happened, with where it went in Google. */
const said = (r, text) => (r.google && r.google.later ? r.google.later : r.google && r.google.calendar ? `${text.replace(/\.$/, '')}, and on ${r.google.calendar}.` : text);

/* ---------- one event ---------- */

const ANSWER = { yes: 'Going', no: 'Not going', maybe: 'Maybe', none: 'No answer yet' };

export function showEvent(x, e, done) {
  const { h } = x;
  const locked = Boolean(e.google && e.google.locked);
  const line = (ico, content) => h('div', { class: 'ev-line' }, [x.icon(ico, 18), h('div', {}, content)]);
  const went = Object.entries(e.guests.reduce((m, g) => ({ ...m, [g.answer]: (m[g.answer] || 0) + 1 }), {})).map(([k, n]) => `${n} ${ANSWER[k].toLowerCase()}`).join(', ');
  let close = () => {};
  close = x.modal({
    title: e.title, sub: whenText(e), cancelLabel: 'Close', cancel: !locked, submitLabel: locked ? 'Close' : 'Edit',
    body: [h('div', { class: 'ev-show' }, [
      e.link ? h('div', { class: 'ev-go' }, [joinLink(x, e, 'btn btn-primary'), h('span', { class: 'hint' }, hostOf(e.link))]) : null,
      e.place ? line('pin', h('a', { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(e.place)}`, target: '_blank', rel: 'noopener noreferrer' }, e.place)) : null,
      e.guests.length ? line('team', h('details', {}, [h('summary', {}, `${e.guests.length} guest${e.guests.length === 1 ? '' : 's'}: ${went}`), h('ul', { class: 'ev-guests' }, e.guests.map((g) => h('li', {}, [h('span', {}, g.name || g.email), h('span', { class: `ev-ans ev-${g.answer}` }, ANSWER[g.answer] || '')])))])) : null,
      e.remind_at ? line('bell', `Reminder ${named(dayIn(e.remind_at))}, ${clock(e.remind_at)}`) : null,
      line('eye', [`Seen by ${e.space}`, e.mine || !e.owner ? '' : ` · ${e.owner}’s`]),
      e.google ? line('calendar', [e.google.calendar ? `On ${e.google.calendar}` : 'On Google Calendar', ...(e.google.url ? [' · ', h('a', { href: e.google.url, target: '_blank', rel: 'noopener noreferrer' }, 'Open in Google')] : [])]) : null,
      e.notes ? h('div', { class: 'ev-notes' }, e.notes) : null,
      mkcId(x, e.mkc_id),
      locked ? h('p', { class: 'hint' }, 'This one is changed in Google Calendar, not here: it’s someone else’s, or its calendar only comes in.') : h('button', { type: 'button', class: 'btn btn-link ev-cancel', onclick: () => { close(); cancelIt(x, e, done); } }, 'Cancel This Event')
    ])],
    onSubmit: async () => { if (!locked) setTimeout(() => editEvent(x, e, { done }), 0); }
  });
}

function cancelIt(x, e, done) {
  const { h } = x;
  const tell = h('input', { type: 'checkbox' });
  x.modal({
    title: `Cancel “${e.title}”?`, sub: e.google ? 'It leaves your calendar here and in Google.' : 'It leaves your calendar.', cancelLabel: 'Keep It', submitLabel: 'Cancel the Event', submitClass: 'btn-danger',
    body: e.google && e.guests.length ? [h('label', { class: 'check-row' }, [tell, ' Email the guests that it’s cancelled'])] : [],
    onSubmit: async () => { const r = await x.api('/api/events', { method: 'POST', body: { op: 'cancel', id: e.id, tell: tell.checked } }); x.toast(r.google && r.google.later ? r.google.later : 'Cancelled.'); done(); }
  });
}

const BEFORE = [['', 'No reminder'], ['0', 'When it starts'], ['10', '10 minutes before'], ['30', '30 minutes before'], ['60', '1 hour before'], ['1440', '1 day before']];
const BEFORE_DAY = [['', 'No reminder'], ['0', 'That morning at 9'], ['1440', 'The morning before at 9'], ['10080', 'A week before at 9']];

/** The window that makes one (e null) or changes it. opts: { day, done } */
export async function editEvent(x, e, { day = '', done = () => {} } = {}) {
  const { h, field } = x;
  let c;
  try { c = await x.api('/api/events?op=choices'); } catch (err) { x.fail(err); return; }
  const today = dayIn(Date.now());
  const soon = new Date(Math.ceil((Date.now() + 6e5) / 18e5) * 18e5).toISOString();
  const first = day || today;
  const s0 = e && !e.all_day ? localValue(e.starts_at) : day && day !== today ? `${day}T09:00` : localValue(soon);
  const e0 = e && !e.all_day ? localValue(e.ends_at) : localValue(Date.parse(zonedToIso(s0)) + 36e5);
  const title = h('input', { type: 'text', maxlength: 300, value: e ? e.title : '', placeholder: 'Lunch with Dana' });
  const allDay = h('input', { type: 'checkbox', checked: e && e.all_day ? true : null });
  const starts = h('input', { type: 'datetime-local', value: s0 }), ends = h('input', { type: 'datetime-local', value: e0 });
  const from = h('input', { type: 'date', value: e && e.all_day ? e.day : first }), to = h('input', { type: 'date', value: e && e.all_day ? e.last_day : first });
  // Moving the start keeps how long it is.
  let long = Date.parse(zonedToIso(e0)) - Date.parse(zonedToIso(s0)), span = Math.max(0, Math.round((Date.parse(to.value) - Date.parse(from.value)) / DAY));
  starts.addEventListener('change', () => { if (starts.value) ends.value = localValue(Date.parse(zonedToIso(starts.value)) + Math.max(0, long)); });
  ends.addEventListener('change', () => { if (starts.value && ends.value) long = Date.parse(zonedToIso(ends.value)) - Date.parse(zonedToIso(starts.value)); });
  from.addEventListener('change', () => { if (from.value) to.value = plus(from.value, span); });
  to.addEventListener('change', () => { if (from.value && to.value) span = Math.max(0, Math.round((Date.parse(to.value) - Date.parse(from.value)) / DAY)); });
  const timed = h('div', { class: 'ev-when' }, [field('Starts', starts), field('Ends', ends)]), days = h('div', { class: 'ev-when' }, [field('First day', from), field('Last day', to)]);

  const place = h('input', { type: 'text', maxlength: 300, value: (e && e.place) || '', placeholder: 'An address or a room' });
  const link = h('input', { type: 'url', maxlength: 2000, value: (e && e.link) || '', placeholder: 'https://', autocapitalize: 'none' });
  const meet = h('input', { type: 'checkbox' });
  const canMeet = c.calendars.length > 0 && !(e && e.link) && (!e || e.mine);
  const space = h('select', {}, c.spaces.map((s) => h('option', { value: s.id }, s.id === c.home ? `${s.name} (private to you and who you’ve added)` : s.name)));
  space.value = e ? e.space_id : c.home || (c.spaces[0] || {}).id || '';
  const cal = h('select', {});
  const drawCal = () => {
    const was = cal.value, usual = c.calendars.find((k) => k.id === (c.usual || {})[space.value]);
    cal.replaceChildren(...[h('option', { value: '' }, e && e.google && e.google.calendar ? `Where it is: ${e.google.calendar}` : usual ? `The usual one: ${usual.name}` : 'Only in MKC Core'), ...c.calendars.filter((k) => !(e && e.google && e.google.calendar_id === k.id)).map((k) => h('option', { value: k.id }, k.name))]);
    cal.value = [...cal.options].some((o) => o.value === was) ? was : '';
  };
  drawCal();
  space.addEventListener('change', drawCal);

  const remind = h('select', {});
  const base = () => (allDay.checked ? from.value && zonedToIso(`${from.value}T09:00`) : starts.value && zonedToIso(starts.value));
  const drawRemind = (value) => {
    const list = allDay.checked ? BEFORE_DAY : BEFORE;
    remind.replaceChildren(...list.map(([v, l]) => h('option', { value: v }, l)), ...(value === 'keep' ? [h('option', { value: 'keep' }, `${named(dayIn(e.remind_at))}, ${clock(e.remind_at)}`)] : []));
    remind.value = list.some(([v]) => v === value) || value === 'keep' ? value : '';
  };
  const gap = e && e.remind_at && base() ? String((Date.parse(base()) - Date.parse(e.remind_at)) / 6e4) : '';
  drawRemind(e && e.remind_at ? ((allDay.checked ? BEFORE_DAY : BEFORE).some(([v]) => v && v === gap) ? gap : 'keep') : '');
  const show = () => { timed.hidden = allDay.checked; days.hidden = !allDay.checked; };
  allDay.addEventListener('change', () => { show(); drawRemind(''); });
  show();

  const notes = h('textarea', { rows: 4, maxlength: 20000 }, (e && e.notes) || '');
  const tell = h('input', { type: 'checkbox' });
  x.modal({
    title: e ? 'Edit Event' : 'New Event', submitLabel: e ? 'Save' : 'Add Event',
    body: [
      field('Title', title),
      h('label', { class: 'check-row' }, [allDay, ' All day']), timed, days,
      field('Where', place), field('Link', link, 'A meeting or page to open. Leave it empty if there’s none.'),
      canMeet ? h('label', { class: 'check-row' }, [meet, ' Add a Google Meet link']) : null,
      field('Remind me', remind),
      field('Who sees it', space),
      c.calendars.length && (!e || e.mine) ? field('Google calendar', cal) : null,
      field('Notes', notes),
      e && e.google && e.guests.length ? h('label', { class: 'check-row' }, [tell, ' Email the guests about this change']) : null
    ],
    onSubmit: async () => {
      const at = remind.value === '' ? null : remind.value === 'keep' ? e.remind_at : new Date(Date.parse(base()) - Number(remind.value) * 6e4).toISOString();
      const r = await x.api('/api/events', { method: 'POST', body: {
        op: 'save', ...(e ? { id: e.id } : {}), title: title.value, ...(allDay.checked ? { all_day: true, first_day: from.value, last_day: to.value } : { starts_at: zonedToIso(starts.value), ends_at: zonedToIso(ends.value) }),
        place: place.value, link: link.value.trim(), notes: notes.value, space_id: space.value, remind_at: at, ...(cal.value ? { calendar_id: cal.value } : {}), meet: meet.checked, tell: tell.checked
      } });
      x.toast(said(r, e ? 'Saved.' : 'Added.'));
      done(r.event);
    }
  });
}

/* ---------- Today ---------- */

/** Today's events in order, with a way to join, and a line for tomorrow. */
export function scheduleCard(x, d, today, redo) {
  const { h } = x;
  const list = d.schedule || [], stuck = googleNote(x, d.google, ['stuck', 'start']);
  const on = (day) => list.filter((e) => daysOf(e).includes(day)).sort((a, b) => Number(b.all_day) - Number(a.all_day) || a.starts_at.localeCompare(b.starts_at));
  const now = on(today), next = on(plus(today, 1));
  if (!list.length && !(d.google && d.google.state === 'on')) return stuck;
  const li = (e) => {
    const over = !e.all_day && Date.parse(e.ends_at) < Date.now(), live = !e.all_day && !over && Date.parse(e.starts_at) <= Date.now();
    return h('li', { class: `ev-row${over ? ' ev-over' : ''}${live ? ' ev-live' : ''}`, style: tint(e) }, [
      h('span', { class: 'ev-at' }, e.all_day ? 'All day' : live ? 'Now' : clock(e.starts_at)),
      h('button', { type: 'button', class: 'ev-open', onclick: () => showEvent(x, e, redo) }, [h('b', {}, e.title), e.all_day && !e.place ? null : h('span', {}, [e.all_day ? '' : `until ${clock(e.ends_at)}`, e.place].filter(Boolean).join(' · '))]),
      over ? null : joinLink(x, e, `btn btn-sm ${live || Date.parse(e.starts_at) - Date.now() < 9e5 ? 'btn-primary' : 'btn-secondary'}`)
    ]);
  };
  const t = next.filter((e) => !e.all_day);
  return h('div', { class: 'ev-wrap' }, [stuck, h('section', { class: 'card mw-card', 'aria-labelledby': 'mw-schedule', 'data-tour': 'mywork-schedule' }, [
    h('div', { class: 'mw-card-head' }, [h('h2', { id: 'mw-schedule' }, 'Schedule'), h('a', { href: '#/work/t/calendar' }, 'Open calendar')]),
    now.length ? h('ul', { class: 'ev-list' }, now.map(li)) : h('p', { class: 'muted mw-hint' }, 'Nothing on today.'),
    next.length ? h('p', { class: 'ev-next' }, [h('b', {}, 'Tomorrow: '), t.length ? `${next.length} event${next.length === 1 ? '' : 's'}, the first at ${clock(t[0].starts_at)} (${t[0].title})` : next.map((e) => e.title).join(', ')]) : null
  ])]);
}
