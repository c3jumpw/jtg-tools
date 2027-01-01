/* MKC Core's Sales screens: the CRM's Leads, Pipeline (a list or a board),
 * Contacts, Accounts and CRM tasks, and one record with its fields,
 * activity, related records and the Work items about it.
 *
 * app.js passes its helpers in (the same kit as js/work.js). All data comes
 * from /api/sales; a new work item about a record goes through /api/work.
 * Changes are saved in MKC Core first and sent on to ClickUp (before
 * sql/010 is applied: saved in ClickUp and copied back), so the old CRM app
 * shows the same thing. */

import { withNotebook } from './notebook.js';
import { zonedToIso } from './people.js';
import { phone as inboxPhone } from './inbox.js';
import { summarizeDialog } from './capture.js';
import { dealStatement } from './statements.js';
import { loadChats } from './client-chats.js';
import { titleCase, plainNote } from './text.js';
import { viewsMenu } from './views.js';
import { deleteEntries, spamNote } from './trash.js';
import { moreMenu, statusPill, itemHead, isPhone, isNarrow, panelBar, toolButton, viewSwitch } from './ui.js';
import { SUBJECTS, REASONS, CLOSE_MESSAGES, closeKind, offerFor, putReason, asSentence, swapReason } from './status-message.js';

/** A status select in its ClickUp color, as in Work: a colored edge and a light tint. */
function statusTint(statuses, name) {
  const c = ((statuses || []).find((st) => st.name === name) || {}).color;
  if (!/^#[0-9a-f]{6}$/i.test(c || '')) return null;
  return `border-color:${c};box-shadow:inset 4px 0 0 ${c};background-color:${c}14`;
}

export const SALES_KEYS = ['leads', 'pipeline', 'contacts', 'companies', 'crm-tasks'];
/** Which Sales page a copied CRM list's records open on. */
export const SALES_KEY_OF = { crm_leads: 'leads', crm_pipeline: 'pipeline', crm_contacts: 'contacts', crm_accounts: 'companies', crm_tasks: 'crm-tasks' };

const HEX = /^#[0-9a-f]{6}$/i;
const PRI = ['urgent', 'high', 'normal', 'low'];
const TAG_WORDS = { '#note': 'Note', '#call': 'Call', '#email': 'Email', '#meeting': 'Meeting', '#follow-up': 'Follow-up', '#task-complete': 'Task complete' };
// Each Sales list opens as a list or a board (MK, Dec 15); the pipeline starts as a board, the rest as lists.
const VIEW = { closed: false };
const boardKey = (key) => `sales.view.${key}`;
function savedBoard(key) {
  const v = localStorage.getItem(boardKey(key)) || (key === 'pipeline' ? localStorage.getItem('sales.pipeline') : '');
  return v ? v === 'board' : key === 'pipeline';
}

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const dot = (color) => ({ class: 'wk-dot', style: `background:${HEX.test(color || '') ? color : '#87909e'}`, 'aria-hidden': 'true' });
const colorOf = (statuses, name) => ((statuses || []).find((s) => String(s.name).toLowerCase() === String(name || '').toLowerCase()) || {}).color;
const longDay = (day) => new Date(`${day}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const money = (n) => Number(n || 0).toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

/** An account's CRM record inside its Accounts page (the Account tab), with no page heading of its own. */
export function viewAccountRecord(body, seq, x, clickupId) {
  return viewRecord(body, seq, x, 'companies', clickupId, { embedded: true });
}

// Hash parts arrive as written; a record made in MKC Core ("core:…") is written encoded.
const decoded = (v) => { try { return v ? decodeURIComponent(v) : v; } catch { return v; } };

export async function viewSales(main, seq, x, key, id, sub) {
  if (!SALES_KEYS.includes(key)) key = 'leads';
  id = decoded(id);
  sub = decoded(sub);
  // #/<list>/p/<record> shows the list with the record in a panel beside it, as Work does.
  if (id === 'p' && sub && key !== 'companies') {
    await viewList(main, seq, x, key, sub);
    if (!x.stale(seq)) await openPanel(main, seq, x, key, sub);
    return;
  }
  PANEL_FOR = null;
  if (id) return viewRecord(main, seq, x, key, id);
  return viewList(main, seq, x, key);
}

let PANEL_FOR = null;

/** A record beside its list, ClickUp's side panel. Escape or × closes it (js/work.js handles Escape for every .wk-panel). */
async function openPanel(main, seq, x, key, id) {
  const { h } = x;
  const back = `#/${key}`;
  const body = h('div', {}, [panelBar(x, back), h('div', { class: 'loading' }, 'Loading…')]);
  const windowed = x.readPref('work.panel') === 'window';
  const panel = h('aside', { class: `wk-panel${windowed ? ' wk-window' : ''}`, 'aria-label': 'Record', 'data-close': back }, body);
  if (windowed) main.appendChild(h('div', { class: 'wk-window-back', onclick: () => { location.hash = back; } }));
  main.appendChild(panel);
  await viewRecord(body, seq, x, key, id, { panel: { back } });
  if (x.stale(seq) || PANEL_FOR === id) return;
  // Move the focus to the record the first time it opens, not after each save.
  PANEL_FOR = id;
  const title = panel.querySelector('h1');
  if (title) { title.setAttribute('tabindex', '-1'); title.focus(); }
}

/** A field's value: a link where it is one, the related records as links, else text. */
function cell(x, f, closed) {
  const { h } = x;
  if (!f) return '';
  if (f.refs && f.refs.length) {
    return f.refs.map((r, i) => [i ? ', ' : '', r.key ? h('a', { href: `#/${r.key}/${encodeURIComponent(r.id)}` }, r.name) : h('span', { class: 'muted' }, r.name)]).flat();
  }
  if (f.day) return h('span', { class: `wk-due${!closed && f.day < today() ? ' wk-late' : ''}` }, f.text);
  if (f.href) return h('a', /^https?:/.test(f.href) ? { href: f.href, target: '_blank', rel: 'noopener noreferrer' } : { href: f.href }, f.text);
  return f.text;
}

/* ---------- a list (and the pipeline board) ---------- */

async function viewList(main, seq, x, key, openId = null) {
  const { h, fill, pageHead } = x;
  let d;
  try { d = await x.api(`/api/sales?view=list&key=${encodeURIComponent(key)}`); }
  catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  document.title = `${d.label} · MKC Core`;
  const statuses = d.statuses || [];
  const closedType = (name) => { const s = statuses.find((st) => st.name === name); return s ? s.type === 'closed' : false; };

  const search = h('input', { type: 'search', placeholder: `Find a ${d.one}  ( / )`, 'aria-label': `Find a ${d.one}`, 'aria-keyshortcuts': '/' });
  const status = h('select', { 'aria-label': 'Status' }, [h('option', { value: '' }, 'Every status'), ...statuses.map((s) => h('option', { value: s.name }, s.name))]);
  const STATUS_KEY = `sales.status.${key}`;
  status.value = statuses.some((st) => st.name === localStorage.getItem(STATUS_KEY)) ? localStorage.getItem(STATUS_KEY) : '';
  // Show one person's records, as ClickUp's Assignee filter does. Kept per list in this browser.
  const WHO_KEY = `sales.who.${key}`;
  const people = [...new Set(d.records.flatMap((r) => r.assignees || []))].sort((a, b) => a.localeCompare(b));
  const hasPeople = people.length > 0;
  const who = h('select', { 'aria-label': 'Assigned to' }, [h('option', { value: '' }, 'Anyone'), h('option', { value: '-' }, 'No one assigned'), ...people.map((p) => h('option', { value: p }, p))]);
  who.value = [...people, '-'].includes(localStorage.getItem(WHO_KEY)) ? localStorage.getItem(WHO_KEY) : '';
  // Show records whose next action (due date for CRM tasks) is overdue, today or this week. Kept per list in this browser.
  const WHEN_KEY = `sales.when.${key}`;
  const when = h('select', { 'aria-label': key === 'crm-tasks' ? 'Due' : 'Next action date' }, [
    ['', key === 'crm-tasks' ? 'Any due date' : 'Any next action'], ['late', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['none', 'No date']
  ].map(([v, l]) => h('option', { value: v }, l)));
  when.value = ['late', 'today', 'week', 'none'].includes(localStorage.getItem(WHEN_KEY)) ? localStorage.getItem(WHEN_KEY) : '';
  const closedBox = h('input', { type: 'checkbox', checked: VIEW.closed });
  const body = h('div', {});
  let board = savedBoard(key);
  const isBoard = () => board;
  const can = Boolean(d.can_write);
  const dateCol = key === 'crm-tasks' ? 'Due' : (d.columns.includes('Next Action Date') ? 'Next Action Date' : null);

  /** A change made right in the list, as on the record: saved, then shown without reloading the list. */
  async function change(r, what, value, msg, redraw = true) {
    const res = await send(x, { op: 'update', id: r.clickup_id, change: what, value }, msg);
    if (res) {
      if (what === 'status') { r.status = value; r.closed = closedType(value); }
      else if (what === 'priority') r.priority = value === 'none' ? null : value;
      else if (what === 'due') r.due_at = value || null;
      else if (what === 'next_action') {
        if (value) r.cells['Next Action Date'] = { name: 'Next Action Date', type: 'date', day: value, text: longDay(value) };
        else delete r.cells['Next Action Date'];
      }
    }
    if (redraw) draw();
    // One record moved by hand can offer its client a message; several at once never do.
    if (res && redraw && what === 'status') offerMessage(x, r, value, d.offers);
    return res;
  }
  const statusSelect = (r) => h('select', { class: 'wk-status', style: statusTint(statuses, r.status), 'aria-label': `Status of ${r.name}`, value: r.status, onchange: (e) => change(r, 'status', e.target.value, 'Status changed and logged.') },
    (statuses.some((s) => s.name === r.status) ? statuses : [{ name: r.status }, ...statuses]).map((s) => h('option', { value: s.name }, s.name)));
  const priSelect = (r) => h('select', { class: `wk-cell wk-pri-${r.priority || 'none'}`, 'aria-label': `Priority of ${r.name}`, value: r.priority || 'none', onchange: (e) => change(r, 'priority', e.target.value, 'Priority changed.') },
    [h('option', { value: 'none' }, '—'), ...PRI.map((p) => h('option', { value: p }, p))]);
  const dayOfRow = (r) => (key === 'crm-tasks' ? (r.due_at ? String(r.due_at).slice(0, 10) : '') : ((r.cells['Next Action Date'] || {}).day || ''));
  const dateInput = (r) => {
    const day = dayOfRow(r);
    return h('input', {
      type: 'date', class: `wk-cell${!r.closed && day && day < today() ? ' wk-late' : ''}`, 'aria-label': `${dateCol} of ${r.name}`, value: day,
      onchange: (e) => key === 'crm-tasks'
        ? change(r, 'due', e.target.value, e.target.value ? 'Due date saved.' : 'Due date cleared.')
        : change(r, 'next_action', e.target.value, e.target.value ? 'Next action date saved.' : 'Next action date cleared.')
    });
  };

  // Click a column's heading to sort by it, again to reverse, as in ClickUp. Kept per list in this browser.
  const SORT_KEY = `sales.sort.${key}`;
  let sort = (() => { try { return JSON.parse(localStorage.getItem(SORT_KEY)) || null; } catch { return null; } })();
  const PRI_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
  /** What a row sorts by in a column: a number, a day (YYYY-MM-DD) or text; empty cells sort last. */
  function sortValue(r, col) {
    if (col === 'Name') return r.name || '';
    if (col === 'Status') { const n = statuses.findIndex((st) => st.name === r.status); return n < 0 ? statuses.length : n; }
    if (col === 'Priority') return r.priority ? PRI_RANK[r.priority] ?? 4 : null;
    if (col === 'Updated') return r.updated_at || null;
    if (col === 'Assigned to') return (r.assignees || []).join(', ') || null;
    if (col === 'Due' || col === dateCol) return dayOfRow(r) || null;
    const f = r.cells[col];
    if (!f) return null;
    if (f.day) return f.day;
    const text = f.refs && f.refs.length ? f.refs.map((rf) => rf.name).join(', ') : String(f.text ?? '');
    const num = /^[-$€£\s\d.,%]+$/.test(text) && /\d/.test(text) ? Number(text.replace(/[^\d.-]/g, '')) : NaN;
    return Number.isFinite(num) ? num : (text || null);
  }
  function sorted(rows) {
    if (!sort) return rows;
    const dir = sort.dir === 'desc' ? -1 : 1;
    return [...rows].sort((a, b) => {
      const va = sortValue(a, sort.col); const vb = sortValue(b, sort.col);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      const c = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb), undefined, { numeric: true });
      return c * dir;
    });
  }
  /** A column heading that sorts the list when clicked. */
  function head(col) {
    const on = sort && sort.col === col;
    const label = on ? `${col}, sorted ${sort.dir === 'desc' ? 'high to low' : 'low to high'}. Click to reverse` : `Sort by ${col}`;
    return h('th', { 'aria-sort': on ? (sort.dir === 'desc' ? 'descending' : 'ascending') : null }, h('button', {
      type: 'button', class: 'sl-sort', 'aria-label': label, title: label,
      onclick: () => {
        // Dates you just changed and "Updated" read best newest first; everything else starts low to high.
        const first = col === 'Updated' ? 'desc' : 'asc';
        sort = !on ? { col, dir: first } : (sort.dir === first ? { col, dir: first === 'asc' ? 'desc' : 'asc' } : null);
        if (sort) localStorage.setItem(SORT_KEY, JSON.stringify(sort)); else localStorage.removeItem(SORT_KEY);
        draw();
      }
    }, [col, h('span', { class: 'sl-sort-mark', 'aria-hidden': 'true' }, on ? (sort.dir === 'desc' ? ' ▼' : ' ▲') : '')]));
  }

  // Tick records to change their status, priority or date together, as in ClickUp. Each change saves and logs as on the record.
  const picked = new Set();
  const bulk = h('div', { class: 'wk-bulk', role: 'region', 'aria-label': `Change the selected ${d.one}s`, hidden: true });
  const pickBox = (r) => h('input', {
    type: 'checkbox', 'aria-label': `Select ${r.name}`, checked: picked.has(r.clickup_id),
    onchange: (e) => { if (e.target.checked) picked.add(r.clickup_id); else picked.delete(r.clickup_id); draw(); }
  });
  function drawBulk(rows) {
    const ids = [...picked].filter((pk) => rows.some((r) => r.clickup_id === pk));
    if (!can || isBoard() || !ids.length) { fill(bulk); bulk.hidden = true; return; }
    bulk.hidden = false;
    const apply = async (what, value, label) => {
      bulk.querySelectorAll('select, input, button').forEach((el) => { el.disabled = true; });
      let done = 0;
      for (const pk of ids) {
        const r = d.records.find((rec) => rec.clickup_id === pk);
        if (r && await change(r, what, value, null, false)) done += 1;
      }
      x.toast(`${label} on ${done} ${done === 1 ? d.one : `${d.one}s`}${done < ids.length ? `; ${ids.length - done} didn’t save` : ''}.`, done < ids.length ? 'err' : undefined);
      picked.clear();
      draw();
    };
    fill(bulk,
      h('strong', {}, `${ids.length} selected`),
      h('select', { 'aria-label': `Set the status of the selected ${d.one}s`, onchange: (e) => e.target.value && apply('status', e.target.value, 'Status changed and logged') },
        [h('option', { value: '' }, 'Status…'), ...statuses.map((st) => h('option', { value: st.name }, st.name))]),
      h('select', { 'aria-label': `Set the priority of the selected ${d.one}s`, onchange: (e) => e.target.value && apply('priority', e.target.value, 'Priority changed') },
        [h('option', { value: '' }, 'Priority…'), ...PRI.map((p) => h('option', { value: p }, p)), h('option', { value: 'none' }, 'No priority')]),
      dateCol ? h('label', { class: 'wk-bulk-due' }, [`${dateCol} `, h('input', {
        type: 'date', 'aria-label': `Set the ${dateCol} of the selected ${d.one}s`,
        onchange: (e) => apply(key === 'crm-tasks' ? 'due' : 'next_action', e.target.value, e.target.value ? `${dateCol} set` : `${dateCol} cleared`)
      })]) : null,
      h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => remove(ids) }, 'Delete'),
      key === 'leads' ? h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => remove(ids, true) }, 'Spam') : null,
      h('button', { type: 'button', class: 'btn btn-link btn-sm', onclick: () => { picked.clear(); draw(); } }, 'Clear')
    );
  }
  /** The ticked records to the Trash (js/trash.js); spam: their senders are kept out too. */
  const remove = (ids, spam = false) => deleteEntries(x, { kind: 'record', key, refs: [...ids], one: d.one, spam, name: ids.length === 1 ? (d.records.find((r) => r.clickup_id === ids[0]) || {}).name : '' }, () => { picked.clear(); x.renderApp(); });

  function shown() {
    const q = search.value.trim().toLowerCase();
    const a = who.value;
    const t = today();
    const week = new Date(Date.parse(`${t}T12:00:00Z`) + 7 * 864e5).toISOString().slice(0, 10);
    const dayOk = (r) => {
      if (!dateCol || !when.value) return true;
      const day = dayOfRow(r);
      if (when.value === 'none') return !day;
      if (!day) return false;
      if (when.value === 'late') return day < t;
      if (when.value === 'today') return day === t;
      return day >= t && day <= week;
    };
    return d.records.filter((r) => dayOk(r) && (VIEW.closed || status.value || !r.closed) && (!status.value || r.status === status.value) && (!q || r.find.includes(q))
      && (!a || (a === '-' ? !(r.assignees || []).length : (r.assignees || []).includes(a))));
  }

  function draw() {
    const rows = isBoard() ? shown() : sorted(shown());
    drawBulk(rows);
    drawChips();
    views.refresh();
    // The record page's Previous and Next follow this list as it is filtered and sorted now.
    try { sessionStorage.setItem(`sales.order.${key}`, JSON.stringify(rows.slice(0, 500).map((r) => r.clickup_id))); } catch { /* storage full or off */ }
    const openSum = key === 'pipeline' ? rows.filter((r) => !r.closed).reduce((n, r) => n + (r.amount || 0), 0) : 0;
    count.textContent = `${rows.length} ${rows.length === 1 ? d.one : `${d.one}s`}${openSum ? ` · ${money(openSum)} open` : ''}`;
    if (!rows.length) { fill(body, h('div', { class: 'empty' }, d.records.length ? 'Nothing matches.' : `No ${d.one}s yet.`)); return; }
    if (isBoard()) {
      const cols = statuses.filter((s) => (VIEW.closed || status.value || s.type !== 'closed') && (!status.value || s.name === status.value));
      fill(body, h('div', { class: 'wk-board' }, cols.map((s) => {
        const col = rows.filter((r) => r.status === s.name);
        const total = col.reduce((n, r) => n + (r.amount || 0), 0);
        const section = h('section', {
          class: 'wk-col', 'aria-label': s.name,
          ondragover: (e) => { if (can && e.dataTransfer.types.includes('text/x-sales-record')) { e.preventDefault(); section.classList.add('wk-drop'); } },
          ondragleave: () => section.classList.remove('wk-drop'),
          ondrop: (e) => {
            e.preventDefault();
            section.classList.remove('wk-drop');
            const rec = d.records.find((r) => r.clickup_id === e.dataTransfer.getData('text/x-sales-record'));
            if (rec && rec.status !== s.name) change(rec, 'status', s.name, `Moved to ${s.name} and logged.`);
          }
        }, [
          h('h3', {}, [statusPill(x, s.name, s.color), h('span', { class: 'muted wk-n' }, String(col.length))]),
          total ? h('div', { class: 'sl-total' }, money(total)) : null,
          ...col.map((r) => h('article', {
            class: `wk-card${r.clickup_id === openId ? ' wk-open' : ''}`, draggable: can ? 'true' : null,
            ondragstart: (e) => { e.dataTransfer.setData('text/x-sales-record', r.clickup_id); e.dataTransfer.effectAllowed = 'move'; }
          }, [
            h('a', { href: `#/${key}/p/${encodeURIComponent(r.clickup_id)}`, 'aria-current': r.clickup_id === openId ? 'true' : null }, r.name),
            // The line under the name: the company, else the first filled column (an email, a related account…).
            (() => { const c = r.cells['Company/Account Name'] || d.columns.map((n) => r.cells[n]).find((v) => v && v.text && v.type !== 'date'); return c && c.text ? h('div', { class: 'muted wk-card-sub' }, c.text) : null; })(),
            h('div', { class: 'wk-meta' }, [
              r.amount ? h('b', {}, money(r.amount)) : null,
              r.cells['Next Action'] ? h('span', {}, r.cells['Next Action'].text) : null,
              r.cells['Next Action Date'] ? cell(x, r.cells['Next Action Date'], r.closed) : null,
              key === 'crm-tasks' && r.due_at ? h('span', { class: !r.closed && new Date(r.due_at) < new Date() ? 'wk-late' : null }, x.fmtDate(r.due_at, false)) : null,
              r.assignees && r.assignees.length ? h('span', { class: 'muted' }, r.assignees.join(', ')) : null
            ]),
            can ? statusSelect(r) : null
          ]))
        ]);
        return section;
      })));
      return;
    }
    fill(body, h('section', { class: 'card' }, h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable' }, [
      h('thead', {}, h('tr', {}, [can ? h('th', { class: 'wk-pick' }, h('input', {
        type: 'checkbox', 'aria-label': `Select every ${d.one} shown`, checked: rows.length > 0 && rows.slice(0, 500).every((r) => picked.has(r.clickup_id)),
        onchange: (e) => { rows.slice(0, 500).forEach((r) => (e.target.checked ? picked.add(r.clickup_id) : picked.delete(r.clickup_id))); draw(); }
      })) : null, ...['Name', 'Status', ...(can ? ['Priority'] : []), ...(hasPeople ? ['Assigned to'] : []), ...(can && key === 'crm-tasks' ? ['Due'] : []), ...d.columns, 'Updated'].map(head)])),
      h('tbody', {}, rows.slice(0, 500).map((r) => h('tr', { class: [picked.has(r.clickup_id) ? 'wk-picked' : '', r.clickup_id === openId ? 'wk-open' : ''].join(' ').trim() || null }, [
        can ? h('td', { class: 'wk-pick', 'data-label': 'Select' }, pickBox(r)) : null,
        h('td', { 'data-label': 'Name' }, h('a', { href: `#/${key}/p/${encodeURIComponent(r.clickup_id)}`, 'aria-current': r.clickup_id === openId ? 'true' : null }, r.name)),
        h('td', { 'data-label': 'Status' }, can ? statusSelect(r) : [h('span', dot(colorOf(statuses, r.status))), ` ${titleCase(r.status)}`]),
        can ? h('td', { 'data-label': 'Priority' }, priSelect(r)) : null,
        hasPeople ? h('td', { 'data-label': 'Assigned to' }, (r.assignees || []).length ? r.assignees.join(', ') : h('span', { class: 'muted' }, '—')) : null,
        can && key === 'crm-tasks' ? h('td', { 'data-label': 'Due' }, dateInput(r)) : null,
        ...d.columns.map((c) => h('td', { 'data-label': c }, can && c === dateCol ? dateInput(r) : cell(x, r.cells[c], r.closed || closedType(r.status)))),
        h('td', { 'data-label': 'Updated' }, x.fmtDate(r.updated_at, false))
      ])))
    ]))), rows.length > 500 ? h('p', { class: 'muted' }, sort ? `Showing the first 500 in this order. Search to find the rest.` : `Showing the 500 most recently changed. Search to find the rest.`) : null);
  }

  const count = h('span', { class: 'muted' });
  // How many open records have a next action (due date for CRM tasks) that has passed; a click shows just those.
  const lateBtn = h('button', { type: 'button', class: 'btn btn-link btn-sm sl-late', hidden: true, onclick: () => { when.value = 'late'; when.dispatchEvent(new Event('change')); } });
  const clearBtn = h('button', {
    type: 'button', class: 'btn btn-link btn-sm', hidden: true,
    onclick: () => {
      search.value = ''; status.value = ''; who.value = ''; when.value = '';
      [STATUS_KEY, WHO_KEY, WHEN_KEY].forEach((k) => localStorage.removeItem(k));
      draw();
    }
  }, 'Clear filters');
  function drawChips() {
    const late = dateCol ? d.records.filter((r) => !r.closed && dayOfRow(r) && dayOfRow(r) < today()).length : 0;
    lateBtn.hidden = !late || when.value === 'late';
    lateBtn.textContent = `${late} overdue`;
    lateBtn.setAttribute('aria-label', `Show the ${late} ${late === 1 ? d.one : `${d.one}s`} whose ${key === 'crm-tasks' ? 'due date' : 'next action date'} has passed`);
    clearBtn.hidden = !(search.value || status.value || who.value || when.value);
  }
  search.addEventListener('input', draw);
  status.addEventListener('change', () => { if (status.value) localStorage.setItem(STATUS_KEY, status.value); else localStorage.removeItem(STATUS_KEY); draw(); });
  when.addEventListener('change', () => { if (when.value) localStorage.setItem(WHEN_KEY, when.value); else localStorage.removeItem(WHEN_KEY); draw(); });
  who.addEventListener('change', () => { if (who.value) localStorage.setItem(WHO_KEY, who.value); else localStorage.removeItem(WHO_KEY); draw(); });
  closedBox.addEventListener('change', () => { VIEW.closed = closedBox.checked; draw(); });
  // Saved views: this list's filters and sort under a name (js/views.js).
  const views = viewsMenu(x, `sales.${key}`,
    () => ({ q: search.value.trim(), status: status.value, who: who.value, when: when.value, closed: closedBox.checked, sort: sort || null }),
    (v) => {
      search.value = String(v.q || ''); status.value = v.status || ''; who.value = v.who || ''; when.value = v.when || '';
      closedBox.checked = Boolean(v.closed); VIEW.closed = closedBox.checked;
      [[STATUS_KEY, status.value], [WHO_KEY, who.value], [WHEN_KEY, when.value]].forEach(([k, val]) => (val ? localStorage.setItem(k, val) : localStorage.removeItem(k)));
      sort = v.sort && typeof v.sort.col === 'string' ? { col: v.sort.col, dir: v.sort.dir === 'desc' ? 'desc' : 'asc' } : null;
      if (sort) localStorage.setItem(SORT_KEY, JSON.stringify(sort)); else localStorage.removeItem(SORT_KEY);
      draw();
    });
  const seg = viewSwitch(x, key === 'pipeline' ? ['board', 'list'] : ['list', 'board'], board ? 'board' : 'list', (m) => { board = m === 'board'; localStorage.setItem(boardKey(key), m); draw(); });
  const totalOpen = d.records.filter((r) => !r.closed).length;
  const pipelineSum = key === 'pipeline' ? d.records.filter((r) => !r.closed).reduce((n, r) => n + (r.amount || 0), 0) : 0;
  const newBtn = d.copied ? h('button', { class: 'btn btn-primary', type: 'button', 'data-tour': 'sales-new', onclick: () => newRecord(x, key, { onDone: (made) => { location.hash = key === 'companies' ? `#/companies/${encodeURIComponent(made.id)}` : `#/${key}/p/${encodeURIComponent(made.id)}`; } }) }, `New ${d.one}`) : null;
  // Every record and field as a spreadsheet, archived ones too (lib/sales-export.js).
  const exportBtn = h('button', { class: 'btn btn-secondary', type: 'button', 'data-tour': 'sales-export', onclick: async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const res = await x.api(`/api/sales?view=export&key=${encodeURIComponent(key)}`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([res.csv], { type: 'text/csv;charset=utf-8' }));
      a.download = res.filename;
      document.body.append(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      x.toast(`Downloaded ${res.count} ${res.count === 1 ? 'record' : 'records'}.`);
    } catch (err) { x.fail(err); } finally { btn.disabled = false; }
  } }, 'Download CSV');
  const suspects = h('div', {});
  fill(main,
    pageHead(d.label, d.copied
      ? `${totalOpen} open of ${d.records.length}${pipelineSum ? ` · ${money(pipelineSum)} open` : ''}.`
      : `MKC Core hasn’t copied this list yet. A super admin can run the copy from the Admin Console.`, newBtn ? [exportBtn, newBtn] : null),
    h('div', { class: 'toolbar' }, [search, status, people.length ? who : null, dateCol ? when : null, h('label', { class: 'check-row' }, [closedBox, ' Show closed']), seg, views.el, count, lateBtn, clearBtn]),
    suspects,
    bulk,
    body
  );
  draw();
  if (key === 'leads' && can) spamNote(x, suspects, () => x.renderApp());
}

