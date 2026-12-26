/* MKC Core — an account's Statement tab (lib/statements.js, api/statements.js).
 *
 * One project at a time: its deal, what the client owes and has paid, then
 *   Finished Work  items as they're done: drafts, then published, one by one or together
 *   Agreed Money   the price, deposit, milestones, months, extras and credits
 *   Client View    the statement as the client sees it (js/statement-page.js)
 * The account's team adds items; managers and super admins publish, handle
 * money, share the project and turn statements on for the account.
 *
 *   #/clients/<account>/statement              the newest open project
 *   #/clients/<account>/statement/<project>    that one
 *   #/clients/<account>/statement/deal-<id>    a new project from a deal (its page in Sales links here)
 *
 * x is MKC Core's helper kit (js/app.js WORK_KIT). */

import { renderStatement, money, day } from './statement-page.js';
import { moreMenu } from './ui.js';
import { withIcon, TAB_ICONS } from './icons.js';

const todayNY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dollars = (cents) => (cents == null ? '' : (Math.abs(cents) / 100).toFixed(2).replace(/\.00$/, ''));
const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const MONEY = ['agreed', 'billed', 'paid'];
const STATE_BADGE = { paid: 'published', billed: 'draft', agreed: 'uny', included: 'archived', courtesy: 'archived', unpriced: 'off' };

