/* My Work: one calm place to run the day (MKC Core's Work, js/work.js).
 *
 *   Today      today's lineup (up to five items you pick), what's overdue as
 *              one line with Review and Move all, what's due today, the next
 *              14 days as a chart you can drag and spread, and this week
 *   Upcoming   what's due, day by day, then later by month
 *   Inbox      what has no date: give it a day, put it away for Someday, or
 *              sort them one at a time by keyboard
 *   Delegated  open items you made that someone else is doing
 *   Done       what you closed in the last 14 days
 *   Calendar   a month of what's due; drag to move
 *
 * Beside them, for super admins: decisions waiting on you, routines, the
 * digital team and the office's tasks for you, so assistants' paperwork never
 * fills your list. Lightbulbs (projects of kind 'ideas') stay out: they get
 * their own tool. Data: /api/work?view=today (lib/mywork.js). */

import { monthCalendar } from './calendar.js';
import { viewAsks } from './asks.js';
import { readAsk } from './notes.js';
import { withIcon, TAB_ICONS } from './icons.js';

const TABS = [['today', 'Today'], ['input', 'Needs Input'], ['upcoming', 'Upcoming'], ['inbox', 'Inbox'], ['delegated', 'Delegated'], ['done', 'Done'], ['calendar', 'Calendar']];
const PRI_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HEAVY = 5;

/* ---------- days (YYYY-MM-DD, New York's, from the server) ---------- */

const asDate = (day) => new Date(`${day}T12:00:00Z`);
export const addDays = (day, n) => new Date(asDate(day).getTime() + n * 864e5).toISOString().slice(0, 10);
const weekday = (day) => asDate(day).getUTCDay();
/** Friday of this week (today if it is Friday; next week's after a weekend). */
export const thisWeek = (day) => { const w = weekday(day); return addDays(day, w === 6 ? 6 : w === 0 ? 5 : 5 - w); };
/** Next week's Monday. */
export const nextMonday = (day) => { const w = weekday(day); return addDays(day, w === 0 ? 1 : 8 - w); };
function dayLabel(day, today, long) {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  if (day === addDays(today, -1)) return 'Yesterday';
  const d = asDate(day);
  const opts = { timeZone: 'UTC', month: 'short', day: 'numeric', ...(long ? { weekday: 'short' } : {}), ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) };
  return d.toLocaleDateString('en-US', opts);
}

/**
 * Spreads a heavy day's items over that day and the next working days, most
 * urgent first, an even share a day: 10 items over five weekdays is two a day.
 * Returns [{ item, day }].
 */
export function spreadPlan(items, from, days = 5) {
  const targets = [];
  for (let d = from; targets.length < days; d = addDays(d, 1)) if (![0, 6].includes(weekday(d))) targets.push(d);
  const per = Math.max(1, Math.ceil(items.length / targets.length));
  const sorted = [...items].sort((a, b) => (PRI_RANK[a.priority] ?? 4) - (PRI_RANK[b.priority] ?? 4) || a.title.localeCompare(b.title));
  return sorted.map((item, n) => ({ item, day: targets[Math.min(targets.length - 1, Math.floor(n / per))] }));
}

/* ---------- My Work in a calendar app (lib/calendar-feed.js) ---------- */

async function calendarDialog(x) {
  const { h, modal } = x;
  let st;
  try { st = await x.api('/api/calendar'); } catch (e) { x.fail(e); return; }
  if (!st.ready) { x.toast('Calendar links aren’t switched on yet (MKC Core’s sql/019).', 'err'); return; }
  const live = st.live;
  const choice = live ? h('div', { class: 'stack' }, [
    h('label', { class: 'check-row' }, [h('input', { type: 'radio', name: 'mw-cal', value: 'make', checked: true }), ' Make a new link (the one you have stops working)']),
    h('label', { class: 'check-row' }, [h('input', { type: 'radio', name: 'mw-cal', value: 'stop' }), ' Stop my link'])
  ]) : null;
  modal({
    title: 'My Work in your calendar',
    sub: 'A private link that Google, Apple or Outlook Calendar can subscribe to: your open My Work items with a due date, each on its day, linking back here.',
    body: [
      h('p', {}, live
        ? `You have a link (ending …${live.hint}), made ${x.fmtDate(live.created_at)}${live.last_used_at ? `, last read by a calendar ${x.fmtDate(live.last_used_at)}` : ', not read by a calendar yet'}. MKC Core can’t show it again.`
        : 'You don’t have a link yet.'),
      h('p', { class: 'hint' }, 'Anyone with the link can see those items’ titles, so keep it to yourself. Someday items aren’t in it.'),
      choice
    ],
    submitLabel: live ? 'Save' : 'Make my link',
    onSubmit: async () => {
      const op = choice ? (choice.querySelector('input:checked') || {}).value : 'make';
      if (op === 'stop') { await x.api('/api/calendar', { method: 'POST', body: { op: 'stop' } }); x.toast('Your calendar link is stopped. Calendars subscribed to it get nothing new.'); return; }
      const r = await x.api('/api/calendar', { method: 'POST', body: { op: 'make' } });
      // A second dialog once this one has closed: the link, shown this once.
      setTimeout(() => calendarLinkShown(x, r), 0);
    }
  });
}

