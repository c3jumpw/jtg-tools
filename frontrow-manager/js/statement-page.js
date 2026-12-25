/* Frontrow — a project statement, drawn (lib/statement-view.js gives the data).
 * Shared by the client portal's Statement page and MKC Core's Statement tab
 * (its Client View); copied, and a test keeps the copies identical.
 *
 * It reads like a receipt that grows: what was agreed, what's been billed and
 * paid, then every finished item, newest first or by section. Neutral on
 * purpose: dates, items and amounts, with no nudging words.
 *
 * Self-contained: its own element helper, no imports, styles in css/statement.css. */

function el(tag, attrs, kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else e.setAttribute(k, v);
  }
  for (const kid of [].concat(kids == null ? [] : kids)) {
    if (kid == null || kid === false) continue;
    e.append(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  return e;
}

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
/** Cents as dollars: 125000 → "$1,250.00", with a true minus sign for credits. */
export const money = (cents) => USD.format(Math.abs(Number(cents) || 0) / 100).replace(/^/, (Number(cents) || 0) < 0 ? '−' : '');
const asDay = (d) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? `${d}T12:00:00Z` : d);
/** A calendar day as people read it. Days are plain dates; moments are shown on New York's calendar. */
export function day(d, opts = { month: 'short', day: 'numeric', year: 'numeric' }) {
  const t = asDay(d);
  return Number.isNaN(t.getTime()) ? '' : t.toLocaleDateString('en-US', { ...opts, timeZone: 'America/New_York' });
}
const monthName = (m) => day(`${String(m).slice(0, 7)}-15`, { month: 'long', year: 'numeric' });
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
const LINK = /^https:\/\//;

const chip = (state, label) => el('span', { class: `sm-chip sm-${state}` }, label);

/** The line under an amount: when it was agreed, billed or paid, and the invoice it's on. */
function trail(x, state) {
  const bits = [];
  if (state === 'paid' && x.paidOn) bits.push(`Paid ${day(x.paidOn)}`);
  else if (state === 'billed' && x.billedOn) bits.push(`Billed ${day(x.billedOn)}`);
  else if (state === 'agreed' && x.agreedOn) bits.push(`Agreed ${day(x.agreedOn)}`);
  const inv = x.invoice;
  const link = inv ? (inv.url && LINK.test(inv.url) ? el('a', { href: inv.url, target: '_blank', rel: 'noopener noreferrer' }, inv.ref ? `Invoice ${inv.ref}` : 'Open the invoice') : inv.ref ? `Invoice ${inv.ref}` : null) : null;
  if (!bits.length && !link) return null;
  return el('span', { class: 'sm-trail' }, [bits.join(' · '), bits.length && link ? ' · ' : null, link]);
}

/* ---------- the summary ---------- */

function summary(d) {
  const { totals: t, project: p } = d;
  const row = (label, value, cls, note) => el('div', { class: `sm-row${cls ? ` ${cls}` : ''}` }, [el('dt', {}, [label, note ? el('span', { class: 'sm-row-note' }, note) : null]), el('dd', {}, value)]);
  const rows = [];
  const hasMoney = t.agreed !== 0 || t.billed !== 0 || t.paid !== 0;
  // On a courtesy project the value is the point; anywhere else it's a line under the balance.
  if (t.worth && p.type === 'courtesy') {
    const some = t.priced < t.courtesy ? `Set on ${t.priced} of ${t.courtesy} courtesy items` : null;
    rows.push(row('Value of the work', money(t.worth), '', some), row('Courtesy credit', money(t.credit)));
  }
  if (hasMoney) {
    rows.push(row('Agreed so far', money(t.agreed)));
    rows.push(row('Billed', money(t.billed)), row('Paid', money(t.paid)));
  }
  const due = t.due < 0 ? row('Credit on your account', money(-t.due), 'sm-due') : row('Balance due', money(t.due), 'sm-due', hasMoney && t.toBill > 0 ? `${money(t.toBill)} is agreed and not billed yet` : null);
  const bar = hasMoney && t.agreed > 0 && t.paid >= 0 && t.due >= 0 && t.toBill >= 0 ? el('div', { class: 'sm-bar', role: 'img', 'aria-label': `Of ${money(t.agreed)} agreed: ${money(t.paid)} paid, ${money(t.due)} billed and due, ${money(t.toBill)} not billed yet` }, [
    ['paid', t.paid], ['billed', t.due], ['agreed', t.toBill]
  ].map(([s, v]) => (v > 0 ? el('i', { class: `sm-bar-${s}`, style: `flex-grow:${v}` }) : null))) : null;
  return el('section', { class: 'sm-card sm-summary', 'aria-label': 'Summary' }, [
    el('div', { class: 'sm-count' }, [el('b', {}, t.items.toLocaleString('en-US')), el('span', {}, t.items === 1 ? 'item finished' : 'items finished')]),
    el('div', { class: 'sm-ledger' }, [bar, el('dl', {}, [...rows, due]), t.worth && p.type !== 'courtesy' ? el('p', { class: 'sm-trail sm-gift' }, `Courtesy work worth ${money(t.worth)} is also on this statement, at no charge.`) : null])
  ]);
}

