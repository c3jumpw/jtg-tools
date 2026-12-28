/* MKC Core — Inbox (MK, Dec 15, 2026): the MKC CRM's Activity Inbox and Smart
 * Triage, in Core. Texts, calls and voicemails from Quo, one thread per
 * outside number, matched to a Sales record by phone. From a thread: log it on
 * the record, link it to another one, make a new lead, reply by text, or let
 * AI suggest which. Super admins also connect Quo and choose who sees each line.
 *
 * Routes: #/inbox/<filter>[/<thread>]  filter: new (needs you) | all | archived
 *         #/inbox/lines                super admins: Quo and the lines
 * Data: /api/inbox (lib/inbox.js). */

import { withIcon, TAB_ICONS } from './icons.js';

const FILTERS = [['new', 'Needs You'], ['all', 'All'], ['archived', 'Archived']];

/** +14045550123 → (404) 555-0123; anything else as it came. */
export function phone(n) {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(String(n || ''));
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : String(n || '');
}

function when(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
const fullWhen = (iso) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** The menu's count: threads waiting on you. Quiet when it can't be had. */
export async function inboxCount(x) {
  try { return (await x.api('/api/inbox?op=count')).new || 0; } catch { return 0; }
}

export async function viewInbox(main, seq, x, filter, key) {
  const { h, fill, pageHead } = x;
  const me = x.me();
  const isSuper = me.role === 'super_admin' && !me.previewing;
  document.title = 'Inbox · MKC Core';
  if (filter === 'lines') return isSuper ? viewLines(main, seq, x) : (location.hash = '#/inbox');
  if (!FILTERS.some(([f]) => f === filter)) filter = 'new';
  key = key ? decodeURIComponent(key) : null;

  const q = sessionStorage.getItem('inbox.q') || '';
  let list;
  try { list = await x.api(`/api/inbox?filter=${filter}${q ? `&q=${encodeURIComponent(q)}` : ''}`); }
  catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;

  const search = h('input', { type: 'search', class: 'ib-search', placeholder: 'Search names, numbers and messages', 'aria-label': 'Search the Inbox', value: q });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { try { sessionStorage.setItem('inbox.q', search.value.trim()); } catch { /* fine */ } x.renderApp(); } });
  const tabs = h('nav', { class: 'mw-tabs', 'aria-label': 'Inbox views' }, FILTERS.map(([f, label]) => h('a', { href: `#/inbox/${f}`, 'aria-current': f === filter ? 'page' : null }, withIcon(TAB_ICONS.inbox[f], label))));
  const head = pageHead('Inbox', 'Texts, calls and voicemails from your Quo lines, matched to your leads and deals.', [
    isSuper ? h('a', { class: 'btn btn-secondary', href: '#/inbox/lines', 'data-tour': 'inbox-lines' }, 'Lines & Quo') : null
  ]);

  const rows = list.threads.map((t) => h('a', {
    class: `ib-row${t.new_count ? ' ib-new' : ''}`, href: `#/inbox/${filter}/${encodeURIComponent(t.key)}`, 'aria-current': t.key === key ? 'true' : null
  }, [
    h('div', { class: 'ib-row-top' }, [
      h('span', { class: 'ib-who' }, t.record ? t.record.name : phone(t.contact)),
      h('span', { class: 'ib-when' }, when(t.last.at))
    ]),
    h('div', { class: 'ib-row-mid' }, [
      t.last.direction === 'out' ? h('span', { class: 'muted' }, 'You: ') : null,
      t.last.kind === 'voicemail' ? h('span', { class: 'ib-kind' }, 'Voicemail · ') : null,
      h('span', {}, t.last.body || '')
    ]),
    h('div', { class: 'ib-row-foot' }, [
      t.record ? h('span', { class: 'muted' }, phone(t.contact)) : h('span', { class: 'ib-unmatched' }, 'No record yet'),
      isSuper && t.line_name ? h('span', { class: 'muted' }, `· ${t.line_name}`) : null,
      t.new_count ? h('span', { class: 'mw-count' }, String(t.new_count)) : null
    ])
  ]));
  const empty = h('div', { class: 'empty' }, q ? 'Nothing matches that search.' : filter === 'new' ? 'You’re all caught up. New texts, calls and voicemails land here.' : filter === 'archived' ? 'Nothing archived.' : 'No conversations yet.');
  const listCol = h('div', { class: 'ib-list card', 'data-tour': 'inbox-list' }, [search, rows.length ? h('div', { class: 'ib-rows' }, rows) : empty]);
  const pane = h('div', { class: 'ib-pane' }, key ? h('div', { class: 'loading' }, 'Loading…') : h('div', { class: 'card ib-pick muted' }, list.threads.length ? 'Choose a conversation.' : 'When Quo sends texts, calls and voicemails, they show up here.'));
  fill(main, head, tabs, h('div', { class: `ib${key ? ' ib-open' : ''}` }, [listCol, pane]));
  if (key) await viewThread(pane, seq, x, filter, key, isSuper);
}