/* ---------- one record ---------- */

async function send(x, body, msg) {
  try {
    const r = await x.api('/api/sales', { method: 'POST', body });
    if (r && r.saved === 'core') {
      // Saved in MKC Core first; say where it stands with ClickUp.
      if (r.state === 'failed') x.toast(`Saved here, but the old CRM refused it: ${r.error || 'no reason given'}`, 'err');
      else if (msg) x.toast(msg);
    } else if (msg) {
      x.toast(msg);
    }
    return r;
  } catch (e) { x.fail(e); return null; }
}

/** Each field a save changed, old to new. Long text says only that it was edited. */
const changeList = ({ h }, changes) => h('dl', { class: 'sl-changes' }, changes.flatMap((c) => [
  h('dt', {}, c.field),
  h('dd', {}, c.long ? 'Edited' : [h('span', { class: 'sl-was' }, c.from), h('span', { class: 'sl-to', 'aria-label': 'changed to' }, ' → '), h('b', {}, c.to)])
]));

async function viewRecord(main, seq, x, key, id, { embedded = false, panel = null } = {}) {
  const { h, fill, pageHead, field, badge, fmtDate } = x;
  let d;
  try { d = await x.api(`/api/sales?view=record&id=${encodeURIComponent(id)}`); }
  catch (e) { if (!x.stale(seq)) { x.showError(main, e); if (panel) main.prepend(panelBar(x, panel.back)); } return; }
  if (x.stale(seq)) return;
  const r = d.record;
  if (!r) { fill(main, panel ? panelBar(x, panel.back) : null, h('div', { class: 'empty' }, 'MKC Core hasn’t copied this account’s CRM record yet.')); return; }
  if (!embedded) document.title = `${r.name} · ${d.label} · MKC Core`;
  const can = d.can_write;
  const upd = async (change, value, msg = 'Saved.') => { const res = await send(x, { op: 'update', id: r.clickup_id, change, value }, msg); if (res) x.renderApp(); return res; };

  const status = h('select', { class: 'wk-status', style: statusTint(d.statuses, r.status), disabled: !can, value: r.status, onchange: async (e) => { const to = e.target.value; if (await upd('status', to, 'Status changed and logged.')) offerMessage(x, r, to, d.offers); } },
    (d.statuses.length ? d.statuses : [{ name: r.status }]).map((s) => h('option', { value: s.name }, s.name)));
  const pri = h('select', { disabled: !can, value: r.priority || 'none', onchange: (e) => upd('priority', e.target.value) }, [h('option', { value: 'none' }, 'None'), ...PRI.map((p) => h('option', { value: p }, p))]);
  const nextField = r.fields.find((f) => f.name === 'Next Action Date');
  const nextIn = h('input', { type: 'date', disabled: !can, value: nextField ? nextField.day : '', onchange: (e) => upd('next_action', e.target.value, e.target.value ? 'Next action date saved.' : 'Next action date cleared.') });
  const dueIn = h('input', { type: 'date', disabled: !can, value: r.due_at ? String(r.due_at).slice(0, 10) : '', onchange: (e) => upd('due', e.target.value) });

  // The CRM's Log Activity: a tag, an optional date, what happened and what they said.
  const tag = h('select', { 'aria-label': 'Kind of activity' }, d.tags.map((t) => h('option', { value: t }, TAG_WORDS[t] || t)));
  const day = h('input', { type: 'date', 'aria-label': 'When it happened (optional)' });
  const note = h('textarea', { rows: 3, maxlength: 3000, placeholder: 'What happened?', 'aria-label': 'What happened' });
  const reply = h('input', { type: 'text', maxlength: 1000, placeholder: 'Their response (optional)', 'aria-label': 'Their response' });
  // Most calls end with the next follow-up, so it can be set in the same step.
  const followWord = key === 'crm-tasks' ? 'New due date' : 'Next action date';
  const follow = h('input', { type: 'date', 'aria-label': `${followWord} (optional)` });
  const logForm = can ? h('form', {
    class: 'stack',
    onsubmit: async (e) => {
      e.preventDefault();
      if (!note.value.trim()) { x.toast('Write what happened.', 'err'); return; }
      const btn = e.currentTarget.querySelector('button[type=submit]');
      btn.disabled = true;
      const res = await send(x, { op: 'note', id: r.clickup_id, tag: tag.value, day: day.value, text: note.value, response: reply.value }, follow.value ? null : 'Activity logged.');
      let next = null;
      if (res && follow.value) {
        next = await send(x, { op: 'update', id: r.clickup_id, change: key === 'crm-tasks' ? 'due' : 'next_action', value: follow.value, with_note: true }, null);
        x.toast(next ? `Activity logged and ${followWord.toLowerCase()} set.` : 'Activity logged, but the date didn’t save.', next ? undefined : 'err');
      }
      btn.disabled = false;
      if (res) x.renderApp();
    }
  }, [h('div', { class: 'wk-inline' }, [tag, day]), note, reply,
    h('label', { class: 'wk-inline sl-follow' }, [`${followWord} `, follow, h('span', { class: 'muted' }, '(optional)')]),
    h('div', {}, h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, 'Log activity'))]) : h('p', { class: 'muted' }, 'Activity can’t be logged right now. Try again in a minute.');

  // Changes saved here that ClickUp hasn't had yet, or refused.
  const ob = d.outbox || { waiting: 0, failed: [] };
  const CHANGE_WORDS = { status: 'Status', priority: 'Priority', due: 'Due date', next_action: 'Next action date', note: 'Note' };
  const queueNote = d.core_first && (ob.waiting || ob.failed.length) ? h('div', { class: `note${ob.failed.length ? ' warn' : ''}`, role: 'status' }, [
    ...ob.failed.map((f) => h('p', {}, `${CHANGE_WORDS[f.change] || f.change} from ${fmtDate(f.at)} didn’t reach the old CRM: ${f.error}`))
  ]) : null;

  const activity = h('section', { class: 'card', 'aria-labelledby': 'sl-act' }, [
    h('div', { class: 'sl-act-head' }, [
      h('h2', { id: 'sl-act' }, `Activity (${d.activity.length}${d.activity.length === 100 ? '+' : ''})`),
      // Summarize (js/capture.js): a plain catch-up from the fields and history.
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-tour': 'sales-summarize', onclick: () => summarizeDialog(x, r) }, 'Summarize')
    ]),
    // On a phone the form folds into one line, so the history isn't a screen further down.
    can && isPhone() ? h('details', { class: 'sl-log-add' }, [h('summary', {}, 'Log Activity'), logForm]) : logForm,
    d.activity.length ? h('div', { class: 'thread sl-feed' }, d.activity.map((a) => {
      const who = h('div', { class: 'tmsg-who' }, [a.log ? (a.who || a.author || 'Someone') : (a.author || 'Someone'), a.ai ? badge('Assistant', 'archived') : null, ` · ${fmtDate(a.at)}`]);
      const list = a.changes && a.changes.length ? changeList(x, a.changes) : null;
      // A save says what changed in one line; opened, it lists every field, old to new (lib/edit-line.js).
      if (a.log && list) return h('details', { class: 'tmsg sl-log sl-changed' }, [h('summary', { 'data-tour': 'sales-changes' }, [
        who,
        // Each part stays whole, so an arrow never ends up on another row than its amount.
        h('div', { class: 'sl-text' }, a.what.split(' · ').flatMap((p, i) => [i ? ' · ' : null, h('span', { class: 'sl-part' }, p)])),
        a.changes.length > 1 ? h('span', { class: 'sl-open' }, [h('span', { class: 'sl-more' }, `See all ${a.changes.length} changes`), h('span', { class: 'sl-less' }, 'Hide the changes')]) : null
      ]), list]);
      return h('div', { class: `tmsg${a.log ? ' sl-log' : ''}` }, [who, h('div', { class: 'sl-text' }, a.log ? a.what : a.text), list]);
    })) : h('p', { class: 'muted' }, 'No activity yet.')
  ]);

  const details = h('section', { class: 'card', 'aria-labelledby': 'sl-det' }, [
    h('h2', { id: 'sl-det' }, 'Details'),
    r.fields.length ? h('dl', { class: 'sl-fields' }, r.fields.flatMap((f) => [h('dt', {}, f.name), h('dd', {}, cell(x, f, r.closed))])) : h('p', { class: 'muted' }, 'No fields filled in.'),
    r.description ? h('div', { class: 'sl-desc' }, [h('span', { class: 'wk-label' }, 'Description'), h('div', { class: 'sl-text' }, r.description)]) : null
  ]);

  const convos = h('section', { class: 'card', 'data-tour': 'sales-conversations', hidden: true });
  const chats = h('section', { class: 'card', 'data-tour': 'client-chats', hidden: true });
  const related = h('section', { class: 'card', 'aria-labelledby': 'sl-rel' }, [
    h('h2', { id: 'sl-rel' }, 'Related'),
    d.related.length ? h('ul', { class: 'wk-list sl-related' }, d.related.map((x2) => h('li', {}, [
      h('a', { href: `#/${x2.key}/${encodeURIComponent(x2.id)}` }, x2.name), h('span', { class: 'muted' }, x2.label),
      h('button', { class: 'sl-unlink', type: 'button', title: `Unlink ${x2.name}`, 'aria-label': `Unlink ${x2.name}`, onclick: () => unlinkDialog(x, r, x2) }, '×')
    ]))) : h('p', { class: 'muted' }, 'Nothing linked in the CRM.'),
    h('div', { class: 'sl-rel-actions' }, [
      // Linking (lib/sales-link.js): a deal's contact and account, a contact's deals, a task's record.
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-tour': 'sales-link', onclick: () => linkDialog(x, r, d.one) }, 'Link a Record'),
      key !== 'crm-tasks' ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => newRecord(x, 'crm-tasks', { link: r, onDone: () => x.renderApp() }) }, 'New CRM task') : null
    ])
  ]);

  const work = h('section', { class: 'card', 'aria-labelledby': 'sl-work' }, [
    h('h2', { id: 'sl-work' }, 'Work about this'),
    d.work.length ? h('ul', { class: 'wk-list' }, d.work.map((w) => h('li', {}, [h('a', { href: `#/work/i/${w.id}` }, w.title), h('span', { class: 'muted' }, `${w.status}${w.due_at ? ` · due ${fmtDate(w.due_at, false)}` : ''}`)]))) : h('p', { class: 'muted' }, 'No work items yet.'),
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => newWork(x, r, d.one) }, 'New work item')
  ]);

  const statusLine = [statusPill(x, r.status, colorOf(d.statuses, r.status)), h('span', {}, titleCase(d.one)), r.assignees.length ? h('span', {}, `· ${r.assignees.join(', ')}`) : null];
  // Previous and Next, in the order the list was last shown (filtered and sorted), to work through follow-ups one by one.
  let order = [];
  try { order = JSON.parse(sessionStorage.getItem(`sales.order.${key}`) || '[]'); } catch { order = []; }
  const at = Array.isArray(order) ? order.indexOf(r.clickup_id) : -1;
  const step = (n, label) => {
    const target = at >= 0 ? order[at + n] : null;
    return toolButton(x, n < 0 ? 'prev' : 'next', `${label} ${d.one}`, target ? { href: `#/${key}/${panel ? 'p/' : ''}${encodeURIComponent(target)}` } : { disabled: true });
  };
  const nav = !embedded && at >= 0 && order.length > 1 ? h('div', { class: 'sl-nav', role: 'group', 'aria-label': `Move through the ${d.label} list` }, [
    step(-1, 'Previous'), h('span', { class: 'tool-count' }, `${at + 1} of ${order.length}`), step(1, 'Next')
  ]) : null;
  const windowed = x.readPref('work.panel') === 'window';
  const crumbs = [h('a', { href: key === 'companies' ? '#/clients' : `#/${key}` }, key === 'companies' ? 'Accounts' : titleCase(d.label)), ' › ', r.name];
  const remove = (spam = false) => deleteEntries(x, { kind: 'record', key, refs: [r.clickup_id], one: d.one, name: r.name, spam }, () => { location.hash = key === 'companies' ? '#/clients' : `#/${key}`; });
  // Tools in the top right corner, all one size: previous/next, Edit, ⋯ for the rest, expand, close. A phone fills the screen already, so there's nothing to expand.
  const tools = [
    key !== 'crm-tasks' ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', 'data-tour': 'sales-message', onclick: () => messageDialog(x, r) }, 'Message') : null,
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-tour': 'sales-edit', onclick: () => editRecordDialog(x, key, r) }, 'Edit'),
    moreMenu(x, 'More actions for this record', [
      key === 'leads' ? { label: 'Move to Contacts', tour: 'sales-move', onClick: () => moveDialog(x, r, d.offers) } : null,
      key === 'pipeline' && !r.closed ? { label: 'Closed Won', tour: 'sales-close', onClick: () => closeDialog(x, r, 'won', d.offers) } : null,
      key === 'pipeline' && !r.closed ? { label: 'Closed Lost', onClick: () => closeDialog(x, r, 'lost', d.offers) } : null,
      key === 'pipeline' && !r.closed ? { label: 'Void the Deal', onClick: () => closeDialog(x, r, 'void', d.offers) } : null,
      panel ? { label: 'Open Full Page', href: `#/${key}/${encodeURIComponent(r.clickup_id)}` } : null,
      key === 'leads' ? { label: 'Mark as Spam', danger: true, tour: 'sales-spam', onClick: () => remove(true) } : null,
      { label: 'Delete', danger: true, tour: 'sales-delete', onClick: () => remove() }
    ], 'sales-more'),
    panel && !isPhone() ? toolButton(x, windowed ? 'shrink' : 'expand', windowed ? 'Back to a side panel' : 'Expand to a window', { 'aria-pressed': String(windowed), onclick: () => { x.writePref('work.panel', windowed ? '' : 'window'); x.renderApp(); } }) : null
  ];
  const close = panel ? toolButton(x, 'close', 'Close (Esc)', { href: panel.back, class: 'tool-btn wk-panel-close' }) : null;
  // What the deal is worth and the last thing that happened come first (MK, Jan 1).
  const worth = key === 'pipeline' ? r.fields.find((f) => f.name === 'Opportunity') : null;
  const plan = key === 'pipeline' ? r.fields.find((f) => f.name === 'Plan') : null;
  // The newest thing somebody wrote; a line MKC Core logged by itself (what a save changed) only when there's nothing else.
  const last = d.activity.find((a) => !a.log) || d.activity[0];
  const facts = h('section', { class: 'card sl-facts' }, [
        key === 'pipeline' ? h('div', { class: 'sl-worth' }, [
          h('span', { class: 'wk-label' }, 'Opportunity'),
          worth && worth.text ? h('b', {}, worth.text) : can ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => editRecordDialog(x, key, r) }, 'Add the amount') : h('span', { class: 'muted' }, 'No amount yet'),
          plan && plan.text ? h('span', { class: 'sl-plan' }, plan.text) : null
        ]) : null,
        last ? h('div', { class: 'sl-last' }, [
          h('span', { class: 'wk-label' }, last.log ? 'Latest activity' : 'Latest note'),
          h('p', { class: 'sl-last-text' }, last.log ? last.what : plainNote(last.text)),
          h('div', { class: 'muted' }, [`${(last.log && last.who) || last.author || 'Someone'} · ${fmtDate(last.at)} · `, h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => activity.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, 'See all')])
        ]) : null,
        field('Status', status, 'Saved and logged in the activity.'),
        key === 'crm-tasks' ? field('Due', dueIn) : field('Next action date', nextIn),
        field('Priority', pri),
        r.tags.length ? h('div', { class: 'field' }, [h('span', { class: 'wk-label' }, 'Tags'), h('div', {}, r.tags.map((t) => h('span', { class: 'wk-tag' }, t)))]) : null,
        h('p', { class: 'muted' }, `Last changed ${fmtDate(r.updated_at)}.`)
      ]);
  const statement = key === 'pipeline' ? dealStatement(x, r, d.statements) : null;
  // One column (a phone, or the side panel): what it is, what happened, then the rest. An open deal has no project to state yet, so that goes last.
  const one = !embedded && ((panel && !windowed) || isNarrow());
  const page = one ? h('div', { class: 'wk-item sl-one' }, [queueNote, facts, r.closed ? statement : null, details, activity, convos, chats, related, work, r.closed ? null : statement]) : h('div', { class: 'wk-item' }, [
    h('div', { class: 'wk-item-main' }, [queueNote, details, activity]),
    h('aside', { class: 'wk-item-side stack', 'aria-label': 'Record' }, [facts, convos, statement, chats, related, work])
  ]);
  fill(main,
    embedded
      ? h('div', { class: 'sl-embed-head' }, [h('div', { class: 'sub' }, statusLine), h('div', { class: 'wk-head-tools' }, tools.filter(Boolean))])
      : itemHead(x, { crumbs: isPhone() ? crumbs.slice(0, 1) : crumbs, nav, tools, close, title: r.name, under: statusLine }),
    embedded ? page : withNotebook(x, { kind: 'record', ref: r.clickup_id, label: titleCase(d.one), count: d.notebook, content: page })
  );
  if (key !== 'crm-tasks') { loadConversations(x, convos, r); loadChats(x, chats, r); }
}

