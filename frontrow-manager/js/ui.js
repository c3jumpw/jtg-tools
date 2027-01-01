/* Pieces Work and Sales share, so an item and a CRM record look and behave
 * the same (MK, Dec 15: "similar fluidity"): the ⋯ menu, the header with its
 * tools in the top right corner, the List/Board/Calendar switch, statuses in
 * their colours. Each takes app.js's kit (x) for h(), icon() and titleCase(). */

const HEX = /^#[0-9a-f]{6}$/i;
const colorOr = (c) => (HEX.test(c || '') ? c : '#87909e');

/** A status select in its status's colour: a coloured edge and a light tint. */
export const statusStyle = (color) => {
  const c = colorOr(color);
  return `border-color:${c};box-shadow:inset 4px 0 0 ${c};background-color:${c}14`;
};

/** Dark or white text, whichever reads better on a colour. */
function inkOn(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lin = (v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.36 ? '#12263F' : '#fff';
}

/** A status as ClickUp shows it over a group or a column: a small capital pill in its colour. */
export function statusPill(x, name, color) {
  const c = colorOr(color);
  return x.h('span', { class: 'st-pill', style: `background:${c};color:${inkOn(c)}` }, String(name || ''));
}

/** One ⋯ menu for less-used actions, instead of a row of buttons.
 *  entries: { label, onClick } or { label, href, external }; danger: true for the destructive one, last; tour: a data-tour name. */
export function moreMenu(x, label, entries, tour) {
  const { h } = x;
  const list = entries.filter(Boolean);
  if (!list.length) return null;
  const menu = h('details', { class: 'wk-more', ...(tour ? { 'data-tour': tour } : {}) });
  const close = () => { menu.open = false; };
  // Open towards the side with room, inside the panel or window it's in.
  menu.addEventListener('toggle', () => {
    if (!menu.open) return;
    const pop = menu.querySelector('.wk-more-menu');
    menu.classList.remove('wk-more-right');
    const box = (menu.closest('.wk-panel') || document.documentElement).getBoundingClientRect();
    if (pop.getBoundingClientRect().left < box.left + 4) menu.classList.add('wk-more-right');
  });
  menu.append(
    h('summary', { class: 'tool-btn', 'aria-label': label, title: label }, x.icon('more')),
    h('div', { class: 'wk-more-menu', role: 'menu' }, list.map((e) => (e.href
      ? h('a', { role: 'menuitem', href: e.href, ...(e.tour ? { 'data-tour': e.tour } : {}), ...(e.external ? { target: '_blank', rel: 'noopener noreferrer' } : {}), onclick: close }, e.label)
      : h('button', { type: 'button', role: 'menuitem', class: e.danger ? 'wk-danger' : 'wk-menu-item', ...(e.tour ? { 'data-tour': e.tour } : {}), onclick: () => { close(); e.onClick(); } }, e.label))))
  );
  return menu;
}

/** A square icon button for a header's tools (same size as ⋯). */
export function toolButton(x, name, label, attrs = {}) {
  const tag = attrs.href ? 'a' : 'button';
  return x.h(tag, { class: 'tool-btn', ...(tag === 'button' ? { type: 'button' } : {}), 'aria-label': label, title: label, ...attrs }, x.icon(name));
}

/** A phone, where a side panel or a window fills the screen. */
export const isPhone = () => typeof matchMedia === 'function' && matchMedia('(max-width: 800px)').matches;
/** Where an item or a record has one column (css: .wk-item). */
export const isNarrow = () => typeof matchMedia === 'function' && matchMedia('(max-width: 900px)').matches;

/** × alone, for a panel that is still loading or couldn't load: a phone has nothing beside it to tap. */
export const panelBar = (x, back) => x.h('div', { class: 'wk-head-bar wk-head-stay wk-head-only' }, toolButton(x, 'close', 'Close (Esc)', { href: back, class: 'tool-btn wk-panel-close' }));

/** The header of an item or a record: where it is on the left and its tools in the
 *  top right corner; the title beneath; then a line for its status and the like.
 *  `nav` (previous and next) and `close` are apart because a phone has no room for
 *  one row of everything: there they get a bar of their own that stays at the top
 *  while the rest scrolls, so × is always on the screen. */
export function itemHead(x, { crumbs, nav = null, tools, close = null, title, under }) {
  const { h } = x;
  if ((nav || close) && isPhone()) {
    // A lone ⋯ fits in the bar; buttons go under the title, big enough for a thumb.
    const all = (tools || []).filter(Boolean), few = all.length < 2, rest = few ? [] : all;
    return [
      h('div', { class: `wk-head-bar${close ? ' wk-head-stay' : ''}` }, [h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, crumbs), nav, ...(few ? all : []), close]),
      h('header', { class: 'wk-head' }, [
        h('h1', {}, title),
        under && under.filter(Boolean).length ? h('div', { class: 'wk-head-under' }, under.filter(Boolean)) : null,
        rest.length ? h('div', { class: 'wk-head-acts' }, rest) : null
      ])
    ];
  }
  return h('header', { class: 'wk-head' }, [
    h('div', { class: 'wk-head-top' }, [
      h('nav', { class: 'crumbs', 'aria-label': 'Breadcrumb' }, crumbs),
      h('div', { class: 'wk-head-tools' }, [nav, ...(tools || []), close].filter(Boolean))
    ]),
    h('h1', {}, title),
    under && under.filter(Boolean).length ? h('div', { class: 'wk-head-under' }, under.filter(Boolean)) : null
  ]);
}

const MODES = { dashboard: ['Dashboard', 'dashboard'], list: ['List', 'list'], board: ['Board', 'board'], calendar: ['Calendar', 'calendar'] };

/** The view switch, as tabs with icons: viewSwitch(x, ['list','board'], 'list', (mode) => …). */
export function viewSwitch(x, modes, current, onPick) {
  const { h } = x;
  const seg = h('div', { class: 'seg view-seg', role: 'group', 'aria-label': 'View' }, modes.map((m) => h('button', {
    type: 'button', 'aria-pressed': String(m === current), 'data-mode': m,
    onclick: (e) => { seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); onPick(m); }
  }, [x.icon(MODES[m][1], 16), MODES[m][0]])));
  return seg;
}

/* A click on the page beside an open side panel closes it (MK, Dec 15), unless the click is on
 * something that does its own job: a link, a button, a field, a card being dragged. The window
 * form has its own backdrop. Escape still works (js/work.js). */
if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const panel = document.querySelector('.wk-panel:not(.wk-window)');
    if (!panel || !e.target.isConnected || panel.contains(e.target)) return;
    if (e.target.closest('.modal-back, .toast, .chat-panel, .sidebar, .tabbar, .mobilenav, a, button, input, select, textarea, label, summary, details, [draggable="true"], [role="button"]')) return;
    const back = panel.getAttribute('data-close');
    if (back) location.hash = back;
  });
}