export async function tabStatement(body, seq, c, x, go = {}) {
  const { h, fill, api, toast, fail, stale, showError, field, badge, modal } = x;
  let d;
  try { d = await api(`/api/statements?companyId=${encodeURIComponent(c.id)}`); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const may = d.may;
  if (!d.ready) {
    fill(body, h('section', { class: 'card' }, [h('h2', {}, 'Project statements'), h('p', { class: 'sub' }, 'This switches on once its database change (sql/047) is applied. Nothing is shown to clients until then.')]));
    return;
  }
  const at = location.hash.split('/')[4] || '';
  const from = !go.project && /^deal-[0-9a-f-]{36}$/.test(at) ? at.slice(5) : null;
  const want = go.project || at;
  const p = d.projects.find((y) => y.id === want) || d.projects.find((y) => !y.closedOn) || d.projects[0] || null;
  const reload = (over = {}) => tabStatement(body, seq, c, x, { project: p && p.id, view: go.view, show: go.show, ...over });
  const post = (payload) => api('/api/statements', { method: 'POST', body: { companyId: c.id, ...(p ? { projectId: p.id } : {}), ...payload } });
  const act = async (payload, msg, over) => { try { const r = await post(payload); if (msg) toast(typeof msg === 'function' ? msg(r) : msg); reload(over); } catch (e) { fail(e); } };

  /* ---------- the head: the switch, and the projects ---------- */

  const flip = h('input', { type: 'checkbox', checked: d.company.on || null, disabled: !may.money || null, onchange: async (e) => {
    const on = e.target.checked;
    try { await post({ op: 'switch', projectId: undefined, on }); toast(on ? `Statements are on for ${c.name}. Each project shows once you share it.` : `Statements are off. ${c.name} can’t open any of them now.`); reload(); }
    catch (err) { e.target.checked = !on; fail(err); }
  } });
    const head = h('section', { class: 'card', 'data-tour': 'client-statement' }, [
    h('div', { class: 'pf-head-row' }, [
      h('div', {}, [
        h('h2', {}, 'Project statements'),
        h('p', { class: 'sub stm-lede' }, `A running record of each project for ${c.name}: the work finished, and what was agreed, billed and paid. It isn’t an invoice, and nobody is emailed from here: send its link with your update.`)
      ]),
      may.money ? h('div', { class: 'btn-row' }, [h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => projectDialog(null) }, 'New Project')]) : null
    ]),
    h('label', { class: 'check-row' }, [flip, ` ${c.name} can see shared statements in their portal`]),
    h('p', { class: 'muted' }, !d.company.on ? 'Off: only the team sees this page.' : d.clients ? `${many(d.clients, 'contact')} at ${c.name} can open them once they’ve set up their portal sign-in (People tab).` : `Nobody at ${c.name} is a contact yet, so nobody can open them. Add people on the People tab.`),
    d.projects.length > 1 ? h('div', { class: 'stm-projects', role: 'group', 'aria-label': 'Projects' }, d.projects.map((y) => h('button', { type: 'button', class: 'stm-project', 'aria-pressed': String(p && y.id === p.id), onclick: () => reload({ project: y.id, view: 'work', show: undefined }) }, [h('strong', {}, y.name), h('span', {}, `${y.typeLabel}${y.closedOn ? ' · closed' : ''}`)]))) : null
  ]);
  const main = h('div', {});
  fill(body, head, main);
  if (from && may.money) {
    // Opened from a deal: once, then the address goes back to the tab's own.
    history.replaceState(null, '', `#/clients/${c.id}/statement`);
    projectDialog(null, from);
  }
  if (!p) {
    fill(main, h('div', { class: 'empty' }, [
      h('strong', {}, 'No projects yet'),
      h('div', {}, may.money ? 'Start one from its deal, or on its own. Finished work goes on it as you go, and nothing shows to the client until you share it.' : 'A manager sets up the first one.')
    ]));
    return;
  }

  /* ---------- one project ---------- */

  const views = [
    { id: 'work', label: `Finished Work (${p.counts.published + p.counts.draft + p.counts.in_review})` },
    p.type === 'courtesy' ? null : { id: 'money', label: 'Agreed Money' },
    { id: 'client', label: 'Client View' }
  ].filter(Boolean);
  const view = views.some((v) => v.id === go.view) ? go.view : 'work';
  const t = p.totals;
  const tile = (label, value) => h('div', { class: 'stm-tile' }, [h('span', {}, label), h('b', {}, value)]);
  const live = p.published && d.company.on;
  const deal = p.deal
    ? h('p', { class: 'stm-deal' }, ['Deal: ', h('a', { href: `#/pipeline/${encodeURIComponent(p.deal.recordId)}` }, p.deal.name), h('span', { class: 'muted' }, ` · ${p.deal.stage}${p.deal.amount ? ` · ${money(p.deal.amount)}` : ''}`)])
    : may.deals && may.money ? h('p', { class: 'stm-deal muted' }, [p.hasDeal ? 'Its deal is no longer in the Pipeline. ' : 'No deal linked. ', h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => projectDialog(p) }, 'Link a Deal')]) : null;
  fill(main,
    h('section', { class: 'card stm-card' }, [
      h('div', { class: 'pf-head-row' }, [
        h('div', {}, [
          h('h2', { class: 'stm-name' }, [p.name, ' ', badge(p.typeLabel, 'archived'), ' ', p.closedOn ? badge('Closed', 'archived') : null, ' ', live ? badge('Shared', 'published') : p.published ? badge('Shared, but statements are off', 'off') : badge('Not shared', 'draft')].filter(Boolean)),
          deal,
          h('p', { class: 'muted' }, p.opened ? `Last opened ${x.fmtDate(p.opened.at)}${p.opened.by ? ` by ${p.opened.by}` : ''}.` : p.published ? 'The client hasn’t opened it yet.' : 'The client can’t see this project yet.')
        ]),
        h('div', { class: 'btn-row' }, [
          p.link ? x.copyButton(p.link, 'Copy Its Link') : null,
          may.money && !p.published ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: shareDialog }, 'Share With the Client') : null,
          may.money ? moreMenu(x, 'More for this project', [
            { label: 'Edit Project', onClick: () => projectDialog(p) },
            p.published ? { label: 'Stop Sharing', onClick: () => act({ op: 'project-state', to: 'unshare' }, `${c.name} can’t open it now. Nothing was deleted.`) } : null,
            p.closedOn ? { label: 'Reopen Project', onClick: () => act({ op: 'project-state', to: 'reopen' }, 'Reopened.') } : { label: 'Close Project', onClick: closeDialog },
            !p.published && !p.typeLocked ? { label: 'Delete Project', danger: true, onClick: deleteDialog } : null
          ]) : null
        ])
      ]),
      p.heads.length ? h('div', { class: 'note warn' }, p.heads.map((y) => h('p', {}, y))) : null,
      h('div', { class: 'stm-tiles' }, p.type === 'courtesy'
        ? [tile('Items published', String(t.items)), tile('Value of the work', t.worth ? money(t.worth) : 'Not set'), tile('Balance due', money(0))]
        : [tile('Agreed', money(t.agreed)), tile('Billed', money(t.billed)), tile('Paid', money(t.paid)), tile(t.due < 0 ? 'Credit' : 'Balance due', money(Math.abs(t.due)))]),
      h('nav', { class: 'tabs pf-views', 'aria-label': 'Statement sections' }, views.map((v) => h('a', { href: '#', 'aria-current': v.id === view ? 'page' : null, onclick: (e) => { e.preventDefault(); reload({ view: v.id }); } }, withIcon(TAB_ICONS.statement[v.id], v.label))))
    ]));
  const pane = h('div', { class: 'stm-pane' });
  main.append(pane);
  if (view === 'work') work(); else if (view === 'money') agreedMoney(); else clientView();

  /* ---------- finished work ---------- */

  function work() {
    const n = p.counts;
    const filters = [['review', `To Review (${n.draft + n.in_review})`, (i) => ['draft', 'in_review'].includes(i.status)], ['published', `Published (${n.published})`, (i) => i.status === 'published'], n.hidden ? ['hidden', `Hidden (${n.hidden})`, (i) => i.status === 'hidden'] : null].filter(Boolean);
    const show = filters.find((f) => f[0] === go.show) || (n.draft + n.in_review ? filters[0] : filters[1]);
    const rows = p.items.filter(show[2]);
    const picked = new Set();
    const chosen = () => rows.filter((i) => picked.has(i.id));
    const bar = h('div', { class: 'pf-bar' });
    const again = { show: show[0] };
    const move = (status, msg) => act({ op: 'item-status', ids: [...picked], status }, msg, again);
    const btn = (label, onclick, primary) => h('button', { class: `btn btn-${primary ? 'primary' : 'secondary'} btn-sm`, type: 'button', disabled: !picked.size || null, onclick }, label);
    const drawBar = () => {
      const pick = chosen(), priced = pick.length && pick.every((i) => MONEY.includes(i.billing));
      fill(bar,
        h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', checked: (rows.length && picked.size === rows.length) || null, onchange: (e) => { picked.clear(); if (e.target.checked) rows.forEach((i) => picked.add(i.id)); draw(); } }), ` ${picked.size ? `${picked.size} chosen` : 'Choose all'}`]),
        h('span', { class: 'spacer' }),
        show[0] !== 'published' && may.money ? btn(picked.size ? `Publish ${picked.size}` : 'Publish', () => move('published', (r) => `Published ${r.changed}.${live ? '' : ' The client sees them once the project is shared.'}`), true) : null,
        show[0] === 'review' && may.edit && !may.money ? btn('Send for Approval', () => move('in_review', 'Sent for approval. Managers and super admins are notified.'), true) : null,
        may.money && priced && pick.some((i) => i.billing === 'agreed') ? btn('Mark Billed', () => stepDialog('item-billing', pick, 'billed')) : null,
        may.money && priced && pick.some((i) => i.billing === 'billed') ? btn('Mark Paid', () => stepDialog('item-billing', pick, 'paid')) : null,
        show[0] === 'published' && may.money ? btn('Take Back', () => move('draft', 'Back in To Review. The client no longer sees them.')) : null,
        show[0] === 'hidden' && may.edit ? btn('Back to Review', () => move('draft', 'Back in To Review.')) : null,
        show[0] === 'review' && may.edit ? btn('Hide', () => move('hidden', 'Hidden.')) : null,
        // What the client has seen is hidden, never deleted.
        show[0] !== 'published' && may.edit && !pick.some((i) => i.publishedAt) ? btn('Delete', () => confirmDelete(pick)) : null);
    };
    const table = h('div', {});
    const draw = () => {
      drawBar();
      fill(table, rows.length ? h('ul', { class: 'stm-rows' }, rows.map((i) => h('li', {}, [
        may.edit ? h('input', { type: 'checkbox', checked: picked.has(i.id) || null, 'aria-label': `Choose ${i.title}`, onchange: (e) => { if (e.target.checked) picked.add(i.id); else picked.delete(i.id); drawBar(); } }) : null,
        h('div', { class: 'stm-what' }, [
          may.money || (may.edit && i.status !== 'published') ? h('button', { class: 'stm-open', type: 'button', onclick: () => itemDialog(i) }, i.title) : h('strong', {}, i.title),
          i.detail ? h('p', {}, i.detail) : null,
          h('span', { class: 'muted' }, [day(i.doneOn), i.section, i.draftedBy ? `drafted by ${i.draftedBy}` : null, i.status === 'in_review' ? 'waiting for approval' : null, i.status !== 'published' && i.publishedAt ? 'taken back, the client has seen it' : null].filter(Boolean).join(' · ')),
          i.teamNote && may.money ? h('p', { class: 'stm-note' }, [h('strong', {}, 'Team note: '), i.teamNote]) : null
        ]),
        h('div', { class: 'stm-side' }, [i.amount != null ? h('b', {}, money(i.amount)) : null, badge(d.billing[i.billing], STATE_BADGE[i.billing]), i.billing === 'included' && i.amount != null ? h('span', { class: 'muted' }, 'Team only') : null, i.invoiceRef ? h('span', { class: 'muted' }, `Invoice ${i.invoiceRef}`) : null])
      ]))) : h('div', { class: 'empty' }, show[0] === 'review' ? 'Nothing waiting. Add finished items as the project moves along.' : 'Nothing published yet.'));
    };
    draw();
    fill(pane, h('section', { class: 'card' }, [
      h('div', { class: 'stm-tools' }, [
        h('div', { class: 'seg', role: 'group', 'aria-label': 'Show' }, filters.map((f) => h('button', { type: 'button', 'aria-pressed': String(f[0] === show[0]), onclick: () => { go.show = f[0]; work(); } }, f[1]))),
        may.edit ? h('div', { class: 'btn-row' }, [
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => itemDialog(null) }, 'Add an Item'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: pasteDialog }, 'Paste a List'),
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: portfolioDialog }, 'From the Portfolio')
        ]) : null
      ]),
      may.edit && rows.length ? bar : null,
      table
    ]));
  }

  function itemDialog(item) {
    const showing = item && item.status === 'published';
    const seen = item && (showing || Boolean(item.publishedAt)); // also once it's taken back
    const title = h('input', { type: 'text', maxlength: 160, value: item ? item.title : '' });
    const detail = h('textarea', { rows: 2, maxlength: 600 }, item ? item.detail : '');
    const names = [...new Set(p.items.map((i) => i.section).filter(Boolean))];
    const listId = `stm-sections-${p.id}`;
    const section = h('input', { type: 'text', maxlength: 80, list: listId, value: item ? item.section : '', placeholder: 'e.g. Website, Booking, Training' });
    const done = h('input', { type: 'date', value: item ? item.doneOn : todayNY() });
    const box = h('div', { class: 'stack' });
    let billing = null, amount, agreedOn, billedOn, paidOn, ref, url;
    if (may.money) {
      // Work the client has seen as a courtesy or included is never charged for afterwards.
      const all = p.type === 'courtesy' ? ['courtesy'] : p.type === 'as_you_go' ? ['unpriced', 'courtesy', ...MONEY] : ['included', 'courtesy', 'unpriced', ...MONEY];
      const open = item && item.publishedAt && ['courtesy', 'included'].includes(item.billing) ? all.filter((b) => !MONEY.includes(b)) : seen && MONEY.includes(item.billing) ? MONEY : all;
      billing = h('select', {}, open.map((b) => h('option', { value: b }, d.billing[b])));
      billing.value = item ? item.billing : all[0];
      amount = h('input', { type: 'text', inputmode: 'decimal', value: item ? dollars(item.amount) : '', placeholder: '0.00', disabled: (seen && MONEY.includes(item.billing)) || null });
      agreedOn = h('input', { type: 'date', value: (item && item.agreedOn) || '' });
      billedOn = h('input', { type: 'date', value: (item && item.billedOn) || '' });
      paidOn = h('input', { type: 'date', value: (item && item.paidOn) || '' });
      ref = h('input', { type: 'text', maxlength: 80, value: item ? item.invoiceRef : '' });
      url = h('input', { type: 'url', value: item ? item.invoiceUrl : '', placeholder: 'https://…' });
      const draw = () => {
        const b = billing.value, paid = MONEY.includes(b);
        const words = { courtesy: ['What it’s worth', 'Optional. Shown with a matching courtesy credit, so nothing is owed.'], included: ['Your own estimate', 'Optional. For the team: the client only sees Included.'] }[b] || ['Agreed price', seen && MONEY.includes(item.billing) ? 'The client has seen this price, so it stays. Correct it under Agreed Money: a credit if it was too high, an extra if it was too low.' : 'In dollars. Only a price the client said yes to.'];
        fill(box, ...[
          b === 'unpriced' ? h('p', { class: 'muted' }, 'It’s listed for the client as No price set, and never counts as owed.') : null,
          b === 'unpriced' ? null : h('div', { class: 'row' }, [field(words[0], amount, words[1]), paid ? field('Agreed on', agreedOn, 'The day the client said yes.') : null].filter(Boolean)),
          ['billed', 'paid'].includes(b) ? h('div', { class: 'row' }, [field('Billed on', billedOn), b === 'paid' ? field('Paid on', paidOn) : null].filter(Boolean)) : null,
          ['billed', 'paid'].includes(b) ? h('div', { class: 'row' }, [field('Invoice number', ref, null, '(optional)'), field('Invoice link', url, null, '(optional)')]) : null
        ].filter(Boolean));
      };
      billing.addEventListener('change', draw);
      draw();
    }
    modal({
      title: item ? 'Edit item' : 'Add a finished item',
      sub: item ? (showing ? 'The client can see this item, so changes show right away.' : seen ? 'Taken back. The client has seen it, so a price it showed stays.' : 'A draft. The client can’t see it yet.') : 'It starts as a draft.',
      body: [
        item && item.teamNote && may.money ? h('p', { class: 'note' }, [h('strong', {}, `Team note${item.draftedBy ? ` from ${item.draftedBy}` : ''}: `), item.teamNote]) : null,
        field('Item', title, 'What you’d call it on a receipt.'), field('What it covers', detail, null, '(optional)'),
        h('div', { class: 'row' }, [field('Section', section, null, '(optional)'), field('Finished on', done)]), h('datalist', { id: listId }, names.map((s) => h('option', { value: s }))),
        billing ? field('Money', billing) : null, box
      ],
      submitLabel: item ? 'Save' : 'Add Item',
      onSubmit: async () => {
        const b = { op: 'item', id: item ? item.id : undefined, title: title.value, detail: detail.value, section: section.value, doneOn: done.value };
        if (billing) {
          b.billing = billing.value;
          if (b.billing !== 'unpriced') b.amount = amount.value;
          if (MONEY.includes(b.billing)) b.agreedOn = agreedOn.value;
          if (['billed', 'paid'].includes(b.billing)) Object.assign(b, { invoiceRef: ref.value, invoiceUrl: url.value }, billedOn.value ? { billedOn: billedOn.value } : {}, b.billing === 'paid' && paidOn.value ? { paidOn: paidOn.value } : {});
        }
        await post(b);
        toast(item ? 'Saved.' : 'Added to To Review.');
        reload(item ? {} : { show: 'review' });
      }
    });
  }

  function pasteDialog() {
    const courtesy = p.type === 'courtesy' && may.money;
    const text = h('textarea', { rows: 9, placeholder: `Dec 9 2026 | Website | Home page | Design and copy${courtesy ? ' | 450' : ''}\nDec 11 2026 | Website | Contact form | Sends to your inbox` });
    modal({
      title: 'Paste a list',
      sub: `One item per line: date | section | item | what it covers${courtesy ? ' | what it’s worth' : ''}. Rows copied from a spreadsheet work too. A line with only a name counts as finished today.`,
      body: [field('Items', text, 'They come in as drafts, up to 300 at a time.')],
      submitLabel: 'Add Them',
      onSubmit: async () => { const r = await post({ op: 'paste', text: text.value }); toast(`Added ${many(r.added, 'draft')}.`); reload({ show: 'review' }); }
    });
  }

  async function portfolioDialog() {
    let r;
    try { r = await api(`/api/statements?companyId=${encodeURIComponent(c.id)}&pieces=${p.id}`); } catch (e) { fail(e); return; }
    if (!r.pieces.length) { toast('Every portfolio piece is already on a statement, or there are none yet.'); return; }
    const boxes = r.pieces.map((i) => h('input', { type: 'checkbox', value: i.id }));
    const section = h('input', { type: 'text', maxlength: 80 });
    modal({
      title: 'From the portfolio', sub: 'Finished pieces that aren’t on a statement yet. Each one comes in as a draft.',
      body: [h('div', { class: 'stm-pick' }, r.pieces.map((i, n) => h('label', { class: 'check-row' }, [boxes[n], h('span', {}, [` ${i.title} `, h('span', { class: 'muted' }, day(i.doneOn))])]))), field('Section', section, null, '(optional)')],
      submitLabel: 'Add Them',
      onSubmit: async () => { const a = await post({ op: 'pieces', ids: boxes.filter((b) => b.checked).map((b) => b.value), section: section.value }); toast(`Added ${many(a.added, 'draft')}.`); reload({ show: 'review' }); }
    });
  }

  function confirmDelete(rows) {
    modal({ title: `Delete ${many(rows.length, 'draft')}?`, sub: 'The client never saw them. This can’t be undone.', body: [], submitLabel: 'Delete', submitClass: 'btn-danger', onSubmit: async () => { await post({ op: 'item-delete', ids: rows.map((i) => i.id) }); toast('Deleted.'); reload(); } });
  }

  /** Billed or paid: the day, and the invoice it's on. The invoice itself lives in the tool that sent it. */
  function stepDialog(op, rows, to) {
    const on = h('input', { type: 'date', value: todayNY() });
    const ref = h('input', { type: 'text', maxlength: 80, value: rows.length === 1 ? rows[0].invoiceRef : '' });
    const url = h('input', { type: 'url', value: rows.length === 1 ? rows[0].invoiceUrl : '', placeholder: 'https://…' });
    const sum = rows.reduce((n, i) => n + i.amount, 0);
    modal({
      title: `Mark ${rows.length === 1 ? rows[0].title || rows[0].label : many(rows.length, 'item')} ${to}`,
      sub: `${money(sum)}. This only records it: ${to === 'billed' ? 'send the invoice from your invoicing tool' : 'it doesn’t take a payment'}.`,
      body: [field(to === 'billed' ? 'Billed on' : 'Paid on', on), h('div', { class: 'row' }, [field('Invoice number', ref, null, '(optional)'), field('Invoice link', url, 'Where the client can open it.', '(optional)')])],
      submitLabel: to === 'billed' ? 'Mark Billed' : 'Mark Paid',
      onSubmit: async () => {
        const invoice = { ...(ref.value.trim() ? { invoiceRef: ref.value } : {}), ...(url.value.trim() ? { invoiceUrl: url.value } : {}) };
        await post({ op, ids: rows.map((i) => i.id), ...(op === 'item-billing' ? { billing: to } : { to }), on: on.value, ...invoice });
        toast(to === 'billed' ? 'Marked billed.' : 'Marked paid.');
        reload();
      }
    });
  }

  /* ---------- agreed money ---------- */

  function agreedMoney() {
    const words = { lump_sum: 'The agreed total, as one price or split into a deposit and payments. Extra work and credits get their own lines.', as_you_go: 'Items carry their own prices. Use this for a deposit, an extra or a credit.', monthly: 'One line for each month’s fee. Extras and credits get their own lines.' }[p.type];
    const state = (l, to, msg) => act({ op: 'charge-state', ids: [l.id], to }, msg);
    fill(pane, h('section', { class: 'card' }, [
      h('div', { class: 'stm-tools' }, [
        h('p', { class: 'sub stm-lede' }, `${words} A line the client has seen keeps its amount: add another line to change what’s owed.`),
        may.money ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => chargeDialog(null) }, p.type === 'monthly' ? 'Add a Month or Line' : 'Add a Line') : null
      ]),
      p.charges.length ? h('ul', { class: 'stm-rows' }, p.charges.map((l) => h('li', {}, [
        h('div', { class: 'stm-what' }, [
          may.money ? h('button', { class: 'stm-open', type: 'button', onclick: () => chargeDialog(l) }, l.label) : h('strong', {}, l.label),
          l.note ? h('p', {}, l.note) : null,
          h('span', { class: 'muted' }, [d.kinds[l.kind], l.agreedOn ? `agreed ${day(l.agreedOn)}` : 'needs the day it was agreed', l.dueOn ? `due ${day(l.dueOn)}` : null, l.invoiceRef ? `invoice ${l.invoiceRef}` : null].filter(Boolean).join(' · '))
        ]),
        h('div', { class: 'stm-side' }, [h('b', {}, money(l.amount)), l.status === 'draft' ? badge(l.publishedAt ? 'Taken back' : 'Draft', 'draft') : badge(l.stateLabel, l.kind === 'credit' ? 'archived' : STATE_BADGE[l.state])]),
        may.money ? h('div', { class: 'stm-acts' }, [
          l.status === 'draft' ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => state(l, 'publish', live ? 'Published. The client can see it.' : 'Published. The client sees it once the project is shared.') }, 'Publish') : null,
          l.status === 'published' && l.state === 'agreed' ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => stepDialog('charge-state', [l], 'billed') }, l.kind === 'credit' ? 'Apply Credit' : 'Mark Billed') : null,
          l.status === 'published' && l.state === 'billed' ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => stepDialog('charge-state', [l], 'paid') }, l.kind === 'credit' ? 'Mark Refunded' : 'Mark Paid') : null,
          moreMenu(x, `More for ${l.label}`, [
            { label: 'Edit', onClick: () => chargeDialog(l) },
            l.status === 'published' && l.state === 'agreed' ? { label: 'Take Back to Drafts', onClick: () => state(l, 'draft', 'The client no longer sees it.') } : null,
            l.state === 'paid' ? { label: 'Not Paid After All', onClick: () => state(l, 'billed', 'Back to billed.') } : null,
            l.state === 'billed' ? { label: 'Not Billed After All', onClick: () => state(l, 'agreed', 'Back to agreed.') } : null,
            l.status === 'draft' && !l.publishedAt ? { label: 'Delete', danger: true, onClick: () => state(l, 'delete', 'Deleted.') } : null
          ])
        ]) : null
      ]))) : h('div', { class: 'empty' }, p.type === 'as_you_go' ? 'No extra lines. Prices are on the items.' : 'Nothing agreed yet.')
    ]));
  }

  function chargeDialog(l) {
    const seen = l && (l.status === 'published' || Boolean(l.publishedAt)); // also once it's taken back
    const kinds = Object.keys(d.kinds).filter((k) => k !== 'monthly' || p.type === 'monthly');
    const kind = h('select', { disabled: seen || null }, kinds.map((k) => h('option', { value: k }, d.kinds[k])));
    kind.value = l ? l.kind : p.type === 'monthly' ? 'monthly' : p.type === 'lump_sum' && !p.charges.length ? 'price' : 'extra';
    const next = () => { const last = p.charges.filter((y) => y.month).map((y) => y.month).sort().at(-1); const m = last ? new Date(Date.UTC(+last.slice(0, 4), +last.slice(5, 7), 1)).toISOString() : todayNY(); return m.slice(0, 7); };
    const month = h('input', { type: 'month', value: l && l.month ? l.month.slice(0, 7) : next(), disabled: seen || null });
    const label = h('input', { type: 'text', maxlength: 120, value: l ? l.label : '' });
    const amount = h('input', { type: 'text', inputmode: 'decimal', value: l ? dollars(l.amount) : '', placeholder: '0.00', disabled: seen || null });
    const agreedOn = h('input', { type: 'date', value: (l && l.agreedOn) || '' });
    const dueOn = h('input', { type: 'date', value: (l && l.dueOn) || '' });
    const note = h('input', { type: 'text', maxlength: 300, value: l ? l.note : '' });
    const monthField = field('Month', month);
    let typed = Boolean(l);
    label.addEventListener('input', () => { typed = true; });
    const draw = () => {
      monthField.hidden = kind.value !== 'monthly';
      if (!typed) label.value = kind.value === 'monthly' && month.value ? day(`${month.value}-15`, { month: 'long', year: 'numeric' }) : ['extra', 'milestone', 'credit'].includes(kind.value) ? '' : d.kinds[kind.value];
    };
    kind.addEventListener('change', draw); month.addEventListener('change', draw); draw();
    modal({
      title: l ? 'Edit line' : 'Add an agreed line',
      sub: seen ? 'The client has seen this line, so its amount stays. Correct it with another line: a credit if it was too high, an extra if it was too low.' : 'It starts as a draft. Publish it when it’s right.',
      body: [
        h('div', { class: 'row' }, [field('Kind', kind, 'A credit takes money off: a smaller scope, a refund or a goodwill amount.'), monthField]), field('Name on the statement', label),
        h('div', { class: 'row' }, [field('Amount', amount, 'In dollars.'), field('Agreed on', agreedOn, 'The day the client said yes.')]),
        h('div', { class: 'row' }, [field('Due', dueOn, null, '(optional)'), field('Note', note, 'The client sees it.', '(optional)')])
      ],
      submitLabel: l ? 'Save' : 'Add Line',
      onSubmit: async () => {
        await post({ op: 'charge', id: l ? l.id : undefined, label: label.value, note: note.value, agreedOn: agreedOn.value, dueOn: dueOn.value, ...(seen ? {} : { kind: kind.value, amount: amount.value, ...(kind.value === 'monthly' ? { month: month.value } : {}) }) });
        toast(l ? 'Saved.' : 'Added as a draft.');
        reload({ view: 'money' });
      }
    });
  }

  /* ---------- the client's view ---------- */

  async function clientView() {
    fill(pane, h('div', { class: 'loading' }, 'Loading…'));
    let v;
    try { v = await api(`/api/statements?companyId=${encodeURIComponent(c.id)}&preview=${p.id}`); } catch (e) { showError(pane, e); return; }
    fill(pane, h('section', { class: 'card pf-client' }, [
      h('p', { class: 'note' }, live ? `This is what ${c.name} sees: published items and lines only.` : `This is what ${c.name} will see once it’s shared: published items and lines only.`),
      renderStatement(v, { print: false })
    ]));
  }

  /* ---------- the project itself ---------- */

  function projectDialog(have, dealId = null) {
    const name = h('input', { type: 'text', maxlength: 120, value: have ? have.name : '' });
    const intro = h('textarea', { rows: 2, maxlength: 600 }, have ? have.intro : '');
    const started = h('input', { type: 'date', value: (have && have.startedOn) || '' });
    const deals = d.deals;
    const pickable = (mine) => deals.filter((y) => y.mine === mine).map((y) => h('option', { value: y.id }, `${y.name}${y.amount ? ` (${money(y.amount)})` : ''} · ${y.stage}`));
    const dealSel = may.deals ? h('select', {}, [h('option', { value: '' }, 'No deal'), pickable(true).length ? h('optgroup', { label: `${c.name}’s deals` }, pickable(true)) : null, pickable(false).length ? h('optgroup', { label: 'Other deals' }, pickable(false)) : null].filter(Boolean)) : null;
    if (dealSel) dealSel.value = (have && have.deal && have.deal.id) || (deals.some((y) => y.id === dealId) ? dealId : '');
    const locked = have && (have.items.length || have.charges.length);
    const radios = d.types.map((y) => h('input', { type: 'radio', name: 'stm-type', value: y.id, disabled: (locked && y.id !== have.type) || null }));
    const typeBox = h('fieldset', { class: 'stm-types' }, [h('legend', {}, 'How the money works'), ...d.types.map((y, n) => h('label', {}, [radios[n], h('span', {}, [h('strong', {}, y.team), h('span', { class: 'muted' }, y.hint)])]))]);
    const fromDeal = h('input', { type: 'checkbox', checked: true });
    const bring = h('div', {});
    let bringing = false;
    const type = () => (radios.find((r) => r.checked) || {}).value;
    const start = have ? have.type : 'lump_sum';
    radios.forEach((r) => { r.checked = r.value === start; });
    const draw = () => {
      const y = dealSel && deals.find((z) => z.id === dealSel.value);
      if (!have && y && !name.value) name.value = y.name;
      const split = y && y.deposit && y.deposit < y.amount;
      const offer = !have && y && y.amount && type() === 'lump_sum';
      fill(bring, offer ? h('label', { class: 'check-row' }, [fromDeal, ` Bring in the deal’s ${money(y.amount)}${split ? `, with its ${money(y.deposit)} deposit,` : ''} as draft lines`]) : null);
      bringing = offer;
    };
    if (dealSel) dealSel.addEventListener('change', draw);
    radios.forEach((r) => r.addEventListener('change', draw));
    draw();
    modal({
      title: have ? 'Edit project' : 'New project',
      sub: have ? null : `For ${c.name}. The client sees nothing until you share it.`,
      body: [
        dealSel ? field('Deal', dealSel, 'For the team only. The client never sees the deal or its stage.') : null,
        field('Project name', name, 'As the client knows it.'),
        typeBox, locked ? h('p', { class: 'muted' }, 'It already has lines, so this stays. For a new arrangement, close it and start another project.') : null,
        bring,
        field('Introduction', intro, 'One or two sentences at the top of the statement.', '(optional)'), field('Started on', started, null, '(optional)')
      ],
      submitLabel: have ? 'Save' : 'Start Project',
      onSubmit: async () => {
        const r = await post({ op: 'project', projectId: have ? have.id : undefined, name: name.value, intro: intro.value, startedOn: started.value, ...(locked ? {} : { type: type() }), ...(dealSel ? { dealId: dealSel.value || null } : {}), ...(have ? {} : { fromDeal: Boolean(bringing) && fromDeal.checked }) });
        toast(have ? 'Saved.' : r.lines ? 'Project started. Check its agreed lines, then publish them.' : 'Project started. Add finished items as you go.');
        reload({ project: r.project.id, ...(have ? {} : { view: r.lines ? 'money' : 'work' }) });
      }
    });
  }

  function shareDialog() {
    const drafts = p.counts.draft + p.counts.in_review;
    modal({
      title: `Share ${p.name} with ${c.name}?`,
      sub: `${many(p.counts.published, 'published item')}${p.type === 'courtesy' ? '' : `, ${money(t.agreed)} agreed and a balance of ${money(t.due)}`} will show in their portal, behind their sign-in.`,
      body: [
        h('p', {}, d.clients ? `${people} will be able to open it. Nobody is emailed: copy its link into your update.` : `${people} is a contact yet, so nobody can open it until you add someone on the People tab.`),
        drafts ? h('p', { class: 'muted' }, `${many(drafts, 'draft')} ${drafts === 1 ? 'stays' : 'stay'} with the team.`) : null,
        d.company.on ? null : h('p', { class: 'note warn' }, `Statements are off for ${c.name}, so it stays hidden until you turn them on at the top of this tab.`)
      ],
      submitLabel: 'Share It',
      onSubmit: async () => { await post({ op: 'project-state', to: 'share' }); toast(d.company.on ? 'Shared. Its link stays the same from now on.' : 'Ready. It shows once statements are on for this account.'); reload(); }
    });
  }

  function closeDialog() {
    const on = h('input', { type: 'date', value: todayNY() });
    modal({ title: `Close ${p.name}?`, sub: `It’s marked Closed for the client and stays readable at the same link. You can reopen it.`, body: [t.toBill > 0 ? h('p', { class: 'note warn' }, `${money(t.toBill)} is agreed and not billed yet.`) : null, field('Closed on', on)], submitLabel: 'Close Project', onSubmit: async () => { await post({ op: 'project-state', to: 'close', on: on.value }); toast('Closed.'); reload(); } });
  }

  function deleteDialog() {
    modal({ title: `Delete ${p.name}?`, sub: 'The client never saw it. Its drafts go too, and this can’t be undone.', body: [], submitLabel: 'Delete Project', submitClass: 'btn-danger', onSubmit: async () => { await post({ op: 'project-state', to: 'delete' }); toast('Deleted.'); tabStatement(body, seq, c, x, {}); } });
  }
}

