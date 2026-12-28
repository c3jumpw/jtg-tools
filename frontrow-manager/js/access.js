/* MKC Core — who opens what (Team → Access, super admins). One row for each
 * person and each assistant, one switch for each part (js/parts.js), and the
 * ready-made choices.
 *
 *   viewAccess(main, seq, x)   the screen, at #/team/access
 *   partPicker(x, preset)      the same switches in a form: someone new, or a preview
 *
 * The role still decides what they may do in a part. The server keeps every
 * rule here (lib/parts.js, lib/switches.js); a change works at once, even in
 * the middle of what they're doing. */
import { PARTS, PRESETS, presetOf, roleUses } from './parts.js';

const flip = (x, label, on, change, disabled = false) => {
  const box = x.h('input', { type: 'checkbox', checked: Boolean(on), disabled, 'aria-label': label, onchange: () => change(box) });
  return x.h('span', { class: 'st-switch ac-switch' }, [box, x.h('span', { 'aria-hidden': 'true' })]);
};
const options = (x) => PRESETS.map((p) => x.h('option', { value: p.id }, p.label));

/** Switches in a form. preset: the ready-made choice it opens on, or '' to make them choose. */
export function partPicker(x, preset) {
  const { h, fill } = x;
  let on = new Set((PRESETS.find((p) => p.id === preset) || { on: [] }).on), touched = Boolean(preset);
  const values = () => Object.fromEntries(PARTS.map((p) => [p.id, on.has(p.id)]));
  const sel = h('select', { 'aria-label': 'A ready-made choice', onchange: () => { const p = PRESETS.find((y) => y.id === sel.value); if (p) { on = new Set(p.on); touched = true; draw(); } } });
  const list = h('div', { class: 'ac-picks' });
  const draw = () => {
    const now = touched ? presetOf(values()) : null;
    fill(sel, now ? null : h('option', { value: '' }, touched ? 'Your Own Choice' : 'Choose…'), options(x));
    sel.value = now ? now.id : '';
    fill(list, PARTS.map((p) => h('label', { class: 'ac-pick' }, [
      flip(x, p.label, on.has(p.id), (box) => { if (box.checked) on.add(p.id); else on.delete(p.id); touched = true; draw(); }),
      h('span', {}, [h('b', {}, p.label), h('span', { class: 'muted' }, p.what)])
    ])));
  };
  draw();
  return { el: h('div', { class: 'ac-picker' }, [sel, list]), values, chosen: () => touched && on.size > 0, wanted: () => (on.size === PARTS.length ? undefined : [...on]) };
}

