/* The timeline and milestones of a project (lib/work-milestones.js): one chart
 * for one project or for all the big ones, the list of milestones under it,
 * and the rows that set them up. Used by a project's dashboard
 * (js/work-dashboard.js) and by Big Projects (js/work-big.js). */

const DAY = 864e5;
const at = (day) => Date.parse(`${day}T12:00:00Z`);
export const addDays = (day, n) => new Date(at(day) + n * DAY).toISOString().slice(0, 10);
export const between = (a, b) => Math.round((at(b) - at(a)) / DAY);
const say = (day, opts) => new Date(at(day)).toLocaleDateString('en-US', { timeZone: 'UTC', ...opts });
export const shortDay = (day, today) => say(day, { month: 'short', day: 'numeric', ...(today && day.slice(0, 4) !== today.slice(0, 4) && Math.abs(between(today, day)) > 300 ? { year: 'numeric' } : {}) });
const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

export const STATES = { done: 'Done', pace: 'On pace', late: 'Late', next: 'Coming up' };

/** One line on where a milestone stands, for its row and for the dot on the chart. */
export function standingText(m, today) {
  const count = m.total ? `${m.finished} of ${m.total} finished` : '';
  if (m.state === 'done') return m.done_on ? `Finished ${shortDay(m.done_on, today)}` : 'Finished';
  const when = m.days_left < 0 ? `${plural(-m.days_left, 'day')} past` : m.days_left === 0 ? 'due today' : `${plural(m.days_left, 'day')} left`;
  const need = m.state === 'late' && m.expected ? `, about ${m.expected} expected by now` : '';
  const empty = m.counts && !m.total ? 'nothing in it to count yet' : '';
  return [when, (count || empty) + need].filter(Boolean).join(' · ');
}

/** Moves marks that would touch apart, in percent, keeping their order and staying between 0 and 100. */
export function spread(at100, gap) {
  const out = [...at100];
  for (let i = 1; i < out.length; i++) out[i] = Math.max(out[i], out[i - 1] + gap);
  for (let i = out.length - 1, top = 100; i >= 0; i--, top = out[i + 1] - gap) out[i] = Math.min(out[i], top);
  return out.map((v) => Math.max(0, v));
}

/** The first days of the months between two days, thinned so that at most `most` are named. */
export function months(from, to, most = 6) {
  const out = [];
  const d = new Date(`${from.slice(0, 7)}-01T12:00:00Z`);
  for (d.setUTCMonth(d.getUTCMonth() + 1); d.toISOString().slice(0, 10) <= to; d.setUTCMonth(d.getUTCMonth() + 1)) out.push(d.toISOString().slice(0, 10));
  const every = Math.ceil(out.length / most) || 1;
  return out.filter((_, n) => n % every === 0);
}

const mark = (h, m, n, attrs = {}, tag = 'span') => h(tag, { class: `wt-mark wt-${m.state}`, ...attrs }, m.state === 'done' ? '✓' : String(n + 1));
export const pill = (h, state) => h('span', { class: `wt-pill wt-pill-${state}` }, [h('span', { class: `wt-key wt-${state}`, 'aria-hidden': 'true' }), STATES[state]]);

/** rows: [{ id, name, href?, starts_on, ends_on, milestones }], all on one line of time with today across it. */
export function timeline(x, rows, today) {
  const { h } = x;
  const days = rows.flatMap((r) => [r.starts_on || today, r.ends_on || today, ...r.milestones.map((m) => m.due_on)]);
  const from = [...days, today].sort()[0];
  const to = [...days, today].sort().pop();
  const span = Math.max(1, between(from, to));
  const pos = (day) => (between(from, day) / span) * 100;
  const shown = new Set(rows.flatMap((r) => r.milestones.map((m) => m.state)));
  const now = pos(today);
  const line = () => h('span', { class: 'wt-today', style: `left:${now}%`, 'aria-hidden': 'true' });
  const track = (r) => {
    const a = pos(r.starts_on || from); const b = pos(r.ends_on || to);
    const marks = r.milestones.map((m, n) => {
      const p = pos(m.due_on);
      const el = mark(h, m, n, { type: 'button', style: `left:${p}%`, 'aria-label': `Milestone ${n + 1}: ${m.title}. ${shortDay(m.due_on, today)}. ${STATES[m.state]}. ${standingText(m, today)}` }, 'button');
      el.append(h('span', { class: `wt-tip${p < 35 ? ' wt-tip-l' : p > 65 ? ' wt-tip-r' : ''}`, 'aria-hidden': 'true' }, [h('b', {}, m.title), `${shortDay(m.due_on, today)} · ${STATES[m.state]}`, h('br'), standingText(m, today)]));
      return el;
    });
    const el = h('div', { class: 'wt-track' }, [
      h('span', { class: 'wt-line', style: `left:${a}%;width:${Math.max(0, b - a)}%`, 'aria-hidden': 'true' }),
      now > a ? h('span', { class: 'wt-line wt-gone', style: `left:${a}%;width:${Math.min(now, b) - a}%`, 'aria-hidden': 'true' }) : null,
      line(), ...marks
    ]);
    // Marks a few days apart would sit on each other on a phone.
    const place = () => { if (el.clientWidth) spread(r.milestones.map((m) => pos(m.due_on)), (26 / el.clientWidth) * 100).forEach((v, n) => { marks[n].style.left = `${v}%`; }); };
    if (typeof ResizeObserver === 'function') new ResizeObserver(place).observe(el);
    return el;
  };
  return h('section', { class: 'card wt', 'aria-label': 'Timeline', 'data-tour': 'work-timeline' }, [
    h('div', { class: 'wt-head' }, [
      h('h2', {}, 'Timeline'),
      h('ul', { class: 'wt-legend', 'aria-label': 'What the marks mean' }, Object.keys(STATES).filter((s) => shown.has(s)).map((s) => h('li', {}, pill(h, s))))
    ]),
    h('div', { class: 'wt-rows' }, [
      h('div', { class: 'wt-row wt-now', 'aria-hidden': 'true' }, [rows.length > 1 ? h('span', { class: 'wt-name' }) : null, h('div', { class: 'wt-track' }, h('span', { class: `wt-now-text${now < 12 ? ' wt-now-l' : now > 88 ? ' wt-now-r' : ''}`, style: `left:${now}%` }, `Today, ${shortDay(today)}`))]),
      ...rows.map((r) => h('div', { class: 'wt-row' }, [
        rows.length > 1 ? h('div', { class: 'wt-name' }, r.href ? h('a', { href: r.href }, r.name) : r.name) : null, track(r)
      ])),
      h('div', { class: 'wt-row wt-axis', 'aria-hidden': 'true' }, [
        rows.length > 1 ? h('span', { class: 'wt-name' }) : null,
        h('div', { class: 'wt-track' }, months(from, to).filter((d) => pos(d) < 97).map((d) => h('span', { style: `left:${pos(d)}%` }, say(d, { month: 'short', ...(d.slice(5, 7) === '01' ? { year: 'numeric' } : {}) }))))
      ])
    ])
  ]);
}