async function viewThread(pane, seq, x, filter, key, isSuper) {
  const { h, fill, field, modal } = x;
  let t;
  try { t = await x.api(`/api/inbox?thread=${encodeURIComponent(key)}`); }
  catch (e) { if (!x.stale(seq)) x.showError(pane, e); return; }
  if (x.stale(seq)) return;

  const act = async (body, msg) => {
    const res = await x.api('/api/inbox', { method: 'POST', body: { key, ...body } });
    if (x.inboxChanged) x.inboxChanged();
    if (msg) x.toast(typeof msg === 'function' ? msg(res) : msg);
    x.renderApp();
    return res;
  };
  const unlogged = t.items.filter((i) => !i.logged && i.state !== 'archived').length;
  const archived = t.items.every((i) => i.state === 'archived');
  const fresh = t.items.some((i) => i.state === 'new');
  const recordLink = (r) => (r.key ? h('a', { href: `#/${r.key}/${encodeURIComponent(r.id)}` }, r.name) : h('span', {}, r.name));

  const logDialog = (summary = '', record = null) => {
    const target = record || (t.record && t.record.id) || '';
    const box = h('textarea', { rows: 3, maxlength: 2000, placeholder: 'Optional: a line for the record, like “Wants a quote for 3 sites, call back Thursday.”' }, summary);
    modal({
      title: 'Log on the record',
      sub: `${unlogged} ${unlogged === 1 ? 'item goes' : 'items go'} on the record’s history with the time of each, as the CRM logged them.`,
      body: [field('Summary', box, null, '(optional)')],
      submitLabel: 'Log It',
      onSubmit: async () => { await act({ op: 'log', record: target, summary: box.value }, (r) => `Logged ${r.logged} on the record.`); }
    });
  };
  const leadDialog = (name = '') => {
    const input = h('input', { type: 'text', maxlength: 120, value: name, placeholder: 'Their name, or the business' });
    modal({
      title: 'New lead from this number',
      sub: `Makes a lead with ${phone(t.contact)} as its phone and links this conversation to it.`,
      body: [field('Name', input)],
      submitLabel: 'Make the Lead',
      onSubmit: async () => {
        const res = await act({ op: 'lead', name: input.value }, 'Lead made and linked.');
        if (res && res.record) location.hash = `#/leads/${encodeURIComponent(res.record)}`;
      }
    });
  };
  const linkDialog = () => {
    const pick = h('select', {}, [h('option', { value: '' }, 'Choose…'), ...t.candidates.map((c) => h('option', { value: c.id }, `${c.name}${c.key ? ` (${c.key})` : ''}`))]);
    const other = h('input', { type: 'text', maxlength: 60, placeholder: 'Or paste a record’s ID or link from MKC Core' });
    modal({
      title: 'Link to a record',
      sub: 'Everything in this conversation, and what comes later, goes with that record.',
      body: [t.candidates.length ? field('Records with this number', pick) : null, field('Another record', other, 'Open the record in Sales and copy the address; the ID is its last part.')].filter(Boolean),
      submitLabel: 'Link',
      onSubmit: async () => {
        const raw = (other.value.trim().split('/').pop() || pick.value).trim();
        if (!raw) throw new Error('Choose a record.');
        await act({ op: 'link', record: decodeURIComponent(raw) }, 'Linked.');
      }
    });
  };

  // AI: a suggestion for this conversation (Smart Triage). Nothing happens until a button is pressed.
  const tip = h('div', { class: 'ib-tip', hidden: true, role: 'status' });
  const suggestBtn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'data-tour': 'inbox-suggest', onclick: async () => {
    suggestBtn.disabled = true; suggestBtn.textContent = 'Thinking…';
    try {
      const s = await x.api('/api/inbox', { method: 'POST', body: { key, op: 'suggest' } });
      const doIt = s.action === 'log' && s.record ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => logDialog(s.summary, s.record) }, `Log on ${s.record_name || 'the record'}`)
        : s.action === 'lead' ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => leadDialog(s.lead_name || '') }, 'Make a Lead')
          : h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => act({ op: 'archive' }, 'Archived.') }, 'Archive');
      fill(tip, [
        h('div', { class: 'ib-tip-head' }, [h('b', {}, 'Suggestion'), h('span', { class: 'muted' }, s.business ? 'Looks like business' : 'Looks personal or not worth logging')]),
        s.summary ? h('p', {}, s.summary) : null,
        h('div', { class: 'ib-actions' }, [doIt, h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => { tip.hidden = true; } }, 'Dismiss')])
      ]);
      tip.hidden = false;
    } catch (e) { x.toast(e.message || 'No suggestion just now.', 'err'); }
    finally { suggestBtn.disabled = false; suggestBtn.textContent = 'Suggest'; }
  } }, 'Suggest');

  const actions = h('div', { class: 'ib-actions', 'data-tour': 'inbox-actions' }, [
    t.record && unlogged ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => logDialog() }, unlogged === 1 ? 'Log on Record' : `Log ${unlogged} on Record`) : null,
    !t.record ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => leadDialog() }, 'New Lead') : null,
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: linkDialog }, t.record ? 'Link Elsewhere' : 'Link to Record'),
    x.partOn('gemini') ? suggestBtn : null,
    fresh ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => act({ op: 'done' }, 'Marked done.') }, 'Done') : null,
    archived ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => act({ op: 'unarchive' }, 'Back in the Inbox.') }, 'Unarchive')
      : h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => act({ op: 'archive' }, 'Archived.') }, 'Archive')
  ]);

  const head = h('div', { class: 'ib-thread-head' }, [
    h('a', { class: 'ib-back btn btn-link btn-sm', href: `#/inbox/${filter}` }, '‹ Inbox'),
    h('h2', {}, t.record ? t.record.name : phone(t.contact)),
    h('div', { class: 'muted ib-sub' }, [
      t.record ? [phone(t.contact), ' · ', recordLink(t.record)] : 'Not linked to a record',
      t.line_name || t.line ? ` · via ${t.line_name || phone(t.line)}` : ''
    ].flat()),
    !t.record && t.candidates.length ? h('p', { class: 'note' }, ['This number is on ', ...t.candidates.flatMap((c, n) => [n ? ', ' : '', recordLink(c)]), '. Use Link to Record to put it there.']) : null
  ]);

  const items = h('div', { class: 'ib-items' }, t.items.map((i) => {
    if (i.kind === 'text') {
      return h('div', { class: `ib-msg ib-${i.direction}` }, [
        h('div', { class: 'ib-bubble' }, i.body),
        h('div', { class: 'ib-meta' }, [fullWhen(i.at), i.logged ? ' · logged' : '', i.state === 'new' ? ' · new' : ''])
      ]);
    }
    return h('div', { class: `ib-event ib-${i.kind}` }, [
      h('div', { class: 'ib-event-head' }, [h('b', {}, i.body), h('span', { class: 'muted' }, [` · ${fullWhen(i.at)}`, i.logged ? ' · logged' : '', i.state === 'new' ? ' · new' : ''])]),
      i.summary ? h('div', { class: 'ib-summary' }, i.summary) : null
    ]);
  }));

  let reply = null;
  if (!archived) {
    if (t.can_reply) {
      const box = h('textarea', { rows: 2, maxlength: 1600, placeholder: `Text ${phone(t.contact)} from ${t.line_name || phone(t.line)}` });
      const send = h('button', { class: 'btn btn-primary btn-sm', type: 'submit' }, 'Send');
      reply = h('form', { class: 'ib-reply', 'data-tour': 'inbox-reply', onsubmit: async (e) => {
        e.preventDefault();
        if (!box.value.trim()) return;
        send.disabled = true;
        try { await act({ op: 'reply', text: box.value }, 'Sent.'); }
        catch (err) { x.toast(err.message || 'It didn’t go.', 'err'); send.disabled = false; }
      } }, [box, send]);
    } else {
      reply = h('p', { class: 'muted ib-noreply' }, 'Replies go from your own Quo line. Ask a super admin to add it to your profile, or to share this line with you.');
    }
  }
  fill(pane, h('section', { class: 'card ib-thread' }, [head, actions, tip, items, reply]));
  if (window.matchMedia('(min-width: 800px)').matches) items.scrollTop = items.scrollHeight;
}