export async function viewAccess(main, seq, x) {
  const { h, fill } = x;
  document.title = 'Access · MKC Core';
  fill(main, h('div', { class: 'loading' }, 'Loading…'));
  let d;
  try { d = await x.api('/api/team'); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const mine = x.me().personId;
  const head = x.pageHead('Access', 'Which parts of MKC Core each person and assistant opens. A change works at once.', null,
    [h('a', { href: '#/team' }, 'Team'), h('span', { 'aria-hidden': 'true' }, '›'), h('span', {}, 'Access')]);

  /** w: { personId, name, sub, role, bot, parts, chat, all (opens everything), why (its switches can't change here) } */
  const row = (w) => {
    const tr = h('tr', {});
    const label = (p) => `${p.label} for ${w.name}`;
    const save = async (wanted, box) => {
      tr.querySelectorAll('input, select').forEach((el) => { el.disabled = true; });
      try {
        // Team Chat's switch alone goes its own way, so it works before sql/055 and on your own row.
        const chatAlone = Object.keys(wanted).length === 1 && 'chat' in wanted;
        const r = await x.api(`/api/team?personId=${w.personId}`, { method: 'PATCH', body: chatAlone ? { chat: wanted.chat } : { parts: wanted } });
        w.chat = r.chat;
        if (r.parts) w.parts = { ...w.parts, ...r.parts };
        x.toast('Saved.');
        if (w.personId === mine) { x.me().chat = w.chat; x.renderApp(); return; }
      } catch (e) { if (box) box.checked = !box.checked; x.fail(e); }
      draw();
    };
    const uses = PARTS.filter((p) => !(w.bot && p.id === 'gemini')).map((p) => p.id);
    const draw = () => {
      const open = w.all || w.why || !d.switches ? null : { ...w.parts, chat: w.chat };
      const now = open && presetOf(open, uses);
      const sel = open ? h('select', { 'aria-label': `A ready-made choice for ${w.name}`, onchange: () => {
        const p = PRESETS.find((y) => y.id === sel.value);
        if (p) save(Object.fromEntries(uses.map((id) => [id, p.on.includes(id)])));
      } }, [now ? null : h('option', { value: '' }, 'Their Own Choice'), ...options(x)]) : null;
      if (sel) sel.value = now ? now.id : '';
      fill(tr,
        h('td', { class: 'primary-cell' }, [h('div', {}, w.name), h('div', { class: 'muted team-pos' }, w.sub)]),
        h('td', { class: 'ac-preset', 'data-label': 'Opens' }, sel || h('span', { class: 'muted' }, w.all ? 'Everything' : w.why || (w.chat ? 'Team Chat' : 'Nothing'))),
        PARTS.map((p) => h('td', { class: 'ac-part', 'data-label': p.label }, p.id === 'chat'
          ? flip(x, label(p), w.chat, (box) => save({ chat: box.checked }, box), Boolean(w.why && !w.chatToo))
          : w.all ? h('span', { class: 'muted', title: 'Super admins open everything' }, 'Always')
            : !open || !uses.includes(p.id) ? h('span', { class: 'muted' }, '—')
              : [flip(x, label(p), w.parts[p.id], (box) => save({ [p.id]: box.checked }, box)),
                w.role && !roleUses(w.role, p.id) ? h('span', { class: 'ac-role muted' }, 'Not in their role') : null])));
    };
    draw();
    return tr;
  };
  const table = (rows) => h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable ac-table' }, [
    h('thead', {}, h('tr', {}, ['Name', 'Opens', ...PARTS.map((p) => p.label)].map((t, n) => h('th', { scope: 'col', title: n > 1 ? PARTS[n - 2].what : null }, t)))),
    h('tbody', {}, rows.map(row))
  ]));
  const people = [
    ...d.team.map((p) => ({ personId: p.personId, name: `${p.fullName || p.email}${p.personId === mine ? ' (you)' : ''}`, sub: x.roleLabels[p.role] || p.role, role: p.role, parts: p.parts, chat: p.chat, all: p.role === 'super_admin' || p.bootstrap })),
    ...(d.chatOnly || []).map((p) => ({ personId: p.personId, name: p.fullName || p.email, sub: 'No role', chat: true, parts: {}, why: 'Team Chat alone', chatToo: true }))
  ];
  const bots = (d.assistants || []).map((a) => ({ personId: a.personId, name: a.name, sub: a.title || a.code, bot: true, parts: a.parts || {}, chat: a.chat, ...(a.byKey ? { why: 'What its key opens', chatToo: true } : {}) }));

  fill(main, head,
    d.switches ? null : h('div', { class: 'note info', role: 'status' }, 'Only Team Chat’s switch works so far. The others wait for a change to MKC Core’s database (sql/055); until then a role opens everything it allows.'),
    h('section', { class: 'card', 'data-tour': 'team-access' }, [
      h('h2', {}, 'People'),
      h('p', { class: 'sub' }, 'The role says what they may do; a switch says which parts they open. Both have to say yes, so a switch never adds to a role. Nobody changes their own, and super admins always open everything.'),
      table(people)
    ]),
    bots.length ? h('section', { class: 'card', 'data-tour': 'team-access-bots' }, [
      h('h2', {}, 'Assistants'),
      h('p', { class: 'sub' }, 'For the Claude assistants these are rules, not locks: they reach MKC Core through a database connection with full rights, and the functions they use check these switches. A bot outside Claude has a key, and the key is a lock: it opens only what it says.'),
      table(bots)
    ]) : null,
    h('section', { class: 'card' }, [h('h2', {}, 'What each part opens'), h('dl', { class: 'ac-what' }, PARTS.flatMap((p) => [h('dt', {}, p.label), h('dd', {}, p.what)])),
      h('p', { class: 'muted' }, 'The Admin Console has no switch: whoever changes access could open everything, so it stays with super admins.')])
  );
}
