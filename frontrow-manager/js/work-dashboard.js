/* A project's dashboard (lib/work-dashboard.js, sql/052): the goal and its end
 * date, progress from the project's own items, the numbers its owner picked,
 * what waits on MK, what is blocked and what was finished lately. work.js
 * shows it as one more view of a project, beside List, Board and Calendar. */

import { timeline, milestoneList, milestoneEditor } from './work-timeline.js';

const HEX = /^#[0-9a-f]{6}$/i;
const colorOf = (c) => (HEX.test(c || '') ? c : '#87909e');
const MAX = 6;
const UNITS = [['', 'No unit'], ['$', '$'], ['%', '%'], ['h', 'Hours']];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A day kept as YYYY-MM-DD, as people say it. */
const dayText = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(d.slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) });
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function leftText(n) {
  if (n === null || n === undefined) return '';
  if (n === 0) return 'last day';
  return n > 0 ? `${plural(n, 'day')} left` : `${plural(-n, 'day')} past`;
}
export function figure(value, unit) {
  if (value === null || value === undefined) return '—';
  const n = Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (unit === '$') return value < 0 ? `−$${n.slice(1)}` : `$${n}`;
  return unit === '%' ? `${n}%` : unit === 'h' ? `${n} h` : n;
}

/** The dashboard of project pid. href(itemId) is where an item opens; onEdit opens its settings;
 *  stale() says the page has moved on, so a late answer isn't drawn over it. */
export async function drawDashboard(box, x, { pid, openId, stale, href, onEdit }) {
  const { h, fill } = x;
  fill(box, h('div', { class: 'loading' }, 'Loading…'));
  let d;
  try { d = await x.api(`/api/work?view=dashboard&id=${encodeURIComponent(pid)}`); }
  catch (e) { if (!stale()) x.showError(box, e); return; }
  if (stale()) return;
  const p = d.progress;
  const share = p.total ? Math.round((p.finished / p.total) * 100) : 0;
  const some = p.by_status.filter((s) => s.count);

  const top = h('section', { class: 'card wd-top', 'aria-label': 'Goal and progress' }, [
    h('div', { class: 'wd-goal' }, [
      h('div', {}, [
        h('h2', {}, 'Goal'),
        d.settings.goal ? h('p', { class: 'wd-goal-text' }, d.settings.goal) : h('p', { class: 'muted' }, d.may_edit ? 'No goal written yet. Edit adds one.' : 'No goal written yet.'),
        d.settings.ends_on ? h('p', { class: `wd-ends${d.days_left < 0 && p.finished < p.total ? ' wd-late' : ''}` }, `Ends ${dayText(d.settings.ends_on)} · ${leftText(d.days_left)}`) : null
      ]),
      d.may_edit ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-tour': 'work-dashboard-edit', onclick: () => onEdit(d) }, 'Edit') : null
    ]),
    h('div', { class: 'wd-progress' }, [
      h('p', {}, p.total ? [h('b', {}, `${p.finished} of ${p.total}`), ` finished (${share}%)`, p.overdue ? h('span', { class: 'wd-late' }, ` · ${p.overdue} overdue`) : null] : 'Nothing on this project yet.'),
      p.total ? h('div', { class: 'wd-bar', 'aria-hidden': 'true' }, some.map((s) => h('span', { style: `flex-grow:${s.count};background:${colorOf(s.color)}`, title: `${s.name}: ${s.count}` }))) : null,
      p.total ? h('ul', { class: 'wd-key' }, p.by_status.map((s) => h('li', {}, [h('span', { class: 'wk-dot', style: `background:${colorOf(s.color)}`, 'aria-hidden': 'true' }), `${s.name} `, h('b', {}, String(s.count))]))) : null
    ])
  ]);

  const tiles = d.metrics.length ? h('ul', { class: 'wd-tiles', 'aria-label': 'Numbers' }, d.metrics.map((m) => h('li', { class: 'wd-tile' }, [
    h('span', { class: 'wd-label' }, m.label),
    h('b', {}, figure(m.value, m.unit)),
    m.target ? h('span', { class: 'wd-note' }, `of ${figure(m.target, m.unit)}`) : null,
    m.target > 0 && m.value !== null ? h('span', { class: 'wd-meter', 'aria-hidden': 'true' }, h('span', { style: `width:${Math.max(0, Math.min(100, (m.value / m.target) * 100))}%` })) : null,
    m.as_of ? h('span', { class: 'wd-note' }, `Typed, true on ${dayText(m.as_of)}`) : null
  ]))) : null;

  const list = (title, group, empty, meta, note) => h('section', { class: 'card wd-list', 'aria-label': title }, [
    h('h2', {}, [title, ' ', h('span', { class: 'muted' }, String(group.count))]),
    group.items.length ? h('ul', {}, group.items.map((i) => h('li', { class: i.id === openId ? 'wk-open' : null }, [
      h('a', { href: href(i.id), 'aria-current': i.id === openId ? 'true' : null }, i.title),
      ...meta(i)
    ]))) : h('p', { class: 'muted' }, empty),
    group.count > group.items.length ? h('p', { class: 'muted' }, `${group.count - group.items.length} more in the list.`) : null,
    note || null
  ]);
  const due = (i) => (i.due_at ? h('span', { class: `wk-due${new Date(i.due_at) < new Date() ? ' wk-late' : ''}` }, `Due ${x.fmtDate(i.due_at, i.due_has_time)}`) : null);
  const who = d.mine ? 'you' : 'MK';
  fill(box, h('div', { class: 'wd', 'data-tour': 'work-dashboard' }, [
    top,
    d.timeline ? timeline(x, [{ id: pid, name: d.project.name, ...d.timeline }], d.timeline.today) : null,
    d.timeline ? h('section', { class: 'card', 'aria-label': 'Milestones' }, [h('h2', {}, 'Milestones'), milestoneList(x, d.timeline.milestones, d.timeline.today)]) : null,
    tiles,
    h('div', { class: 'wd-cols' }, [
      list(`Waits on ${who}`, d.waits, `Nothing waits on ${who}.`, (i) => [i.why ? h('p', {}, [i.why, i.questions > 1 ? ` (and ${plural(i.questions - 1, 'more question')})` : ''].join('')) : null, h('p', { class: 'muted' }, [i.status, due(i) ? ' · ' : null, due(i)])]),
      list('Blocked', d.blocked, 'Nothing is blocked.', (i) => [i.why ? h('p', {}, i.why) : null, h('p', { class: 'muted' }, [i.status, due(i) ? ' · ' : null, due(i)])]),
      list(`Finished in the last ${d.lately.days} days`, d.lately, 'Nothing finished lately.', (i) => [h('p', { class: 'muted' }, `${i.status} · ${x.fmtDate(i.completed_at)}`)])
    ])
  ]));
}