function calendarLinkShown(x, r) {
  const { h, modal } = x;
  const box = h('input', { type: 'text', readonly: true, value: r.url, 'aria-label': 'Your calendar link' });
  const copy = h('button', { class: 'btn btn-secondary', type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(r.url); copy.textContent = 'Copied'; } catch { box.select(); }
  } }, 'Copy');
  modal({
    title: 'Your calendar link',
    sub: 'Copy it now: MKC Core shows it only this once. Make a new one any time; the old one then stops.',
    body: [
      h('div', { class: 'mw-cal-link' }, [box, copy]),
      h('ul', { class: 'mw-cal-how' }, [
        h('li', {}, [h('b', {}, 'Google Calendar: '), 'Other calendars, +, From URL; paste the link.']),
        h('li', {}, [h('b', {}, 'Apple Calendar: '), 'File, New Calendar Subscription; paste the link. On iPhone: ', h('a', { href: r.webcal }, 'open it here'), '.']),
        h('li', {}, [h('b', {}, 'Outlook: '), 'Add calendar, Subscribe from web; paste the link.'])
      ]),
      h('p', { class: 'hint' }, 'Calendar apps fetch it on their own schedule (Google every few hours), so a change here can take a while to show there.')
    ],
    submitLabel: 'Done',
    cancel: false,
    onSubmit: async () => {}
  });
}

/* ---------- the page ---------- */

export async function viewMyWork(main, seq, x, { tab = 'today', openId = null } = {}) {
  const { h, fill, pageHead } = x;
  if (!TABS.some(([t]) => t === tab)) tab = 'today';
  document.title = 'My Work · MKC Core';
  let d;
  try { d = await x.api('/api/work?view=today'); }
  catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;

  const today = d.day;
  const ready = d.ready || {};
  const feed = (d.items || []).filter((i) => i.kind !== 'ideas');
  const mine = feed.filter((i) => i.source !== 'office' && !i.someday);
  const office = feed.filter((i) => i.source === 'office');
  const someday = feed.filter((i) => i.someday);
  const lineup = d.lineup || [];
  const picked = new Set(lineup.map((l) => l.ref_id));
  const inbox = mine.filter((i) => !i.due_day);
  const ctx = { x, d, today, ready, picked, lineupFull: lineup.length >= 5, openId };

  const tabs = h('nav', { class: 'mw-tabs', 'aria-label': 'My Work views' }, TABS.map(([t, label]) => {
    const n = t === 'input' ? (d.asks || {}).count || 0 : t === 'inbox' ? inbox.length : t === 'upcoming' ? mine.filter((i) => i.due_day && i.due_day > today).length : 0;
    return h('a', { href: t === 'today' ? '#/work' : `#/work/t/${t}`, 'aria-current': t === tab ? 'page' : null }, [...withIcon(TAB_ICONS.mywork[t], label), n ? h('span', { class: 'mw-count' }, String(n)) : null]);
  }));
  const calBtn = h('button', { class: 'btn btn-secondary', type: 'button', 'data-tour': 'mywork-calendar', onclick: () => calendarDialog(x) }, 'Calendar link');
  const head = pageHead('My Work', asDate(today).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' }), [calBtn]);
  const body = h('div', {}, h('div', { class: 'loading' }, 'Loading…'));
  main.classList.toggle('mw-asking', tab === 'input');
  fill(main, head, x.pushOffer && ['today', 'input'].includes(tab) ? x.pushOffer() : null, tabs, body);
  if (x.setBadge) x.setBadge((d.asks || {}).count || 0);
  const current = tabs.querySelector('[aria-current]');
  if (current && tabs.scrollWidth > tabs.clientWidth) tabs.scrollLeft = current.offsetLeft - 60;

  if (tab === 'input') await viewAsks(body, x, () => x.stale(seq));
  else if (tab === 'today') fill(body, todayView(ctx, mine, office, lineup));
  else if (tab === 'upcoming') fill(body, upcomingView(ctx, mine));
  else if (tab === 'inbox') fill(body, inboxView(ctx, inbox, someday));
  else if (tab === 'calendar') {
    const draw = () => fill(body, h('section', { class: 'card' }, monthCalendar(x, {
      scope: 'my-work', items: mine.filter((i) => i.due_day).map((i) => ({ ...i, due_at: `${i.due_day}T12:00:00` })), redraw: draw,
      chip: (i) => link(ctx, i, { class: `cal-item cal-src-${i.source}`, title: [i.title, i.where].join(' · ') }),
      onMove: (i, key) => move(ctx, [i], key || '')
    })));
    draw();
  } else {
    let list;
    try { list = await x.api(`/api/work?view=${tab}`); }
    catch (e) { if (!x.stale(seq)) x.showError(body, e); return; }
    if (x.stale(seq)) return;
    fill(body, tab === 'done' ? doneView(ctx, list.items || []) : delegatedView(ctx, list.items || []));
  }
}

/* ---------- Sales in My Work (lib/followups.js) ---------- */

/** The CRM's Today and Action Hub: follow-ups whose date has come and CRM Tasks due this week, mine first. */
function salesCard(ctx) {
  const { x, d, today } = ctx;
  const { h } = x;
  const s = d.sales;
  if (!s || (!s.tasks.length && !s.followups.length)) return null;
  const when = (day) => (day < today ? `${Math.round((Date.parse(today) - Date.parse(day)) / 864e5)}d late` : day === today ? 'Today' : asDate(day).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }));
  const row = (r, sub) => h('li', { class: r.overdue ? 'late' : '' }, [
    h('a', { href: `#/${r.key}/${encodeURIComponent(r.id)}` }, r.name),
    h('span', { class: 'muted' }, [sub, r.unassigned ? ' · nobody assigned' : ''].filter(Boolean).join('')),
    h('span', { class: `mw-sales-when${r.overdue ? ' late' : ''}` }, when(r.day))
  ]);
  // The first six of each, oldest first; the rest one click away.
  const list = (rows) => {
    const ul = h('ul', { class: 'mw-sales-list' }, rows.slice(0, 6));
    if (rows.length <= 6) return ul;
    const more = h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => { rows.slice(6).forEach((r) => ul.appendChild(r)); more.remove(); } }, `Show ${rows.length - 6} more`);
    return h('div', {}, [ul, more]);
  };
  return h('section', { class: 'card mw-sales', 'data-tour': 'mywork-sales' }, [
    h('div', { class: 'mw-sales-head' }, [h('h2', {}, 'Sales'), h('span', { class: 'muted' }, 'Follow-ups whose date has come, and CRM tasks due this week')]),
    s.followups.length ? h('div', {}, [h('h3', {}, `Follow-ups (${s.followups.length})`), list(s.followups.map((r) => row(r, r.next_action ? ` · ${r.next_action}` : ` · ${r.status || ''}`)))]) : null,
    s.tasks.length ? h('div', {}, [h('h3', {}, `CRM Tasks (${s.tasks.length})`), list(s.tasks.map((r) => row(r, r.status ? ` · ${r.status}` : '')))]) : null
  ]);
}

