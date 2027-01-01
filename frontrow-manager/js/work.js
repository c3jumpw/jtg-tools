/* MKC Core's Work space in MKC Core: a sidebar of the spaces and projects
 * you can see (as in ClickUp), My work, a space's page, list, board and
 * calendar views, and one item with everything ClickUp kept on a task
 * (status, priority, dates, assignees, watchers, tags, custom fields,
 * checklist, time, repeats, sub-items, CRM links, comments).
 *
 * app.js passes its helpers in, so this file shares the look and the API
 * plumbing without importing app.js. All data comes from /api/work. */

import { SALES_KEY_OF } from './sales.js';
import { viewsMenu } from './views.js';
import { monthCalendar, movedDue } from './calendar.js';
import { viewMyWork } from './mywork.js';
import { descriptionCard, richText } from './description.js';
import { askCard, askDialog, face, words } from './asks.js';
import { withIcon } from './icons.js';
import { withNotebook } from './notebook.js';
import { readNote, foldLog, plainTitle, whenText, dueText } from './notes.js';
import { moreMenu, statusStyle, statusPill, itemHead, isPhone, panelBar, toolButton, viewSwitch } from './ui.js';
import { deleteEntries } from './trash.js';
import { drawDashboard, editDashboard, startDashboard } from './work-dashboard.js';
import { viewBig } from './work-big.js';
import { mkcId } from './mkc-id.js';

const PRI = ['urgent', 'high', 'normal', 'low'];
const PRI_CLASS = { urgent: 'off', high: 'draft', normal: 'blue', low: 'archived' };
const REPEAT = [['', 'Doesn’t repeat'], ['daily', 'Every day'], ['weekdays', 'Every weekday (Mon–Fri)'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['yearly', 'Every year']];
const FIELD_TYPES = [['text', 'Text'], ['number', 'Number'], ['money', 'Money'], ['date', 'Date'], ['select', 'Choice'], ['checkbox', 'Yes / no'], ['url', 'Link']];
const HEX = /^#[0-9a-f]{6}$/i;

let PEOPLE = null;
// The spaces and projects this person can see, for Move to menus.
let SPACES = [];
const VIEW = { mode: ['board', 'calendar'].includes(localStorage.getItem('work.mode')) ? localStorage.getItem('work.mode') : 'list' };

export async function viewWork(main, seq, x, a, b, c) {
  const { api } = x;
  let spaces;
  try {
    const [people, sp] = await Promise.all([PEOPLE ? null : api('/api/work?view=people'), api('/api/work?view=spaces')]);
    if (people) PEOPLE = new Map((people.people || []).map((p) => [p.id, p.name]));
    spaces = sp.spaces || [];
    SPACES = spaces;
  } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  // The page sits beside the sidebar; each view fills `content`.
  const content = x.h('div', { class: 'wk-content' }, x.h('div', { class: 'loading' }, 'Loading…'));
  // On a desktop the spaces list can be hidden for more room (« in it, ☰ Spaces to bring it back).
  const folded = x.readPref('work.nav') === 'folded';
  const unfold = x.h('button', { class: 'btn btn-secondary btn-sm wk-unfold', type: 'button', onclick: () => { x.writePref('work.nav', ''); x.renderApp(); } }, '☰ Spaces & Lists');
  // Its width can be dragged (MK, Dec 15): the bar between it and the page; double-click puts it back.
  const NAV_W = { min: 180, max: 480, normal: 230 };
  const savedW = Math.min(NAV_W.max, Math.max(NAV_W.min, Number(x.readPref('work.navw')) || NAV_W.normal));
  const layout = x.h('div', { class: `wk-layout${folded ? ' wk-folded' : ''}`, style: `--wk-nav-w:${savedW}px` });
  const bar = x.h('div', {
    class: 'wk-resize', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'data-tour': 'work-resize',
    'aria-label': 'Width of the spaces list. Drag, or use the left and right arrow keys.', title: 'Drag to change the width. Double-click to reset.',
    'aria-valuemin': String(NAV_W.min), 'aria-valuemax': String(NAV_W.max), 'aria-valuenow': String(savedW)
  });
  let width = savedW;
  const setW = (w, keep) => {
    width = Math.round(Math.min(NAV_W.max, Math.max(NAV_W.min, w)));
    layout.style.setProperty('--wk-nav-w', `${width}px`);
    bar.setAttribute('aria-valuenow', String(width));
    if (keep) x.writePref('work.navw', width === NAV_W.normal ? '' : String(width));
  };
  bar.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const from = e.clientX; const start = width;
    bar.setPointerCapture(e.pointerId);
    bar.classList.add('wk-dragging');
    const move = (ev) => setW(start + ev.clientX - from, false);
    const up = () => { bar.classList.remove('wk-dragging'); bar.removeEventListener('pointermove', move); bar.removeEventListener('pointerup', up); bar.removeEventListener('pointercancel', up); setW(width, true); };
    bar.addEventListener('pointermove', move); bar.addEventListener('pointerup', up); bar.addEventListener('pointercancel', up);
  });
  bar.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); setW(width + (e.key === 'ArrowLeft' ? -16 : 16), true); } });
  bar.addEventListener('dblclick', () => setW(NAV_W.normal, true));
  layout.append(sidebar(x, spaces, a, b), bar, x.h('div', { class: 'wk-content-wrap' }, [folded ? unfold : null, content].filter(Boolean)));
  x.fill(main, layout);
  showHere(layout.querySelector('.wk-nav'));
  if (a === 'i' && b) { PANEL_FOR = null; return viewItem(content, seq, x, b); }
  // An item can open in a side panel beside a project (#/work/p/<project>/<item>),
  // a space (#/work/s/<space>/<item>) or My Work (#/work/m/<item>), as in ClickUp.
  // My Work's other tabs are #/work/t/<tab> (js/mywork.js).
  const open = a === 'm' ? b : (a === 'p' || a === 's') ? c : null;
  const back = a === 'p' && b ? `#/work/p/${b}` : a === 's' && b ? `#/work/s/${b}` : '#/work';
  if (a === 'big') await viewBig(content, seq, x);
  else if (a === 'p' && b) await viewProject(content, seq, x, b, open);
  else if (a === 's' && b) await viewSpace(content, seq, x, spaces, b, open);
  else await viewMyWork(content, seq, x, { tab: a === 't' ? b : 'today', openId: open });
  if (!open) { PANEL_FOR = null; return; }
  if (!x.stale(seq)) await openPanel(content, seq, x, open, back);
}

/** Scrolls the spaces list, and only it, to the list you're on when that is further down. */
function showHere(nav) {
  const at = nav && nav.querySelector('.wk-here');
  if (!at || nav.scrollHeight <= nav.clientHeight) return;
  const row = at.getBoundingClientRect(); const box = nav.getBoundingClientRect();
  if (row.bottom > box.bottom || row.top < box.top) nav.scrollTop += row.top - box.top - box.height / 2;
}

let PANEL_FOR = null;

/** The item beside the page, ClickUp's side panel. The page stays as it is behind it. */
async function openPanel(content, seq, x, id, back) {
  const { h } = x;
  const body = h('div', {}, [panelBar(x, back), h('div', { class: 'loading' }, 'Loading…')]);
  // A side panel, or a window in the middle of the page (⤢ in the item; remembered per browser).
  const windowed = x.readPref('work.panel') === 'window';
  const panel = h('aside', { class: `wk-panel${windowed ? ' wk-window' : ''}`, 'aria-label': 'Item', 'data-close': back }, body);
  if (windowed) content.appendChild(h('div', { class: 'wk-window-back', onclick: () => { location.hash = back; } }));
  content.appendChild(panel);
  await viewItem(body, seq, x, id, { back });
  if (x.stale(seq) || PANEL_FOR === id) return;
  // Move the focus to the item the first time it opens, not after each save.
  PANEL_FOR = id;
  const title = panel.querySelector('h1');
  if (title) { title.setAttribute('tabindex', '-1'); title.focus(); }
}

// Escape closes an open assignee menu, else the side panel, unless a pop-up is open or you're typing.
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || document.querySelector('.modal-back')) return;
    const menu = document.querySelector('details.wk-assign[open], details.wk-more[open]');
    if (menu) { e.preventDefault(); menu.open = false; const sm = menu.querySelector('summary'); if (sm) sm.focus(); return; }
    if (e.target && e.target.matches && e.target.matches('textarea, input[type=text], input[type=number], input:not([type])')) return;
    const p = document.querySelector('.wk-panel');
    if (p) { e.preventDefault(); location.hash = p.getAttribute('data-close'); }
  });
  // "/" jumps to the list's search box, as in ClickUp and most web apps, unless you're typing or a pop-up is open.
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal-back')) return;
    if (e.target && e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    const box = document.querySelector('main .toolbar input[type=search]');
    if (box) { e.preventDefault(); box.focus(); box.select(); }
  });
  // A click outside an open assignee menu closes it (and saves it).
  document.addEventListener('click', (e) => {
    document.querySelectorAll('details.wk-assign[open], details.wk-more[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; });
  });
  // An iPhone sends no click for a tap on plain text or empty space, so a menu there closes on the touch itself.
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    document.querySelectorAll('details.wk-assign[open], details.wk-more[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; });
  });
}

/** Search Work items and Sales records by title or name, as ClickUp's search does. Ctrl+K or ⌘K opens it anywhere (js/app.js). */
export function openSearch(x) {
  const { h, fill } = x;
  if (document.querySelector('.modal-back')) return;
  const prevFocus = document.activeElement;
  const what = isLead(x) ? 'Search work, sales records and notebooks, or an MKC ID' : 'Search work and notebooks, or an MKC ID';
  const input = h('input', { type: 'search', placeholder: what, 'aria-label': what, autocomplete: 'off' });
  const out = h('div', { class: 'sr-results', 'aria-live': 'polite' }, h('p', { class: 'muted' }, 'Type two letters or more.'));
  let timer = null; let asked = 0;
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); if (prevFocus && prevFocus.focus) prevFocus.focus(); };
  const go = (href) => { close(); location.hash = href; };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' && e.target === input) { e.preventDefault(); const first = out.querySelector('a'); if (first) go(first.getAttribute('href')); }
  };
  const row = (href, title, meta) => h('li', {}, h('a', { href, onclick: (e) => { e.preventDefault(); go(href); } }, [h('span', { class: 'sr-title' }, title), h('span', { class: 'muted' }, ` ${meta}`)]));
  async function look() {
    const q = input.value.trim();
    if (q.length < 2) { fill(out, h('p', { class: 'muted' }, 'Type two letters or more.')); return; }
    const mine = ++asked;
    let r; let nb;
    try { [r, nb] = await Promise.all([x.api(`/api/work?view=search&q=${encodeURIComponent(q)}`), x.api(`/api/notebooks?view=search&q=${encodeURIComponent(q)}`).catch(() => ({ pages: [] }))]); }
    catch (e) { if (mine === asked) fill(out, h('p', { class: 'form-err' }, (e && e.message) || 'Search didn’t work. Try again.')); return; }
    if (mine !== asked) return;
    // An MKC ID has one answer. An event has no page of its own, so its link finds it again over the calendar.
    if (r.exact) { fill(out, h('h3', {}, 'The record with this MKC ID'), h('ul', { class: 'sr-list' }, row(r.exact.event ? `#/t/${r.exact.mkc_id}` : r.exact.href, r.exact.title, r.exact.meta))); return; }
    const pages = (nb.pages || []).slice(0, 12);
    if (!r.work.length && !r.sales.length && !pages.length) { fill(out, h('p', { class: 'muted' }, `Nothing matches “${r.q}”.`)); return; }
    fill(out,
      r.work.length ? [h('h3', {}, 'Work'), h('ul', { class: 'sr-list' }, r.work.map((i) => row(`#/work/i/${i.id}`, i.title, `${i.where} · ${i.status}`)))] : null,
      r.sales.length ? [h('h3', {}, 'Sales'), h('ul', { class: 'sr-list' }, r.sales.map((s) => row(`#/${s.key}/${encodeURIComponent(s.id)}`, s.name, `${s.one} · ${s.status}`)))] : null,
      pages.length ? [h('h3', {}, 'Notebooks'), h('ul', { class: 'sr-list' }, pages.map((p) => row(`#/notebook/${p.notebook_id}/${p.id}`, p.title || 'Untitled', `${p.entry.name} · ${p.notebook}`)))] : null);
  }
  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 250); });
  const box = h('div', { class: 'modal sr-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Search' }, [h('div', { class: 'sr-head' }, [input, toolButton(x, 'close', 'Close Search', { onclick: close })]), out]);
  const back = h('div', { class: 'modal-back', onclick: (e) => { if (e.target === back) close(); } }, box);
  document.body.appendChild(back);
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => input.focus(), 0);
}