/* ---------- what was agreed ---------- */

function agreed(d) {
  if (!d.charges.length) return null;
  const monthly = d.project.type === 'monthly';
  return el('section', { class: 'sm-card' }, [
    el('h2', {}, monthly ? 'Months' : 'What was agreed'),
    el('ul', { class: 'sm-lines' }, d.charges.map((c) => el('li', {}, [
      el('div', { class: 'sm-what' }, [
        el('strong', {}, c.label),
        c.note ? el('p', {}, c.note) : null,
        c.dueOn && c.state !== 'paid' ? el('span', { class: 'sm-trail' }, `Due ${day(c.dueOn)}`) : null
      ]),
      el('div', { class: 'sm-money' }, [el('b', {}, money(c.amount)), chip(c.kind === 'credit' ? 'credit' : c.state, c.stateLabel), trail(c, c.state)])
    ])))
  ]);
}

/* ---------- the work ---------- */

function itemRow(i, { isNew = false, showDay = true, showSection = false } = {}) {
  const side = [
    i.amount != null ? el('b', {}, money(i.amount)) : null,
    chip(i.billing, i.billing === 'courtesy' && i.amount != null ? 'Courtesy credit' : i.billingLabel),
    trail(i, i.billing)
  ];
  return el('li', {}, [
    el('div', { class: 'sm-what' }, [
      el('strong', {}, [i.title, isNew ? el('span', { class: 'sm-new' }, 'New') : null]),
      i.detail ? el('p', {}, i.detail) : null,
      showDay || (showSection && i.section) ? el('span', { class: 'sm-trail' }, [showDay ? day(i.doneOn) : null, showSection && i.section ? i.section : null].filter(Boolean).join(' · ')) : null
    ]),
    el('div', { class: 'sm-money' }, side)
  ]);
}

const FIRST = 12;