/** On a deal's page in Sales: the project it became, or a way to start one. s is record.statements from lib/sales.js. */
export function dealStatement(x, r, s) {
  const { h, badge } = x;
  if (!s || !s.ready || (!s.projects.length && !s.can)) return null;
  const won = /won/i.test(r.status || '');
  return h('section', { class: 'card', 'aria-labelledby': 'sl-stm', 'data-tour': 'deal-statement' }, [
    h('h2', { id: 'sl-stm' }, 'Project statement'),
    s.projects.length ? h('ul', { class: 'stm-of-deal' }, s.projects.map((p) => h('li', {}, [
      h('a', { href: `#/clients/${p.companyId}/statement/${p.id}` }, p.name), p.closed ? badge('Closed', 'archived') : null,
      h('span', { class: 'muted' }, p.type === 'courtesy' ? `Courtesy · ${many(p.totals.items, 'item')}` : `${money(p.totals.agreed)} agreed · ${money(p.totals.paid)} paid · ${money(p.totals.due)} due`)
    ]))) : h('p', { class: 'muted' }, won ? 'This deal hasn’t started a project yet.' : 'Once it’s won, start its project here to track the work and what’s owed.'),
    s.can && s.companies.length
      ? h('div', { class: 'btn-row start' }, s.companies.map((c) => h('a', { class: 'btn btn-secondary btn-sm', href: `#/clients/${c.id}/statement/deal-${r.id}` }, s.companies.length > 1 ? `Start a Project for ${c.name}` : s.projects.length ? 'Start Another Project' : 'Start Its Project')))
      : s.can && !s.projects.length ? h('p', { class: 'muted' }, 'Link its account first (Related › Link a Record).') : null
  ]);
}