/* ---------- Today ---------- */

/** What needs this person's input, above everything else: how many, the first few, and one button. */
function inputCard(ctx) {
  const { x, d } = ctx;
  const { h } = x;
  const a = d.asks;
  if (!a || !a.count) return null;
  return h('a', { class: 'card mw-input', href: '#/work/t/input', 'data-tour': 'mywork-input' }, [
    h('span', { class: 'mw-input-n', 'aria-hidden': 'true' }, String(a.count)),
    h('span', { class: 'mw-input-t' }, [h('b', {}, a.count === 1 ? '1 thing needs your input' : `${a.count} things need your input`), h('span', {}, a.first.map((q) => readAsk(q).ask).join(' · '))]),
    h('span', { class: 'mw-input-go' }, 'Answer')
  ]);
}

function todayView(ctx, mine, office, lineup) {
  const { x, today, picked } = ctx;
  const { h } = x;
  const rest = mine.filter((i) => !picked.has(i.id));
  const overdue = rest.filter((i) => i.due_day && i.due_day < today);
  const dueToday = rest.filter((i) => i.due_day === today);
  const week = rest.filter((i) => i.due_day && i.due_day > today && i.due_day <= addDays(today, 6));
  const main = h('div', { class: 'mw-main' }, [
    inputCard(ctx),
    lineupCard(ctx, mine, lineup),
    salesCard(ctx),
    overdue.length ? overdueBanner(ctx, overdue) : null,
    dueToday.length ? section(ctx, 'Due today', dueToday) : null,
    chartCard(ctx, mine),
    week.length ? section(ctx, 'This week', week.slice(0, 8), week.length > 8 ? h('a', { class: 'mw-more', href: '#/work/t/upcoming' }, `Show all ${week.length} in Upcoming`) : null) : null,
    !overdue.length && !dueToday.length && !week.length && !lineup.length ? h('div', { class: 'empty' }, 'Nothing due this week. Pick a few things from the Inbox for today.') : null
  ]);
  return h('div', { class: 'mw-grid' }, [main, rail(ctx, mine, office)]);
}

function lineupCard(ctx, mine, lineup) {
  const { x, ready } = ctx;
  const { h } = x;
  const done = lineup.filter((l) => l.closed).length;
  const rows = lineup.map((l, n) => {
    const item = mine.find((i) => i.id === l.ref_id);
    if (item && !l.closed) return row(ctx, item, { up: n > 0 ? () => reorder(ctx, lineup, n) : null });
    return h('div', { class: 'mw-row mw-done' }, [
      h('span', { class: 'mw-check mw-checked', 'aria-hidden': 'true' }, '✓'),
      h('div', { class: 'mw-text' }, [h('span', { class: 'mw-title' }, l.title), h('div', { class: 'mw-where' }, l.closed ? `Done · ${l.where}` : l.where)]),
      h('button', { class: 'mw-icon', type: 'button', 'aria-label': `Take “${l.title}” off today’s lineup`, onclick: () => lineupSet(ctx, { action: 'remove', ref_id: l.ref_id }) }, '×')
    ]);
  });
  return h('section', { class: 'card mw-card', 'aria-labelledby': 'mw-lineup' }, [
    h('div', { class: 'mw-card-head' }, [
      h('h2', { id: 'mw-lineup' }, 'Today’s lineup'),
      h('span', { class: 'muted' }, lineup.length ? `${done} of ${lineup.length} done` : 'Up to five, from anywhere')
    ]),
    !ready.lineup ? h('p', { class: 'muted' }, 'Your lineup switches on once the database change (migration 014) is applied.')
      : rows.length ? h('div', {}, rows)
        : h('p', { class: 'muted mw-hint' }, 'Pick what you’ll do today: press ☆ on any item below, in Upcoming or in the Inbox. Up to five.')
  ]);
}