/** What someone folded or opened in the spaces list, by space or folder id: 1 open, 0 folded.
 *  Only what differs from the normal state is kept. */
function readFolds(x) {
  try { const v = JSON.parse(x.readPref('work.folds') || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
const saveFolds = (x, kept) => x.writePref('work.folds', Object.keys(kept).length ? JSON.stringify(kept) : '');

/** The spaces this person can see, as in ClickUp's sidebar: Space › Folder › List.
 *  Lightbulb projects fold away under each space (they get their own tool). */
function sidebar(x, spaces, a, b) {
  const { h, badge } = x;
  const here = (kind, id) => (a === kind && b === id ? 'page' : null);
  const wide = typeof matchMedia === 'function' ? matchMedia('(min-width: 900px)').matches : true;
  // Every space and folder folds from its own header (MK, Dec 28). Spaces start open and folders folded;
  // whatever someone changes is remembered in this browser. A folded one still shows the list you're on.
  const kept = readFolds(x);
  const folds = [];
  const isOpen = (key, normal) => (key in kept ? kept[key] === 1 : normal);
  const foldable = (key, normal, el, button, body) => {
    const set = (open, keep = true) => {
      el.classList.toggle('is-folded', !open);
      button.setAttribute('aria-expanded', String(open));
      if (keep) { if (open === normal) delete kept[key]; else kept[key] = open ? 1 : 0; }
    };
    body.id = `wk-fold-${key.replace(/[^a-z0-9-]/gi, '-')}`;
    button.setAttribute('aria-controls', body.id);
    button.addEventListener('click', () => { set(button.getAttribute('aria-expanded') !== 'true'); saveFolds(x, kept); });
    set(isOpen(key, normal), false);
    folds.push(set);
    return el;
  };
  const openIn = (list) => list.reduce((n, p) => n + (p.open || 0), 0);
  const inside = (list) => `${list.length} list${list.length === 1 ? '' : 's'}, ${openIn(list)} open item${openIn(list) === 1 ? '' : 's'}`;
  const total = (list, cls = '') => h('span', { class: `wk-nav-count${cls}`, title: inside(list) }, openIn(list) ? String(openIn(list)) : null);
  const spaceBlock = (s) => {
    const proj = (p) => h('li', { class: here('p', p.id) ? 'wk-here' : null }, h('a', { href: `#/work/p/${p.id}`, 'aria-current': here('p', p.id) }, [
      h('span', dot(listColor(p, s))), h('span', { class: 'wk-nav-name' }, p.name), p.open ? h('span', { class: 'wk-nav-count' }, String(p.open)) : null
    ]));
    const lists = s.projects.filter((p) => p.kind !== 'ideas');
    const bulbs = s.projects.filter((p) => p.kind === 'ideas');
    const folders = (s.folders || []).map((f) => ({ ...f, projects: lists.filter((p) => p.folder_id === f.id) }));
    const inFolder = new Set(folders.flatMap((f) => f.projects.map((p) => p.id)));
    const loose = lists.filter((p) => !inFolder.has(p.id));
    const folder = (key, name, list, icon, cls = '') => {
      const button = h('button', { class: 'wk-nav-folder-name', type: 'button', title: `${name}: ${inside(list)}` }, [
        h('span', { class: 'wk-chev', 'aria-hidden': 'true' }), icon, h('span', { class: 'wk-nav-name' }, name), total(list)
      ]);
      const body = h('div', { class: 'wk-fold-body' }, list.length ? h('ul', {}, list.map(proj)) : h('p', { class: 'muted wk-nav-empty' }, 'Empty folder.'));
      return foldable(key, false, h('div', { class: `wk-nav-folder${cls}` }, [button, body]), button, body);
    };
    const toggle = h('button', { class: 'wk-nav-chev', type: 'button', 'aria-label': `Lists in ${s.name}`, title: `Fold or open ${s.name}` }, h('span', { class: 'wk-chev', 'aria-hidden': 'true' }));
    const body = h('div', { class: 'wk-fold-body' }, [
      ...folders.map((f) => folder(f.id, f.name, f.projects, x.icon('folder', 15))),
      loose.length ? h('ul', {}, loose.map(proj)) : null,
      bulbs.length ? folder(`${s.id}-bulbs`, 'Lightbulbs', bulbs, null, ' wk-nav-bulbs') : null,
      !lists.length && !bulbs.length ? h('p', { class: 'muted wk-nav-empty' }, 'No lists yet.') : null
    ].filter(Boolean));
    return foldable(s.id, true, h('div', { class: 'wk-nav-space' }, [
      h('div', { class: 'wk-nav-space-row' }, [
        toggle,
        h('a', { class: 'wk-nav-space-name', href: `#/work/s/${s.id}`, 'aria-current': here('s', s.id) }, [
          s.color ? h('span', { ...dot(s.color), class: 'wk-dot wk-dot-sq' }) : null, h('span', { class: 'wk-nav-space-text' }, s.name),
          s.private ? badge(s.members_only ? 'Members only' : 'Private', 'archived') : null, total(s.projects, ' wk-nav-total')
        ])
      ]),
      body
    ]), toggle, body);
  };
  const blocks = spaces.map(spaceBlock);
  const foldAll = (open) => { folds.forEach((set) => set(open)); saveFolds(x, kept); };
  const foldersOn = spaces.some((s) => Array.isArray(s.folders));
  return h('details', { class: 'wk-nav', open: wide || null }, [
    h('summary', { class: 'wk-nav-title' }, withIcon('spaces', 'Spaces & Lists')),
    h('nav', { 'aria-label': 'Work spaces' }, [
      h('div', { class: 'wk-nav-top' }, [
        h('button', { class: 'btn btn-secondary btn-sm wk-nav-search', type: 'button', 'aria-keyshortcuts': 'Control+K Meta+K', onclick: () => openSearch(x) }, [h('span', { class: 'wk-nav-find' }, withIcon('search', 'Search')), h('span', { class: 'muted' }, 'Ctrl K')]),
        h('button', { class: 'wk-nav-fold', type: 'button', 'aria-label': 'Hide the spaces list', title: 'Hide the spaces list', 'data-tour': 'work-fold', onclick: () => { x.writePref('work.nav', 'folded'); x.renderApp(); } }, '«')
      ]),
      h('a', { class: 'wk-nav-home', href: '#/work', 'aria-current': !a || a === 'm' || (a === 't' && b !== 'inbox' && b !== 'input') ? 'page' : null }, withIcon('work', 'My Work')),
      h('a', { class: 'wk-nav-home', href: '#/work/t/input', 'aria-current': a === 't' && b === 'input' ? 'page' : null }, withIcon('ask', 'Needs Input')),
      h('a', { class: 'wk-nav-home', href: '#/work/t/inbox', 'aria-current': a === 't' && b === 'inbox' ? 'page' : null }, withIcon('clock', 'Unscheduled')),
      h('a', { class: 'wk-nav-home', href: '#/work/big', 'aria-current': a === 'big' ? 'page' : null, 'data-tour': 'work-big-nav' }, withIcon('flag', 'Big Projects')),
      blocks.length ? h('div', { class: 'wk-nav-all', role: 'group', 'aria-label': 'All spaces and folders', 'data-tour': 'work-fold-all' }, [
        h('span', { class: 'wk-nav-all-name' }, 'Spaces'),
        h('button', { type: 'button', title: 'Open every space and folder', onclick: () => foldAll(true) }, 'Open All'),
        h('button', { type: 'button', title: 'Fold every space and folder', onclick: () => foldAll(false) }, 'Fold All')
      ]) : null,
      ...blocks,
      isLead(x) ? h('details', { class: 'wk-nav-newmenu' }, [
        h('summary', { class: 'btn btn-link wk-nav-new' }, '+ New'),
        h('div', { class: 'wk-nav-menu' }, [
          h('button', { type: 'button', onclick: () => newProject(x, spaces) }, 'List'),
          foldersOn ? h('button', { type: 'button', onclick: () => newFolder(x, spaces) }, 'Folder') : null,
          isSuperRole(x) ? h('button', { type: 'button', onclick: () => newSpace(x) }, 'Space') : null
        ])
      ]) : null
    ])
  ]);
}

/** A project's card: its name, its statuses and how many items are open in each. */
function projectCard(x, p) {
  const { h } = x;
  const by = p.by_status || {};
  return h('a', { class: 'card wk-proj', href: `#/work/p/${p.id}` }, [
    h('div', { class: 'wk-proj-name' }, [p.name, p.desk ? [' ', x.badge('Office desk', 'archived')] : null].flat()),
    h('div', { class: 'wk-strip', 'aria-hidden': 'true' }, (p.statuses || []).map((st) => h('span', dot(st.color)))),
    h('div', { class: 'muted' }, p.open ? `${p.open} open` : p.desk ? 'Empty' : 'Nothing open'),
    p.open ? h('ul', { class: 'wk-proj-counts' }, (p.statuses || []).filter((st) => by[st.name]).map((st) => h('li', {}, [h('span', dot(st.color)), ` ${st.name} `, h('b', {}, String(by[st.name]))]))) : null
  ]);
}

/* ---------- a space: its projects and what's open in them ---------- */

async function viewSpace(main, seq, x, spaces, id, openId) {
  const { h, fill, pageHead, badge } = x;
  const s = spaces.find((sp) => sp.id === id);
  if (!s) { fill(main, h('div', { class: 'empty' }, 'That space isn’t there, or you can’t see it.')); return; }
  document.title = `${s.name} · Work · MKC Core`;
  const open = s.projects.reduce((n, p) => n + (p.open || 0), 0);
  const head = pageHead([s.name, s.private ? [' ', badge(s.members_only ? 'Members only' : 'Private', 'archived')] : null].flat(), `${s.projects.length} list${s.projects.length === 1 ? '' : 's'} · ${open} open item${open === 1 ? '' : 's'}`, [
    isLead(x) ? moreMenu(x, 'Space settings', [
      { label: 'Colors', onClick: () => colorsDialog(x, s) },
      isSuperRole(x) && s.slug !== 'super-admin' ? { label: s.members === null || s.members === undefined ? 'Team Members' : `Team Members (${s.members})`, onClick: () => editMembers(x, s) } : null,
      Array.isArray(s.folders) ? { label: 'New Folder', onClick: () => newFolder(x, spaces, s.id) } : null,
      s.archived_projects ? { label: `Archived Lists (${s.archived_projects})`, onClick: () => showArchived(x, s) } : null
    ], 'work-colors') : null,
    isLead(x) ? h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newProject(x, spaces, s.slug) }, 'New List') : null
  ], [h('a', { href: '#/work' }, 'Work'), ' › ', s.name]);
  if (!s.projects.length && !(s.folders || []).length) { fill(main, head, h('div', { class: 'empty' }, 'Nothing in this space yet. Make a folder or a list to start.')); return; }

  // The space's lists, folder by folder (sql/014), then those in no folder.
  const folders = (s.folders || []).map((f) => ({ ...f, projects: s.projects.filter((p) => p.folder_id === f.id) }));
  const loose = s.projects.filter((p) => !folders.some((f) => f.id === p.folder_id));
  const groups = [
    ...folders.map((f) => h('section', { class: 'wk-folder', 'aria-label': f.name }, [
      h('div', { class: 'wk-folder-head' }, [
        h('h2', {}, [f.name, ' ', h('span', { class: 'muted' }, `${f.projects.length} list${f.projects.length === 1 ? '' : 's'}`)]),
        isLead(x) ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => editFolder(x, f, f.projects.length) }, 'Rename or archive') : null,
        isLead(x) ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => newProject(x, spaces, s.slug, f.id) }, '+ List here') : null
      ]),
      f.projects.length ? h('div', { class: 'wk-proj-grid' }, f.projects.map((p) => projectCard(x, p))) : h('p', { class: 'muted' }, 'Empty. Add a list here, or move one in from its Folder button.')
    ])),
    loose.length ? h('section', { class: 'wk-folder', 'aria-label': folders.length ? 'Not in a folder' : 'Lists' }, [
      folders.length ? h('div', { class: 'wk-folder-head' }, h('h2', {}, 'Not in a folder')) : null,
      h('div', { class: 'wk-proj-grid' }, loose.map((p) => projectCard(x, p)))
    ]) : null
  ];

  // Every open item in the space, grouped by project: the projects' own lists, side by side.
  const body = h('div', {}, h('div', { class: 'loading' }, 'Loading…'));
  fill(main, head, ...groups, h('h2', { class: 'wk-space-h' }, 'Open items'), body);
  let lists;
  try { lists = await Promise.all(s.projects.filter((p) => p.open).map((p) => x.api(`/api/work?view=project&id=${encodeURIComponent(p.id)}`))); }
  catch (e) { if (!x.stale(seq)) x.showError(body, e); return; }
  if (x.stale(seq)) return;
  if (!lists.length) { fill(body, h('div', { class: 'empty' }, 'Nothing open in this space.')); return; }
  fill(body, ...lists.map((d) => {
    const items = d.items.filter((i) => !i.parent_id && !i.closed);
    const color = (name) => ((d.project.statuses.find((st) => st.name === name) || {}).color);
    return h('section', { class: 'card wk-group', 'aria-label': d.project.name }, [
      h('h3', {}, [h('a', { href: `#/work/p/${d.project.id}` }, d.project.name), ' ', h('span', { class: 'muted' }, String(items.length))]),
      h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
        h('thead', {}, h('tr', {}, ['Item', 'Status', 'Assignees', 'Priority', 'Due'].map((t) => h('th', {}, t)))),
        h('tbody', {}, items.map((i) => h('tr', { class: i.id === openId ? 'wk-open' : null }, [
          h('td', { 'data-label': 'Item' }, h('a', { href: `#/work/s/${s.id}/${i.id}`, 'aria-current': i.id === openId ? 'true' : null }, i.title)),
          h('td', { 'data-label': 'Status' }, [h('span', dot(color(i.status))), ` ${i.status}`]),
          h('td', { 'data-label': 'Assignees' }, (i.assignee_ids || []).map(nameOf).join(', ')),
          h('td', { 'data-label': 'Priority' }, i.priority ? badge(i.priority, PRI_CLASS[i.priority]) : ''),
          h('td', { 'data-label': 'Due' }, dueLabel(x, i.due_at, i.due_has_time))
        ])))
      ]))
    ]);
  }));
}

