/* A month calendar for MKC Core's Work (js/work.js), as in ClickUp's
 * Calendar view: items on the day they're due, a month at a time, with
 * Previous, Next and Today. Where the page allows it, an item can be
 * dragged to another day, or from the No due date tray onto a day. */

/** The browser's own day of a date as YYYY-MM-DD, or '' with none. */
export function dayKey(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// The first day of a week, 0 Sunday or 1 Monday (My Profile → Settings).
let WEEK_START = 0;
export function setWeekStart(week) { WEEK_START = week === 'mon' ? 1 : 0; }

/** The weeks shown for a month, from the week holding the 1st to the week holding the last day. */
export function monthWeeks(year, month, weekStart = WEEK_START) {
  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - ((first.getDay() - weekStart + 7) % 7));
  const last = new Date(year, month + 1, 0);
  const weeks = [];
  for (let d = start; d <= last;) {
    const week = [];
    for (let n = 0; n < 7; n++) {
      week.push({ key: dayKey(d), day: d.getDate(), inMonth: d.getMonth() === month });
      d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    }
    weeks.push(week);
  }
  return weeks;
}

/** The value to save as the new due date when an item moves to a day: the day alone, or the day at the item's own time. */
export function movedDue(item, key) {
  if (!item.due_at || !item.due_has_time) return key;
  const t = new Date(item.due_at);
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, t.getHours(), t.getMinutes()).toISOString();
}

// The month each calendar was on, kept while the app is open.
const MONTH = new Map();
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The month a calendar is on: { y, m }. */
export const shownMonth = (scope) => MONTH.get(scope) || { y: new Date().getFullYear(), m: new Date().getMonth() };

/** A month calendar. opts: scope (which calendar), items, chip(item) → element, onMove(item, dayKey or null to clear)
 *  when dragging is allowed, redraw() to draw it again after the month changes, and undated: true to show a No due date tray.
 *  Also: canMove(item) when only some can be dragged, tally(items shown) → the words beside the month, onDay(dayKey) for a
 *  + on each day, extra: more for its top line, foldPast: true to fold days gone by this month on a phone. */
export function monthCalendar(x, opts) {
  const { h } = x;
  const now = new Date();
  const at = shownMonth(opts.scope);
  const go = (y, m) => { const d = new Date(y, m, 1); MONTH.set(opts.scope, { y: d.getFullYear(), m: d.getMonth() }); opts.redraw(); };
  const today = dayKey(now);
  const byDay = new Map();
  for (const i of opts.items) {
    const k = dayKey(i.due_at);
    if (!k) continue;
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k).push(i);
  }
  const drag = typeof opts.onMove === 'function';
  const find = (id) => opts.items.find((i) => i.id === id);
  const card = (i) => {
    const el = opts.chip(i);
    if (drag && (!opts.canMove || opts.canMove(i))) {
      el.setAttribute('draggable', 'true');
      el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/x-work-item', i.id); e.dataTransfer.effectAllowed = 'move'; });
    }
    return el;
  };
  const dropOn = (el, key) => {
    if (!drag) return;
    el.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/x-work-item')) { e.preventDefault(); el.classList.add('cal-drop'); } });
    el.addEventListener('dragleave', () => el.classList.remove('cal-drop'));
    el.addEventListener('drop', (e) => {
      e.preventDefault();
      el.classList.remove('cal-drop');
      const item = find(e.dataTransfer.getData('text/x-work-item'));
      if (item && dayKey(item.due_at) !== key) opts.onMove(item, key || null);
    });
  };
  const tray = (el) => { dropOn(el, ''); return el; };
  const title = new Date(at.y, at.m, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const weeks = monthWeeks(at.y, at.m);
  const shownKeys = new Set(weeks.flat().map((c) => c.key));
  const inView = opts.items.filter((i) => shownKeys.has(dayKey(i.due_at)));
  const thisMonth = at.y === now.getFullYear() && at.m === now.getMonth();
  const past = opts.foldPast && thisMonth ? inView.filter((i) => dayKey(i.due_at) < today && Number(dayKey(i.due_at).slice(5, 7)) === at.m + 1).length : 0;
  const undated = opts.undated ? opts.items.filter((i) => !i.due_at) : [];
  const root = h('div', { class: `cal${past ? ' cal-folded' : ''}` }, [
    h('div', { class: 'cal-head' }, [
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': 'Previous month', onclick: () => go(at.y, at.m - 1) }, '‹'),
      h('h3', { 'aria-live': 'polite' }, [title, ' ', h('span', { class: 'muted' }, opts.tally ? opts.tally(inView) : `${inView.length} due`)]),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', 'aria-label': 'Next month', onclick: () => go(at.y, at.m + 1) }, '›'),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => go(now.getFullYear(), now.getMonth()) }, 'Today'),
      ...(opts.extra || [])
    ]),
    past ? h('button', { type: 'button', class: 'btn btn-link cal-unfold', onclick: () => root.classList.remove('cal-folded') }, 'Show earlier this month') : null,
    h('div', { class: 'cal-wrap' }, h('table', { class: 'cal-grid' }, [
      h('thead', {}, h('tr', {}, WEEKDAYS.map((_, n) => h('th', { scope: 'col' }, WEEKDAYS[(n + WEEK_START) % 7])))),
      h('tbody', {}, weeks.map((w) => h('tr', {}, w.map((c) => {
        const list = byDay.get(c.key) || [];
        const label = new Date(`${c.key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
        const td = h('td', {
          class: `cal-day${c.inMonth ? '' : ' cal-out'}${c.key === today ? ' cal-today' : ''}${c.key < today ? ' cal-past' : ''}${list.length ? '' : ' cal-empty'}`,
          'aria-label': `${label}, ${opts.tally ? opts.tally(list) : `${list.length} due`}`
        }, [
          h('div', { class: 'cal-num' }, [h('span', { class: 'cal-wd' }, `${WEEKDAYS[new Date(`${c.key}T12:00:00`).getDay()]} `), String(c.day), opts.onDay ? h('button', { type: 'button', class: 'cal-add', 'aria-label': `New event on ${label}`, onclick: () => opts.onDay(c.key) }, '+') : null]),
          ...list.map(card)
        ]);
        dropOn(td, c.key);
        return td;
      }))))
    ])),
    opts.undated ? tray(h('section', { class: 'cal-undated', 'aria-label': 'No due date' }, [
      h('h3', {}, ['No due date ', h('span', { class: 'muted' }, String(undated.length))]),
      undated.length ? h('div', { class: 'cal-tray' }, undated.map(card)) : h('div', { class: 'muted' }, 'Every item shown has a due date.'),
      drag ? h('p', { class: 'muted cal-hint' }, 'Drag an item onto a day to give it that due date, or back here to clear it.') : null
    ])) : null
  ]);
  return root;
}
