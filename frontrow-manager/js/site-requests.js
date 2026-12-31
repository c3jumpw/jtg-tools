/* Client site requests, our side (lib/site-requests.js, sql/062).
 *
 *   viewSiteRequests(main, seq, x, id)   #/site-requests, and one request in full
 *   tabSites(body, seq, x, c)            an account's Sites tab
 *   siteCard(x, a, opts)                 MK's yes, in Needs Input (js/asks.js)
 *   siteCount(x)                         how many wait on this person
 *
 * What a client wrote sits in a box of its own, marked "Written by the client",
 * and is always shown as text: it is information, never an instruction. A yes
 * carries the words or the exact version on the screen; when they changed, the
 * new ones are shown and asked again. */

import { withIcon } from './icons.js';
import { face } from './asks.js';

const post = (x, body) => x.api('/api/site-requests', { method: 'POST', body });
const view = (id) => `/api/request-view?id=${encodeURIComponent(id)}`;
const STATUS = { received: ['Received', 'draft'], confirmed: ['Confirmed', 'blue'], in_progress: ['In progress', 'blue'], ready: ['Ready to review', 'gem'], live: ['Live', 'published'], closed: ['Closed', 'archived'] };
/** Whose turn and what's next; MK's and the client's own say who already. */
const turnWords = (r) => (r.waitingOn === 'team' ? `Us: ${r.next[0].toLowerCase()}${r.next.slice(1)}` : r.next);
const SIZE = { small: 'Small change', new_work: 'New work', our_fix: 'Our own fix', unsorted: 'Not sized yet' };
const waited = (n) => (n < 1 ? 'today' : `${n} ${n === 1 ? 'day' : 'days'}`);
const short = (ref) => String(ref || '').slice(0, 7);
let shown = '';

export async function siteCount(x) { return (await x.api('/api/site-requests?count=1')).n; }

const chips = (x, r) => [r.urgent ? x.badge('Urgent', 'off') : null, r.inLine ? x.badge('In line', 'archived') : null];

export async function viewSiteRequests(main, seq, x, id) {
  if (id) return one(main, seq, x, id);
  const { h, fill } = x;
  let d;
  try { d = await x.api('/api/site-requests'); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const row = (r) => h('li', {}, h('a', { class: `rq-row${r.urgent ? ' rq-urgent' : ''}`, href: `#/site-requests/${r.id}` }, [
    h('span', { class: 'rq-main' }, [h('span', { class: 'rq-title' }, [h('b', {}, r.title || `Request ${r.number}`), x.badge(...STATUS[r.status]), ...chips(x, r)]), h('span', { class: 'muted' }, [r.company, r.page ? `${r.page} page` : '', SIZE[r.size], r.needBy ? `needed by ${x.fmtDate(`${r.needBy}T12:00:00`, false)}` : ''].filter(Boolean).join(' · '))]),
    r.doneAt ? h('span', { class: 'rq-turn' }, [h('b', {}, r.next), h('span', { class: 'muted' }, x.fmtDate(r.doneAt, false))])
      : h('span', { class: 'rq-turn' }, [h('b', {}, turnWords(r)), h('span', { class: r.days >= 3 ? 'rq-late' : 'muted' }, r.days < 1 ? 'Since today' : `Waiting ${waited(r.days)}`)])
  ]));
  const list = h('ul', { class: 'rq-list' });
  const draw = () => { const rows = d.open.filter((r) => !shown || r.waitingOn === shown); fill(list, rows.length ? rows.map(row) : [h('li', { class: 'rq-none muted' }, d.open.length ? 'Nothing here right now.' : 'No open requests.')]); };
  const count = (k) => d.open.filter((r) => !k || r.waitingOn === k).length;
  const pick = h('div', { class: 'rq-pick', role: 'group', 'aria-label': 'Whose turn' });
  const drawPick = () => fill(pick, [['', 'All'], ['team', 'Us'], ['mk', 'MK'], ['client', 'The client']].map(([k, l]) => h('button', { type: 'button', class: 'rq-chip', 'aria-pressed': String(shown === k), onclick: () => { shown = k; drawPick(); draw(); } }, `${l} ${count(k)}`)));
  if (!count(shown)) shown = '';
  drawPick(); draw();
  fill(main, h('div', { class: 'rq', 'data-tour': 'site-requests' }, [
    x.pageHead('Site Requests', 'What clients asked us to change on their websites. Urgent first, then the longest wait.'),
    d.on ? null : h('p', { class: 'rq-off' }, 'Requests are switched off for every account. A super admin turns them on from an account’s Sites tab.'),
    d.open.length ? pick : null,
    h('section', { class: 'card rq-card' }, list),
    d.done.length ? h('details', { class: 'card rq-done' }, [h('summary', {}, `Finished Lately (${d.done.length})`), h('ul', { class: 'rq-list' }, d.done.map(row))]) : null
  ]));
}

/* ---------- pictures ---------- */

/** A picture drawn again in the browser: only its pixels are kept, at a size a phone can open. */
async function redraw(file) {
  if (!/^image\//.test(file.type)) throw new Error('Choose a picture.');
  // As data:, which the page's security policy lets a picture be; blob: it doesn't.
  const img = await new Promise((ok, no) => {
    const bad = () => no(new Error('That can’t be opened as a picture.')), i = new Image(), r = new FileReader();
    i.onload = () => ok(i); i.onerror = bad; r.onerror = bad; r.onload = () => { i.src = r.result; }; r.readAsDataURL(file);
  });
  const k = Math.min(1, 1600 / img.naturalWidth, 8000 / img.naturalHeight), w = Math.max(1, Math.round(img.naturalWidth * k)), hh = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = hh;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(img, 0, 0, w, hh);
  const blob = await new Promise((ok) => { c.toBlob(ok, 'image/jpeg', 0.86); });
  if (!blob) throw new Error('That can’t be opened as a picture.');
  return blob;
}
async function put(url, blob) { const r = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: blob }).catch(() => null); if (!r || !r.ok) throw new Error('The picture didn’t arrive. Try it again.'); }
/** A button that takes one picture; go(blob) sends it. */
function pictureButton(x, label, go) {
  const input = x.h('input', { type: 'file', accept: 'image/*', class: 'sr-only', 'aria-label': label, onchange: async () => {
    const f = input.files[0];
    if (!f) return;
    wrap.classList.add('busy'); text.textContent = 'Uploading…';
    try { await go(await redraw(f)); } catch (e) { x.fail(e); } finally { input.value = ''; wrap.classList.remove('busy'); text.textContent = label; }
  } });
  const text = x.h('span', {}, label), wrap = x.h('label', { class: 'btn btn-secondary btn-sm rq-file' }, [text, input]);
  return wrap;
}
const pair = (x, before, after) => x.h('div', { class: 'rq-pair' }, [['Before', before], ['After', after]].map(([l, id]) => x.h('figure', {}, [x.h('figcaption', {}, l), id ? x.h('a', { href: view(id), target: '_blank', rel: 'noopener' }, x.h('img', { src: view(id), alt: `${l} the change`, loading: 'lazy' })) : x.h('div', { class: 'rq-nopic' }, 'No picture yet')])));