/** The record's texts, calls and voicemails from the Inbox (js/inbox.js), if any. Quiet when there are none. */
async function loadConversations(x, box, r) {
  const { h, fill } = x;
  let d;
  try { d = await x.api(`/api/inbox?record=${encodeURIComponent(r.clickup_id)}`); } catch { return; }
  if (!d.conversations.length) return;
  const when = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  fill(box, [
    h('h2', {}, 'Conversations'),
    h('ul', { class: 'wk-list sl-convos' }, d.conversations.map((c) => h('li', {}, [
      h('a', { href: `#/inbox/all/${encodeURIComponent(c.key)}` }, [inboxPhone(c.contact), c.line_name ? h('span', { class: 'muted' }, ` · via ${c.line_name}`) : null]),
      h('span', { class: 'muted' }, when(c.last.at)),
      h('div', { class: 'sl-convo-last' }, [c.last.direction === 'out' ? 'You: ' : '', c.last.body]),
      c.new_count || c.unlogged ? h('div', { class: 'sl-convo-state' }, [c.new_count ? `${c.new_count} new` : '', c.new_count && c.unlogged ? ' · ' : '', c.unlogged ? `${c.unlogged} not logged` : '']) : null
    ])))
  ]);
  box.hidden = false;
}

const NY_DAY_OF = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });

