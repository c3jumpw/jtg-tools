/* Saved views for MKC Core's lists (js/work.js, js/sales.js), as in ClickUp:
 * a list's filters, sort and grouping kept under a name, in this browser,
 * to switch back to in one click. */

const MAX = 20;

/** A "Views" menu for one list. get() returns the list's settings now; set(state) puts saved ones back.
 *  Call refresh() after the list redraws so the menu shows which view is on. */
export function viewsMenu(x, scope, get, set) {
  const { h, fill } = x;
  const KEY = `views.${scope}`;
  const load = () => {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(v) ? v.filter((o) => o && typeof o.name === 'string' && o.state && typeof o.state === 'object').slice(0, MAX) : [];
    } catch { return []; }
  };
  const store = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); } catch { /* storage full or off */ } };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const sel = h('select', { class: 'vw-menu', 'aria-label': 'Saved views' });

  function refresh() {
    const list = load();
    const now = get();
    const on = list.find((v) => same(v.state, now));
    fill(sel,
      h('option', { value: '' }, on ? `View: ${on.name}` : list.length ? 'Views…' : 'Save a view…'),
      ...list.map((v, i) => h('option', { value: `go:${i}` }, v.name)),
      h('option', { value: 'save' }, 'Save this view…'),
      on ? h('option', { value: `del:${list.indexOf(on)}` }, `Delete “${on.name}”`) : null);
    sel.value = '';
  }

  function save() {
    const name = h('input', { type: 'text', maxlength: 40, placeholder: 'My overdue leads' });
    x.modal({
      title: 'Save this view',
      sub: 'Keeps this list’s filters and sort under a name, in this browser.',
      body: [x.field('Name', name)],
      submitLabel: 'Save',
      onSubmit: async () => {
        const n = name.value.trim();
        if (!n) throw new Error('Give the view a name.');
        const list = load().filter((v) => v.name.toLowerCase() !== n.toLowerCase());
        if (list.length >= MAX) throw new Error(`You can keep ${MAX} views here. Delete one first.`);
        store([...list, { name: n, state: get() }]);
        refresh();
        x.toast(`View “${n}” saved.`);
      }
    });
  }

  sel.addEventListener('change', () => {
    const v = sel.value;
    sel.value = '';
    const list = load();
    if (v === 'save') { save(); refresh(); return; }
    const [op, at] = v.split(':');
    const view = list[Number(at)];
    if (!view) return refresh();
    if (op === 'go') set(view.state);
    if (op === 'del') { store(list.filter((o) => o !== view)); x.toast(`View “${view.name}” deleted.`); }
    refresh();
  });
  refresh();
  return { el: sel, refresh };
}