function overdueBanner(ctx, overdue) {
  const { x } = ctx;
  const { h } = x;
  const oldest = overdue.reduce((m, i) => (i.due_day < m ? i.due_day : m), overdue[0].due_day);
  const work = overdue.filter((i) => i.source === 'work').length;
  const crm = overdue.length - work;
  const what = [work ? `${work} Work` : '', crm ? `${crm} CRM` : ''].filter(Boolean).join(' and ');
  return h('section', { class: 'mw-overdue', 'aria-label': 'Overdue' }, [
    h('p', {}, [h('b', {}, `${overdue.length} overdue`), work && crm ? ` (${what})` : '', `, the oldest from ${dayLabel(oldest, ctx.today)}. They stay out of your lists until you deal with them.`]),
    h('div', { class: 'btn-row' }, [
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => stepper(ctx, 'Overdue, one at a time', overdue) }, 'Review one by one'),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => moveAll(ctx, overdue, `Move all ${overdue.length} overdue`) }, 'Move all to…')
    ])
  ]);
}

function section(ctx, title, items, foot) {
  const { h } = ctx.x;
  const id = `mw-${title.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  return h('section', { class: 'card mw-card', 'aria-labelledby': id }, [
    h('div', { class: 'mw-card-head' }, [h('h2', { id }, title), h('span', { class: 'muted' }, `${items.length} item${items.length === 1 ? '' : 's'}`)]),
    h('div', {}, items.map((i) => row(ctx, i))),
    foot || null
  ]);
}

/** The next 14 days: how much is due each day. Click a day to see and move it; drag one day onto another. */
function chartCard(ctx, mine) {
  const { x, today } = ctx;
  const { h } = x;
  const days = Array.from({ length: 14 }, (_, n) => addDays(today, n));
  const on = (day) => mine.filter((i) => i.due_day === day);
  const counts = days.map((day) => on(day).length);
  const max = Math.max(1, ...counts);
  const heavy = days.reduce((best, day, n) => (counts[n] >= HEAVY && counts[n] > (best ? on(best).length : 0) ? day : best), null);
  const cols = days.map((day, n) => {
    const count = counts[n];
    const bar = h('button', {
      type: 'button', class: `mw-bar${count >= HEAVY ? ' mw-heavy' : ''}`, style: `height:${count ? Math.max(10, Math.round((count / max) * 100)) : 4}px`,
      'aria-label': `${dayLabel(day, today, true)}: ${count} due`, disabled: count ? null : true, draggable: count ? 'true' : null,
      onclick: () => dayDialog(ctx, day, on(day))
    });
    bar.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-mw-day', day); e.dataTransfer.effectAllowed = 'move'; });
    const col = h('div', { class: 'mw-col' }, [h('span', { class: 'mw-n' }, count ? String(count) : ''), bar, h('span', { class: `mw-d${day === today ? ' mw-today' : ''}`, 'aria-hidden': 'true' }, [h('span', {}, WD[weekday(day)].slice(0, 1)), h('span', {}, String(Number(day.slice(8))))])]);
    col.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-mw-day')) { e.preventDefault(); col.classList.add('mw-drop'); } });
    col.addEventListener('dragleave', () => col.classList.remove('mw-drop'));
    col.addEventListener('drop', (e) => {
      e.preventDefault(); col.classList.remove('mw-drop');
      const from = e.dataTransfer.getData('text/x-mw-day');
      const items = on(from);
      if (!from || from === day || !items.length) return;
      if (confirm(`Move ${items.length} item${items.length === 1 ? '' : 's'} from ${dayLabel(from, today, true)} to ${dayLabel(day, today, true)}?`)) move(ctx, items, day);
    });
    return col;
  });
  return h('section', { class: 'card mw-card', 'aria-labelledby': 'mw-chart' }, [
    h('div', { class: 'mw-card-head' }, [
      h('h2', { id: 'mw-chart' }, 'Next 14 days'),
      heavy ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => spreadDialog(ctx, heavy, on(heavy)) }, `Spread ${dayLabel(heavy, today, true)} over the week`) : null
    ]),
    h('div', { class: 'mw-chart' }, cols),
    h('p', { class: 'muted mw-hint' }, 'Click a day to see and move what’s due. Drag one day onto another to move it all.')
  ]);
}

/* ---------- the side: decisions, routines, the team, office tasks ---------- */

function rail(ctx, mine, office) {
  const { x, d } = ctx;
  const { h } = x;
  const routines = mine.filter((i) => i.recurrence);
  const daily = d.daily || [];
  const cards = [];
  if (routines.length || daily.length) {
    cards.push(h('section', { class: 'card mw-card', 'aria-labelledby': 'mw-routines' }, [
      h('h2', { id: 'mw-routines' }, 'Routines'),
      ...routines.map((i) => h('div', { class: 'mw-mini' }, [
        h('button', { class: 'mw-check', type: 'button', 'aria-label': `Mark “${i.title}” done; the next one comes up`, onclick: () => complete(ctx, i) }),
        h('span', { class: 'mw-mini-t' }, link(ctx, i)),
        h('span', { class: 'muted' }, `${i.recurrence}${i.due_day ? ` · ${dayLabel(i.due_day, ctx.today)}` : ''}`)
      ])),
      daily.length ? h('h3', {}, 'Daily Sync today') : null,
      ...daily.map((t) => h('div', { class: 'mw-mini' }, [
        h('span', { class: `mw-dot${t.closed ? ' mw-dot-done' : ''}`, 'aria-hidden': 'true' }),
        h('span', { class: 'mw-mini-t' }, t.url ? h('a', { href: t.url, target: '_blank', rel: 'noopener noreferrer' }, t.name) : t.name),
        h('span', { class: 'muted' }, t.closed ? 'done' : t.status)
      ])),
      h('p', { class: 'muted mw-hint' }, 'Make any Work item repeat in its panel and it shows here, done in one tick.')
    ]));
  }
  if (d.team && d.team.length) {
    cards.push(h('section', { class: 'card mw-card', 'aria-labelledby': 'mw-team' }, [
      h('h2', { id: 'mw-team' }, 'Digital team'),
      ...d.team.map((t) => h('div', { class: 'mw-mini' }, [
        h('span', { class: 'mw-mini-t' }, [h('b', {}, t.name), ' ', h('span', { class: 'muted' }, t.code)]),
        h('span', { class: t.overdue ? 'mw-late' : 'muted' }, t.open ? `${t.open} open${t.overdue ? `, ${t.overdue} late` : ''}` : 'idle'),
        h('span', { class: 'muted mw-when-last' }, t.last_run ? `reported ${x.fmtDate(t.last_run, false)}` : 'no report yet')
      ]))
    ]));
  }
  if (office.length) {
    cards.push(h('section', { class: 'card mw-card', 'aria-labelledby': 'mw-office' }, [
      h('h2', { id: 'mw-office' }, `Office tasks for you · ${office.length}`),
      h('p', { class: 'muted' }, 'Assistants’ paperwork (Daily Sync, chases, home lists) waits here instead of in your lists.'),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => listDialog(ctx, 'Office tasks for you', office.map((i) => ({ name: i.title, url: i.url, list: i.where })), office.length) }, 'Show them')
    ]));
  }
  return h('aside', { class: 'mw-rail', 'aria-label': 'Alongside your work' }, cards);
}

/* ---------- Upcoming, Inbox, Done, Delegated ---------- */

function upcomingView(ctx, mine) {
  const { x, today } = ctx;
  const { h } = x;
  const ahead = mine.filter((i) => i.due_day && i.due_day > today).sort((a, b) => a.due_day.localeCompare(b.due_day) || (PRI_RANK[a.priority] ?? 4) - (PRI_RANK[b.priority] ?? 4));
  if (!ahead.length) return h('div', { class: 'empty' }, 'Nothing due after today. Give Inbox items a day to plan ahead.');
  const soon = addDays(today, 14);
  const groups = new Map();
  for (const i of ahead) {
    const key = i.due_day <= soon ? dayLabel(i.due_day, today, true) : asDate(i.due_day).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  return h('div', { class: 'mw-main mw-wide' }, [...groups.entries()].map(([title, items]) => section(ctx, title, items)));
}

function inboxView(ctx, inbox, someday) {
  const { x, ready } = ctx;
  const { h } = x;
  return h('div', { class: 'mw-main mw-wide' }, [
    h('div', { class: 'mw-intro' }, [
      h('p', {}, 'Anything with no date waits here instead of in your lists. Give it a day and it moves to Today or Upcoming; Someday keeps it on file without nagging you.'),
      inbox.length ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => stepper(ctx, 'Sort the Inbox', inbox) }, 'Sort them one at a time') : null
    ]),
    inbox.length ? h('section', { class: 'card mw-card', 'aria-label': 'No date' }, inbox.map((i) => row(ctx, i, { quick: true })))
      : h('div', { class: 'empty' }, 'Inbox zero. Everything has a day.'),
    ready.someday ? h('details', { class: 'card mw-card mw-someday' }, [
      h('summary', {}, [h('b', {}, 'Someday'), ` · ${someday.length}`]),
      someday.length ? h('div', {}, someday.map((i) => h('div', { class: 'mw-row' }, [
        h('div', { class: 'mw-text' }, [link(ctx, i, { class: 'mw-title' }), h('div', { class: 'mw-where' }, i.where)]),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => setSomeday(ctx, i, false) }, 'Bring back')
      ]))) : h('p', { class: 'muted' }, 'Nothing put away. Someday keeps an item on file, out of every list and the morning email.')
    ]) : null
  ]);
}

function doneView(ctx, items) {
  const { x, today } = ctx;
  const { h } = x;
  if (!items.length) return h('div', { class: 'empty' }, 'Nothing closed in the last 14 days.');
  const groups = new Map();
  for (const i of items) {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(i.completed_at));
    const key = dayLabel(day, today, true);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  return h('div', { class: 'mw-main mw-wide' }, [...groups.entries()].map(([title, list]) => h('section', { class: 'card mw-card' }, [
    h('div', { class: 'mw-card-head' }, [h('h2', {}, title), h('span', { class: 'muted' }, `${list.length} done`)]),
    ...list.map((i) => h('div', { class: 'mw-row mw-done' }, [
      h('span', { class: 'mw-check mw-checked', 'aria-hidden': 'true' }, '✓'),
      h('div', { class: 'mw-text' }, [h('a', { class: 'mw-title', href: `#/work/p/${i.project_id}/${i.id}` }, i.title), h('div', { class: 'mw-where' }, `${i.where} · ${i.status}`)])
    ]))
  ])));
}