/** One field's input for the New and Edit dialogs, with its value when editing. */
function fieldControl(x, fd, inputs, value) {
  const { h, field } = x;
  let el;
  if (fd.type === 'labels') {
    // Several choices: ticks, in a group named by the field.
    const on = new Set([].concat(value || []).map(String));
    el = h('div', { class: 'sl-new-checks' }, fd.options.map((o) => h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', value: o, ...(on.has(o) ? { checked: true } : {}) }), ` ${o}`])));
    inputs.set(fd.id, { fd, el });
    return h('fieldset', { class: 'field sl-new-group' }, [h('legend', {}, [fd.name, h('span', { class: 'opt' }, ' (optional)')]), el]);
  }
  if (fd.type === 'drop_down') el = h('select', {}, [h('option', { value: '' }, '—'), ...fd.options.map((o) => h('option', { value: o, ...(String(value ?? '') === o ? { selected: true } : {}) }, o))]);
  else if (fd.type === 'text') el = h('textarea', { rows: 2, maxlength: 4000 });
  else el = h('input', { type: { email: 'email', phone: 'tel', url: 'url', number: 'number', currency: 'number', date: 'date' }[fd.type] || 'text', maxlength: 300, ...(fd.type === 'currency' ? { step: '0.01', min: '0' } : {}) });
  if (value !== undefined && value !== null && fd.type !== 'drop_down') {
    // A date is kept as milliseconds; the box wants its day in New York.
    el.value = fd.type === 'date' ? (Number(value) > 0 ? NY_DAY_OF.format(new Date(Number(value))) : '') : String(value);
  }
  inputs.set(fd.id, { fd, el });
  return field(fd.name, el, null, '(optional)');
}

/** What a field's input holds now: text, a choice, or the ticked choices. */
const controlValue = ({ fd, el }) => (fd.type === 'labels' ? [...el.querySelectorAll('input:checked')].map((o) => o.value) : el.value.trim());

/**
 * The Edit dialog (lib/sales-edit.js): the record's name, its fields (the
 * table's columns first, the rest under More fields) and its details, saved
 * in MKC Core first and sent on to ClickUp while the list lives there.
 */
/**
 * Message (lib/messages.js): the CRM's CRM Actions, templates, AI drafts and Schedule Send in one dialog.
 * Pick who to send to (a text for a phone, an email for an address), start from a template or AI, edit,
 * then send now or later. The message is logged on the record once it goes.
 */
async function messageDialog(x, r, offer = null) {
  const { h, api } = x;
  let d;
  try { d = await api(`/api/messages?record=${encodeURIComponent(r.clickup_id)}`); } catch (e) { x.fail(e); return; }
  if (!offer && !d.recipients.length) { x.toast('This record has no phone number or email yet. Add one with Edit, then try again.', 'err'); return; }
  const usable = d.recipients.filter((p) => (p.channel === 'text' ? d.can_text : d.can_email));
  if (offer ? !d.can_text && !d.can_email : !usable.length) { x.toast(d.can_text || d.can_email ? 'This record’s only contact can’t be reached from here yet: texting needs your Quo line, set on your Team page.' : 'Texting and email aren’t set up for you yet. A super admin sets your Quo line on your Team page.', 'err'); return; }
  const toSel = h('select', { 'aria-label': 'Send to' }, d.recipients.map((p) => h('option', { value: `${p.channel}|${p.to}`, disabled: !(p.channel === 'text' ? d.can_text : d.can_email) }, `${p.channel === 'text' ? 'Text' : 'Email'} · ${p.label} · ${p.to}`)));
  // Offered after a status change: a record with nobody reachable on it can still take a number or email.
  const other = h('input', { type: 'text', maxlength: 200, placeholder: 'A phone number or an email address', 'aria-label': 'Their phone number or email' });
  if (offer) toSel.append(h('option', { value: 'other' }, usable.length ? 'Another number or email…' : 'Type a number or email…'));
  toSel.value = usable[0] ? `${usable[0].channel}|${usable[0].to}` : 'other';
  const target = () => (toSel.value === 'other' ? [other.value.includes('@') ? 'email' : 'text', other.value.trim()] : toSel.value.split('|'));
  const groups = [...new Set(d.templates.map((t) => t.group))];
  const tplSel = h('select', { 'aria-label': 'Start from' }, [
    h('option', { value: '' }, 'Write my own'),
    h('option', { value: 'ai' }, 'Write with AI'),
    ...groups.map((g) => h('optgroup', { label: g }, d.templates.filter((t) => t.group === g).map((t) => h('option', { value: t.id }, t.label))))
  ]);
  const about = h('input', { type: 'text', maxlength: 400, placeholder: 'What’s it about? Leave empty to follow up on the recent activity.' });
  const aiBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, 'Draft With AI');
  const tailorBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, 'Tailor With AI');
  const aiRow = h('div', { class: 'msg-ai' }, [about, aiBtn]);
  // Who it's from (lib/brand-mail.js): the client's brand when its domain can send, or yourself.
  const list0 = d.brands || [];
  const fromSel = h('select', { 'aria-label': 'From' }, [...list0.map((b) => h('option', { value: b.slug, disabled: !b.ready || null }, `${b.name}: ${b.from}${b.ready ? '' : ' (can’t send yet)'}`)), h('option', { value: '' }, 'Me, in my own name')]);
  const mine = list0.find((b) => b.slug === d.brand && b.ready);
  // A closing message speaks as the sender (“this is Mo”), so it starts in their own name, not the brand's.
  fromSel.value = mine && !offer ? mine.slug : '';
  const fromField = x.field('From', fromSel);
  const purposeSel = h('select', { 'aria-label': 'What kind of email' }, [h('option', { value: 'personal' }, 'Personal: written to them'), h('option', { value: 'marketing' }, 'Marketing: a promotion, offer or newsletter')]);
  const purposeField = x.field('Kind of email', purposeSel);
  const consentBox = h('div', { class: 'msg-consent', hidden: true, role: 'status' });
  let consentFor = '';
  const drawConsent = async () => {
    const [ch, to] = target();
    const b = list0.find((y) => y.slug === fromSel.value);
    const want = ch === 'email' && b && purposeSel.value === 'marketing';
    consentBox.hidden = !want;
    if (!want) { consentFor = ''; return; }
    if (consentFor === `${to}|${b.slug}`) return;
    consentFor = `${to}|${b.slug}`;
    const show = (c) => {
      if (!b.marketing) { x.fill(consentBox, h('p', {}, `${b.name} needs a mailing address before it can send marketing email. A super admin adds it in Admin Console → Keys & Domains.`)); return; }
      if (c.state === 'yes') { x.fill(consentBox, h('p', {}, `They agreed to marketing email${c.how ? `: ${c.how}` : ''}. An unsubscribe link is added.`)); return; }
      if (c.state === 'no') { x.fill(consentBox, h('p', {}, 'They asked not to get marketing email. You can still write to them personally.')); return; }
      const how = h('input', { type: 'text', maxlength: 200, placeholder: 'Ticked the box on the brand quiz, Dec 3', 'aria-label': 'How they agreed' });
      x.fill(consentBox, h('p', {}, 'Marketing email needs their yes first. How did they agree?'), how, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async (e) => {
        e.target.disabled = true;
        try { show(await api('/api/messages', { method: 'POST', body: { op: 'consent', email: to, brand: b.slug, state: 'yes', how: how.value } })); x.toast('Saved.'); } catch (err) { x.fail(err); e.target.disabled = false; }
      } }, 'Record Their Yes'));
    };
    try { show(await api('/api/messages', { method: 'POST', body: { op: 'consent', email: to, brand: b.slug } })); } catch (e) { x.fill(consentBox, h('p', {}, e.message)); }
  };
  const subject = h('input', { type: 'text', maxlength: 200, placeholder: 'Subject' });
  const subjectField = x.field('Subject', subject);
  const body = h('textarea', { rows: 8, maxlength: 1600, placeholder: 'Your message' });
  const count = h('span', { class: 'muted msg-count' });
  const warn = h('div', { class: 'msg-warn', role: 'status' });
  const later = h('input', { type: 'checkbox' });
  const when = h('input', { type: 'datetime-local', 'aria-label': 'When to send it' });
  const whenWrap = h('div', { class: 'msg-when' }, [h('label', { class: 'check' }, [later, ' Send later']), when]);
  const how = h('p', { class: 'hint' });
  let templateId = '', label = '', sendBtn = null, ownSubject = '';
  const channel = () => target()[0];
  // Why it closed, in words the client reads: picked here, and changed in the message without undoing your edits.
  const reasons = offer ? REASONS[offer.close] || [] : [];
  const reasonSel = h('select', { 'aria-label': 'Reason' }, [h('option', { value: '' }, 'No reason given'), ...reasons.map((y) => h('option', { value: y.id }, y.label)), h('option', { value: 'own' }, 'Something else…')]);
  const reasonOwn = h('input', { type: 'text', maxlength: 300, placeholder: 'In your words, as they’ll read it', 'aria-label': 'The reason, in your words', hidden: true });
  let reason = '';
  const pickReason = () => {
    const hit = reasons.find((y) => y.id === reasonSel.value);
    const now = hit ? hit.text : reasonSel.value === 'own' ? asSentence(reasonOwn.value) : '';
    reasonOwn.hidden = reasonSel.value !== 'own';
    if (now !== reason) {
      const t = d.templates.find((y) => y.id === templateId);
      // Still the template as it came: put the reason where the template wants it. Edited: change only the reason.
      body.value = t && body.value === putReason(t.text, reason) ? putReason(t.text, now) : swapReason(body.value, reason, now);
      reason = now;
    }
    sync();
  };
  const sync = () => {
    const ch = channel();
    other.hidden = toSel.value !== 'other';
    subjectField.hidden = ch !== 'email';
    fromField.hidden = ch !== 'email' || !list0.length;
    purposeField.hidden = Boolean(offer) || ch !== 'email' || !fromSel.value;
    body.maxLength = ch === 'email' ? 6000 : 1600;
    drawConsent();
    const brand = list0.find((b) => b.slug === fromSel.value);
    aiRow.hidden = tplSel.value !== 'ai';
    tailorBtn.hidden = !(tplSel.value && tplSel.value !== 'ai');
    when.hidden = !later.checked;
    count.textContent = `${body.value.length}${ch === 'text' ? ' characters (a text over 160 goes as several parts)' : ' characters'}`;
    warn.textContent = /\[[^\]\n]{2,80}\]/.test(body.value) ? 'Fill in the [bracketed] parts before sending.' : '';
    how.textContent = ch === 'text' ? `Goes from your Quo line, ${d.quo_line}, and is logged on this record.` : brand ? `Goes from ${brand.from}. Replies go to ${brand.reply_to}. It’s logged on this record.` : 'Goes by email with your name, replies come to your sign-in email, and it is logged on this record.';
    if (sendBtn) sendBtn.textContent = later.checked ? 'Schedule' : 'Send';
  };
  const busy = async (btn, fn) => { const t = btn.textContent; btn.disabled = true; btn.textContent = 'Drafting…'; try { await fn(); } catch (e) { x.fail(e); } finally { btn.disabled = false; btn.textContent = t; sync(); } };
  tplSel.addEventListener('change', () => {
    const t = d.templates.find((y) => y.id === tplSel.value);
    templateId = t ? t.id : ''; label = t ? t.label : (tplSel.value === 'ai' ? 'AI message' : '');
    if (t) {
      body.value = putReason(t.text, reason);
      // A subject the client can read, never the template's own name; one you typed stays.
      if (!subject.value || subject.value === ownSubject) { ownSubject = SUBJECTS[t.id] || ''; subject.value = ownSubject; }
    }
    sync();
  });
  aiBtn.addEventListener('click', () => busy(aiBtn, async () => {
    const res = await api('/api/messages', { method: 'POST', body: { op: 'draft', record: r.clickup_id, mode: 'new', about: about.value, channel: channel() } });
    body.value = res.text; label = about.value.trim() ? 'AI message' : 'Follow Up Based on Last Activity';
  }));
  tailorBtn.addEventListener('click', () => busy(tailorBtn, async () => {
    const res = await api('/api/messages', { method: 'POST', body: { op: 'draft', record: r.clickup_id, mode: 'tailor', text: body.value, channel: channel() } });
    body.value = res.text;
  }));
  other.addEventListener('input', sync);
  reasonSel.addEventListener('change', pickReason);
  reasonOwn.addEventListener('change', pickReason);
  [toSel, body, later, fromSel, purposeSel].forEach((el) => el.addEventListener(el === body ? 'input' : 'change', sync));
  const list = (items, title) => items.length ? h('details', { class: 'msg-list', open: title === 'Scheduled' }, [h('summary', {}, `${title} (${items.length})`), h('ul', {}, items.map((m) => h('li', {}, [
    h('b', {}, `${m.channel === 'text' ? 'Text' : 'Email'} · ${m.label || 'Message'}`), ` to ${m.to} · `,
    m.status === 'scheduled' ? `for ${new Date(m.send_at).toLocaleString()}` : `${m.status} ${m.sent_at ? new Date(m.sent_at).toLocaleString() : ''}${m.error ? ` (${m.error})` : ''}`,
    m.status === 'scheduled' ? h('button', { class: 'btn btn-link', type: 'button', onclick: async (e) => { try { await api('/api/messages', { method: 'POST', body: { op: 'cancel', id: m.id } }); e.target.closest('li').remove(); x.toast('Cancelled.'); } catch (err) { x.fail(err); } } }, 'Cancel') : null
  ])))]) : null;
  const close = x.modal({
    title: offer ? `Message the client about ${r.name}?` : `Message ${r.name}`,
    cancelLabel: offer ? 'Don’t Send' : 'Cancel',
    sub: offer ? `${offer.done} Nothing goes to them unless you press Send.` : d.can_text ? null : 'You can email from here. To text, a super admin sets your Quo line on your Team page.',
    body: [
      x.field('Send to', toSel), offer ? other : null, fromField, purposeField, consentBox, x.field('Start from', tplSel),
      offer && offer.close ? h('div', { class: 'msg-reason' }, [x.field('Reason', reasonSel, null, '(optional)'), reasonOwn]) : null, aiRow, h('div', { class: 'msg-tailor' }, tailorBtn), subjectField,
      h('div', { class: 'field' }, [h('label', {}, 'Message'), body, h('div', { class: 'msg-meta' }, [count, warn])]),
      whenWrap, how, list(d.scheduled, 'Scheduled'), list(d.sent, 'Sent from Core')
    ],
    submitLabel: 'Send',
    onSubmit: async () => {
      const [ch, to] = target();
      if (!to) { other.focus(); throw new Error('Type who it goes to: a phone number or an email address.'); }
      if (later.checked && !when.value) { when.focus(); throw new Error('Choose when to send it.'); }
      const res = await api('/api/messages', { method: 'POST', body: { op: 'send', record: r.clickup_id, channel: ch, to, subject: subject.value, body: body.value, ...(ch === 'email' && fromSel.value ? { brand: fromSel.value, purpose: purposeSel.value } : {}), template: templateId || null, label, send_at: later.checked ? zonedToIso(when.value) : null } });
      x.toast(res.status === 'scheduled' ? `Scheduled for ${new Date(res.send_at).toLocaleString()}.` : `${ch === 'text' ? 'Texted' : 'Emailed'} ${to}. Logged on the record.`);
      x.renderApp();
    }
  });
  // The dialog's own Send button: its words follow "Send later".
  sendBtn = document.querySelector('.modal .modal-actions button[type=submit]');
  if (offer && d.templates.some((t) => t.id === offer.template)) { tplSel.value = offer.template; tplSel.dispatchEvent(new Event('change')); }
  sync();
  return close;
}