// Managers and super admins run Work; account managers and supervisors work in the spaces they were added to.
const isLead = (x) => ['manager', 'super_admin'].includes((x.me() || {}).role);
const isSuperRole = (x) => (x.me() || {}).role === 'super_admin';
const spaceOf = (id) => SPACES.find((s) => s.id === id);
const nameOf = (id) => (PEOPLE && PEOPLE.get(id)) || 'Someone';
const initials = (name) => String(name).split(/\s+/).map((w) => w[0] || '').join('').slice(0, 2).toUpperCase() || '?';
/** A list's color: its own, else its space's, else its first status's. */
const listColor = (p, s) => p.color || (s && s.color) || ((p.statuses || [])[0] || {}).color;

const PALETTE = ['#87909e', '#e5484d', '#f76808', '#d9a300', '#30a46c', '#12a594', '#0091ff', '#3e63dd', '#6e56cf', '#d6409f', '#8d6e63', '#1c2024'];

/** A row of color swatches and a custom pick; calls save(color or null) on a click. */
function swatches(x, current, label, save) {
  const { h } = x;
  const cur = HEX.test(current || '') ? current.toLowerCase() : null;
  const wrap = h('div', { class: 'wk-swatches', role: 'radiogroup', 'aria-label': label });
  const mark = (c) => wrap.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.c === (c || ''))));
  const pick = async (c) => { if (await save(c)) mark(c); };
  wrap.append(
    h('button', { type: 'button', class: 'wk-sw wk-sw-none', role: 'radio', 'data-c': '', 'aria-checked': String(!cur), 'aria-label': 'Default', title: 'Default', onclick: () => pick(null) }, '∅'),
    ...PALETTE.map((c) => h('button', { type: 'button', class: 'wk-sw', role: 'radio', 'data-c': c, 'aria-checked': String(cur === c), style: `background:${c}`, 'aria-label': c, title: c, onclick: () => pick(c) })),
    h('input', { type: 'color', class: 'wk-sw-pick', value: cur || '#87909e', 'aria-label': `${label}: any color`, title: 'Any color', onchange: (e) => pick(e.target.value) })
  );
  return wrap;
}

/** Colors for a space, its folders and lists, and each list's statuses (lib/work-colors.js).
 *  onlyList: just that list and its statuses. Each pick saves at once. */
function colorsDialog(x, space, onlyList = null) {
  const { h } = x;
  const save = (body) => async (color) => !!(await send(x, { ...body, color }));
  const lists = (space.projects || []).filter((p) => !onlyList || p.id === onlyList);
  const listRow = (p) => h('div', { class: 'wk-color-list' }, [
    h('div', { class: 'wk-color-row' }, [h('b', {}, p.name), swatches(x, p.color, `${p.name} color`, save({ op: 'color', kind: 'project', id: p.id }))]),
    h('div', { class: 'wk-color-statuses' }, (p.statuses || []).map((st) => h('div', { class: 'wk-color-row wk-color-status' }, [
      h('span', {}, x.titleCase ? x.titleCase(st.name) : st.name),
      swatches(x, st.color, `${st.name} status color`, async (color) => !!(await send(x, { op: 'status_color', project: p.id, status: st.name, color })))
    ])))
  ]);
  x.modal({
    title: onlyList ? `Colors: ${lists[0] ? lists[0].name : 'List'}` : `Colors: ${space.name}`,
    sub: 'Colors tell spaces, lists and statuses apart in the sidebar, My Work and boards. Each pick saves at once; ∅ goes back to the default.',
    body: [
      !onlyList && isSuperRole(x) ? h('div', { class: 'wk-color-row wk-color-space' }, [h('b', {}, `${space.name} (space)`), swatches(x, space.color, `${space.name} space color`, save({ op: 'color', kind: 'space', id: space.id }))]) : null,
      !onlyList ? (space.folders || []).map((f) => h('div', { class: 'wk-color-row' }, [h('span', {}, `📁 ${f.name}`), swatches(x, f.color, `${f.name} folder color`, save({ op: 'color', kind: 'folder', id: f.id }))])) : null,
      ...lists.map(listRow)
    ].flat().filter(Boolean),
    submitLabel: 'Done',
    cancel: false,
    onSubmit: async () => { x.renderApp(); }
  });
}

const dot = (color) => {
  const c = HEX.test(color || '') ? color : '#87909e';
  return { class: 'wk-dot', style: `background:${c}`, 'aria-hidden': 'true' };
};
function dayOf(iso) { return iso ? String(iso).slice(0, 10) : ''; }
function dueLabel(x, iso, hasTime) {
  if (!iso) return '';
  const late = new Date(iso) < new Date() ? ' wk-late' : '';
  return x.h('span', { class: `wk-due${late}` }, x.fmtDate(iso, Boolean(hasTime)));
}
function mins(n) {
  if (!n) return '0m';
  const hr = Math.floor(n / 60); const m = n % 60;
  return `${hr ? `${hr}h` : ''}${hr && m ? ' ' : ''}${m ? `${m}m` : ''}`;
}
async function send(x, body, msg) {
  try {
    const r = await x.api('/api/work', { method: 'POST', body });
    if (msg) x.toast(msg);
    return r;
  } catch (e) { x.fail(e); return null; }
}

/* ---------- home: My work + spaces ---------- */

/** When an item is due, in this browser's day: late, today, week (the next 6 days), later or none. */
function dueWhen(i) {
  if (!i.due_at) return 'none';
  const now = new Date(); const t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const t1 = new Date(t0.getTime() + 864e5); const t7 = new Date(t0.getTime() + 7 * 864e5);
  const d = new Date(i.due_at);
  return d < t0 ? 'late' : d < t1 ? 'today' : d < t7 ? 'week' : 'later';
}

