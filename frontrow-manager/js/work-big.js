/* Big Projects (#/work/big): the few projects that matter most, on one
 * timeline against today, each with its goal, end date, milestones and what
 * waits on MK. Everything is counted from the work itself (lib/work-big.js).
 * Under them, what Core or an assistant thinks is one too; a person decides. */

import { timeline, milestoneList, pill, shortDay, addDays, between } from './work-timeline.js';
import { editDashboard } from './work-dashboard.js';

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const enc = encodeURIComponent;

/** Another project's milestones as a starting point: the same names, the same days apart, from today. */
export function copyPlan(from, today) {
  const start = from.starts_on || (from.milestones[0] || {}).due_on || today;
  return { ends_on: from.ends_on ? addDays(today, Math.max(1, between(start, from.ends_on))) : null, milestones: from.milestones.map((m) => ({ title: m.title, due_on: addDays(today, Math.max(1, between(start, m.due_on))), counts: null })) };
}

export async function viewBig(main, seq, x) {
  const { h, fill, pageHead, badge } = x;
  document.title = 'Big Projects · Work · MKC Core';
  let d;
  try { d = await x.api('/api/work?view=big'); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const full = d.used >= d.max;
  const who = d.mine ? 'you' : 'MK';
  const open = async (id, preset) => { try { await editDashboard(x, await x.api(`/api/work?view=dashboard&setup=1&id=${enc(id)}`), { big: true, ...preset }); } catch (e) { x.fail(e); } };

  const card = (p) => h('section', { class: 'card wb', 'aria-label': p.name }, [
    h('div', { class: 'wb-head' }, [
      h('div', {}, [
        h('h2', {}, h('a', { href: `#/work/p/${p.id}` }, p.name)),
        h('p', { class: 'wb-sub' }, [p.state ? pill(h, p.state) : null, p.ends_on ? h('span', {}, `Ends ${shortDay(p.ends_on, d.today)} · ${p.days_left < 0 ? `${plural(-p.days_left, 'day')} past` : p.days_left === 0 ? 'last day' : `${plural(p.days_left, 'day')} left`}`) : null, p.dates_draft ? badge('Draft dates', 'draft') : null])
      ]),
      d.may_edit ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Edit ${p.name}`, onclick: () => open(p.id) }, 'Edit') : null
    ]),
    p.goal ? h('p', { class: 'wb-goal' }, p.goal) : null,
    milestoneList(x, p.milestones, d.today),
    h('dl', { class: 'wb-facts' }, [
      h('div', {}, [h('dt', {}, `Waits on ${who}`), h('dd', {}, p.waits.count
        ? [...p.waits.items.map((i) => h('a', { href: `#/work/i/${i.id}` }, i.title)), p.waits.count > p.waits.items.length ? h('span', { class: 'muted' }, `and ${p.waits.count - p.waits.items.length} more`) : null]
        : 'Nothing')]),
      h('div', {}, [h('dt', {}, 'Last finished'), h('dd', {}, p.last ? [h('a', { href: `#/work/i/${p.last.id}` }, p.last.title), h('span', { class: 'muted' }, x.fmtDate(p.last.completed_at))] : 'Nothing yet')])
    ])
  ]);

  const hints = h('div', {});
  const add = d.may_edit ? h('button', { class: 'btn btn-primary', type: 'button', 'data-tour': 'work-big-add', disabled: full || null, title: full ? `Big Projects holds ${d.max}. Take one off first.` : null, onclick: () => pick(x, d, open) }, 'Add a Big Project') : null;
  fill(main,
    pageHead('Big Projects', `The few that matter most, ${d.max} at most. Finished work moves them along by itself.`, [add], [h('a', { href: '#/work' }, 'Work'), ' › ', 'Big Projects']),
    d.projects.length
      ? h('div', { class: 'wb-page', 'data-tour': 'work-big' }, [timeline(x, d.projects.map((p) => ({ ...p, href: `#/work/p/${p.id}` })), d.today), h('div', { class: 'wb-cards' }, d.projects.map(card))])
      : h('div', { class: 'empty' }, d.may_edit ? 'No big projects yet. Add one: a goal, an end date and three to five milestones.' : 'No big projects yet.'),
    hints);
  if (!d.may_edit) return;
  // What is suggested comes after the page, so the page never waits for it.
  let s;
  try { s = await x.api('/api/work?view=big_pick'); } catch { return; }
  if (!x.stale(seq)) suggestions(x, hints, d, s, open);
}