/** The client's own words, apart from everything of ours. */
function clientBox(x, c, { files = [], answer = '' } = {}) {
  const { h } = x;
  const part = (l, t) => (t ? [h('dt', {}, l), h('dd', {}, t)] : []);
  return h('section', { class: 'rq-client', 'data-tour': 'site-client', 'aria-label': 'Written by the client' }, [
    h('p', { class: 'rq-client-tag' }, 'Written by the client'),
    h('dl', {}, [...part('What should change', c.what), ...part('What it should say or show', c.instead), ...part('Their answer', answer)]),
    files.length ? h('ul', { class: 'rq-files' }, files.map((f) => h('li', {}, [h('a', { href: view(f.id), target: '_blank', rel: 'noopener noreferrer' }, f.name), f.notes && f.notes.length ? h('ol', {}, f.notes.map((n) => h('li', {}, n))) : null]))) : null,
    h('p', { class: 'muted' }, `From ${c.who}`)
  ]);
}

/* ---------- one request ---------- */

async function one(main, seq, x, id) {
  const { h, fill, field, toast } = x;
  let d;
  try { d = await x.api(`/api/site-requests?id=${encodeURIComponent(id)}`); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const reload = async () => { d = await x.api(`/api/site-requests?id=${encodeURIComponent(id)}`); if (!x.stale(seq)) draw(); };
  let busy = false;
  const run = async (body, said) => {
    if (busy) return false;
    busy = true;
    try { d = await post(x, { id: d.id, ...body }); if (said) toast(typeof said === 'function' ? said() : said); if (!x.stale(seq)) draw(); return true; } catch (e) {
      x.fail(e);
      if (e.data && e.data.changed) await reload().catch(() => null);
      return false;
    } finally { busy = false; }
  };
  const btn = (label, onclick, kind = 'btn-secondary') => h('button', { class: `btn ${kind}`, type: 'button', onclick }, label);
  const small = (label, onclick) => h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick }, label);
  const send = (kind) => async (blob) => {
    const s = await post(x, { op: 'file-start', id: d.id, kind, type: 'image/jpeg', size: blob.size });
    await put(s.uploadUrl, blob);
    await run({ op: 'file-done', fileId: s.id }, `${kind === 'before' ? 'Before' : 'After'} picture added.`);
  };

  /** Size and what makes it MK's: used in the read-back and, later, on its own. */
  const factFields = (onchange) => {
    const size = h('select', { onchange }, [d.size === 'unsorted' ? h('option', { value: '' }, 'Choose') : null, ...Object.entries(d.sizes).map(([k, l]) => h('option', { value: k, selected: d.size === k ? true : null }, l))]);
    const boxes = Object.entries(d.askWords).map(([k, l]) => h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', value: k, checked: d.askFirst.includes(k), onchange }), ` ${l}`]));
    return { size, boxes, ask: () => boxes.map((b) => b.querySelector('input')).filter((i) => i.checked).map((i) => i.value), el: [field('Size', size, d.company.billed ? null : 'Only we see this. The client never sees a price or a count.'), h('fieldset', { class: 'rq-asks' }, [h('legend', {}, 'What makes it MK’s'), ...boxes, d.page && d.page.alwaysAsk ? h('p', { class: 'hint' }, 'This page always comes to MK.') : null])] };
  };

  const readbackForm = () => {
    const title = h('input', { type: 'text', maxlength: 160, value: d.title, placeholder: 'Saturday hours on the contact page' });
    const words = h('textarea', { rows: 5, maxlength: 2000 }); words.value = d.readback.text;
    const q = h('input', { type: 'text', maxlength: 500, value: d.readback.question });
    const ch = h('textarea', { rows: 2 }); ch.value = d.readback.choices.join('\n');
    const mayShow = () => d.mk || (d.company.trustStep >= 2 && d.waitingOn !== 'mk' && f.size.value !== 'new_work' && f.size.value && !f.ask().length && !(d.page && d.page.alwaysAsk));
    const sync = () => { go.textContent = mayShow() ? 'Send to the Client' : 'Save for MK’s OK'; why.textContent = mayShow() ? 'The client gets it now and says yes, or what to fix.' : d.company.trustStep < 2 ? 'At trust step 1, MK sees each read-back before the client does.' : d.waitingOn === 'mk' ? 'This one is with MK, so it goes back to him.' : 'New work, and anything on the list above, goes to MK before the client.'; };
    const f = factFields(() => sync());
    const why = h('p', { class: 'hint' });
    const go = btn('', () => run({ op: 'readback', title: title.value, readback: words.value, question: q.value, choices: ch.value.split('\n').map((s) => s.trim()).filter(Boolean), size: f.size.value, askFirst: f.ask(), show: mayShow(), words: d.readback.words }, () => (d.waitingOn === 'client' ? 'Sent to the client.' : 'Saved. It’s waiting for MK’s OK.')), 'btn-primary');
    sync();
    return h('div', { class: 'rq-form', 'data-tour': 'site-readback' }, [
      d.readback.by && !d.readback.shownAt ? h('p', { class: 'rq-draft' }, `Drafted by ${d.readback.by}. Check it against what the client wrote.`) : null,
      field('Short title', title), field('Read-back', words, 'What will change, in plain words, and what stays the same. The client says yes to these exact words.'),
      field('One question', q, null, '(only if something isn’t clear)'), field('Choices', ch, 'One per line, up to four. Leave empty for their own words.', '(optional)'), ...f.el, h('div', { class: 'rq-go' }, [go]), why]);
  };
  const versionField = () => h('input', { type: 'text', maxlength: 40, autocapitalize: 'none', spellcheck: 'false', autocomplete: 'off', class: 'rq-ref', placeholder: '40 characters' });
  const fold = (label, kids) => h('details', { class: 'rq-fold' }, [h('summary', {}, label), ...kids]);
  const said = (text) => h('div', { class: 'rq-words' }, [h('p', {}, text), d.readback.question ? h('p', {}, h('b', {}, d.readback.question)) : null, d.readback.choices.length ? h('p', { class: 'muted' }, `Choices: ${d.readback.choices.join(', ')}`) : null]);
  const yesNo = (yes, no, doYes, doNo) => {
    const note = h('input', { type: 'text', maxlength: 300, placeholder: 'A note for the team (optional)', 'aria-label': 'A note for the team' });
    return [note, h('div', { class: 'rq-go' }, [btn(yes, () => doYes(note.value), 'btn-primary'), btn(no, () => doNo(note.value))])];
  };

  /** What happens next, for whoever is looking. */
  const next = () => {
    const v = d.version;
    if (d.status === 'received') return d.waitingOn === 'client' ? [said(d.readback.text), h('p', { class: 'muted' }, `Sent ${x.fmtDate(d.readback.shownAt)}. Work starts after they say yes.`), fold('Change the Read-back', [readbackForm()])] : [readbackForm()];
    if (d.status === 'confirmed') {
      const mine = d.needsMk && !d.startOk;
      return [said(d.readback.text), h('p', { class: 'muted' }, `The client said yes ${x.fmtDate(d.readback.confirmedAt)}.`),
        ...(mine ? (d.mk ? yesNo('Yes, Start', 'Not Yet', (note) => run({ op: 'start-yes', words: d.readback.words, note }, 'Yes, recorded. Work can start.'), (note) => run({ op: 'start-no', words: d.readback.words, note }, 'Recorded: not yet.')) : [h('p', { class: 'rq-wait' }, 'MK says yes before work starts on this one.')])
          : d.inLine ? [h('p', { class: 'rq-wait' }, 'In line. This client has other requests going, and this one starts when one of them is finished.')] : [h('div', { class: 'rq-go' }, btn('Start the Work', () => run({ op: 'start' }, 'Started.'), 'btn-primary'))]),
        fold('Change the Read-back', [h('p', { class: 'hint' }, 'New words need a new yes from the client.'), readbackForm()])];
    }
    if (d.status === 'in_progress') {
      const ref = versionField(), who = h('input', { type: 'text', maxlength: 120, placeholder: 'Ada, or the site’s builder chat', 'aria-label': 'Who made it' });
      const other = h('input', { type: 'checkbox' }), whoRow = h('div', { hidden: true }, field('Who made it', who));
      other.addEventListener('change', () => { whoRow.hidden = !other.checked; });
      const form = [field('The exact version', ref, 'The commit in the site’s repo, on a preview. Nothing is on their website yet.'), h('label', { class: 'check-row' }, [other, ' Someone else made it']), whoRow,
        h('div', { class: 'rq-go' }, btn('Save This Version', () => run({ op: 'preview', ref: ref.value, mine: !other.checked, maker: who.value }, 'Saved. Someone else checks it now.'), v.preview ? 'btn-secondary' : 'btn-primary'))];
      if (!v.preview) return [h('p', {}, 'Make the change on a preview, never on the live site. Then save its exact version here.'), ...form];
      const missing = !d.before || !d.after;
      return [h('p', {}, ['Version ', h('code', { title: v.preview }, short(v.preview)), ' is waiting for a check: right page, right words, on a phone and a computer, and nothing else changed.']),
        missing ? h('p', { class: 'rq-wait' }, `Add ${!d.before && !d.after ? 'a before and an after picture' : !d.before ? 'a before picture' : 'an after picture of this version'} first.`) : v.mine ? h('p', { class: 'rq-wait' }, 'You made this version, so someone else checks it.') : null,
        missing || v.mine ? null : h('div', { class: 'rq-go' }, btn('I Checked It, Send to the Client', () => run({ op: 'checked', version: v.key }, 'Sent to the client to compare.'), 'btn-primary')), fold('Save a New Version', form)];
    }
    if (d.status === 'ready') {
      if (!v.approved) return [h('p', {}, ['The client is comparing before and after of version ', h('code', { title: v.preview }, short(v.preview)), '.']), h('p', { class: 'muted' }, 'A new version takes back this check, and the client’s and MK’s yes.'), fold('Save a New Version', [newer()])];
      if (!v.release) return [h('p', {}, [`${v.approvedBy || 'The client'} approved version `, h('code', { class: 'rq-full' }, v.approved), ` ${x.fmtDate(v.approvedAt)}.`]), ...(d.mk ? yesNo('Yes, Put It Live', 'Not Yet', (note) => run({ op: 'release-yes', version: v.key, note }, 'Yes, recorded for this exact version.'), (note) => run({ op: 'release-no', version: v.key, note }, 'Recorded: not yet.')) : [h('p', { class: 'rq-wait' }, 'MK says yes to this exact version before it goes live.')]), fold('Save a New Version', [newer()])];
      const ref = versionField();
      return [h('p', {}, ['Merge version ', h('code', { class: 'rq-full' }, v.release), ' and nothing else. Look at the live page, then paste the version you see there.']), field('The version that’s live', ref), h('div', { class: 'rq-go' }, btn('It’s Live', () => run({ op: 'live', ref: ref.value }, 'Live. The client is told.'), 'btn-primary'))];
    }
    if (d.status === 'live') return [h('p', {}, ['Version ', h('code', { title: v.live }, short(v.live)), ` went live ${x.fmtDate(v.liveAt)}.${v.undoneAt ? ` It was undone ${x.fmtDate(v.undoneAt)}.` : ''}`]), v.undoneAt ? null : small('This Was Undone', () => ask('This Was Undone', 'The client goes back one trust step.', 'What went wrong', (why) => post(x, { op: 'undone', id: d.id, why })))];
    return [h('p', {}, d.closedWhy ? `Closed: ${d.closedWhy}` : 'Closed.')];
  };
  const newer = () => { const ref = versionField(); return h('div', {}, [field('The exact version', ref), h('div', { class: 'rq-go' }, btn('Save This Version', () => run({ op: 'preview', ref: ref.value, mine: true }, 'Saved. It goes back for a check.')))]); };
  const ask = (title, sub, label, go) => { const t = h('textarea', { rows: 3, maxlength: 500 }); x.modal({ title, sub, body: [field(label, t)], submitLabel: title === 'Close This Request' ? 'Close It' : 'Save', onSubmit: async () => { d = await go(t.value); if (!x.stale(seq)) draw(); } }); };

  const KIND = { sent: 'sent the request', readback: 'wrote the read-back', answer: 'said it isn’t quite right', confirmed: 'said yes to the read-back', start_ok: 'said yes to start', preview: 'saved a new version', checked: 'checked it', approved: 'approved before and after', change_asked: 'asked for a change', release_ok: 'said yes to put it live', live: 'marked it live', undone: 'marked it undone', message: 'wrote', note: 'noted', closed: 'closed it' };
  const logRow = (e) => h('li', { class: e.side === 'client' ? 'rq-theirs' : '' }, [
    h('div', {}, [h('b', {}, e.by), ` ${e.kind === 'status' ? `moved it to ${(STATUS[e.to] || [e.to])[0]}` : KIND[e.kind] || e.kind}`, h('span', { class: 'muted' }, ` · ${x.fmtDate(e.at)}${e.side === 'us' && !e.clientSees ? ' · only us' : ''}`)]),
    e.body ? h('p', {}, /^[0-9a-f]{40}$/.test(e.body) ? h('code', { title: e.body }, short(e.body)) : e.body) : null]);

  const draw = () => {
    const open = !['live', 'closed'].includes(d.status);
    document.title = `${d.title || `Request ${d.number}`} · MKC Core`;
    const facts = d.status === 'received' ? null : (() => { const f = factFields(() => null); return h('details', { class: 'card rq-done' }, [h('summary', {}, 'Size, and What Makes It MK’s'), ...f.el, open ? h('div', { class: 'rq-go' }, btn('Save', () => run({ op: 'facts', size: f.size.value, askFirst: f.ask() }, 'Saved.'))) : null]); })();
    const msg = h('textarea', { rows: 3, maxlength: 5000, 'aria-label': 'Message or note', placeholder: 'Write to the client, or a note only we see' });
    const write = async (op, done) => { if (!msg.value.trim()) { msg.focus(); return; } await run({ op, text: msg.value }, done); };
    fill(main, h('div', { class: 'rq rq-one' }, [
      x.pageHead(d.title || `Request ${d.number}`, null, null, [h('a', { href: '#/site-requests' }, 'Site Requests'), h('span', { 'aria-hidden': 'true' }, '›'), h('span', {}, `Request ${d.number}`)]),
      h('p', { class: 'rq-meta' }, [x.badge(...STATUS[d.status]), ...chips(x, d), d.company.demo ? x.badge('Demo', 'gem') : null, h('a', { href: `#/clients/${d.company.id}/sites` }, d.company.name), d.page ? h('a', { href: d.page.address, target: '_blank', rel: 'noopener noreferrer' }, `${d.page.title} page`) : null, h('span', { class: 'muted' }, `Asked ${x.fmtDate(d.askedAt)}`), d.needBy ? h('span', {}, `Needed by ${x.fmtDate(`${d.needBy}T12:00:00`, false)}`) : null, d.item ? h('a', { href: `#/work/i/${d.item.id}` }, 'Work item') : null].filter(Boolean)),
      h('div', { class: 'rq-cols' }, [
        h('div', {}, [
          h('section', { class: 'card rq-next', 'data-tour': 'site-next' }, [h('h2', {}, turnWords(d)), ...next()]),
          ['confirmed', 'in_progress', 'ready', 'live'].includes(d.status) ? h('section', { class: 'card' }, [h('h2', { class: 'has-ico' }, withIcon('eye', 'Before and after', 18)), pair(x, d.before && d.before.id, d.after && d.after.id),
            ['confirmed', 'in_progress'].includes(d.status) ? h('div', { class: 'rq-go' }, [pictureButton(x, d.before ? 'Change Before' : 'Add Before', send('before')), pictureButton(x, d.after ? 'Change After' : 'Add After', send('after'))]) : null]) : null,
          facts,
          h('section', { class: 'card' }, [h('h2', { class: 'has-ico' }, withIcon('mail', 'Write', 18)), msg, h('div', { class: 'rq-go' }, [btn('Send to the Client', () => write('message', 'Sent. The client gets an email that says there’s a message.')), btn('Save as a Note', () => write('note', 'Saved. Only we see it.'))])])
        ]),
        h('div', {}, [
          clientBox(x, d.clientWrote, { files: d.clientWrote.files, answer: d.clientWrote.answer }),
          d.page ? h('section', { class: 'card rq-page' }, [h('h2', { class: 'has-ico' }, withIcon('orgs', 'The page', 18)), h('dl', {}, [['Address', d.page.address], ['Safe to change', d.page.safe], ['Asks MK first', d.page.askFirst], ['Repo', [d.page.repo, d.page.folder].filter(Boolean).join(', folder ')]].filter(([, v]) => v).flatMap(([l, v]) => [h('dt', {}, l), h('dd', {}, v)]))]) : null,
          h('section', { class: 'card', 'data-tour': 'site-record' }, [h('h2', { class: 'has-ico' }, withIcon('changelog', 'The record', 18)), h('ol', { class: 'rq-log' }, d.log.map(logRow))]),
          open ? small('Close This Request', () => ask('Close This Request', 'The client reads why, and nothing changes on their website.', 'Why', (why) => post(x, { op: 'close', id: d.id, why }))) : null
        ])
      ])
    ]));
  };
  draw();
}