/**
 * After a status change: opens the message as an offer when that status has one (lib/status-messages.js),
 * or when the close itself asked for it. The change is already saved; closing the pop-up sends nothing.
 */
function offerMessage(x, r, status, offers, { template = offerFor(offers, status), close = closeKind(status) } = {}) {
  if (!template) return;
  // Once the dialog that made the change has closed.
  setTimeout(() => messageDialog(x, r, { template, close, done: `${r.name} is saved as ${titleCase(status)}.` }), 0);
}

async function editRecordDialog(x, key, r) {
  const { h, field, modal } = x;
  let f;
  try { f = await x.api(`/api/sales?view=edit&id=${encodeURIComponent(r.clickup_id)}`); } catch (e) { x.fail(e); return; }
  if (!f.can_edit) { x.toast('MKC Core can’t save changes to this record right now.', 'err'); return; }
  const name = h('input', { type: 'text', maxlength: 300, required: true, value: f.record.name });
  const desc = h('textarea', { rows: 4, maxlength: 20000 });
  desc.value = f.record.description;
  const inputs = new Map();
  const control = (fd) => fieldControl(x, fd, inputs, f.values[fd.id]);
  modal({
    title: `Edit ${f.record.name}`,
    body: [
      field('Name', name),
      ...f.fields.map(control),
      f.more.length ? h('details', { class: 'sl-new-more' }, [h('summary', {}, `More fields (${f.more.length})`), ...f.more.map(control)]) : null,
      field('Details', desc, null, '(optional)')
    ],
    submitLabel: 'Save',
    onSubmit: async () => {
      // Every field is sent; the server queues only what changed, and an emptied field is cleared.
      const fields = {};
      for (const [id, entry] of inputs) {
        const v = controlValue(entry);
        fields[id] = (Array.isArray(v) ? v.length : v) ? v : null;
      }
      const res = await x.api('/api/sales', { method: 'POST', body: { op: 'edit', id: r.clickup_id, name: name.value, description: desc.value, fields } });
      if (!res.changed.length) x.toast('Nothing changed.');
      else if (res.state === 'failed') x.toast(`Saved here, but the old CRM refused it: ${res.error || 'no reason given'}`, 'err');
      else x.toast(`Saved: ${res.changed.join(', ')}.`);
      x.renderApp();
    }
  });
}