function suggestions(x, box, d, s, open) {
  const { h, fill } = x;
  const likely = [...s.ideas.map((i) => ({ ...i, idea: true })), ...s.lists.filter((l) => l.likely)];
  if (!likely.length || !s.test) { fill(box); return; }
  const full = d.used >= d.max;
  const no = async (i) => {
    try {
      await x.api('/api/work', { method: 'POST', body: i.idea ? { op: 'complete', id: i.id } : { op: 'dashboard', project: i.id, not_big: true } });
      x.toast(`Fine, “${i.name}” won’t be suggested again.`);
      x.renderApp();
    } catch (e) { x.fail(e); }
  };
  fill(box, h('section', { class: 'card wb-hints', 'aria-label': 'Suggested', 'data-tour': 'work-big-suggested' }, [
    h('h2', {}, ['Suggested ', h('span', { class: 'muted' }, String(likely.length))]),
    h('ul', {}, likely.map((i) => h('li', {}, [
      h('div', {}, [
        i.idea ? h('b', {}, i.name) : h('a', { href: `#/work/p/${i.id}` }, i.name),
        h('p', { class: 'muted' }, [`${plural(i.weeks, 'week')} going · ${plural(i.tasks, 'open task')}`, i.waiting ? ` · ${i.waiting} waits for it` : ''].join('')),
        i.goal ? h('p', {}, i.goal) : null
      ]),
      h('div', { class: 'wb-act' }, [
        h('button', { type: 'button', class: 'btn btn-secondary btn-sm', disabled: full || null, 'aria-label': `Set up ${i.name}`, onclick: () => (i.idea ? fromIdea(x, d, i) : open(i.id)) }, 'Set It Up'),
        h('button', { type: 'button', class: 'btn btn-link btn-sm', 'aria-label': `${i.name} is not a big project`, onclick: () => no(i) }, 'Not a big project')
      ])
    ]))),
    h('details', {}, [h('summary', {}, 'How Core decides'), h('ul', { class: 'wb-test' }, s.test.words.map((w) => h('li', {}, w)))])
  ]));
}

/** An assistant's suggestion has no list yet: one is made when its settings are saved, and the suggestion is closed. */
function fromIdea(x, d, idea) {
  let made = null;
  editDashboard(x, { project: { id: null, name: idea.name, statuses: [] }, lists: [], sources: [], settings: { goal: idea.goal, ends_on: null, metrics: [], milestones: [], title: '' }, today: d.today }, {
    big: true,
    before: async () => {
      if (!made) made = (await x.api('/api/work', { method: 'POST', body: { op: 'project', space: idea.space, name: idea.name, kind: 'tasks' } })).project;
      return made.id;
    },
    after: () => x.api('/api/work', { method: 'POST', body: { op: 'complete', id: idea.id } })
  });
}

/** Choose the list, and if wanted another project's milestones to start from. */
async function pick(x, d, open) {
  const { h, field, modal } = x;
  let s;
  try { s = await x.api('/api/work?view=big_pick'); } catch (e) { x.fail(e); return; }
  if (!s.lists.length) { x.toast('There’s no list to pick. Make one with + New first.', 'err'); return; }
  const opt = (l) => h('option', { value: l.id }, `${l.name} (${l.space})`);
  const likely = s.lists.filter((l) => l.likely); const rest = s.lists.filter((l) => !l.likely);
  const list = h('select', {}, [likely.length ? h('optgroup', { label: 'Suggested' }, likely.map(opt)) : null, h('optgroup', { label: likely.length ? 'Other lists' : 'Lists' }, rest.map(opt))]);
  const copy = h('select', {}, [h('option', { value: '' }, 'Nothing, start fresh'), ...d.projects.map((p) => h('option', { value: p.id }, p.name))]);
  modal({
    title: 'Add a Big Project', sub: 'Pick the list its work is on. Nothing moves, and the list stays as it is.', submitLabel: 'Next',
    body: [field('List', list), d.projects.length ? field('Copy milestones from', copy, 'The same names, the same days apart, starting today. You can change them all.') : null],
    onSubmit: async () => {
      const from = d.projects.find((p) => p.id === copy.value);
      const id = list.value;
      setTimeout(() => open(id, from ? { copy: copyPlan(from, d.today) } : {}), 0);
    }
  });
}