/* ---------- MK's yes, in Needs Input ---------- */

export function siteCard(x, a, { onDone, onChange } = {}) {
  const { h, toast } = x, s = a.site, live = s.stage === 'live';
  let busy = false;
  const note = h('input', { type: 'text', maxlength: 300, placeholder: 'A note for the team (optional)', 'aria-label': 'A note for the team' });
  const noteRow = h('div', { class: 'ask-write', hidden: true }, note);
  const trouble = h('p', { class: 'ask-mail-trouble', role: 'alert', hidden: true });
  const act = async (yes, b) => {
    if (busy) return;
    busy = true; card.classList.add('ask-busy'); b.setAttribute('aria-busy', 'true');
    try {
      await post(x, { op: `${live ? 'release' : 'start'}-${yes ? 'yes' : 'no'}`, id: s.request, note: note.value, ...(live ? { version: s.key } : { words: s.key }) });
      toast(yes ? (live ? 'Yes, recorded for this exact version.' : 'Yes, recorded. Work can start.') : 'Recorded: not yet. The team sees your note.');
      if (onDone) onDone({ id: a.id, action: yes ? 'approve' : 'deny', text: '', kept: false });
    } catch (e) {
      busy = false; card.classList.remove('ask-busy'); b.removeAttribute('aria-busy');
      if (e && e.data && e.data.changed) { toast(e.message, 'err'); if (onChange) onChange(); return; }
      trouble.textContent = (e && e.message) || 'That didn’t go through. Try again.'; trouble.hidden = false;
    }
  };
  const big = (label, yes) => { const b = h('button', { class: 'ask-choice', type: 'button' }, label); b.addEventListener('click', () => act(yes, b)); return b; };
  const why = h('button', { class: 'ask-small', type: 'button', onclick: () => { noteRow.hidden = false; why.remove(); note.focus(); } }, 'Add a Note');
  const days = Math.floor((Date.now() - Date.parse(a.asked_at)) / 864e5);
  const card = h('section', { class: 'ask-card', 'data-tour': 'ask-site', 'aria-label': `Needs your yes: ${a.question}` }, [
    h('div', { class: 'ask-top' }, [face(x, a.by.name, 'outside'), h('span', { class: 'ask-who' }, [h('b', {}, a.by.name), live ? ' approved a change' : ' asked for a change']), h('span', { class: 'ask-age' }, days < 1 ? 'Today' : `Waiting ${waited(days)}`), s.urgent ? h('span', { class: 'ask-due late' }, 'Urgent') : null]),
    h('h2', { class: 'ask-q' }, a.question),
    h('p', { class: 'ask-about' }, a.about),
    s.why.length ? h('p', { class: 'ask-gate-hard' }, s.why.join(' · ')) : null,
    clientBox(x, s.clientWrote),
    h('div', { class: 'ask-gate-detail' }, [h('h3', {}, 'What they said yes to'), h('p', {}, s.readback), s.question ? h('p', {}, [h('b', {}, s.question), s.answer ? ` ${s.answer}` : '']) : null]),
    live ? pair(x, s.before, s.after) : null,
    live ? h('p', { class: 'rq-approved' }, [`${s.approvedBy} approved it ${x.fmtDate(s.approvedAt)}. Your yes covers this version only: `, h('code', { class: 'rq-full' }, s.version)]) : null,
    trouble,
    h('div', { class: 'ask-choices ask-yesno', role: 'group', 'aria-label': 'Yes or not yet' }, [big(live ? 'Yes, Put It Live' : 'Yes, Start', true), big('Not Yet', false)]),
    noteRow, h('div', { class: 'ask-more' }, [why, h('a', { class: 'ask-small', href: `#/site-requests/${s.request}` }, 'Open the Request')])
  ]);
  return card;
}