/* ---------- super admins: Quo and the lines ---------- */

async function viewLines(main, seq, x) {
  const { h, fill, pageHead, modal } = x;
  let s;
  try { s = await x.api('/api/inbox?op=settings'); }
  catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const nameOf = new Map([...Object.entries(s.names || {}), ...s.people.map((p) => [p.id, p.name])]);
  const post = async (body, msg) => { const r = await x.api('/api/inbox', { method: 'POST', body }); if (msg) x.toast(msg); x.renderApp(); return r; };

  const status = !s.quo_key ? 'Quo isn’t set up: QUO_API_KEY is missing on the server.'
    : s.connected ? `Connected ${x.fmtDate(s.connected_at)}. ${s.last_event_at ? `Last event from Quo ${x.fmtDate(s.last_event_at)}.` : 'Nothing from Quo yet; send a test.'}`
      : 'Not connected. Connect to have Quo send texts, calls and voicemails here.';
  const connect = h('section', { class: 'card', 'data-tour': 'inbox-quo', 'aria-labelledby': 'ib-quo' }, [
    h('h2', { id: 'ib-quo' }, 'Quo'),
    h('p', {}, status),
    h('p', { class: 'muted' }, 'Connecting makes a webhook in your Quo account that sends Core every text, call, call summary and voicemail on your lines. Its signing key stays on the server.'),
    s.quo_key ? h('div', { class: 'ib-actions' }, [
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async (e) => { e.target.disabled = true; try { const r = await post({ op: 'connect' }); x.toast(`Connected. ${r.lines} ${r.lines === 1 ? 'line' : 'lines'} from Quo.`); } catch (err) { x.toast(err.message, 'err'); e.target.disabled = false; } } }, s.connected ? 'Reconnect' : 'Connect Quo'),
      s.connected ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => { try { await post({ op: 'test' }, 'Asked Quo for a test event. The time above updates when it lands.'); } catch (err) { x.toast(err.message, 'err'); } } }, 'Send Test') : null,
      s.connected ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => modal({ title: 'Disconnect Quo?', sub: 'Quo stops sending events. What’s already in the Inbox stays.', body: [], submitLabel: 'Disconnect', onSubmit: () => post({ op: 'disconnect' }, 'Disconnected.') }) }, 'Disconnect') : null
    ]) : null
  ]);

  const shareDialog = (l) => {
    const boxes = s.people.filter((p) => !l.owners.includes(p.id)).map((p) => ({ p, box: h('input', { type: 'checkbox', checked: l.people.includes(p.id) || null }) }));
    modal({
      title: `Who sees ${l.name || phone(l.number)}`,
      sub: 'Whoever has this as the Quo line on their profile sees it already. Super admins see every line.',
      body: boxes.length ? boxes.map(({ p, box }) => h('label', { class: 'check-row' }, [box, ` ${p.name}`])) : [h('p', { class: 'muted' }, 'No other managers to share with yet.')],
      submitLabel: 'Save',
      onSubmit: () => post({ op: 'line-people', number: l.number, people: boxes.filter((b) => b.box.checked).map((b) => b.p.id) }, 'Saved.')
    });
  };
  const lines = h('section', { class: 'card', 'aria-labelledby': 'ib-ln' }, [
    h('h2', { id: 'ib-ln' }, 'Lines'),
    h('p', { class: 'muted' }, 'Each person sees their own line’s texts and calls, plus anything about the leads and deals assigned to them. Share a line to let someone else see it and reply from it.'),
    s.lines.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'data ib-lines' }, [
      h('thead', {}, h('tr', {}, ['Line', 'Number', 'Its owner', 'Also sees it', ''].map((c) => h('th', {}, c)))),
      h('tbody', {}, s.lines.map((l) => h('tr', {}, [
        h('td', { 'data-label': 'Line' }, l.name || '—'),
        h('td', { 'data-label': 'Number' }, phone(l.number)),
        h('td', { 'data-label': 'Its owner' }, l.owners.length ? l.owners.map((id) => nameOf.get(id) || 'Someone').join(', ') : h('span', { class: 'muted' }, 'Nobody: set it on a profile')),
        h('td', { 'data-label': 'Also sees it' }, l.people.length ? l.people.map((id) => nameOf.get(id) || 'Someone').join(', ') : h('span', { class: 'muted' }, 'Only super admins')),
        h('td', {}, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => shareDialog(l) }, 'Share'))
      ])))
    ])) : h('p', { class: 'muted' }, 'No lines yet. Connect Quo to bring its numbers in.')
  ]);
  fill(main, pageHead('Lines & Quo', 'Super admins: connect Quo and choose who sees each line.', [h('a', { class: 'btn btn-secondary', href: '#/inbox' }, 'Back to the Inbox')]), h('div', { class: 'stack' }, [connect, lines]));
}