function delegatedView(ctx, items) {
  const { x, today } = ctx;
  const { h } = x;
  if (!items.length) return h('div', { class: 'empty' }, 'Nothing you made is with someone else right now. Items you create and assign to others show here, so you can follow them up.');
  return h('div', { class: 'mw-main mw-wide' }, h('section', { class: 'card mw-card' }, items.map((i) => h('div', { class: 'mw-row' }, [
    h('div', { class: 'mw-text' }, [h('a', { class: 'mw-title', href: `#/work/p/${i.project_id}/${i.id}` }, i.title), h('div', { class: 'mw-where' }, `${i.where} · ${i.status}`)]),
    h('span', { class: 'mw-who' }, i.assignees.join(', ')),
    i.due_day ? h('span', { class: `mw-due${i.due_day < today ? ' mw-late' : ''}` }, dayLabel(i.due_day, today)) : h('span', { class: 'mw-due muted' }, 'No date')
  ]))));
}

/* ---------- one row ---------- */

function link(ctx, i, attrs = {}) {
  const { h } = ctx.x;
  if (i.source === 'work') return h('a', { ...attrs, href: `#/work/m/${i.id}`, 'aria-current': i.id === ctx.openId ? 'true' : null }, i.title);
  if (i.record && /^[a-z-]+$/.test(i.record.key)) return h('a', { ...attrs, href: `#/${i.record.key}/${encodeURIComponent(i.record.id)}` }, i.title);
  return i.url ? h('a', { ...attrs, href: i.url, target: '_blank', rel: 'noopener noreferrer' }, `${i.title} ↗`) : h('span', attrs, i.title);
}