/* ---------- an account's Sites tab ---------- */

export async function tabSites(body, seq, x, c) {
  const { h, fill, field, toast } = x;
  let d;
  try { d = await x.api(`/api/site-requests?sites=${encodeURIComponent(c.id)}`); } catch (e) { if (!x.stale(seq)) x.showError(body, e); return; }
  if (x.stale(seq)) return;
  const save = async (b, said) => { d = await post(x, { companyId: c.id, ...b }); if (said) toast(said); if (!x.stale(seq)) draw(); };
  const small = (label, onclick) => h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick }, label);
  const check = (label, on) => { const i = h('input', { type: 'checkbox', checked: on }); return { i, el: h('label', { class: 'check-row' }, [i, ` ${label}`]) }; };

  const siteForm = (s) => {
    const name = h('input', { type: 'text', maxlength: 120, value: s ? s.name : '' }), url = h('input', { type: 'text', inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', value: s ? s.url : 'https://' });
    const repo = h('input', { type: 'text', maxlength: 200, autocapitalize: 'none', spellcheck: 'false', value: s && s.repo ? s.repo : '', placeholder: 'owner/name' }), folder = h('input', { type: 'text', maxlength: 200, autocapitalize: 'none', spellcheck: 'false', value: s && s.folder ? s.folder : '' });
    const on = check('Clients can choose this site', s ? s.active : true);
    x.modal({ title: s ? s.name : 'Add a Site', body: [field('Name', name), field('Address', url), field('Repo', repo, 'Only we see this.', '(optional)'), field('Folder in the repo', folder, null, '(optional)'), on.el], submitLabel: 'Save', onSubmit: () => save({ op: 'site', id: s ? s.id : undefined, name: name.value, url: url.value, repo: repo.value, folder: folder.value, active: on.i.checked }, 'Saved.') });
  };
  const pageForm = (s, p) => {
    const title = h('input', { type: 'text', maxlength: 120, value: p ? p.title : '', placeholder: 'Contact' }), path = h('input', { type: 'text', maxlength: 300, autocapitalize: 'none', spellcheck: 'false', value: p ? p.path : '/', placeholder: '/contact' });
    const safe = h('textarea', { rows: 3, maxlength: 1000 }), first = h('textarea', { rows: 3, maxlength: 1000 });
    safe.value = p ? p.safe : ''; first.value = p ? p.askFirst : '';
    const always = check('Every change on this page comes to MK', p ? p.alwaysAsk : false), on = check('Clients can choose this page', p ? p.active : true);
    x.modal({ title: p ? `${p.title} page` : `Add a Page to ${s.name}`, body: [field('Name', title), field('Address after the site’s', path), field('Safe to change', safe, 'Words, hours, pictures…', '(optional)'), field('Comes to MK first', first, 'Prices, legal text…', '(optional)'), always.el, on.el], submitLabel: 'Save', onSubmit: () => save({ op: 'page', siteId: s.id, id: p ? p.id : undefined, title: title.value, path: path.value, safe: safe.value, askFirst: first.value, alwaysAsk: always.i.checked, active: on.i.checked }, 'Saved.') });
  };
  const shot = (p) => async (blob) => { const s = await post(x, { op: 'shot-start', companyId: c.id, pageId: p.id, type: 'image/jpeg', size: blob.size }); await put(s.uploadUrl, blob); await save({ op: 'shot-done', pageId: p.id, path: s.path }, 'Picture saved. Clients draw on it.'); };

  const draw = () => {
    const s = d.settings, edit = d.can.edit, boss = d.can.switch, r = d.record;
    const sel = (opts, now) => h('select', { disabled: edit ? null : true }, opts.map(([v, l, off]) => h('option', { value: v, selected: String(now) === String(v) ? true : null, disabled: off ? true : null }, l)));
    const max = h('input', { type: 'number', min: 1, max: 20, value: s.maxOpen, disabled: edit ? null : true }), per = h('input', { type: 'number', min: 0, max: 50, value: s.smallPerMonth ?? '', disabled: edit ? null : true });
    const bot = sel([['', 'Theo (the usual one)'], ...d.bots.filter((b) => b.code !== 'tech').map((b) => [b.code, b.name])], s.bot === 'tech' ? '' : s.bot);
    const billed = check('Small changes are billed', s.billed);
    if (!edit) billed.i.disabled = true;
    const step = h('select', { disabled: boss ? null : true, 'aria-label': 'Trust step' }, [[1, '1. MK sees everything first'], [2, '2. Read-backs go out without MK'], [3, '3. Not built yet', true], [4, '4. Not built yet', true]].map(([v, l, off]) => h('option', { value: v, selected: s.trustStep === v ? true : null, disabled: off ? true : null }, l)));
    const flip = () => x.modal({
      title: s.on ? 'Turn Requests Off?' : 'Turn Requests On?', sub: c.name,
      body: [h('p', {}, s.on ? 'The Requests tab goes away for this client. Nothing is deleted, and it comes back when you turn it on again.' : `A Requests tab appears in this client’s portal at once. ${d.approvers === 1 ? 'One person' : `${d.approvers} people`} can ask, say yes and approve; viewers only read. Nobody is emailed.`)],
      submitLabel: s.on ? 'Turn Off' : 'Turn On', onSubmit: () => save({ op: 'settings', on: !s.on }, s.on ? 'Requests are off.' : 'Requests are on.')
    });
    const met = (n, have, words) => h('li', { class: r.met[n] ? 'rq-met' : '' }, [h('b', {}, `Step ${n}: `), `${have} of ${r.need[n]} ${words}. ${r.met[n] ? (n === 2 ? 'Met.' : 'Met, but this step isn’t built yet.') : 'Not met yet.'}`]);
    fill(body, h('div', { class: 'rq rq-sites', 'data-tour': 'account-sites' }, [
      h('section', { class: 'card' }, [
        h('div', { class: 'rq-switch' }, [h('div', {}, [h('h2', {}, `Site requests are ${s.on ? 'on' : 'off'}`), h('p', { class: 'muted' }, s.on ? 'This client has a Requests tab in their portal.' : 'This client sees nothing about requests.')]), boss ? h('button', { class: `btn ${s.on ? 'btn-secondary' : 'btn-primary'}`, type: 'button', onclick: flip }, s.on ? 'Turn Off' : 'Turn On') : h('span', { class: 'muted' }, 'A super admin switches it.')]),
        h('div', { class: 'rq-set' }, [field('Open at one time', max, 'For each person, across all their accounts. More are accepted and wait in line.'), field('Who reads the requests', bot), field('Small changes a month', per, 'Empty: not counted. Only we see it.'), billed.el]),
        edit ? h('div', { class: 'rq-go' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => save({ op: 'settings', maxOpen: max.value, bot: bot.value, smallPerMonth: per.value, billed: billed.i.checked }, 'Saved.').catch(x.fail) }, 'Save')) : null
      ]),
      h('section', { class: 'card' }, [
        h('h2', { class: 'has-ico' }, withIcon('shield', 'Trust step', 18)), h('div', { class: 'rq-step' }, [step, boss ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => save({ op: 'settings', trustStep: Number(step.value) }, 'Saved.').catch(x.fail) }, 'Save') : null]),
        h('ul', { class: 'rq-record' }, [met(2, r.readbacks, 'read-backs MK sent just as they were drafted'), met(3, r.streak, 'small changes in a row with nothing undone, each live for a week'), met(4, r.streak, 'in a row')]),
        h('p', { class: 'muted' }, `An undone change goes back one step by itself.${r.across.length ? ` The record counts every account these people share: ${r.across.join(', ')}.` : ''}`),
        d.months.length ? h('table', { class: 'rq-months' }, [h('thead', {}, h('tr', {}, ['Month', 'Small', 'Live', 'Undone'].map((t) => h('th', {}, t)))), h('tbody', {}, d.months.map((m) => h('tr', {}, [h('td', {}, new Date(`${m.month}T12:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })), h('td', {}, String(m.small_used) + (s.smallPerMonth === null ? '' : ` of ${s.smallPerMonth}`)), h('td', {}, String(m.live)), h('td', {}, String(m.undone))])))]) : null
      ]),
      ...d.sites.map((t) => h('section', { class: 'card' }, [
        h('div', { class: 'rq-switch' }, [h('div', {}, [h('h2', {}, [t.name, t.active ? '' : ' ', t.active ? '' : x.badge('Hidden', 'archived')]), h('p', { class: 'muted' }, [h('a', { href: t.url, target: '_blank', rel: 'noopener noreferrer' }, t.url.replace(/^https:\/\//, '')), t.repo ? ` · ${t.repo}${t.folder ? `, folder ${t.folder}` : ''}` : ''])]), edit ? h('div', { class: 'rq-go' }, [small('Edit Site', () => siteForm(t)), small('Add a Page', () => pageForm(t, null))]) : null]),
        t.pages.length ? h('ul', { class: 'rq-pages' }, t.pages.map((p) => h('li', {}, [
          p.picture ? h('img', { src: `/api/request-view?page=${encodeURIComponent(p.id)}&v=${encodeURIComponent(p.pictureAt || '')}`, alt: `The ${p.title} page`, loading: 'lazy' }) : h('div', { class: 'rq-nopic' }, 'No picture'),
          h('div', { class: 'rq-main' }, [h('span', { class: 'rq-title' }, [h('b', {}, p.title), h('span', { class: 'muted' }, p.path), p.alwaysAsk ? x.badge('Always MK', 'gem') : null, p.active ? null : x.badge('Hidden', 'archived')]), p.safe ? h('span', {}, [h('b', {}, 'Safe: '), p.safe]) : null, p.askFirst ? h('span', {}, [h('b', {}, 'MK first: '), p.askFirst]) : null,
            edit ? h('div', { class: 'rq-go' }, [small('Edit Page', () => pageForm(t, p)), pictureButton(x, p.picture ? 'New Picture' : 'Add a Picture', shot(p))]) : null])
        ]))) : h('p', { class: 'muted' }, 'No pages yet. Clients choose from these.')
      ])),
      edit ? h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => siteForm(null) }, 'Add a Site') : null
    ]));
  };
  draw();
}