/** Items in ClickUp's Home groups: Overdue, Today, Next 7 days, Later and No due date (only groups with items). */
function dueGroups(items) {
  return [['late', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['later', 'Later'], ['none', 'No due date']]
    .map(([key, name]) => ({ key, name, items: items.filter((i) => dueWhen(i) === key) })).filter((g) => g.items.length);
}

function newProject(x, spaces, chosen, folderId) {
  const { h, field, modal } = x;
  const space = h('select', {}, spaces.map((s) => h('option', { value: s.slug }, s.name)));
  if (chosen) space.value = chosen;
  const name = h('input', { type: 'text', maxlength: 120 });
  const kind = h('select', {}, [['tasks', 'Tasks and projects'], ['content', 'Content'], ['process', 'Processes and SOPs'], ['requests', 'Team requests'], ['ideas', 'Ideas (Lightbulb)']].map(([v, l]) => h('option', { value: v }, l)));
  // A folder of the chosen space, when folders are switched on (sql/014).
  const folder = h('select', {});
  const folderField = field('Folder', folder, null, '(optional)');
  const fillFolders = () => {
    const s = spaces.find((x2) => x2.slug === space.value);
    const list = (s && s.folders) || [];
    x.fill(folder, h('option', { value: '' }, 'Not in a folder'), ...list.map((f) => h('option', { value: f.id }, f.name)));
    if (folderId && list.some((f) => f.id === folderId)) folder.value = folderId;
    folderField.hidden = !(s && Array.isArray(s.folders) && s.folders.length);
  };
  space.addEventListener('change', fillFolders);
  fillFolders();
  modal({
    title: 'New list',
    sub: 'A list (project) of work with its own statuses. Start it empty and add to it as you go.',
    body: [field('Space', space), folderField, field('Name', name), field('Workflow', kind, 'Sets the statuses. You can add custom fields after.')],
    submitLabel: 'Create',
    onSubmit: async () => {
      const r = await x.api('/api/work', { method: 'POST', body: { op: 'project', space: space.value, name: name.value, kind: kind.value } });
      if (folder.value) await x.api('/api/work', { method: 'POST', body: { op: 'project_folder', project: r.project.id, folder: folder.value } });
      location.hash = `#/work/p/${r.project.id}`;
    }
  });
}

/** A new folder in a space, to hold lists. */
function newFolder(x, spaces, chosenId) {
  const { h, field, modal } = x;
  const usable = spaces.filter((s) => Array.isArray(s.folders));
  const space = h('select', {}, usable.map((s) => h('option', { value: s.id }, s.name)));
  if (chosenId) space.value = chosenId;
  const name = h('input', { type: 'text', maxlength: 120 });
  modal({
    title: 'New folder',
    sub: 'Folders group lists inside a space: Space › Folder › List.',
    body: [field('Space', space), field('Name', name)],
    submitLabel: 'Create',
    onSubmit: async () => {
      await x.api('/api/work', { method: 'POST', body: { op: 'folder', space: space.value, name: name.value } });
      x.toast('Folder made. Add lists to it from New, or from a list’s Folder button.');
      location.hash = `#/work/s/${space.value}`;
      x.renderApp();
    }
  });
}

/** A new space (super admins): one per brand or area of work. */
function newSpace(x) {
  const { h, field, modal } = x;
  const name = h('input', { type: 'text', maxlength: 80 });
  const priv = h('input', { type: 'checkbox' });
  const only = h('input', { type: 'checkbox' });
  only.onchange = () => { if (only.checked) priv.checked = true; };
  priv.onchange = () => { if (!priv.checked) only.checked = false; };
  modal({
    title: 'New space',
    sub: 'A space holds the folders and lists of one brand or area of work. It starts empty.',
    body: [field('Name', name),
      h('label', { class: 'check-row' }, [priv, ' Private: only super admins and the people you add see it']),
      h('label', { class: 'check-row' }, [only, ' Members only: other super admins don’t see it either. You’re on it; add the rest with Team Members.'])],
    submitLabel: 'Create',
    onSubmit: async () => {
      const r = await x.api('/api/work', { method: 'POST', body: { op: 'space', name: name.value, private: priv.checked, membersOnly: only.checked } });
      location.hash = `#/work/s/${r.space.id}`;
      x.renderApp();
    }
  });
}

/** Puts a list in a folder of its space, or takes it out. */
function chooseFolder(x, project, space) {
  const { h, field, modal } = x;
  const folders = space.folders || [];
  const sel = h('select', {}, [h('option', { value: '' }, 'Not in a folder'), ...folders.map((f) => h('option', { value: f.id }, f.name))]);
  sel.value = project.folder_id || '';
  modal({
    title: `Folder for “${project.name}”`,
    body: [folders.length ? field('Folder', sel) : h('p', { class: 'muted' }, `${space.name} has no folders yet. Make one from New › Folder.`)],
    submitLabel: folders.length ? 'Save' : 'Close',
    onSubmit: async () => {
      if (!folders.length) return;
      await x.api('/api/work', { method: 'POST', body: { op: 'project_folder', project: project.id, folder: sel.value || null } });
      x.toast(sel.value ? 'Moved into the folder.' : 'Taken out of the folder.');
      x.renderApp();
    }
  });
}

/** Rename a folder, or archive it once it's empty. */
function editFolder(x, folder, count) {
  const { h, field, modal } = x;
  const name = h('input', { type: 'text', maxlength: 120, value: folder.name });
  const arch = h('input', { type: 'checkbox', disabled: count ? true : null });
  modal({
    title: `Folder: ${folder.name}`,
    body: [field('Name', name), h('label', { class: 'check-row' }, [arch, count ? ' Archive (move its lists out first)' : ' Archive this empty folder'])],
    submitLabel: 'Save',
    onSubmit: async () => {
      if (arch.checked) await x.api('/api/work', { method: 'POST', body: { op: 'folder', id: folder.id, archived: true } });
      else if (name.value.trim() !== folder.name) await x.api('/api/work', { method: 'POST', body: { op: 'folder', id: folder.id, name: name.value } });
      x.renderApp();
    }
  });
}

/* ---------- a project: list or board ---------- */

// Per-person settings for a project's page, kept in this browser: which
// status groups are folded, whose items show, and whether closed ones do.
const prefs = (pid) => { try { return JSON.parse(localStorage.getItem(`work.p.${pid}`)) || {}; } catch { return {}; } };
const savePrefs = (pid, p) => localStorage.setItem(`work.p.${pid}`, JSON.stringify(p));
// After a quick add, the same status's add box takes the focus again, so a list can be typed in one after another.
let QUICK = null;

async function viewProject(main, seq, x, id, openId) {
  const { h, fill, pageHead, badge } = x;
  let d;
  try { d = await x.api(`/api/work?view=project&id=${encodeURIComponent(id)}`); }
  catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  document.title = `${d.project.name} · Work · MKC Core`;
  const pid = d.project.id;
  const statuses = d.project.statuses;
  const pref = prefs(pid);
  // A project with a dashboard (sql/052) opens on it, unless this browser last chose another view there.
  const hasDash = Boolean(d.project.dashboard && d.project.dashboard.on);
  let mode = hasDash && pref.view !== 'items' ? 'dashboard' : VIEW.mode;
  // Folded groups are kept as "<group by>:<group>"; older saved folds were statuses.
  const fold = new Set((pref.fold || []).map((k) => (/^(status|assignee|priority|due):/.test(k) ? k : `status:${k}`)));
  const me = x.me().personId;
  const top = d.items.filter((i) => !i.parent_id);
  const subs = (i) => d.items.filter((c) => c.parent_id === i.id).length;
  const who = (i) => (i.assignee_ids || []).map(nameOf).join(', ');
  const save = async (i, change, value, msg) => {
    const r = await send(x, { op: 'update', id: i.id, change, value }, msg);
    if (r && r.item && r.item.next_id) x.toast('Done. The next one in the repeat is on the list.');
    if (r) x.renderApp();
    return r;
  };

  const search = h('input', { type: 'search', placeholder: 'Filter by title or tag  ( / )', 'aria-label': 'Filter items', 'aria-keyshortcuts': '/' });
  const people = [...new Set(top.flatMap((i) => i.assignee_ids || []))].filter((p) => p !== me).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const whose = h('select', { 'aria-label': 'Whose items' }, [
    h('option', { value: '' }, 'Everyone'),
    me ? h('option', { value: 'me' }, 'Me') : null,
    h('option', { value: 'none' }, 'Unassigned'),
    ...people.map((p) => h('option', { value: p }, nameOf(p)))
  ]);
  whose.value = pref.whose && (pref.whose === 'me' || pref.whose === 'none' || people.includes(pref.whose)) ? pref.whose : '';
  const dueSel = h('select', { 'aria-label': 'Due' }, [['', 'Any due date'], ['late', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['none', 'No due date']].map(([v, l]) => h('option', { value: v }, l)));
  dueSel.value = ['late', 'today', 'week', 'none'].includes(pref.due) ? pref.due : '';
  const closedBox = h('input', { type: 'checkbox', checked: Boolean(pref.closed) });
  const groupSel = h('select', { 'aria-label': 'Group by' }, [['status', 'Group: status'], ['assignee', 'Group: assignee'], ['priority', 'Group: priority'], ['due', 'Group: due date']].map(([v, l]) => h('option', { value: v }, l)));
  groupSel.value = ['status', 'assignee', 'priority', 'due'].includes(pref.group) ? pref.group : 'status';
  const sortSel = h('select', { 'aria-label': 'Sort by' }, [['', 'Sort: as added'], ['due', 'Sort: due date'], ['priority', 'Sort: priority'], ['title', 'Sort: title'], ['newest', 'Sort: newest']].map(([v, l]) => h('option', { value: v }, l)));
  sortSel.value = ['due', 'priority', 'title', 'newest'].includes(pref.sort) ? pref.sort : '';
  const picked = new Set();
  const bulk = h('div', { class: 'wk-bulk', role: 'region', 'aria-label': 'Change the selected items', hidden: true });
  const body = h('div', {});
  const remember = () => savePrefs(pid, { fold: [...fold], whose: whose.value, due: dueSel.value, closed: closedBox.checked, group: groupSel.value, sort: sortSel.value, open: [...opened], ...(hasDash && mode !== 'dashboard' ? { view: 'items' } : {}) });

  const colorOfStatus = (name) => (statuses.find((st) => st.name === name) || {}).color;
  const statusSelect = (i) => h('select', { class: 'wk-status', style: statusStyle(colorOfStatus(i.status)), 'aria-label': `Status of ${i.title}`, value: i.status, onchange: (e) => save(i, 'status', e.target.value, 'Status changed.') },
    statuses.map((s) => h('option', { value: s.name }, s.name)));
  const priSelect = (i) => h('select', { class: `wk-cell wk-pri-${i.priority || 'none'}`, 'aria-label': `Priority of ${i.title}`, value: i.priority || '', onchange: (e) => save(i, 'priority', e.target.value || null, 'Priority changed.') },
    [h('option', { value: '' }, '—'), ...PRI.map((p) => h('option', { value: p }, p))]);
  /** ClickUp's assignee picker in a row: the people's initials, and a menu of
   *  everyone to tick. The change saves when the menu closes. */
  const assigneeCell = (i) => {
    const chosen = new Set(i.assignee_ids || []);
    const boxes = [...(PEOPLE || new Map()).entries()].sort((a, b) => a[1].localeCompare(b[1]))
      .map(([pId, name]) => h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', value: pId, checked: chosen.has(pId) }), ` ${name}`]));
    const menu = h('details', { class: 'wk-assign' });
    menu.append(
      h('summary', { 'aria-label': `Assignees of ${i.title}: ${who(i) || 'nobody yet'}. Change`, title: who(i) || 'Nobody yet' },
        chosen.size ? [...chosen].map((pId) => h('span', { class: 'wk-av' }, initials(nameOf(pId)))) : [h('span', { class: 'wk-av wk-av-none' }, '+')]),
      h('div', { class: 'wk-assign-menu' }, [...boxes, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => { menu.open = false; } }, 'Done')])
    );
    menu.addEventListener('toggle', () => {
      if (menu.open) { document.querySelectorAll('details.wk-assign[open]').forEach((m) => { if (m !== menu) m.open = false; }); return; }
      const now = boxes.map((l) => l.querySelector('input')).filter((b) => b.checked).map((b) => b.value);
      if (now.length === chosen.size && now.every((pId) => chosen.has(pId))) return;
      save(i, 'assignees', now, 'Assignees saved.');
    });
    return menu;
  };
  const dueInput = (i) => h('input', {
    type: 'date', class: `wk-cell${!i.closed && i.due_at && new Date(i.due_at) < new Date() ? ' wk-late' : ''}`, 'aria-label': `Due date of ${i.title}`, value: dayOf(i.due_at),
    onchange: (e) => save(i, 'due', e.target.value, e.target.value ? 'Due date saved.' : 'Due date cleared.')
  });

  /** ClickUp's "+ Add task": type a title and press Enter to add it in this status. */
  function quickAdd(status) {
    const input = h('input', { type: 'text', maxlength: 300, placeholder: '+ Add item', 'aria-label': `Add an item in ${status.name}` });
    const form = h('form', {
      class: 'wk-quick',
      onsubmit: async (e) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title) return;
        input.disabled = true;
        const payload = { op: 'create', project: pid, title, status: status.name, assignees: whose.value === 'me' && me ? [me] : (whose.value && whose.value !== 'none' ? [whose.value] : []) };
        const r = await send(x, payload);
        input.disabled = false;
        if (r) { QUICK = { pid, status: status.name }; x.renderApp(); }
      }
    }, [input]);
    if (QUICK && QUICK.pid === pid && QUICK.status === status.name) { QUICK = null; setTimeout(() => input.focus(), 0); }
    return form;
  }

  // Sub-items open inside the list, under their item, as in ClickUp.
  const opened = new Set((pref.open || []).filter((oid) => top.some((i) => i.id === oid)));
  const kids = (i) => d.items.filter((c) => c.parent_id === i.id && (closedBox.checked || !c.closed));
  const pickBox = (i) => h('input', {
    type: 'checkbox', 'aria-label': `Select ${i.title}`, checked: picked.has(i.id),
    onchange: (e) => { if (e.target.checked) picked.add(i.id); else picked.delete(i.id); draw(); }
  });
  /** The item's title, with a pencil to rename it right in the list, as in ClickUp.
   *  Enter or a click elsewhere saves; Escape puts the old title back. */
  function titleCell(i) {
    const link = h('a', { href: `#/work/p/${pid}/${i.id}`, 'aria-current': i.id === openId ? 'true' : null }, i.title);
    const wrap = h('span', { class: 'wk-title' });
    const edit = () => {
      const input = h('input', { type: 'text', class: 'wk-title-input', maxlength: 300, value: i.title, 'aria-label': `Rename ${i.title}` });
      let done = false;
      const finish = async (keep) => {
        if (done) return;
        done = true;
        const title = input.value.trim();
        if (!keep || !title || title === i.title) { fill(wrap, link, pencil); pencil.focus(); return; }
        input.disabled = true;
        if (!(await save(i, 'title', title, 'Renamed.'))) { done = false; input.disabled = false; input.focus(); }
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
      fill(wrap, input);
      input.focus();
      input.select();
    };
    const pencil = h('button', { type: 'button', class: 'wk-rename', 'aria-label': `Rename ${i.title}`, title: 'Rename', onclick: edit }, '✎');
    fill(wrap, link, runMissed(i) ? badge('Run missed', 'run-missed') : null, pencil);
    return wrap;
  }

  /** One row of the list: an item, or (sub) a sub-item shown under it. */
  function row(i, sub) {
    const n = sub ? 0 : subs(i);
    const toggle = n ? h('button', {
      type: 'button', class: 'wk-subtoggle', 'aria-expanded': String(opened.has(i.id)), 'aria-label': `${opened.has(i.id) ? 'Hide' : 'Show'} the ${n} sub-item${n === 1 ? '' : 's'} of ${i.title}`,
      onclick: () => { if (opened.has(i.id)) opened.delete(i.id); else opened.add(i.id); remember(); draw(); }
    }, [h('span', { 'aria-hidden': 'true' }, opened.has(i.id) ? '▾' : '▸'), ` ${n}`]) : null;
    return h('tr', { class: [sub ? 'wk-sub' : '', i.id === openId ? 'wk-open' : '', picked.has(i.id) ? 'wk-picked' : ''].join(' ').trim() || null }, [
      h('td', { class: 'wk-pick', 'data-label': 'Select' }, pickBox(i)),
      h('td', { 'data-label': sub ? 'Sub-item' : 'Item' }, [
        sub ? h('span', { class: 'wk-sub-mark', 'aria-hidden': 'true' }, '↳ ') : null,
        titleCell(i),
        toggle,
        i.recurrence ? h('span', { class: 'muted', title: `Repeats ${i.recurrence}` }, ' ↻') : null,
        ...(i.tags || []).slice(0, 3).map((t) => h('span', { class: 'wk-tag' }, t))
      ]),
      h('td', { 'data-label': 'Assignees' }, assigneeCell(i)),
      h('td', { 'data-label': 'Priority' }, priSelect(i)),
      h('td', { 'data-label': 'Due' }, dueInput(i)),
      h('td', { 'data-label': 'Status' }, statusSelect(i))
    ]);
  }
  /** Type a title under an open item and press Enter to add a sub-item to it. */
  function subAdd(parent) {
    const input = h('input', { type: 'text', maxlength: 300, placeholder: '+ Add sub-item', 'aria-label': `Add a sub-item to ${parent.title}` });
    const form = h('form', {
      class: 'wk-quick wk-subadd',
      onsubmit: async (e) => {
        e.preventDefault();
        const title = input.value.trim();
        if (!title) return;
        input.disabled = true;
        const r = await send(x, { op: 'create', project: pid, title, status: parent.status, parent: parent.id, assignees: [] });
        input.disabled = false;
        if (r) { QUICK = { pid, sub: parent.id }; x.renderApp(); }
      }
    }, [input]);
    if (QUICK && QUICK.pid === pid && QUICK.sub === parent.id) { QUICK = null; setTimeout(() => input.focus(), 0); }
    return h('tr', { class: 'wk-sub wk-subadd-row' }, [h('td', { class: 'wk-pick' }), h('td', { colspan: 5 }, form)]);
  }

  const shownStatuses = () => statuses.filter((s) => closedBox.checked || s.type !== 'closed');
  function shown() {
    const q = search.value.trim().toLowerCase();
    const w = whose.value;
    return top.filter((i) => (closedBox.checked || !i.closed)
      && (!q || i.title.toLowerCase().includes(q) || (i.tags || []).some((t) => t.includes(q)))
      && (!dueSel.value || (dueSel.value === 'week' ? ['today', 'week'].includes(dueWhen(i)) : dueWhen(i) === dueSel.value))
      && (!w || (w === 'me' ? (i.assignee_ids || []).includes(me) : w === 'none' ? !(i.assignee_ids || []).length : (i.assignee_ids || []).includes(w))));
  }

  function draw() {
    tools.classList.toggle('wd-only', mode === 'dashboard');
    if (bar) bar.hidden = mode === 'dashboard';
    if (mode === 'dashboard') {
      picked.clear(); drawBulk();
      drawDashboard(body, x, { pid, openId, stale: () => x.stale(seq) || mode !== 'dashboard', href: (itemId) => `#/work/p/${pid}/${itemId}`, onEdit: (now) => editDashboard(x, now) });
      return;
    }
    const items = shown();
    if (mode !== 'list') picked.clear();
    drawBulk();
    drawChips();
    views.refresh();
    count.textContent = `${items.length} item${items.length === 1 ? '' : 's'}`;
    if (mode === 'calendar') {
      // The month calendar (js/calendar.js): drag an item to another day, or from No due date onto a day, to set its due date.
      fill(body, monthCalendar(x, {
        scope: `work.${pid}`, items, undated: true, redraw: draw,
        onMove: (i, day) => save(i, 'due', day ? movedDue(i, day) : '', day ? 'Due date moved.' : 'Due date cleared.'),
        chip: (i) => h('a', {
          class: `cal-item${i.closed ? ' cal-closed' : ''}${i.id === openId ? ' wk-open' : ''}`, href: `#/work/p/${pid}/${i.id}`,
          'aria-current': i.id === openId ? 'true' : null, title: [i.title, i.status, i.priority, who(i)].filter(Boolean).join(' · ')
        }, [i.priority ? h('span', { class: `cal-pri cal-pri-${i.priority}`, 'aria-hidden': 'true' }) : null, i.title])
      }));
      return;
    }
    if (mode === 'board') {
      fill(body, h('div', { class: 'wk-board' }, shownStatuses().map((s) => {
        const col = items.filter((i) => i.status === s.name);
        const section = h('section', {
          class: 'wk-col', 'aria-label': s.name,
          ondragover: (e) => { if (e.dataTransfer.types.includes('text/x-work-item')) { e.preventDefault(); section.classList.add('wk-drop'); } },
          ondragleave: () => section.classList.remove('wk-drop'),
          ondrop: (e) => {
            e.preventDefault();
            section.classList.remove('wk-drop');
            const item = top.find((i) => i.id === e.dataTransfer.getData('text/x-work-item'));
            if (item && item.status !== s.name) save(item, 'status', s.name, `Moved to ${s.name}.`);
          }
        }, [
          h('h3', {}, [statusPill(x, s.name, s.color), h('span', { class: 'muted wk-n' }, String(col.length))]),
          ...col.map((i) => h('article', {
            class: `wk-card${i.id === openId ? ' wk-open' : ''}`, draggable: 'true',
            ondragstart: (e) => { e.dataTransfer.setData('text/x-work-item', i.id); e.dataTransfer.effectAllowed = 'move'; }
          }, [
            h('a', { href: `#/work/p/${pid}/${i.id}`, 'aria-current': i.id === openId ? 'true' : null }, i.title),
            h('div', { class: 'wk-meta' }, [i.priority ? badge(i.priority, PRI_CLASS[i.priority]) : null, dueLabel(x, i.due_at, i.due_has_time), who(i) ? h('span', { class: 'muted' }, who(i)) : null, subs(i) ? h('span', { class: 'muted' }, `${subs(i)} sub-items`) : null]),
            statusSelect(i)
          ])),
          quickAdd(s)
        ]);
        return section;
      })));
      return;
    }
    // The list, in groups as ClickUp does: by status (the default), assignee, priority or due date.
    const groups = groupsOf(items);
    fill(body, ...groups.map((g) => {
      const group = sortItems(g.items);
      const fkey = `${groupSel.value}:${g.key}`;
      const folded = fold.has(fkey);
      const toggle = h('button', {
        type: 'button', class: 'wk-fold', 'aria-expanded': String(!folded),
        onclick: () => { if (fold.has(fkey)) fold.delete(fkey); else fold.add(fkey); remember(); draw(); }
      }, [h('span', { class: 'wk-chev', 'aria-hidden': 'true' }, folded ? '▸' : '▾'), g.color !== undefined ? statusPill(x, g.name, g.color) : ` ${g.name} `, h('span', { class: 'muted wk-n' }, String(group.length))]);
      const allBox = h('input', {
        type: 'checkbox', 'aria-label': `Select every item in ${g.name}`, checked: group.length > 0 && group.every((i) => picked.has(i.id)),
        onchange: (e) => { group.forEach((i) => (e.target.checked ? picked.add(i.id) : picked.delete(i.id))); draw(); }
      });
      return h('section', { class: 'card wk-group', 'aria-label': g.name }, [
        h('h3', {}, toggle),
        folded ? null : [
          group.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable wk-table' }, [
            h('thead', {}, h('tr', {}, [h('th', { class: 'wk-pick' }, allBox), ...['Item', 'Assignees', 'Priority', 'Due', 'Status'].map(headCell)])),
            h('tbody', {}, group.flatMap((i) => [row(i, false), ...(opened.has(i.id) ? [...kids(i).map((c) => row(c, true)), subAdd(i)] : [])]))
          ])) : null,
          g.status ? quickAdd(g.status) : null
        ]
      ].flat());
    }));
  }

  /** The groups the list shows. Grouped by status, every status shows (so you can add to it); otherwise only groups with items. */
  function groupsOf(items) {
    const by = groupSel.value;
    if (by === 'assignee') {
      const ids = [...new Set(items.flatMap((i) => i.assignee_ids || []))].sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
      const out = ids.map((pId) => ({ key: pId, name: nameOf(pId), items: items.filter((i) => (i.assignee_ids || []).includes(pId)) }));
      const none = items.filter((i) => !(i.assignee_ids || []).length);
      return none.length ? [...out, { key: 'none', name: 'Unassigned', items: none }] : out;
    }
    if (by === 'priority') {
      return [...PRI, null].map((p) => ({ key: p || 'none', name: p ? p[0].toUpperCase() + p.slice(1) : 'No priority', items: items.filter((i) => (i.priority || null) === p) })).filter((g) => g.items.length);
    }
    if (by === 'due') return dueGroups(items);
    return shownStatuses().map((st) => ({ key: st.name, name: st.name, color: st.color, status: st, items: items.filter((i) => i.status === st.name) }));
  }

  /** The order inside a group: as added, or by due date, priority, title or newest. */
  function sortItems(list) {
    const by = sortSel.value;
    if (!by) return list;
    const rank = (i) => (i.priority ? PRI.indexOf(i.priority) : PRI.length);
    const due = (i) => (i.due_at ? new Date(i.due_at).getTime() : Infinity);
    const cmp = {
      due: (a, b) => due(a) - due(b),
      priority: (a, b) => rank(a) - rank(b) || due(a) - due(b),
      title: (a, b) => a.title.localeCompare(b.title),
      newest: (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))
    }[by];
    return cmp ? [...list].sort(cmp) : list;
  }

  /** A column heading. Item, Priority and Due sort the list when clicked (the same as the Sort menu); a second click goes back to as added. */
  function headCell(t) {
    const by = { Item: 'title', Priority: 'priority', Due: 'due' }[t];
    if (!by) return h('th', {}, t);
    const on = sortSel.value === by;
    const label = on ? `${t}, sorted. Click to go back to the order added` : `Sort by ${t.toLowerCase()}`;
    return h('th', { 'aria-sort': on ? 'ascending' : null }, h('button', {
      type: 'button', class: 'sl-sort', 'aria-label': label, title: label,
      onclick: () => { sortSel.value = on ? '' : by; remember(); draw(); }
    }, [t, h('span', { class: 'sl-sort-mark', 'aria-hidden': 'true' }, on ? ' ▲' : '')]));
  }

  /** ClickUp's bulk bar: what you change here applies to every ticked item. */
  function drawBulk() {
    const ids = [...picked].filter((pk) => d.items.some((i) => i.id === pk));
    if (!ids.length) { fill(bulk); bulk.hidden = true; return; }
    bulk.hidden = false;
    const apply = async (change, value, label) => {
      let done = 0;
      for (const pk of ids) { if (await send(x, { op: 'update', id: pk, change, value })) done += 1; }
      x.toast(`${label} on ${done} item${done === 1 ? '' : 's'}.`);
      picked.clear();
      x.renderApp();
    };
    // Adds the person to each item's assignees, keeping the people already on it.
    const addPerson = async (pId) => {
      let done = 0;
      for (const pk of ids) {
        const item = d.items.find((i) => i.id === pk);
        const now = item.assignee_ids || [];
        if (now.includes(pId) || await send(x, { op: 'update', id: pk, change: 'assignees', value: [...now, pId] })) done += 1;
      }
      x.toast(`${nameOf(pId)} assigned to ${done} item${done === 1 ? '' : 's'}.`);
      picked.clear();
      x.renderApp();
    };
    fill(bulk,
      h('strong', {}, `${ids.length} selected`),
      h('select', { 'aria-label': 'Set the status of the selected items', onchange: (e) => e.target.value && apply('status', e.target.value, 'Status changed') },
        [h('option', { value: '' }, 'Status…'), ...statuses.map((st) => h('option', { value: st.name }, st.name))]),
      h('select', { 'aria-label': 'Set the priority of the selected items', onchange: (e) => e.target.value && apply('priority', e.target.value === 'none' ? null : e.target.value, 'Priority changed') },
        [h('option', { value: '' }, 'Priority…'), ...PRI.map((p) => h('option', { value: p }, p)), h('option', { value: 'none' }, 'No priority')]),
      PEOPLE && PEOPLE.size ? h('select', { 'aria-label': 'Add a person to the selected items', onchange: (e) => e.target.value && addPerson(e.target.value) },
        [h('option', { value: '' }, 'Assign…'), ...[...PEOPLE.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([pId, name]) => h('option', { value: pId }, name))]) : null,
      moveMenu(x, pid, 'Move the selected items to another project', async (to, p) => {
        const tops = ids.filter((pk) => top.some((i) => i.id === pk));
        if (!tops.length) { x.toast('Sub-items move with their parent item.'); return; }
        if (!confirm(`Move ${tops.length} item${tops.length === 1 ? '' : 's'} and ${tops.length === 1 ? 'its' : 'their'} sub-items to ${p ? p.name : 'that project'}?`)) return;
        let done = 0;
        for (const pk of tops) { if (await send(x, { op: 'update', id: pk, change: 'project', value: to })) done += 1; }
        x.toast(`Moved ${done} item${done === 1 ? '' : 's'} to ${p ? p.name : 'the project'}.`);
        picked.clear();
        x.renderApp();
      }),
      h('label', { class: 'wk-bulk-due' }, ['Due ', h('input', { type: 'date', 'aria-label': 'Set the due date of the selected items', onchange: (e) => apply('due', e.target.value, e.target.value ? 'Due date set' : 'Due date cleared') })]),
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => deleteEntries(x, { kind: 'item', refs: [...ids], one: 'task', name: ids.length === 1 ? d.items.find((i) => i.id === ids[0]).title : '' }, () => { picked.clear(); x.renderApp(); }) }, 'Delete'),
      h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: () => { picked.clear(); draw(); } }, 'Clear')
    );
  }

  const count = h('span', { class: 'muted' });
  // How many open items are overdue; a click shows just those. Clear filters puts the list back to everything.
  const lateBtn = h('button', { type: 'button', class: 'btn btn-link btn-sm sl-late', hidden: true, onclick: () => { dueSel.value = 'late'; remember(); draw(); } });
  const clearBtn = h('button', {
    type: 'button', class: 'btn btn-link btn-sm', hidden: true,
    onclick: () => { search.value = ''; whose.value = ''; dueSel.value = ''; remember(); draw(); }
  }, 'Clear filters');
  function drawChips() {
    const late = top.filter((i) => !i.closed && dueWhen(i) === 'late').length;
    lateBtn.hidden = !late || dueSel.value === 'late';
    lateBtn.textContent = `${late} overdue`;
    lateBtn.setAttribute('aria-label', `Show the ${late} overdue item${late === 1 ? '' : 's'}`);
    clearBtn.hidden = !(search.value || whose.value || dueSel.value);
  }
  search.addEventListener('input', draw);
  whose.addEventListener('change', () => { remember(); draw(); });
  dueSel.addEventListener('change', () => { remember(); draw(); });
  closedBox.addEventListener('change', () => { remember(); draw(); });
  groupSel.addEventListener('change', () => { remember(); draw(); });
  sortSel.addEventListener('change', () => { remember(); draw(); });
  // Saved views: this project's filters, grouping and sort under a name (js/views.js).
  const views = viewsMenu(x, `work.${pid}`,
    () => ({ q: search.value.trim(), whose: whose.value, due: dueSel.value, closed: closedBox.checked, group: groupSel.value, sort: sortSel.value }),
    (v) => {
      search.value = String(v.q || ''); whose.value = v.whose || ''; dueSel.value = v.due || ''; closedBox.checked = Boolean(v.closed);
      groupSel.value = v.group || 'status'; if (!groupSel.value) groupSel.value = 'status'; sortSel.value = v.sort || '';
      remember(); draw();
    });
  // How far along the list is. Its dashboard says the same, in more detail.
  const p = d.progress;
  const share = p && p.total ? Math.round((p.finished / p.total) * 100) : 0;
  const bar = p && p.total ? h('div', { class: 'wk-prog', 'data-tour': 'work-progress' }, [
    h('span', {}, [h('b', {}, `${p.finished} of ${p.total}`), ` finished (${share}%)`]), h('span', { class: 'wd-meter', 'aria-hidden': 'true' }, h('span', { style: `width:${share}%` }))
  ]) : null;
  const seg = viewSwitch(x, [...(hasDash ? ['dashboard'] : []), 'list', 'board', 'calendar'], mode, (m) => {
    mode = m;
    if (m !== 'dashboard') { VIEW.mode = m; localStorage.setItem('work.mode', m); }
    remember(); draw();
  });
  const tools = h('div', { class: 'toolbar' }, [hasDash ? seg : null, search, whose, dueSel, groupSel, sortSel, h('label', { class: 'check-row' }, [closedBox, ' Show closed']), hasDash ? null : seg, views.el, count, lateBtn, clearBtn]);
  fill(main,
    pageHead([h('span', dot(listColor(d.project, spaceOf(d.space.id)))), ' ', d.project.name], [d.project.description ? h('div', {}, d.project.description) : null, mkcId(x, d.project.mkc_id)], [
      isLead(x) ? moreMenu(x, 'List settings', [
        spaceOf(d.space.id) ? { label: 'Colors & Statuses', onClick: () => colorsDialog(x, spaceOf(d.space.id), d.project.id) } : null,
        // Off until someone turns it on; needs sql/052.
        d.project.dashboard === undefined ? null : { label: hasDash ? 'Dashboard Settings' : 'Add a Dashboard', tour: 'work-dashboard-on', onClick: async () => {
          if (!hasDash) { savePrefs(pid, { ...prefs(pid), view: undefined }); await startDashboard(x, d.project); return; }
          try { await editDashboard(x, await x.api(`/api/work?view=dashboard&id=${encodeURIComponent(pid)}`)); } catch (e) { x.fail(e); }
        } },
        { label: 'Custom Fields', onClick: () => editFields(x, d.project) },
        spaceOf(d.space.id) && Array.isArray(spaceOf(d.space.id).folders) ? { label: 'Move to a Folder', onClick: () => chooseFolder(x, d.project, spaceOf(d.space.id)) } : null,
        !d.project.desk ? { label: 'Archive List', danger: true, onClick: () => archiveProject(x, d.project, d.space) } : null
      ]) : null,
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => newItem(x, d.project) }, 'New Item')
    ], [h('a', { href: '#/work' }, 'Work'), ' › ', h('a', { href: `#/work/s/${d.space.id}` }, d.space.name)]),
    bar,
    tools,
    bulk,
    body
  );
  draw();
}

