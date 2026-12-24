/* The Trash (lib/trash.js): what was deleted, the leads kept out as spam, and
 * the pieces other screens use to put something in it.
 *
 *   viewTrash(main, seq, x, tab)       #/trash and #/trash/spam
 *   deleteEntries(x, what, after)      moves entries to the Trash, with Undo
 *   spamReview(x, leads, after)        the leads that look like spam, to go through
 *   spamNote(x, box, after)            the line above Leads that offers that review */

import { moreMenu } from './ui.js';
import { icon, withIcon } from './icons.js';

const many = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const post = (x, body) => x.api('/api/trash', { method: 'POST', body });

/** what: { kind: 'record' | 'item', refs, one: 'lead', name?, spam?, key? }. after runs once it's gone. */
export async function deleteEntries(x, what, after) {
  const go = async () => {
    const r = await post(x, { op: 'delete', kind: what.kind, refs: what.refs, ...(what.spam ? { reason: 'spam' } : {}) });
    const said = what.refs.length === 1 && what.name ? `“${what.name.length > 60 ? `${what.name.slice(0, 60)}…` : what.name}”` : many(r.done, what.one);
    x.toast(what.spam ? `${said} marked as spam.` : `${said} moved to the Trash.`, 'ok', 8000, {
      label: 'Undo',
      run: async () => { try { await post(x, { op: 'restore', ids: r.ids }); x.toast('Put back.'); x.renderApp(); } catch (e) { x.fail(e); } }
    });
    if (after) after();
  };
  // An account or a contact takes someone's sign-in with it, so that's asked first.
  if (what.key === 'companies' || what.key === 'contacts') {
    const account = what.key === 'companies';
    x.modal({
      title: what.refs.length === 1 ? `Delete ${what.name || `this ${what.one}`}?` : `Delete ${many(what.refs.length, what.one)}?`,
      body: [x.h('p', {}, account ? 'It moves to the Trash, and its client portal is off until you put it back. Its people can’t sign in meanwhile.' : 'It moves to the Trash. If they use a client portal, they can’t sign in until you put them back.')],
      submitLabel: 'Move to Trash', submitClass: 'btn-danger', onSubmit: go
    });
    return;
  }
  try { await go(); } catch (e) { x.fail(e); }
}

/** The leads that look like spam, ticked, to move out together. The ones left unticked aren't pointed out again. */
export function spamReview(x, leads, after) {
  const { h } = x;
  const picked = new Set(leads.map((l) => l.id));
  const count = h('strong', {});
  const all = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Select every lead', onchange: () => { picked.clear(); if (all.checked) leads.forEach((l) => picked.add(l.id)); draw(); } });
  const list = h('ul', { class: 'tr-suspects' });
  const draw = () => {
    count.textContent = `${picked.size} of ${leads.length} selected`;
    all.checked = picked.size === leads.length; all.indeterminate = picked.size > 0 && picked.size < leads.length;
    x.fill(list, leads.map((l) => h('li', {}, h('label', {}, [
      h('input', { type: 'checkbox', checked: picked.has(l.id), onchange: (e) => { if (e.target.checked) picked.add(l.id); else picked.delete(l.id); draw(); } }),
      h('span', { class: 'tr-who' }, [h('b', {}, l.name || 'No name'), l.email && !String(l.name).includes(l.email) ? h('span', { class: 'muted' }, l.email) : null, h('span', { class: 'tr-why' }, `${l.why} · ${x.fmtDate(l.at, false)}`)])
    ]))));
  };
  draw();
  x.modal({
    title: 'Leads That Look Like Spam',
    sub: 'Untick any that are real. Those stay in Leads and aren’t pointed out again.',
    body: [h('label', { class: 'tr-all' }, [all, count]), list],
    submitLabel: 'Move to Spam', submitClass: 'btn-primary',
    onSubmit: async () => {
      const keep = leads.filter((l) => !picked.has(l.id)).map((l) => l.id);
      if (keep.length) await post(x, { op: 'keep', refs: keep });
      if (picked.size) await deleteEntries(x, { kind: 'record', refs: [...picked], one: 'lead', spam: true });
      else x.toast('Kept in Leads.');
      if (after) after();
    }
  });
}

/** One line above Leads when some look like spam. Quiet when none do. */
export async function spamNote(x, box, after) {
  const { h } = x;
  let d;
  try { d = await x.api('/api/trash?view=suspects'); } catch { return; }
  if (!d.leads || !d.leads.length || !box.isConnected) return;
  x.fill(box, h('div', { class: 'note tr-note', 'data-tour': 'leads-spam' }, [
    h('span', {}, d.leads.length === 1 ? '1 lead looks like spam.' : `${d.leads.length} leads look like spam.`),
    h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => spamReview(x, d.leads, after) }, 'Review')
  ]));
}