function work(d, { since }) {
  const items = d.items;
  if (!items.length) {
    return el('section', { class: 'sm-card' }, [el('h2', {}, 'Finished work'), el('p', { class: 'sm-none' }, 'Finished items will be listed here as the project moves along.')]);
  }
  const seen = since ? Date.parse(since) : NaN;
  const fresh = (i) => Date.parse(i.publishedAt || '') > seen;
  const sections = [...new Set(items.map((i) => i.section))];
  const byMonth = d.project.type === 'monthly';
  let view = 'latest';
  let all = items.length <= FIRST + 3;
  const body = el('div', {});
  const group = (title, side, rows) => el('div', { class: 'sm-group' }, [el('h3', {}, [el('span', {}, title), side ? el('span', { class: 'sm-group-side' }, side) : null]), el('ul', { class: 'sm-lines' }, rows)]);
  function draw() {
    body.replaceChildren();
    if (view === 'section') {
      // The sections in the order the work happened: the one that started first comes first.
      const start = (s) => items.filter((i) => i.section === s).reduce((m, i) => (i.doneOn < m ? i.doneOn : m), '9999');
      for (const s of [...sections].sort((a, b) => start(a).localeCompare(start(b)) || a.localeCompare(b))) {
        const mine = items.filter((i) => i.section === s);
        const sum = mine.reduce((n, i) => n + (i.amount || 0), 0);
        body.append(group(s || 'Other work', `${plural(mine.length, 'item')}${sum ? ` · ${money(sum)}` : ''}`, [...mine].reverse().map((i) => itemRow(i, { isNew: fresh(i) }))));
      }
      return;
    }
    const shown = all ? items : items.slice(0, FIRST);
    const key = (i) => (byMonth ? i.doneOn.slice(0, 7) : i.doneOn);
    const groups = [];
    for (const i of shown) { if (!groups.length || groups.at(-1).key !== key(i)) groups.push({ key: key(i), rows: [] }); groups.at(-1).rows.push(i); }
    for (const g of groups) {
      const fee = byMonth ? d.charges.find((c) => c.month && c.month.slice(0, 7) === g.key) : null;
      body.append(group(byMonth ? monthName(g.key) : day(g.key, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }), fee ? `${money(fee.amount)} · ${fee.stateLabel}` : null,
        g.rows.map((i) => itemRow(i, { isNew: fresh(i), showDay: byMonth, showSection: true }))));
    }
    if (!all) body.append(el('button', { class: 'sm-more', type: 'button', onclick: () => { all = true; draw(); } }, `Show all ${items.length} items`));
  }
  const seg = sections.length > 1 ? el('div', { class: 'sm-seg', role: 'group', 'aria-label': 'Order the items' }, [['latest', byMonth ? 'By month' : 'Latest first'], ['section', 'By section']].map(([id, label]) => el('button', {
    type: 'button', 'aria-pressed': String(id === view),
    onclick: (e) => { view = id; e.currentTarget.parentNode.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); draw(); }
  }, label))) : null;
  draw();
  const box = el('section', { class: 'sm-card' }, [el('div', { class: 'sm-work-head' }, [el('h2', {}, 'Finished work'), seg]), body]);
  // On paper every item shows, whatever was folded on screen.
  box.showAll = () => { all = true; draw(); };
  return box;
}

/** The whole statement. data: { project, totals, items, charges, updatedAt } from clientStatement().
 *  since: the last time this person opened it (an ISO moment), to mark what's new. */
export function renderStatement(data, { since = null, print = true } = {}) {
  const p = data.project;
  const list = work(data, { since });
  const meta = [p.startedOn ? `Started ${day(p.startedOn)}` : null, p.closedOn ? `Closed ${day(p.closedOn)}` : null, data.updatedAt ? `Last updated ${day(data.updatedAt)}` : null].filter(Boolean).join(' · ');
  return el('article', { class: 'sm' }, [
    el('header', { class: 'sm-head' }, [
      el('div', { class: 'sm-chips' }, [el('span', { class: 'sm-chip' }, p.typeLabel), p.open ? el('span', { class: 'sm-chip sm-open' }, 'Open') : el('span', { class: 'sm-chip' }, 'Closed')]),
      el('h2', { class: 'sm-title' }, p.name),
      p.intro ? el('p', { class: 'sm-intro' }, p.intro) : null,
      meta ? el('p', { class: 'sm-meta' }, meta) : null
    ]),
    summary(data),
    agreed(data),
    list,
    el('footer', { class: 'sm-foot' }, [
      el('p', {}, p.typeNote),
      data.totals.unpriced ? el('p', {}, 'Items marked No price set aren’t part of any balance. A price only counts once you’ve agreed to it.') : null,
      el('p', {}, 'This is a running record of the project, not an invoice. Invoices are sent separately.'),
      print ? el('button', { class: 'sm-print', type: 'button', onclick: () => { if (list.showAll) list.showAll(); window.print(); } }, 'Print or save as PDF') : null
    ])
  ]);
}

/** The list of an account's statements, when there is more than one. href(id) gives each one's address. */
export function renderStatementList(statements, href) {
  return el('ul', { class: 'sm sm-list' }, statements.map((s) => el('li', {}, el('a', { class: 'sm-card', href: href(s.id) }, [
    el('div', { class: 'sm-chips' }, [el('span', { class: 'sm-chip' }, s.typeLabel), s.open ? el('span', { class: 'sm-chip sm-open' }, 'Open') : el('span', { class: 'sm-chip' }, 'Closed')]),
    el('strong', { class: 'sm-list-name' }, s.name),
    el('span', { class: 'sm-trail' }, [plural(s.totals.items, 'item'), s.totals.agreed ? `balance due ${money(Math.max(0, s.totals.due))}` : null, s.updatedAt ? `updated ${day(s.updatedAt)}` : null].filter(Boolean).join(' · '))
  ]))));
}