/** A "Move to…" menu of the other projects this person can see, by space. */
function moveMenu(x, fromId, label, onPick) {
  const { h } = x;
  const groups = SPACES.map((sp) => [sp, (sp.projects || []).filter((p) => p.id !== fromId)]).filter(([, ps]) => ps.length);
  if (!groups.length) return null;
  return h('select', { 'aria-label': label, onchange: (e) => { const v = e.target.value; e.target.value = ''; if (v) onPick(v, SPACES.flatMap((sp) => sp.projects || []).find((p) => p.id === v)); } }, [
    h('option', { value: '' }, 'Move to…'),
    ...groups.map(([sp, ps]) => h('optgroup', { label: sp.name }, ps.map((p) => h('option', { value: p.id }, p.name))))
  ]);
}

/** A super admin picks which account managers and supervisors work in a shared space. */
/** Archives a project with nothing open in it. Its items go with it and come back if it is restored. */
async function archiveProject(x, project, space) {
  if (!confirm(`Archive “${project.name}”? It leaves Work, with its items, until someone restores it from ${space.name} › Archived. Nothing is deleted.`)) return;
  try {
    await x.api('/api/work', { method: 'POST', body: { op: 'project_archive', project: project.id, archived: true } });
  } catch (e) { x.fail(e); return; }
  x.toast(`Archived “${project.name}”.`);
  location.hash = `#/work/s/${space.id}`;
  x.renderApp();
}