export async function viewTrash(main, seq, x, tab) {
  const { h, fill } = x;
  document.title = 'Trash · MKC Core';
  fill(main, h('div', { class: 'loading' }, 'Loading…'));
  let d;
  try { d = await x.api('/api/trash'); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const reason = tab === 'spam' ? 'spam' : 'deleted';
  const rows = d.entries.filter((e) => e.reason === reason);
  const n = (r) => d.entries.filter((e) => e.reason === r).length;
  const picked = new Set();
  const again = () => x.renderApp();
  const act = async (body, said) => { try { const r = await post(x, body); x.toast(said(r)); again(); } catch (e) { x.fail(e); } };
  const restore = (ids) => act({ op: 'restore', ids }, (r) => (reason === 'spam' ? `${many(r.done, 'lead')} back in Leads.` : `${many(r.done, 'item')} put back.`));
  const erase = (body, count) => x.modal({
    title: `Delete ${count === 1 ? 'this' : `these ${count}`} forever?`,
    body: [h('p', {}, 'Everything on it goes too: notes, notebook pages and files. This can’t be undone.')],
    submitLabel: 'Delete Forever', submitClass: 'btn-danger',
    onSubmit: async () => { const r = await post(x, { op: 'erase', ...body }); x.toast(`${many(r.done, 'item')} deleted forever.`); again(); }
  });

  const bulk = h('div', { class: 'wk-bulk', role: 'region', 'aria-label': 'Change the selected items', hidden: true });
  const list = h('ul', { class: 'tr-list' });
  const draw = () => {
    bulk.hidden = !picked.size;
    if (picked.size) fill(bulk,
      h('strong', {}, `${picked.size} selected`),
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => restore([...picked]) }, reason === 'spam' ? 'Not Spam' : 'Restore'),
      d.can_erase ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => erase({ ids: [...picked] }, picked.size) }, 'Delete Forever') : null,
      h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => { picked.clear(); draw(); } }, 'Clear'));
    fill(list, rows.slice(0, 300).map((e) => h('li', {}, [
      h('input', { type: 'checkbox', 'aria-label': `Select ${e.name}`, checked: picked.has(e.id), onchange: (ev) => { if (ev.target.checked) picked.add(e.id); else picked.delete(e.id); draw(); } }),
      h('div', { class: 'tr-main' }, [
        h('b', {}, e.name),
        h('span', { class: 'muted' }, [e.kind === 'item' ? e.place : x.titleCase(e.one), e.with ? ` · with ${many(e.with, 'sub-item')}` : '', ' · ', e.caught ? 'Caught' : e.reason === 'spam' ? 'Marked' : 'Deleted', e.by ? ` by ${e.by},` : '', ` ${x.fmtDate(e.at)}`].join('')),
        e.why && e.why !== 'Marked as spam' ? h('span', { class: 'tr-why' }, e.why) : null
      ]),
      h('div', { class: 'tr-acts' }, [
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => restore([e.id]) }, reason === 'spam' ? 'Not Spam' : 'Restore'),
        d.can_erase ? moreMenu(x, `More for ${e.name}`, [{ label: 'Delete Forever', danger: true, onClick: () => erase({ ids: [e.id] }, 1) }]) : null
      ])
    ])));
  };
  draw();
  const empty = d.can_erase && rows.length ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => erase({ all: reason }, rows.length) }, reason === 'spam' ? 'Empty Spam' : 'Empty Trash') : null;
  const spamTab = x.canOpen('leads');
  fill(main, h('div', { 'data-tour': 'trash' }, [
    x.pageHead('Trash', 'What’s deleted waits here until someone puts it back. Nothing is erased by itself.', empty ? [empty] : null),
    spamTab ? h('nav', { class: 'tabs', 'aria-label': 'Trash' }, [['', 'Deleted', 'deleted', 'trash'], ['spam', 'Spam', 'spam', 'shield']].map(([id, label, r, pic]) => h('a', { href: `#/trash${id ? `/${id}` : ''}`, 'aria-current': r === reason ? 'page' : null }, [...withIcon(pic, label), n(r) ? h('span', { class: 'tab-count' }, String(n(r))) : null]))) : null,
    bulk,
    rows.length ? h('section', { class: 'card tr-card' }, list) : h('div', { class: 'empty' }, reason === 'spam' ? 'No spam. Leads that look like it are kept here, and you can put any of them back.' : 'The Trash is empty.'),
    rows.length > 300 ? h('p', { class: 'muted' }, `Showing the newest 300 of ${rows.length}.`) : null,
    reason === 'spam' && d.blocked.length ? h('details', { class: 'card tr-blocked' }, [
      h('summary', {}, `Blocked Senders (${d.blocked.length})`),
      h('p', { class: 'sub' }, 'Anything new from these goes straight to Spam.'),
      h('ul', { class: 'tr-list' }, d.blocked.map((b) => h('li', {}, [
        h('div', { class: 'tr-main' }, [h('b', {}, b.shown), h('span', { class: 'muted' }, `Since ${x.fmtDate(b.at, false)}${b.hits ? ` · stopped ${many(b.hits, 'time')}` : ''}`)]),
        h('div', { class: 'tr-acts' }, h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => act({ op: 'unblock', id: b.id }, () => `${b.shown} can get in again.`) }, 'Unblock'))
      ])))
    ]) : null
  ]));
}