/**
 * Move to Contacts (lib/sales-move.js): say what the person is and the record
 * moves with its history; or mark the lead as not a fit, and it stays in Leads.
 */
async function moveDialog(x, r, offers) {
  const { h, field, modal } = x;
  let f;
  try { f = await x.api(`/api/sales?view=move&id=${encodeURIComponent(r.clickup_id)}`); } catch (e) { x.fail(e); return; }
  if (!f.can_move) { x.toast(f.why || 'This lead can’t be moved right now.', 'err'); return; }
  const on = new Set(f.current.map((t) => t.toLowerCase()));
  const pick = (value, title, note, checked) => h('label', { class: 'sl-choice' }, [
    h('input', { type: 'radio', name: 'sl-move-outcome', value, ...(checked ? { checked: true } : {}) }),
    h('span', {}, [h('b', {}, title), h('br'), h('small', { class: 'muted' }, note)])
  ]);
  const outcomes = h('div', { class: 'stack' }, [
    pick('contact', `Move to ${f.to}`, 'Someone worth keeping: a client, supporter, partner…', true),
    f.not_fit ? pick('not_fit', 'Not a fit / junk', `Stays in ${f.from} as ${f.not_fit}.`, false) : null
  ]);
  const types = h('div', { class: 'sl-new-checks' }, f.types.map((t) => h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', value: t, ...(on.has(t.toLowerCase()) ? { checked: true } : {}) }), ` ${t}`])));
  const typesBox = h('fieldset', { class: 'field sl-new-group' }, [h('legend', {}, 'What is this person? (pick at least one)'), types]);
  const blocked = f.missing.length ? h('p', { class: 'note warn' }, `This lead needs ${f.missing.join(' and ')} before it can be a contact. Add it with Edit, then move it.`) : null;
  const outcome = () => (outcomes.querySelector('input:checked') || {}).value || 'contact';
  outcomes.addEventListener('change', () => {
    const junk = outcome() === 'not_fit';
    typesBox.hidden = junk;
    if (blocked) blocked.hidden = junk;
  });
  modal({
    title: `Move ${f.name} to ${f.to}`,
    sub: 'The record moves with its history, fields and links.',
    body: [outcomes, typesBox, blocked],
    submitLabel: 'Save',
    onSubmit: async () => {
      const junk = outcome() === 'not_fit';
      const picked = [...types.querySelectorAll('input:checked')].map((i) => i.value);
      if (!junk && !picked.length) throw new Error('Pick what the person is: at least one type.');
      if (!junk && f.missing.length) throw new Error(`This lead needs ${f.missing.join(' and ')} first.`);
      const res = await x.api('/api/sales', { method: 'POST', body: { op: 'move', id: r.clickup_id, outcome: junk ? 'not_fit' : 'contact', types: picked } });
      const tail = res.state === 'failed' ? ` The old CRM refused part of it: ${res.error || 'no reason given'}` : '';
      x.toast(junk ? `Marked as not a fit: ${res.status}.${tail}` : `Moved to ${f.to} as ${picked.join(', ')}.${tail}`, res.state === 'failed' ? 'err' : undefined);
      if (junk) x.renderApp();
      else location.hash = `#/contacts/${encodeURIComponent(r.clickup_id)}`;
      offerMessage(x, r, res.status, junk ? offers : res.offers);
    }
  });
}

/** Closed won, Closed lost or Void (lib/sales-move.js), logged as the CRM logs them, then the client's message if it's wanted. */
function closeDialog(x, r, outcome, offers) {
  const { h, field, modal } = x;
  const won = outcome === 'won', voided = outcome === 'void';
  // The message this close offers: what Templates & Prompts says for its status. A void stays quiet until you tick it.
  const set = Object.entries(offers || {}).find(([name, t]) => t && closeKind(name) === outcome);
  const choices = CLOSE_MESSAGES[outcome];
  const tell = h('select', { 'data-tour': 'deal-message' }, [
    ...choices.map(([id, words]) => h('option', { value: id }, words)),
    set && !choices.some(([id]) => id === set[1]) ? h('option', { value: set[1] }, 'Your own choice in Templates & Prompts') : null,
    h('option', { value: '' }, 'No message')
  ]);
  tell.value = set ? set[1] : '';
  let chosen = false;
  tell.addEventListener('change', () => { chosen = true; });
  const tellRow = field('Message to the client', tell, 'You read it and press Send next. Nothing goes out by itself.');
  const made = h('input', { type: 'checkbox' });
  const deposit = h('input', { type: 'text', inputmode: 'decimal', maxlength: 40, placeholder: '$' });
  const depositRow = field('Deposit amount', deposit, null, '(optional)');
  depositRow.hidden = true;
  made.addEventListener('change', () => { depositRow.hidden = !made.checked; });
  const balance = h('input', { type: 'text', inputmode: 'decimal', maxlength: 40, placeholder: '$' });
  const terms = h('input', { type: 'text', maxlength: 300 });
  const notes = h('textarea', { rows: 3, maxlength: 2000 });
  const reason = h('textarea', { rows: 3, maxlength: 2000 });
  const archive = h('input', { type: 'checkbox' });
  // The CRM's Log Job: when the work was done, and where the invoice stands.
  const service = h('input', { type: 'date' });
  const invoice = h('select', {}, ['', 'Pending', 'Sent', 'Paid', 'Overdue'].map((v) => h('option', { value: v }, v || 'Not invoiced yet')));
  // Paid, or with a date of service, the work is done: that message fits better than the welcome.
  [service, invoice].forEach((el) => el.addEventListener('change', () => { if (!chosen && tell.value === 'deal_won_start' && (service.value || invoice.value === 'Paid')) tell.value = 'deal_won_done'; }));
  modal({
    title: `${won ? 'Closed won' : voided ? 'Void the deal' : 'Closed lost'}: ${r.name}`,
    sub: won ? 'Logged on the deal as the CRM logs it. Amounts, the date of service and the invoice status go in the deal’s own fields where it has them.' : voided ? 'For a deal that’s called off or not being charged. It’s logged as voided and archived.' : 'Logged on the deal as the CRM logs it.',
    body: won ? [
      h('label', { class: 'check-row' }, [made, ' A deposit was made']),
      depositRow,
      field('Remaining balance', balance, null, '(optional)'),
      field('Balance terms', terms, null, '(optional)'),
      h('div', { class: 'form-grid' }, [field('Date of service', service, null, '(optional)'), field('Invoice status', invoice, null, '(optional)')]),
      field('Notes', notes, null, '(optional)'),
      h('label', { class: 'check-row' }, [archive, ' Archive the deal too']),
      tellRow
    ] : [
      field('Reason', reason, 'For your own records. The client doesn’t see it.', '(optional)'),
      voided ? null : h('label', { class: 'check-row' }, [archive, ' Archive the deal too']),
      tellRow
    ],
    submitLabel: won ? 'Close as won' : voided ? 'Void the Deal' : 'Close as lost',
    onSubmit: async () => {
      const res = await x.api('/api/sales', { method: 'POST', body: won
        ? { op: 'close', id: r.clickup_id, outcome, deposit_made: made.checked, deposit: deposit.value, balance: balance.value, terms: terms.value, service_date: service.value, invoice: invoice.value, notes: notes.value, archive: archive.checked }
        : { op: 'close', id: r.clickup_id, outcome, reason: reason.value, archive: archive.checked } });
      x.toast(res.state === 'failed' ? `Saved here, but the old CRM refused it: ${res.error || 'no reason given'}` : `Logged. The deal is ${res.status} now.`, res.state === 'failed' ? 'err' : undefined);
      x.renderApp();
      offerMessage(x, r, res.status, offers, { template: tell.value, close: outcome });
    }
  });
}

/** Link a Record: find a lead, contact, deal, account or CRM task by name and join it to this one. */
function linkDialog(x, r, one) {
  const { h, field, modal, fill } = x;
  const q = h('input', { type: 'search', placeholder: 'Type a name', 'aria-label': 'Find a record', autocomplete: 'off' });
  const results = h('div', { class: 'sl-link-results', role: 'radiogroup', 'aria-label': 'Records' }, h('p', { class: 'muted' }, 'Type at least two letters.'));
  let timer = null, picked = null;
  const search = async () => {
    const term = q.value.trim();
    if (term.length < 2) { fill(results, h('p', { class: 'muted' }, 'Type at least two letters.')); return; }
    try {
      const res = await x.api(`/api/work?view=search&q=${encodeURIComponent(term)}`);
      const rows = (res.sales || []).filter((s) => s.id !== r.clickup_id);
      fill(results, rows.length ? rows.slice(0, 12).map((s) => {
        const radio = h('input', { type: 'radio', name: 'sl-link', value: s.id, onchange: () => { picked = s; } });
        return h('label', { class: 'sl-link-row' }, [radio, h('span', {}, s.name), h('span', { class: 'muted' }, `${titleCase(s.one)}${s.closed ? ' · closed' : ''}`)]);
      }) : h('p', { class: 'muted' }, 'Nothing by that name.'));
    } catch (e) { fill(results, h('p', { class: 'form-err' }, e.message || 'Search didn’t work.')); }
  };
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 250); });
  modal({
    title: `Link to ${r.name}`,
    sub: `Joins them through the CRM’s own field (a deal’s Main Contact, an account’s Deals…), so the link shows on both. It’s logged on the ${one}.`,
    body: [field('Find a record', q), results],
    submitLabel: 'Link',
    onSubmit: async () => {
      if (!picked) throw new Error('Choose a record.');
      const res = await x.api('/api/sales', { method: 'POST', body: { op: 'link', id: r.clickup_id, to: picked.id } });
      x.toast(`Linked through ${res.field}.`);
      x.renderApp();
    }
  });
}