/** A space's archived projects, each with Restore. */
async function showArchived(x, space) {
  const { h, modal } = x;
  let d;
  try { d = await x.api(`/api/work?view=archived&id=${encodeURIComponent(space.id)}`); } catch (e) { x.fail(e); return; }
  let close = null;
  const rows = d.projects.map((p) => h('li', { class: 'wk-arch-row' }, [
    h('span', {}, [h('b', {}, p.name), ' ', h('span', { class: 'muted' }, `${p.items} item${p.items === 1 ? '' : 's'}`)]),
    h('button', {
      class: 'btn btn-secondary btn-sm', type: 'button',
      onclick: async (e) => {
        e.currentTarget.disabled = true;
        try { await x.api('/api/work', { method: 'POST', body: { op: 'project_archive', project: p.id, archived: false } }); }
        catch (err) { e.currentTarget.disabled = false; x.fail(err); return; }
        x.toast(`Restored “${p.name}”.`);
        if (close) close();
        x.renderApp();
      }
    }, 'Restore')
  ]));
  close = modal({
    title: `Archived projects: ${space.name}`,
    body: [
      h('p', { class: 'muted' }, 'Archived projects and their items are out of Work, My work, search and the morning email. Restore one to bring it back as it was.'),
      rows.length ? h('ul', { class: 'wk-arch' }, rows) : h('div', { class: 'empty' }, 'Nothing archived in this space.')
    ],
    submitLabel: 'Close',
    cancel: false,
    onSubmit: async () => {}
  });
}

async function editMembers(x, space) {
  const { h, modal } = x;
  let d;
  try { d = await x.api(`/api/work?view=members&id=${encodeURIComponent(space.id)}`); } catch (e) { x.fail(e); return; }
  const ROLE = { super_admin: 'Super admin', manager: 'Manager', account_manager: 'Account manager', supervisor: 'Supervisor', assistant: 'Assistant' };
  // Members-only (a private space closed to super admins who aren't on it): super admins are then ticked like anyone else.
  const only = h('input', { type: 'checkbox', checked: d.space.membersOnly, disabled: !d.ready });
  const boxes = d.people.map((p) => {
    const input = h('input', { type: 'checkbox', value: p.id, checked: p.member || (p.role === 'super_admin' && p.id === d.me && d.space.membersOnly), disabled: !d.ready });
    const row = h('label', { class: 'check-row' }, [input, ` ${p.name} `, h('span', { class: 'muted' }, ROLE[p.role] || '')]);
    row.dataset.role = p.role;
    return row;
  });
  const showSupers = () => {
    for (const row of boxes.filter((r) => r.dataset.role === 'super_admin')) {
      row.hidden = !only.checked;
      const input = row.querySelector('input');
      if (only.checked && input.value === d.me) input.checked = true;
    }
  };
  only.onchange = showSupers;
  showSupers();
  modal({
    title: `Team members: ${space.name}`,
    body: [
      h('p', { class: 'muted' }, d.space.private
        ? 'This space is private: only the people ticked here see it, its lists and items, and every super admin too unless it is Members only. Managers ticked here work in it as they do elsewhere; account managers and supervisors see its items, not Sales. Assistants can be on it too, so its items can be theirs.'
        : 'Managers and super admins already see every shared space. Tick the account managers and supervisors who work in this one: they see its projects and items, and only Work items in My work and search. They can’t see Sales or the private Super Admin space, add projects or change custom fields.'),
      d.ready ? null : h('p', { class: 'wk-warn' }, 'Space members switch on once the database change (migration 013) is applied.'),
      d.space.private ? h('label', { class: 'check-row wk-members-only' }, [only, ' Members only: super admins who aren’t ticked below don’t see this space, in Work, My work, search or anywhere else. Keep at least one super admin on it.']) : null,
      boxes.length ? h('div', { class: 'wk-people' }, boxes) : h('div', { class: 'empty' }, 'Nobody on the team is an account manager or supervisor yet. Give someone that role under People first.')
    ],
    submitLabel: d.ready && boxes.length ? 'Save' : 'Close',
    onSubmit: async () => {
      if (!d.ready || !boxes.length) return;
      const people = boxes.filter((l) => !l.hidden).map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
      const r = await x.api('/api/work', { method: 'POST', body: { op: 'members', space: space.id, people, ...(d.space.private ? { membersOnly: only.checked } : {}) } });
      x.toast(r.left ? 'Saved. You’re no longer on this space, so it’s gone from your Work.' : 'Team members saved.');
      if (r.left) location.hash = '#/work';
      x.renderApp();
    }
  });
}

function personPicker(x, chosen) {
  const { h } = x;
  const boxes = [...PEOPLE.entries()].map(([id, name]) => h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', value: id, checked: chosen.includes(id) }), ` ${name}`]));
  const wrap = h('div', { class: 'wk-people' }, boxes);
  wrap.values = () => boxes.map((l) => l.querySelector('input')).filter((i) => i.checked).map((i) => i.value);
  return wrap;
}

function newItem(x, project, parent) {
  const { h, field, modal } = x;
  const title = h('input', { type: 'text', maxlength: 300 });
  const status = h('select', {}, project.statuses.map((s) => h('option', { value: s.name }, s.name)));
  const pri = h('select', {}, [h('option', { value: '' }, 'None'), ...PRI.map((p) => h('option', { value: p }, p))]);
  const due = h('input', { type: 'date' });
  const repeat = h('select', {}, REPEAT.map(([v, l]) => h('option', { value: v }, l)));
  const people = personPicker(x, []);
  modal({
    title: parent ? 'New sub-item' : 'New item',
    body: [field('Title', title), h('div', { class: 'row' }, [field('Status', status), field('Priority', pri)]), h('div', { class: 'row' }, [field('Due', due, null, '(optional)'), field('Repeat', repeat)]), field('Assignees', people)],
    submitLabel: 'Add',
    onSubmit: async () => {
      const body = { op: 'create', project: project.id, title: title.value, status: status.value, assignees: people.values() };
      if (pri.value) body.priority = pri.value;
      if (due.value) body.due = due.value;
      if (repeat.value) body.recurrence = repeat.value;
      if (parent) body.parent = parent;
      const r = await x.api('/api/work', { method: 'POST', body });
      x.toast('Added.');
      if (parent) x.renderApp(); else location.hash = `#/work/p/${project.id}/${r.item.id}`;
    }
  });
}

function editFields(x, project) {
  const { h, modal } = x;
  const rows = h('div', { class: 'stack' });
  const addRow = (f = { name: '', type: 'text', options: [] }) => {
    const name = h('input', { type: 'text', maxlength: 60, value: f.name, 'aria-label': 'Field name' });
    const type = h('select', { 'aria-label': 'Field type', value: f.type }, FIELD_TYPES.map(([v, l]) => h('option', { value: v }, l)));
    const opts = h('input', { type: 'text', value: (f.options || []).join(', '), placeholder: 'Choices, separated by commas', 'aria-label': 'Choices' });
    const row = h('div', { class: 'wk-field-row' }, [name, type, opts, h('button', { class: 'btn btn-link', type: 'button', onclick: () => row.remove() }, 'Remove')]);
    row.read = () => ({ key: f.key, name: name.value, type: type.value, options: opts.value.split(',').map((s) => s.trim()).filter(Boolean) });
    rows.appendChild(row);
  };
  (project.fields || []).forEach(addRow);
  modal({
    title: 'Custom fields',
    sub: 'Extra fields every item in this project can fill in, like a budget or a channel.',
    body: [rows, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => addRow() }, 'Add a field')],
    onSubmit: async () => {
      const fields = [...rows.children].map((r) => r.read()).filter((f) => f.name.trim());
      await x.api('/api/work', { method: 'POST', body: { op: 'fields', project: project.id, fields } });
      x.toast('Fields saved.');
      x.renderApp();
    }
  });
}