/** The milestones in order, each with its day and where it stands. */
export function milestoneList(x, milestones, today) {
  const { h } = x;
  return h('ol', { class: 'wt-list' }, milestones.map((m, n) => h('li', {}, [
    mark(h, m, n, { 'aria-hidden': 'true' }),
    h('div', {}, [h('p', { class: 'wt-title' }, m.title), h('p', { class: 'muted' }, `${m.state === 'done' ? 'Set for' : 'By'} ${shortDay(m.due_on, today)} · ${standingText(m, today)}`)]),
    pill(h, m.state)
  ])));
}

/** The rows that set milestones up. lists: the project's space's lists; own: its own list.
 *  Returns { el, value() }: value() is what the server keeps. */
export function milestoneEditor(x, { milestones, lists, own, most = 5, today }) {
  const { h, fill } = x;
  let rows = milestones.map((m) => ({ title: m.title, due_on: m.due_on, done_on: m.done_on || null, by: m.counts ? (m.counts.list ? `list:${m.counts.list}` : 'label') : '', label: (m.counts && m.counts.label) || '', status: (m.counts && m.counts.status) || '' }));
  const el = h('div', { class: 'wd-edit' });
  const sorted = [...lists].sort((a, b) => (b.id === own) - (a.id === own));
  function draw() {
    fill(el, ...rows.map((m, n) => {
      const nth = `Milestone ${n + 1}`;
      const list = m.by.startsWith('list:') ? lists.find((l) => l.id === m.by.slice(5)) : null;
      const by = h('select', { 'aria-label': `${nth}: how it gets finished`, onchange: (e) => { m.by = e.target.value; m.status = ''; draw(); } }, [
        h('option', { value: '' }, 'I tick it when it’s done'),
        h('option', { value: 'label' }, 'When everything with a label is finished'),
        h('optgroup', { label: 'When everything in a list is finished' }, sorted.map((l) => h('option', { value: `list:${l.id}` }, l.id === own ? `${l.name} (this list)` : l.name)))
      ]);
      by.value = m.by;
      let extra = null;
      if (list) {
        const s = h('select', { 'aria-label': `${nth}: what counts as finished`, onchange: (e) => { m.status = e.target.value; } }, [h('option', { value: '' }, 'Any finished status counts'), ...list.statuses.map((name) => h('option', { value: name }, `Only “${name}” counts`))]);
        s.value = m.status; extra = s;
      } else if (m.by === 'label') {
        extra = h('input', { type: 'text', maxlength: 40, value: m.label, placeholder: 'The label, like spring-launch', 'aria-label': `${nth}: the label`, oninput: (e) => { m.label = e.target.value; } });
      } else {
        extra = h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', checked: Boolean(m.done_on), onchange: (e) => { m.done_on = e.target.checked ? today : null; } }), ' Done']);
      }
      return h('div', { class: 'wd-row' }, [
        h('div', { class: 'wt-edit-main' }, [
          h('input', { type: 'text', maxlength: 90, value: m.title, placeholder: 'What will be true', 'aria-label': `${nth}: its name`, oninput: (e) => { m.title = e.target.value; } }),
          h('input', { type: 'date', value: m.due_on || '', 'aria-label': `${nth}: its day`, oninput: (e) => { m.due_on = e.target.value; } }),
          h('button', { type: 'button', class: 'btn btn-link btn-sm', 'aria-label': `Remove milestone ${n + 1}`, onclick: () => { rows = rows.filter((r) => r !== m); draw(); } }, 'Remove')
        ]),
        h('div', { class: 'wt-edit-by' }, [by, extra])
      ]);
    }), rows.length < most
      ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { rows.push({ title: '', due_on: '', done_on: null, by: '', label: '', status: '' }); draw(); const all = el.querySelectorAll('.wt-edit-main input[type=text]'); all[all.length - 1].focus(); } }, 'Add a milestone')
      : h('p', { class: 'muted' }, `That’s all ${most}. Remove one to add another.`));
  }
  draw();
  return { el, value: () => rows.map((m) => ({ title: m.title, due_on: m.due_on, ...(m.by === 'label' ? { counts: { label: m.label } } : m.by ? { counts: { list: m.by.slice(5), ...(m.status ? { status: m.status } : {}) } } : { done_on: m.done_on }) })) };
}