function unlinkDialog(x, r, other) {
  x.modal({
    title: `Unlink ${other.name}?`,
    sub: `Takes ${other.name} off ${r.name}’s field in the CRM, and logs it. Neither record is deleted.`,
    body: [], submitLabel: 'Unlink', submitClass: 'btn-danger',
    onSubmit: async () => {
      await x.api('/api/sales', { method: 'POST', body: { op: 'unlink', id: r.clickup_id, to: other.id } });
      x.toast('Unlinked.');
      x.renderApp();
    }
  });
}

/**
 * The New record dialog (lib/sales-new.js): a name, a status, and the list's own
 * fields, the table's columns first and the rest under More fields. A CRM task
 * made from a record (link) is linked to it as the CRM links them.
 */
async function newRecord(x, key, { link = null, onDone = null } = {}) {
  const { h, field, modal } = x;
  let f;
  try { f = await x.api(`/api/sales?view=new&key=${encodeURIComponent(key)}`); } catch (e) { x.fail(e); return; }
  if (!f.can_create) { x.toast(f.why || 'A record can’t be made right now.', 'err'); return; }
  const name = h('input', { type: 'text', maxlength: 300, required: true, value: link ? `Follow up: ${link.name}` : '' });
  const status = f.statuses.length > 1 ? h('select', {}, f.statuses.map((st) => h('option', { value: st }, st))) : null;
  const due = f.with_due ? h('input', { type: 'date' }) : null;
  const pri = f.with_priority ? h('select', {}, [h('option', { value: '' }, 'None'), ...['urgent', 'high', 'normal', 'low'].map((p) => h('option', { value: p }, p[0].toUpperCase() + p.slice(1)))]) : null;
  const desc = h('textarea', { rows: 3, maxlength: 10000 });
  const inputs = new Map();
  const control = (fd) => fieldControl(x, fd, inputs);
  modal({
    title: link ? `New CRM task for ${link.name}` : `New ${f.one}`,
    sub: link ? 'It’s linked to this record.' : null,
    body: [
      field('Name', name),
      status ? field('Status', status) : null,
      due ? field('Due', due, null, '(optional)') : null,
      pri ? field('Priority', pri, null, '(optional)') : null,
      ...f.fields.map(control),
      f.more.length ? h('details', { class: 'sl-new-more' }, [h('summary', {}, `More fields (${f.more.length})`), ...f.more.map(control)]) : null,
      field('Details', desc, null, '(optional)')
    ],
    submitLabel: link ? 'Add task' : `Add ${f.one}`,
    onSubmit: async () => {
      const fields = {};
      for (const [id, entry] of inputs) {
        const v = controlValue(entry);
        if (Array.isArray(v) ? v.length : v) fields[id] = v;
      }
      const body = { op: 'create', key, name: name.value, fields, description: desc.value };
      if (status) body.status = status.value;
      if (due && due.value) body.due = due.value;
      if (pri && pri.value) body.priority = pri.value;
      if (link) body.link = link.clickup_id;
      const made = await x.api('/api/sales', { method: 'POST', body });
      x.toast(link ? 'CRM task added and linked.' : `${f.one[0].toUpperCase()}${f.one.slice(1)} added.`);
      if (onDone) onDone(made);
    }
  });
}