/* ---------- one item ---------- */

async function viewItem(main, seq, x, id, panel = null) {
  const { h, fill, pageHead, badge, field, fmtDate } = x;
  let d;
  try { d = await x.api(`/api/work?view=item&id=${encodeURIComponent(id)}`); }
  catch (e) { if (!x.stale(seq)) { x.showError(main, e); if (panel) main.prepend(panelBar(x, panel.back)); } return; }
  if (x.stale(seq)) return;
  const i = d.item;
  if (!panel) document.title = `${i.title} · Work · MKC Core`;
  const upd = async (change, value, msg = 'Saved.') => { const r = await send(x, { op: 'update', id: i.id, change, value }, msg); if (r) x.renderApp(); return r; };
  const me = x.me();

  const stColor = (d.project.statuses.find((st) => st.name === i.status) || {}).color;
  const status = h('select', { class: 'wk-status wk-status-top', style: statusStyle(stColor), 'aria-label': 'Status', 'data-tour': 'work-item-status', value: i.status, onchange: async (e) => { const r = await upd('status', e.target.value, 'Status changed.'); if (r && r.item && r.item.next_id) x.toast('Done. The next one in the repeat is ready.'); } },
    d.project.statuses.map((s) => h('option', { value: s.name }, s.name)));
  const pri = h('select', { value: i.priority || '', onchange: (e) => upd('priority', e.target.value || null) }, [h('option', { value: '' }, 'None'), ...PRI.map((p) => h('option', { value: p }, p))]);
  const due = h('input', { type: 'date', value: dayOf(i.due_at), onchange: (e) => upd('due', e.target.value) });
  // A time to be reminded: a push to whoever it's assigned to (core.remind_due, sql/040).
  const local = (iso) => { if (!iso) return ''; const d0 = new Date(iso); return new Date(d0.getTime() - d0.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const remind = h('input', { type: 'datetime-local', step: 300, value: i.remind_at && !i.reminded_at ? local(i.remind_at) : '', onchange: (e) => upd('remind', e.target.value ? new Date(e.target.value).toISOString() : null, e.target.value ? 'Reminder set.' : 'Reminder off.') });
  const start = h('input', { type: 'date', value: dayOf(i.start_at), onchange: (e) => upd('start', e.target.value) });
  const est = h('input', { type: 'number', min: 0, step: 15, value: i.time_estimate_min ?? '', onchange: (e) => upd('estimate', e.target.value === '' ? null : Number(e.target.value)) });
  const repeat = h('select', { value: i.recurrence || '', onchange: (e) => upd('recurrence', e.target.value || null) }, REPEAT.map(([v, l]) => h('option', { value: v }, l)));
  const tags = h('input', { type: 'text', value: (i.tags || []).join(', '), placeholder: 'Comma separated', onchange: (e) => upd('tags', e.target.value.split(',').map((t) => t.trim()).filter(Boolean)) });

  const fieldInput = (f) => {
    const v = (i.fields || {})[f.key];
    const save = (value) => upd('field', { key: f.key, value });
    if (f.type === 'checkbox') return h('input', { type: 'checkbox', checked: v === true, onchange: (e) => save(e.target.checked) });
    if (f.type === 'select') return h('select', { value: v || '', onchange: (e) => save(e.target.value) }, [h('option', { value: '' }, '—'), ...(f.options || []).map((o) => h('option', { value: o }, o))]);
    const type = { number: 'number', money: 'number', date: 'date', url: 'url' }[f.type] || 'text';
    return h('input', { type, value: v ?? '', step: f.type === 'money' ? '0.01' : null, onchange: (e) => save(e.target.value) });
  };

  // Formatted to read, a tap to edit; saves when you click away, as in ClickUp (js/description.js).
  const desc = descriptionCard(x, i, d.files || {}, async (text) => { const r = await send(x, { op: 'update', id: i.id, change: 'body', value: text }, 'Description saved.'); if (r) i.body = text; return Boolean(r); }, { auto: Boolean((i.fields && i.fields.office_bot) || (i.recorded_by && i.recorded_by !== 'mk')) });
  const watching = (i.watcher_ids || []).includes(me.personId);

  const checklist = h('section', { class: 'card', 'aria-labelledby': 'wk-cl' }, [
    h('h2', { id: 'wk-cl', class: 'has-ico' }, withIcon('checks', `Checklist (${d.checklist.filter((c) => c.done).length}/${d.checklist.length})`)),
    h('ul', { class: 'wk-list' }, d.checklist.map((c) => h('li', {}, [
      h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', checked: c.done, onchange: async () => { if (await send(x, { op: 'checklist', id: i.id, action: 'toggle', entry: c.id })) x.renderApp(); } }), ` ${c.body}`]),
      h('button', { class: 'btn btn-link btn-sm', type: 'button', 'aria-label': `Remove ${c.body}`, onclick: async () => { if (await send(x, { op: 'checklist', id: i.id, action: 'remove', entry: c.id })) x.renderApp(); } }, 'Remove')
    ]))),
    inlineAdd(x, 'Add a checklist line', async (text) => send(x, { op: 'checklist', id: i.id, action: 'add', text }))
  ]);

  const minsIn = h('input', { type: 'number', min: 1, max: 1440, placeholder: 'Minutes', 'aria-label': 'Minutes worked' });
  const noteIn = h('input', { type: 'text', maxlength: 300, placeholder: 'What you did (optional)', 'aria-label': 'Note' });
  const time = h('section', { class: 'card', 'aria-labelledby': 'wk-time' }, [
    h('h2', { id: 'wk-time', class: 'has-ico' }, withIcon('clock', `Time: ${mins(d.time.total_min)}${i.time_estimate_min ? ` of ${mins(i.time_estimate_min)} estimated` : ''}`)),
    h('ul', { class: 'wk-list' }, d.time.entries.map((t) => h('li', {}, [
      h('span', {}, `${mins(t.minutes)} · ${nameOf(t.person_id)} · ${t.worked_on}${t.note ? ` · ${t.note}` : ''}`),
      (t.person_id === me.personId || me.realRole === 'super_admin') ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: async () => { if (await send(x, { op: 'time', id: i.id, action: 'remove', entry: t.id })) x.renderApp(); } }, 'Remove') : null
    ]))),
    h('form', { class: 'wk-inline', onsubmit: async (e) => { e.preventDefault(); if (await send(x, { op: 'time', id: i.id, action: 'add', minutes: Number(minsIn.value), note: noteIn.value }, 'Time logged.')) x.renderApp(); } }, [minsIn, noteIn, h('button', { class: 'btn btn-secondary btn-sm', type: 'submit' }, 'Log time')])
  ]);

  const subs = h('section', { class: 'card', 'aria-labelledby': 'wk-subs' }, [
    h('h2', { id: 'wk-subs', class: 'has-ico' }, withIcon('list', `Sub-items (${d.children.length})`)),
    h('ul', { class: 'wk-list' }, d.children.map((c) => h('li', {}, [h('a', { href: panel ? `#/work/p/${d.project.id}/${c.id}` : `#/work/i/${c.id}` }, c.title), h('span', { class: 'muted' }, ` · ${c.status}`)]))),
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => newItem(x, d.project, i.id) }, 'Add a sub-item')
  ]);

  const links = h('section', { class: 'card', 'aria-labelledby': 'wk-links' }, [
    h('h2', { id: 'wk-links', class: 'has-ico' }, withIcon('link', 'Linked records')),
    d.links.length ? h('ul', { class: 'wk-list' }, d.links.map((l) => h('li', {}, [
      l.company ? h('a', { href: `#/clients/${l.company.id}` }, l.company.name) : l.record ? (SALES_KEY_OF[l.record.kind] && l.record.clickup_id ? h('a', { href: `#/${SALES_KEY_OF[l.record.kind]}/${encodeURIComponent(l.record.clickup_id)}` }, l.record.name) : (l.record.url ? h('a', { href: l.record.url, target: '_blank', rel: 'noopener noreferrer' }, `${l.record.name} ↗`) : l.record.name)) : (l.other_item_id ? h('a', { href: `#/work/i/${l.other_item_id}` }, 'Another task') : 'A client'),
      l.record ? h('span', { class: 'muted' }, ` · ${l.record.list}`) : null
    ]))) : h('p', { class: 'muted' }, 'No CRM records or clients linked yet.')
  ]);

  const comments = activityLog(x, i, d);

  // What needs input comes first; then the description; then only the parts that hold something.
  const asks = (d.asks || []).map((a) => askCard(x, a, { canAnswer: a.can_answer, onDone: () => x.renderApp(), onChange: () => x.renderApp() }));
  const linkClient = async (company) => { if (await send(x, { op: 'link', id: i.id, company }, 'Client linked.')) x.renderApp(); };
  const parts = [[checklist, 'Checklist', d.checklist.length], [subs, 'Sub-Item', d.children.length], [time, 'Time', d.time.entries.length], [links, null, d.links.length]];
  parts.forEach(([el, , n]) => { el.hidden = !n; });
  const reveal = (el, chip) => { el.hidden = false; chip.remove(); const first = el.querySelector('input:not([type=checkbox]), textarea'); if (first) first.focus(); };
  const add = h('div', { class: 'wk-add', role: 'group', 'aria-label': 'Add to this task', 'data-tour': 'work-add' }, [
    h('button', { class: 'wk-chip wk-chip-ask', type: 'button', onclick: () => askDialog(x, i, () => x.renderApp()) }, 'Ask for Input'),
    d.suggest_client ? h('button', { class: 'wk-chip', type: 'button', title: 'The title names this client', onclick: () => linkClient(d.suggest_client.id) }, `Link ${d.suggest_client.name}`) : null,
    ...parts.filter(([, label, n]) => label && !n).map(([el, label]) => h('button', { class: 'wk-chip', type: 'button', onclick: (e) => (label === 'Sub-Item' ? newItem(x, d.project, i.id) : reveal(el, e.currentTarget)) }, `+ ${label}`))
  ]);

  // The title: click it (or Enter on it) to rename in place.
  const titleEl = h('span', { class: 'wk-title', tabindex: '0', role: 'button', title: 'Click to rename', 'aria-label': `${i.title}. Rename` }, plainTitle(i.title));
  const editTitle = () => {
    const input = h('input', { type: 'text', class: 'wk-title-input', maxlength: 300, value: i.title, 'aria-label': 'Title' });
    let done = false;
    const finish = async (keep) => {
      if (done) return; done = true;
      const v = input.value.trim();
      if (keep && v && v !== i.title) { if (!(await upd('title', v, 'Renamed.'))) input.replaceWith(titleEl); }
      else input.replaceWith(titleEl);
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } });
    input.addEventListener('blur', () => finish(true));
    titleEl.replaceWith(input);
    input.focus(); input.select();
  };
  titleEl.addEventListener('click', editTitle);
  titleEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); editTitle(); } });
  const windowed = x.readPref('work.panel') === 'window';
  // The details stand beside the task where there's room, and fold into one line where there isn't.
  const wide = window.matchMedia('(min-width: 901px)').matches && (!panel || windowed);
  const dueSoon = i.closed ? null : dueText(i.due_at);
  const owners = (i.assignee_ids || []).map(nameOf);
  const openDetails = () => { side.open = true; side.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  const fact = (text, cls = '') => h('button', { class: `wk-fact ${cls}`, type: 'button', title: 'Change it in Details', onclick: openDetails }, text);
  const facts = [
    dueSoon ? fact(dueSoon.text, dueSoon.late ? 'late' : dueSoon.soon ? 'soon' : '') : null,
    owners.length ? fact(owners.length > 2 ? `${owners[0]} +${owners.length - 1}` : owners.join(', ')) : fact('Nobody yet'),
    ['urgent', 'high'].includes(i.priority) ? fact(i.priority === 'urgent' ? 'Urgent' : 'High priority', 'soon') : null
  ].filter(Boolean);
  const side = h('details', { class: 'card wk-item-side', 'aria-label': 'Details', open: wide ? true : null }, [
    h('summary', {}, [h('b', {}, 'Details'), h('span', { class: 'muted' }, 'Priority, dates, people, tags')]),
    h('div', { class: 'wk-side-body' }, [
        field('Priority', pri), field('Due', due), field('Remind', remind, 'A push to whoever it’s assigned to.'), field('Start', start),
        field('Estimate (minutes)', est), field('Repeat', repeat, i.recurrence ? 'When this is done, the next one is made with the dates moved on.' : null),
        h('div', { class: 'field' }, [h('span', { class: 'wk-label' }, 'Assignees'), h('div', {}, owners.join(', ') || 'Nobody yet'), h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => assign(x, i, upd) }, 'Change')]),
        h('div', { class: 'field' }, [h('span', { class: 'wk-label' }, 'Watchers'), h('div', {}, (i.watcher_ids || []).map(nameOf).join(', ') || 'Nobody')]),
        field('Tags', tags),
        ...(d.project.fields || []).map((f) => field(f.name, fieldInput(f))),
        h('p', { class: 'muted' }, `Added ${fmtDate(i.created_at)}.`)
    ])
  ]);

  fill(main,
    itemHead(x, {
      crumbs: [h('span', { class: 'wk-crumb-far' }, [h('a', { href: '#/work' }, 'Work'), ' › ', h('a', { href: `#/work/s/${d.space.id}` }, d.space.name), ' › ']), h('a', { href: `#/work/p/${d.project.id}` }, [h('span', dot(listColor(d.project, spaceOf(d.space.id)))), ' ', d.project.name])],
      // The tools sit in the top right corner: ⋯, then (in a panel) expand and close.
      tools: [
  moreMenu(x, 'More actions for this item', [
        { label: watching ? 'Stop Watching' : 'Watch', onClick: async () => { if (await send(x, { op: 'watch', id: i.id, on: !watching }, watching ? 'Stopped watching.' : 'Watching.')) x.renderApp(); } },
        { label: 'Duplicate', onClick: async () => { const r = await send(x, { op: 'duplicate', id: i.id }, 'Copy made.'); if (r && r.item) location.hash = `#/work/p/${d.project.id}/${r.item.id}`; } },
        i.parent_id ? null : { label: 'Move to Another List…', onClick: () => moveItemDialog(x, i, d) },
        { label: 'Rename', onClick: editTitle },
        panel ? { label: 'Open Full Page', href: `#/work/i/${i.id}` } : null,
        { label: 'Delete', danger: true, tour: 'work-delete', onClick: () => deleteEntries(x, { kind: 'item', refs: [i.id], one: 'task', name: i.title }, () => { location.hash = panel ? panel.back : `#/work/p/${d.project.id}`; }) }
      ], 'work-item-more'),
        panel && !isPhone() ? toolButton(x, windowed ? 'shrink' : 'expand', windowed ? 'Back to a side panel' : 'Expand to a window', {
          'data-tour': 'work-item-expand', 'aria-pressed': String(windowed),
          onclick: () => { x.writePref('work.panel', windowed ? '' : 'window'); x.renderApp(); }
        }) : null
      ],
      close: panel ? toolButton(x, 'close', 'Close (Esc)', { href: panel.back, class: 'tool-btn wk-panel-close' }) : null,
      title: titleEl,
      under: [status, h('span', { class: 'wk-facts' }, facts), mkcId(x, i.mkc_id)]
    }),
    // The Notebook tab keeps what's worth keeping, apart from the task's activity (js/notebook.js).
    withNotebook(x, { kind: 'item', ref: i.id, label: 'Task', count: d.notebook, content: h('div', { class: 'wk-item' }, [
      h('div', { class: 'wk-item-main' }, [...asks, desc, ...parts.map(([el]) => el), add, comments]),
      side
    ]) })
  );
}