const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#87909e');
/** The item's status, in Title Case and in its color (sql/020, lib/work-colors.js). */
function statusChip(x, i) {
  const c = safeColor(i.status_color);
  return x.h('span', { class: 'mw-status', style: `border-color:${c};background:${c}22;box-shadow:inset 3px 0 0 ${c}` }, x.titleCase ? x.titleCase(i.status) : i.status);
}

/** One item: done, title and where, priority, when, ☆ for today's lineup, and a menu to move it. quick: the Inbox's day buttons. */
function row(ctx, i, { quick = false, up = null } = {}) {
  const { x, today, ready, picked } = ctx;
  const { h } = x;
  const isPicked = picked.has(i.id);
  const late = i.due_day && i.due_day < today;
  return h('div', { class: `mw-row${i.id === ctx.openId ? ' mw-open' : ''}` }, [
    i.source === 'work'
      ? h('button', { class: 'mw-check', type: 'button', 'aria-label': `Mark “${i.title}” done`, onclick: () => complete(ctx, i) })
      : h('span', { class: 'mw-src', title: 'A CRM record: open it to change its status' }, 'CRM'),
    h('div', { class: 'mw-text' }, [link(ctx, i, { class: 'mw-title' }), h('div', { class: 'mw-where' }, [
      i.color ? h('span', { class: 'wk-dot', style: `background:${safeColor(i.color)}`, 'aria-hidden': 'true' }) : null,
      [i.where, i.recurrence ? ` · repeats ${i.recurrence}` : ''].join(''),
      i.status ? statusChip(x, i) : null
    ])]),
    PRI_RANK[i.priority] <= 1 ? h('span', { class: `mw-pri mw-pri-${i.priority}` }, i.priority) : null,
    quick ? quickDays(ctx, i) : h('span', { class: `mw-due${late ? ' mw-late' : ''}` }, i.due_day ? dayLabel(i.due_day, today) : 'No date'),
    up ? h('button', { class: 'mw-icon', type: 'button', 'aria-label': `Move “${i.title}” up the lineup`, onclick: up }, '↑') : null,
    ready.lineup ? h('button', {
      class: `mw-icon mw-star${isPicked ? ' mw-on' : ''}`, type: 'button', 'aria-pressed': String(isPicked),
      'aria-label': isPicked ? `Take “${i.title}” off today’s lineup` : `Add “${i.title}” to today’s lineup`,
      disabled: !isPicked && ctx.lineupFull ? true : null, title: !isPicked && ctx.lineupFull ? 'Your lineup has five. Take one off first.' : null,
      onclick: () => lineupSet(ctx, { action: isPicked ? 'remove' : 'add', ref_id: i.id, source: i.source === 'work' ? 'work' : 'crm' })
    }, isPicked ? '★' : '☆') : null,
    quick ? null : whenMenu(ctx, i)
  ]);
}

function quickDays(ctx, i) {
  const { x, today, ready } = ctx;
  const { h } = x;
  const b = (label, fn) => h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: fn }, label);
  return h('div', { class: 'mw-quick', role: 'group', 'aria-label': `When for “${i.title}”` }, [
    b('Today', () => move(ctx, [i], today)),
    b('This week', () => move(ctx, [i], thisWeek(today))),
    b('Next week', () => move(ctx, [i], nextMonday(today))),
    i.source === 'work' && ready.someday ? b('Someday', () => setSomeday(ctx, i, true)) : null
  ]);
}