/** A Work item about this record, in a project the person picks, linked back to it. */
async function newWork(x, r, one) {
  const { h, field, modal } = x;
  let spaces;
  try { spaces = (await x.api('/api/work?view=spaces')).spaces || []; } catch (e) { x.fail(e); return; }
  const projects = spaces.flatMap((s) => (s.projects || []).map((p) => ({ id: p.id, label: `${s.name} › ${p.name}` })));
  if (!projects.length) { x.toast('There’s no Work project to add it to yet.', 'err'); return; }
  const project = h('select', {}, projects.map((p) => h('option', { value: p.id }, p.label)));
  const title = h('input', { type: 'text', maxlength: 300, value: `Follow up: ${r.name}` });
  const due = h('input', { type: 'date' });
  modal({
    title: 'New work item',
    sub: `It links back to this ${one}, and shows here and on the item.`,
    body: [field('Project', project), field('Title', title), field('Due', due, null, '(optional)')],
    submitLabel: 'Add',
    onSubmit: async () => {
      const body = { op: 'create', project: project.value, title: title.value, assignees: x.me().personId ? [x.me().personId] : [] };
      if (due.value) body.due = due.value;
      const made = await x.api('/api/work', { method: 'POST', body });
      await x.api('/api/work', { method: 'POST', body: { op: 'link', id: made.item.id, record: r.id, relation: 'about' } });
      x.toast('Added to Work and linked.');
      x.renderApp();
    }
  });
}