/** Move to Another List…: the lists this person can see, by space, in a pop-up. */
function moveItemDialog(x, i, d) {
  const { h } = x;
  const groups = SPACES.map((sp) => [sp, (sp.projects || []).filter((p) => p.id !== d.project.id)]).filter(([, ps]) => ps.length);
  if (!groups.length) { x.toast('There’s no other list to move it to.', 'err'); return; }
  const to = h('select', { 'aria-label': 'List' }, groups.map(([sp, ps]) => h('optgroup', { label: sp.name }, ps.map((p) => h('option', { value: p.id }, p.name)))));
  x.modal({
    title: `Move “${i.title}”`,
    sub: `${(d.children || []).length ? 'Its sub-items go with it. ' : ''}It keeps a status of the same name there, or takes that list’s first status.`,
    body: [x.field('To', to)],
    submitLabel: 'Move',
    onSubmit: async () => {
      const p = SPACES.flatMap((sp) => sp.projects || []).find((q) => q.id === to.value);
      if (!(await send(x, { op: 'update', id: i.id, change: 'project', value: to.value }, `Moved to ${p ? p.name : 'the list'}.`))) throw new Error('Not moved.');
      location.hash = `#/work/p/${to.value}/${i.id}`;
    }
  });
}

/* ---------- the activity log ---------- */

const ANSWERED = { answered: 'Answered', approved: 'Yes', denied: 'No', skipped: 'Skipped', resolved: 'Settled' };
const VIA = { office: 'the office', duet: 'Duet', core: 'MKC Core', link: 'a private link' };
const OUTSIDE_RE = / \(by private link\)$/;
const LOG_FIRST = 4;

/** Who wrote a note, by the name people know them by. */
function writerOf(x, c, agents) {
  const code = c.bot && c.kind !== 'answer' ? c.bot : (/^([A-Z0-9_]{2,24}) \(AI assistant\)$/.exec(c.author_name || '') || [])[1]?.toLowerCase();
  if (code) return { key: code, name: (agents[code] && agents[code].name) || c.author_name.replace(/ \(AI assistant\)$/, ''), kind: 'ai', tag: 'AI' };
  if (OUTSIDE_RE.test(c.author_name || '')) return { key: c.author_name, name: c.author_name.replace(OUTSIDE_RE, ''), kind: 'outside', tag: 'Outside' };
  return { key: c.author_name, name: c.author_person_id && c.author_person_id === x.me().personId ? 'You' : c.author_name || 'Someone', kind: 'person' };
}

/** Everything that happened, newest first: one line each, the full note a tap away, repeated reminders folded. Nothing is left out. */
function activityLog(x, i, d) {
  const { h } = x;
  const agents = d.agents || {};
  // An answer shows with its question, not on its own as well.
  const all = d.comments.filter((c) => !(c.kind === 'answer' && c.parent_id && d.comments.some((p) => p.id === c.parent_id))).slice().reverse();
  const entries = foldLog(all, (c) => writerOf(x, c, agents).key).map((e) => logEntry(x, e, agents, d.files));
  const list = h('ol', { class: 'log' }, entries.slice(0, LOG_FIRST));
  const rest = entries.slice(LOG_FIRST);
  const more = rest.length ? h('button', { class: 'log-all', type: 'button', onclick: () => { list.append(...rest); more.remove(); } }, `Show the whole log (${rest.length} more)`) : null;
  const text = h('textarea', { rows: 1, 'aria-label': 'Write a comment', placeholder: 'Write a comment' });
  text.addEventListener('input', () => { text.style.height = 'auto'; text.style.height = `${Math.min(text.scrollHeight + 2, 260)}px`; });
  const form = h('form', { class: 'log-write', onsubmit: async (e) => { e.preventDefault(); if (!text.value.trim()) { text.focus(); return; } if (await send(x, { op: 'comment', id: i.id, text: text.value })) x.renderApp(); } }, [text, h('button', { class: 'btn btn-secondary btn-sm', type: 'submit' }, 'Add')]);
  return h('section', { class: 'card log-card', 'aria-labelledby': 'wk-com', 'data-tour': 'work-log' }, [
    h('div', { class: 'rt-head' }, [h('h2', { id: 'wk-com', class: 'has-ico' }, withIcon('changelog', 'Activity log')), all.length ? h('span', { class: 'muted log-n' }, `${all.length} ${all.length === 1 ? 'note' : 'notes'}`) : null]),
    form, list, more
  ]);
}

function logEntry(x, { note: c, chase, earlier }, agents, files) {
  const { h } = x;
  const who = writerOf(x, c, agents);
  const open = (c.kind === 'question' || c.kind === 'approval') && c.state === 'open';
  const time = h('time', { datetime: c.created_at, title: x.fmtDate(c.created_at) }, whenText(c.created_at));
  const tag = open ? 'Needs an answer' : c.kind === 'question' || c.kind === 'approval' ? 'Question' : c.kind === 'fyi' ? 'FYI' : chase ? 'Reminder' : null;
  const body = [];
  if (c.headline) {
    body.push(h('p', { class: 'log-lead' }, c.headline));
    const bullets = Array.isArray(c.bullets) ? c.bullets : [];
    if (bullets.length) body.push(h('ul', { class: 'log-bullets' }, bullets.map((b) => h('li', {}, b))));
    else if (c.body && c.body.trim() !== c.headline) body.push(h('details', { class: 'log-more' }, [h('summary', {}, 'Full note'), richText(x, c.body, files)]));
    const meta = [c.about ? `About ${c.about}` : '', c.deadline ? `Needed by ${x.fmtDate(c.deadline)}` : ''].filter(Boolean).join(' · ');
    if (meta) body.push(h('p', { class: 'log-meta' }, meta));
    if (c.state && c.state !== 'open') body.push(h('p', { class: 'log-answer' }, [h('b', {}, `${ANSWERED[c.state] || 'Answered'}${c.answer && !['Approved', 'Denied', 'Skipped', 'Resolved'].includes(c.answer) ? ': ' : ''}`), c.answer && !['Approved', 'Denied', 'Skipped', 'Resolved'].includes(c.answer) ? c.answer : '', h('span', { class: 'log-meta' }, ` ${c.answered_by || 'MK'}, ${whenText(c.answered_at)}, in ${VIA[c.answer_source] || 'MKC Core'}`)]));
  } else if (who.kind === 'ai') {
    const r = readNote(c.body);
    if (r.lead) body.push(h('div', { class: 'log-lead' }, words(x, r.lead)));
    if (r.next) body.push(h('div', { class: 'log-next' }, [h('b', {}, 'Next: '), h('span', {}, r.next)]));
    if (r.more) body.push(h('details', { class: 'log-more' }, [h('summary', {}, 'Full note'), richText(x, c.body, files)]));
  } else body.push(richText(x, c.body, files));
  if (earlier.length) body.push(h('details', { class: 'log-more' }, [h('summary', {}, `${earlier.length} earlier ${earlier.length === 1 ? 'reminder' : 'reminders'}`),
    h('ol', { class: 'log-earlier' }, earlier.map((e) => h('li', {}, [h('time', { datetime: e.created_at }, x.fmtDate(e.created_at)), richText(x, e.body, files)])))]));
  return h('li', { class: `log-item${open ? ' log-open' : ''}` }, [
    face(x, who.name === 'You' ? x.me().fullName || 'You' : who.name, who.kind),
    h('div', { class: 'log-body' }, [
      h('div', { class: 'log-top' }, [h('b', {}, who.name), who.tag ? h('span', { class: 'log-tag' }, who.tag) : null, tag ? h('span', { class: `log-tag${open ? ' log-tag-open' : ''}` }, tag) : null, time]),
      ...body
    ])
  ]);
}

/** A duty item is an assistant run's own; 2 hours past due and still open, the run missed it (sql/025). */
function runMissed(i) {
  return Boolean(i.fields && i.fields.office_duty) && !i.closed && Boolean(i.due_at) && Date.parse(i.due_at) < Date.now() - 2 * 3600e3;
}

function inlineAdd(x, label, save, multiline) {
  const { h } = x;
  const input = multiline ? h('textarea', { rows: 2, 'aria-label': label, placeholder: label }) : h('input', { type: 'text', 'aria-label': label, placeholder: label, maxlength: 500 });
  return h('form', { class: 'wk-inline', onsubmit: async (e) => { e.preventDefault(); if (!input.value.trim()) return; if (await save(input.value)) x.renderApp(); } }, [input, h('button', { class: 'btn btn-secondary btn-sm', type: 'submit' }, 'Add')]);
}

function assign(x, i, upd) {
  const people = personPicker(x, i.assignee_ids || []);
  x.modal({ title: 'Assignees', body: [people], onSubmit: async () => { if (!(await upd('assignees', people.values(), 'Assignees saved.'))) throw new Error('Not saved.'); } });
}