function whenMenu(ctx, i) {
  const { x, today, ready } = ctx;
  const { h } = x;
  const date = h('input', { type: 'date', 'aria-label': 'Pick a day', value: i.due_day || '' });
  const pick = (day) => (e) => { e.currentTarget.closest('details').open = false; move(ctx, [i], day); };
  return h('details', { class: 'mw-when' }, [
    h('summary', { 'aria-label': `Change when “${i.title}” is due`, title: 'Change the date' }, '⋯'),
    h('div', { class: 'mw-when-menu' }, [
      h('button', { type: 'button', onclick: pick(today) }, 'Today'),
      h('button', { type: 'button', onclick: pick(addDays(today, 1)) }, 'Tomorrow'),
      h('button', { type: 'button', onclick: pick(thisWeek(today)) }, `This week (${dayLabel(thisWeek(today), today, true)})`),
      h('button', { type: 'button', onclick: pick(nextMonday(today)) }, `Next week (${dayLabel(nextMonday(today), today, true)})`),
      h('div', { class: 'mw-when-pick' }, [date, h('button', { type: 'button', onclick: (e) => { if (date.value) pick(date.value)(e); } }, 'Set')]),
      i.due_day ? h('button', { type: 'button', onclick: pick('') }, 'No date (to the Inbox)') : null,
      i.source === 'work' && ready.someday && !i.due_day ? h('button', { type: 'button', onclick: () => setSomeday(ctx, i, true) }, 'Someday') : null
    ])
  ]);
}

/* ---------- changes ---------- */

const moveOf = (i, due) => (i.source === 'work' ? { source: 'work', id: i.id, due } : { source: 'crm', id: i.clickup_id, change: i.change, due });

async function move(ctx, items, due) {
  const { x, today } = ctx;
  const usable = items.filter((i) => i.source === 'work' || i.clickup_id);
  if (!usable.length) { x.toast('Those can’t be moved from here. Open them to change their dates.', 'err'); return; }
  try {
    const r = await x.api('/api/work', { method: 'POST', body: { op: 'reschedule', moves: usable.map((i) => moveOf(i, due)) } });
    const failed = r.results.filter((m) => !m.ok);
    const where = due ? dayLabel(due, today, true) : 'the Inbox';
    x.toast(failed.length ? `Moved ${r.moved} to ${where}; ${failed.length} didn’t: ${failed[0].error}` : `Moved ${r.moved === 1 ? '' : `${r.moved} `}to ${where}.`, failed.length ? 'err' : undefined);
  } catch (e) { x.fail(e); return; }
  x.renderApp();
}

async function complete(ctx, i) {
  try {
    const r = await ctx.x.api('/api/work', { method: 'POST', body: { op: 'complete', id: i.id } });
    ctx.x.toast(r.item && r.item.next_id ? 'Done. The next one in the repeat is on the list.' : 'Done.');
  } catch (e) { ctx.x.fail(e); return; }
  ctx.x.renderApp();
}

async function setSomeday(ctx, i, on) {
  try { await ctx.x.api('/api/work', { method: 'POST', body: { op: 'someday', id: i.id, on } }); ctx.x.toast(on ? 'Put away for Someday.' : 'Back in the Inbox.'); }
  catch (e) { ctx.x.fail(e); return; }
  ctx.x.renderApp();
}

async function lineupSet(ctx, body) {
  try { await ctx.x.api('/api/work', { method: 'POST', body: { op: 'lineup', ...body } }); }
  catch (e) { ctx.x.fail(e); return; }
  ctx.x.renderApp();
}

function reorder(ctx, lineup, n) {
  const ids = lineup.map((l) => l.ref_id);
  [ids[n - 1], ids[n]] = [ids[n], ids[n - 1]];
  return lineupSet(ctx, { action: 'order', ids });
}

/* ---------- dialogs ---------- */

/** Move a set of items to one day (or clear their dates). */
function moveAll(ctx, items, title) {
  const { x, today } = ctx;
  const { h, modal, field } = x;
  const date = h('input', { type: 'date', value: nextMonday(today) });
  const quick = h('div', { class: 'btn-row start' }, [['Today', today], ['Tomorrow', addDays(today, 1)], ['This week', thisWeek(today)], ['Next week', nextMonday(today)]].map(([l, v]) => h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { date.value = v; } }, l)));
  modal({
    title, sub: `${items.length} item${items.length === 1 ? '' : 's'}`,
    body: [quick, field('Due on', date), h('p', { class: 'muted' }, 'CRM tasks and follow-ups move through Sales, so their activity log and ClickUp stay in step.')],
    submitLabel: 'Move them',
    onSubmit: async () => { if (!date.value) throw new Error('Pick a day.'); await move(ctx, items, date.value); }
  });
}

/** What's due on one day of the chart, with Move all and Spread. */
function dayDialog(ctx, day, items) {
  const { x, today } = ctx;
  const { h, modal, field } = x;
  if (!items.length) return;
  const date = h('input', { type: 'date', value: addDays(day, 1) });
  let close = null;
  close = modal({
    title: `${dayLabel(day, today, true)} · ${items.length} due`,
    body: [
      h('ul', { class: 'mw-list' }, items.map((i) => h('li', {}, [link(ctx, i), h('span', { class: 'muted' }, ` · ${i.where}`)]))),
      items.length > 1 ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { if (close) close(); spreadDialog(ctx, day, items); } }, 'Spread them over the week…') : null,
      field('Or move them all to', date)
    ],
    submitLabel: 'Move all',
    onSubmit: async () => { if (!date.value) throw new Error('Pick a day.'); await move(ctx, items, date.value); }
  });
}