/** The dashboard's settings: the goal, the end date, up to five milestones, up to six numbers, and whether
 *  it shows, here and on Big Projects. d is what drawDashboard read. how: { big: start with Big Projects on,
 *  copy: { ends_on, milestones } to start from, before(): the list's id when it is made on saving, after() }. */
export async function editDashboard(x, d, how = {}) {
  const project = d.project;
  const { h, fill, field, modal } = x;
  const post = (body) => x.api('/api/work', { method: 'POST', body: { op: 'dashboard', project: project.id, ...body } });
  const plan = !d.settings.milestones.length && how.copy ? how.copy : d.settings;
  const goal = h('textarea', { rows: 3, maxlength: 500 }, d.settings.goal);
  const ends = h('input', { type: 'date', value: d.settings.ends_on || plan.ends_on || '' });
  const steps = milestoneEditor(x, { milestones: plan.milestones, lists: d.lists || [], own: project.id, today: localDay() });
  const big = h('input', { type: 'checkbox', checked: Boolean(how.big || d.settings.big) });
  const name = h('input', { type: 'text', maxlength: 60, value: d.settings.title || '', placeholder: project.name });
  const shown = h('input', { type: 'checkbox', checked: true });
  let rows = d.settings.metrics.map((m) => ({ ...m }));
  const box = h('div', { class: 'wd-edit' });
  const named = (id) => (d.sources.find((s) => s.id === id) || {}).label || '';

  function draw() {
    fill(box,
      ...rows.map((m, n) => {
        const nth = `Number ${n + 1}`;
        const label = h('input', { type: 'text', maxlength: 40, value: m.label || '', placeholder: named(m.source), 'aria-label': `${nth}: its name`, oninput: (e) => { m.label = e.target.value; } });
        const source = h('select', {
          'aria-label': `${nth}: where it comes from`,
          onchange: (e) => { if (!m.label || m.label === named(m.source)) m.label = ''; m.source = e.target.value; if (m.source === 'typed' && !m.as_of) m.as_of = localDay(); draw(); }
        }, d.sources.map((s) => h('option', { value: s.id }, s.label)));
        source.value = m.source;
        const target = h('input', { type: 'number', step: 'any', value: m.target ?? '', 'aria-label': `${nth}: target, if it has one`, placeholder: 'Target', oninput: (e) => { m.target = e.target.value; } });
        const extra = m.source === 'status'
          ? h('div', { class: 'wd-statuses', role: 'group', 'aria-label': `${nth}: which statuses` }, d.project.statuses.map((s) => {
            const key = s.name.toLowerCase();
            return h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', checked: (m.statuses || []).includes(key), onchange: (e) => { m.statuses = e.target.checked ? [...(m.statuses || []), key] : (m.statuses || []).filter((k) => k !== key); } }), ` ${s.name}`]);
          }))
          : m.source === 'typed'
            ? h('div', { class: 'wd-typed' }, [
              h('input', { type: 'number', step: 'any', value: m.value ?? '', placeholder: 'Number', 'aria-label': `${nth}: the number`, oninput: (e) => { m.value = e.target.value; } }),
              h('select', { value: m.unit || '', 'aria-label': `${nth}: unit`, onchange: (e) => { m.unit = e.target.value; } }, UNITS.map(([v, l]) => h('option', { value: v }, l))),
              h('input', { type: 'date', value: m.as_of || '', 'aria-label': `${nth}: the day it was true`, oninput: (e) => { m.as_of = e.target.value; } })
            ])
            : null;
        return h('div', { class: 'wd-row' }, [
          h('div', { class: 'wd-row-main' }, [source, label, target, h('button', { type: 'button', class: 'btn btn-link btn-sm', 'aria-label': `Remove number ${n + 1}`, onclick: () => { rows = rows.filter((r) => r !== m); draw(); } }, 'Remove')]),
          extra
        ]);
      }),
      rows.length < MAX
        ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { rows.push({ source: 'status', label: '', statuses: [] }); draw(); const all = box.querySelectorAll('.wd-row select'); if (all.length) all[all.length - 1].focus(); } }, 'Add a number')
        : h('p', { class: 'muted' }, `That’s all ${MAX}. Remove one to add another.`));
  }
  draw();
  modal({
    title: `${how.big ? 'Big project' : 'Dashboard'}: ${project.name}`,
    sub: 'Everyone who can open this project sees it. Progress, what waits, what’s blocked and what was finished come from the items by themselves.',
    body: [
      field('Goal', goal, null, how.big ? null : '(optional)'), field('End date', ends, null, how.big ? null : '(optional)'),
      h('div', { class: 'field', 'data-tour': 'work-milestones' }, [h('div', { class: 'wd-h' }, 'Milestones'), h('p', { class: 'hint' }, 'Up to 5, each with a day. One that counts work finishes by itself when that work does.'), steps.el]),
      h('label', { class: 'check-row' }, [big, ' Show on Big Projects (needs a goal, an end date and 3 to 5 milestones)']),
      field('Name on Big Projects', name, null, '(optional)'),
      !d.sources.length ? null : h('div', { class: 'field' }, [h('div', { class: 'wd-h' }, 'Numbers'), h('p', { class: 'hint' }, `Up to ${MAX}. Core counts each one, or you type it with the day it was true.`), box]),
      h('label', { class: 'check-row' }, [shown, ' Show the dashboard on this project'])
    ],
    onSubmit: async () => {
      const made = steps.value();
      if (how.before) {
        // Its list is only made once the rest is filled in, so a half-filled form leaves nothing behind.
        if (!goal.value.trim() || !ends.value || made.length < 3 || made.some((m) => !m.title.trim() || !m.due_on)) throw new Error('A big project needs a goal, an end date and 3 to 5 milestones, each with a name and a day.');
        project.id = await how.before();
      }
      await post({ on: shown.checked, big: big.checked, title: name.value.trim(), milestones: made, goal: goal.value.trim(), ends_on: ends.value || null, metrics: rows.map((m) => ({ ...m, target: m.target === '' ? null : m.target })) });
      if (how.after) await how.after().catch(() => {});
      x.toast(shown.checked ? (big.checked ? 'Saved. It’s on Big Projects.' : 'Dashboard saved.') : 'Dashboard turned off. Its goal and numbers are kept.');
      x.renderApp();
    }
  });
}

/** Turns it on with a few numbers to start from, then opens its settings. */
export async function startDashboard(x, project) {
  try {
    await x.api('/api/work', { method: 'POST', body: { op: 'dashboard', project: project.id, on: true } });
    x.renderApp();
    await editDashboard(x, await x.api(`/api/work?view=dashboard&id=${encodeURIComponent(project.id)}`));
  } catch (e) { x.fail(e); }
}