/** A heavy day spread over that day and the next working days, most urgent first; shown before it's saved. */
function spreadDialog(ctx, day, items) {
  const { x, today } = ctx;
  const { h, modal } = x;
  const plan = spreadPlan(items, day);
  modal({
    title: `Spread ${dayLabel(day, today, true)} over the week`,
    sub: `${items.length} items, most urgent first, an even share a day`,
    body: h('ul', { class: 'mw-list' }, plan.map(({ item, day: to }) => h('li', {}, [h('b', {}, dayLabel(to, today, true)), ` · ${item.title}`]))),
    submitLabel: 'Spread them',
    onSubmit: async () => {
      const byDay = new Map();
      for (const p of plan) { if (!byDay.has(p.day)) byDay.set(p.day, []); byDay.get(p.day).push(p.item); }
      const moves = plan.filter((p) => p.item.source === 'work' || p.item.clickup_id).map((p) => moveOf(p.item, p.day));
      const r = await x.api('/api/work', { method: 'POST', body: { op: 'reschedule', moves } });
      x.toast(`Spread ${r.moved} over ${byDay.size} days.`);
      x.renderApp();
    }
  });
}

/** A list of things to open: decisions waiting on you, the office's tasks for you. */
function listDialog(ctx, title, items, total) {
  const { x } = ctx;
  const { h, modal } = x;
  modal({
    title, sub: total > items.length ? `${items.length} of ${total}` : `${total}`,
    body: h('ul', { class: 'mw-list' }, items.map((i) => h('li', {}, [
      i.url ? h('a', { href: i.url, target: /^https?:/.test(i.url) && !i.url.includes(location.host) ? '_blank' : null, rel: 'noopener noreferrer' }, i.name) : i.name,
      i.list ? h('span', { class: 'muted' }, ` · ${i.list}`) : null
    ]))),
    submitLabel: 'Close', cancel: false, onSubmit: async () => {}
  });
}

/** One item at a time: Today, This week, Next week, Someday, ☆ for the lineup, or Skip. Keys T W N S L K. */
function stepper(ctx, title, items) {
  const { x, today, ready } = ctx;
  const { h } = x;
  let n = 0; let changed = 0;
  const prev = document.activeElement;
  const body = h('div', { class: 'mw-step' });
  const box = h('div', { class: 'modal mw-stepper', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'mw-step-h', tabindex: '-1' });
  const back = h('div', { class: 'modal-back' }, box);
  const close = () => { back.remove(); if (prev && prev.focus) prev.focus(); if (changed) x.renderApp(); };
  const act = async (fn) => { try { await fn(); changed++; } catch (e) { x.fail(e); return; } n++; draw(); };
  const call = (bodyJson) => x.api('/api/work', { method: 'POST', body: bodyJson });
  const draw = () => {
    if (n >= items.length) { x.fill(body, h('p', {}, changed ? `All sorted: ${changed} changed.` : 'All sorted.'), h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: close }, 'Done'))); body.querySelector('button').focus(); return; }
    const i = items[n];
    const when = (day) => () => act(() => call({ op: 'reschedule', moves: [moveOf(i, day)] }));
    const btn = (key, label, fn, cls = 'btn-secondary') => h('button', { class: `btn ${cls}`, type: 'button', 'aria-keyshortcuts': key, onclick: fn }, [label, h('span', { class: 'mw-key' }, key)]);
    x.fill(body,
      h('p', { class: 'muted' }, `${n + 1} of ${items.length}`),
      h('h3', { class: 'mw-step-t' }, link(ctx, i)),
      h('p', { class: 'muted' }, [i.where, i.due_day ? ` · due ${dayLabel(i.due_day, today)}` : ' · no date', i.priority ? ` · ${i.priority}` : ''].join('')),
      h('div', { class: 'mw-step-btns' }, [
        btn('T', 'Today', when(today)),
        btn('W', 'This week', when(thisWeek(today))),
        btn('N', 'Next week', when(nextMonday(today))),
        i.source === 'work' && ready.someday && !i.due_day ? btn('S', 'Someday', () => act(() => call({ op: 'someday', id: i.id, on: true }))) : null,
        ready.lineup && !ctx.picked.has(i.id) ? btn('L', '☆ Lineup', () => act(() => call({ op: 'lineup', action: 'add', ref_id: i.id, source: i.source === 'work' ? 'work' : 'crm' }))) : null,
        btn('K', 'Skip', () => { n++; draw(); }, 'btn-link')
      ]),
      h('div', { class: 'modal-actions' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: close }, 'Stop here'))
    );
    box.focus();
  };
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { close(); return; }
    if (e.target && e.target.tagName === 'INPUT') return;
    const hit = [...body.querySelectorAll('[aria-keyshortcuts]')].find((b) => b.getAttribute('aria-keyshortcuts') === e.key.toUpperCase());
    if (hit && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); hit.click(); }
  });
  x.fill(box, h('h2', { id: 'mw-step-h' }, title), body);
  back.addEventListener('click', (e) => { if (e.target === back) close(); });
  document.body.appendChild(back);
  draw();
}
