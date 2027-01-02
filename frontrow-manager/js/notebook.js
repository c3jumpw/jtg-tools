/* Notebooks on CRM records and Work items (MK, Dec 23): the Notebook tab, a
 * notebook's own page (#/notebook/<id>/<page>) and the Notebooks menu page.
 *
 * + makes the entry's notebook with that kind of entry's starting pages. A
 * page is read as it is and tapped to write on (js/editor.js); it saves as
 * you type. Nothing here shows in anyone's activity or notifications. The
 * server decides who sees what (lib/notebooks.js). */

import { parse, render, setCheck, plainText } from './richtext.js';
import { pageEditor, labelOf } from './editor.js';
import { openPicture } from './description.js';
import { itemHead, moreMenu, toolButton } from './ui.js';
import { mkcId } from './mkc-id.js';
import { icon, withIcon } from './icons.js';
import { KINDS, KIND_KEYS, STATES, isBlank } from './notebook-kinds.js';

const API = '/api/notebooks';
const MAX_BYTES = 50 * 1024 * 1024;
const STATE_COLORS = { idea: '#8E6CEF', doing: '#E8870E', done: '#1F9254' };
const TAB = new Map(); // entry → the page open in its Notebook tab; there while this page is loaded
const RECENT = new Map(); // page id → what the server last said, to show at once while it's asked again

const clock = (iso) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(String(d).slice(0, 4) === String(new Date().getFullYear()) ? {} : { year: 'numeric' }) });
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} hr ago`;
  return day(new Date(iso).toLocaleDateString('en-CA'));
}
const size = (n) => (!n ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
const titleOf = (p) => p.title || 'Untitled';
const post = (x, body, extra) => x.api(API, { method: 'POST', body, ...extra });

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the older way */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:-9999px';
  document.body.append(ta); ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

/* ---------- files ---------- */

const EXT = { 'application/pdf': 'PDF', 'application/zip': 'ZIP', 'text/csv': 'CSV', 'text/plain': 'Text', 'text/markdown': 'Markdown' };
const extOf = (f) => EXT[f.type] || (/\.([a-z0-9]{1,8})$/i.exec(f.name || '') || [])[1]?.toUpperCase() || 'File';

/** A stored file in the page: a recording plays, a video shows, anything else opens or downloads. */
function fileCard(x, f, label) {
  const { h } = x;
  const link = h('a', { class: 'nb-file', href: f.url, target: '_blank', rel: 'noopener noreferrer' }, [
    h('span', { class: 'nb-file-ico' }, icon(/^audio\//.test(f.type) ? 'capture' : /^video\//.test(f.type) ? 'skip' : 'prompts', 20)),
    h('span', { class: 'nb-file-name' }, label), h('span', { class: 'nb-file-meta' }, [extOf(f), f.size ? ` · ${size(f.size)}` : ''])
  ]);
  if (/^audio\//.test(f.type)) return h('div', { class: 'nb-media' }, [link, h('audio', { controls: true, preload: 'none', src: f.url })]);
  if (/^video\//.test(f.type)) return h('div', { class: 'nb-media' }, [h('video', { controls: true, playsinline: true, preload: 'metadata', src: f.url }), link]);
  return link;
}

function codeTools(x, text, lang) {
  const { h } = x;
  return h('div', { class: 'rt-code-bar' }, [h('span', {}, lang || 'Code'), h('button', { class: 'nb-copy', type: 'button', onclick: async (e) => { const b = e.currentTarget; if (await copyText(text)) { b.lastChild.textContent = 'Copied'; setTimeout(() => { b.lastChild.textContent = 'Copy'; }, 1600); } } }, [icon('copy', 15), h('span', {}, 'Copy')])]);
}

/** A phone photo is made smaller first, and an iPhone's HEIC becomes a JPEG where the browser can read it. */
async function ready(file) {
  const heic = /^image\/hei[cf]$/.test(file.type) || /\.hei[cf]$/i.test(file.name || '');
  const big = file.type === 'image/jpeg' ? file.size > 1.5e6 : ['image/png', 'image/webp'].includes(file.type) && file.size > 8e6;
  if ((!heic && !big) || typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.87));
    return blob && (heic || blob.size < file.size) ? new File([blob], String(file.name || 'Photo').replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

async function upload(x, notebook, raw, onProgress) {
  const f = await ready(raw);
  if (f.size > MAX_BYTES) throw new Error(`${raw.name || 'That file'} is over 50 MB. Keep it in Google Drive and add a link to it.`);
  const start = await post(x, { op: 'file_start', notebook, name: f.name || 'File', type: f.type, size: f.size });
  await new Promise((done, no) => {
    const r = new XMLHttpRequest();
    r.open('PUT', start.uploadUrl);
    r.setRequestHeader('Content-Type', start.contentType);
    r.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(Math.min(99, Math.round((e.loaded / e.total) * 100))); };
    r.onload = () => (r.status >= 200 && r.status < 300 ? done() : no(new Error('The upload didn’t go through. Try again.')));
    r.onerror = () => no(new Error('The upload stopped. Check your connection and try again.'));
    r.send(f);
  });
  return (await post(x, { op: 'file_finish', notebook, file: start.file })).file;
}

/* ---------- the tabs on a record or a task ---------- */

const tabKey = (kind, ref) => `${kind}:${ref}`;

/**
 * The entry's page with a Notebook tab beside it: [the first tab | Notebook].
 * count: how many pages are written on, for the tab. The notebook loads when the tab is opened.
 */
export function withNotebook(x, { kind, ref, label, count, content }) {
  const { h } = x;
  const key = tabKey(kind, ref);
  const box = h('div', { class: 'nb-tab' });
  const first = h('div', {}, content);
  let loaded = false;
  const tab = (id, name, extra) => h('a', { href: '#', role: 'tab', 'data-tour': id === 'notebook' ? 'notebook-tab' : null, onclick: (e) => { e.preventDefault(); show(id); } }, [icon(id === 'notebook' ? 'notebook' : kind === 'item' ? 'work' : 'crm-tasks', 16), name, extra]);
  const main = tab('main', label);
  const note = tab('notebook', 'Notebook', count ? h('span', { class: 'tab-n', 'aria-label': `${count} ${count === 1 ? 'page' : 'pages'}` }, String(count)) : null);
  const show = (id) => {
    const nb = id === 'notebook';
    main.setAttribute('aria-selected', String(!nb)); note.setAttribute('aria-selected', String(nb));
    if (nb) { main.removeAttribute('aria-current'); note.setAttribute('aria-current', 'page'); } else { note.removeAttribute('aria-current'); main.setAttribute('aria-current', 'page'); }
    first.hidden = nb; box.hidden = !nb;
    if (nb) { if (!TAB.has(key)) TAB.set(key, null); if (!loaded) { loaded = true; openNotebook(x, box, { kind, ref, key }); } }
    else { flushAll(); TAB.delete(key); }
  };
  show(TAB.has(key) ? 'notebook' : 'main');
  return h('div', {}, [h('div', { class: 'tabs nb-tabs', role: 'tablist', 'aria-label': 'Sections' }, [main, note]), first, box]);
}

/* ---------- saving as you write ---------- */

const OPEN = new Set(); // pages with writing on the way to the server
function flushAll(closing = false) { for (const s of OPEN) s.flush(closing); }
if (typeof window !== 'undefined') {
  window.addEventListener('hashchange', () => flushAll());
  window.addEventListener('pagehide', () => flushAll(true));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushAll(true); });
  window.addEventListener('online', () => flushAll());
}
const draftKey = (id) => `nb.draft.${id}`;
const readDraft = (id) => { try { return JSON.parse(localStorage.getItem(draftKey(id)) || 'null'); } catch { return null; } };
const keepDraft = (id, d) => { try { if (d) localStorage.setItem(draftKey(id), JSON.stringify(d)); else localStorage.removeItem(draftKey(id)); } catch { /* storage is off: the next try still has it */ } };

/**
 * Sends a page's changes one save at a time, a second after the last key.
 * If the connection is gone the writing is kept in this browser and sent again.
 */
function saver(x, page, { say, onSaved, onClash }) {
  let want = {};
  let busy = null;
  let timer = null;
  let stopped = false;
  const pending = () => Object.keys(want).length > 0;
  async function run(closing) {
    clearTimeout(timer);
    if (busy) { await busy; if (pending() && !stopped) return run(closing); return; }
    if (!pending() || stopped) return;
    const sending = want;
    want = {};
    say('Saving…');
    busy = (async () => {
      try {
        const r = await post(x, { op: 'save', id: page.id, version: page.version, ...sending }, { keepalive: closing });
        Object.assign(page, sending, { version: r.page.version, updated_at: r.page.updated_at, blank: r.page.blank ?? page.blank });
        delete page.keep;
        keepDraft(page.id, null);
        say(pending() ? 'Saving…' : 'Saved');
        onSaved(r.page);
      } catch (e) {
        if (e && e.status === 409 && e.data && e.data.page) { stopped = true; onClash(e.data.page, { ...sending, ...want }); return; }
        want = { ...sending, ...want };
        keepDraft(page.id, { ...want, version: page.version, at: Date.now() });
        if (e && (e.status === 0 || e.status >= 500)) { say('Not saved yet. It’s kept on this device; trying again…', true); timer = setTimeout(() => run(), 8000); }
        else { say((e && e.message) || 'Not saved.', true); if (e && e.status === 401) x.fail(e); }
      }
    })();
    await busy;
    busy = null;
    if (!pending()) OPEN.delete(self);
  }
  const self = {
    change(set, soon = 1000) { Object.assign(want, set); OPEN.add(self); clearTimeout(timer); timer = setTimeout(() => run(), soon); if (soon) say('Writing…'); },
    flush: (closing) => run(closing),
    pending,
    resume(version) { stopped = false; page.version = version; }
  };
  return self;
}

/* ---------- a notebook ---------- */

/** Fills box with an entry's notebooks. at: { kind, ref } or { notebook, page }; full: on its own page. */
export async function openNotebook(x, box, at) {
  const { h, fill } = x;
  if (!box.childNodes.length) fill(box, h('div', { class: 'loading' }, 'Loading…'));
  let d;
  try { d = await x.api(at.notebook ? `${API}?notebook=${encodeURIComponent(at.notebook)}` : `${API}?kind=${at.kind}&ref=${encodeURIComponent(at.ref)}`); }
  catch (e) {
    if (e && e.status === 401) { x.fail(e); return null; }
    fill(box, h('div', { class: 'err-box', role: 'alert' }, (e && e.message) || 'The notebook didn’t load.'), h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => { fill(box); openNotebook(x, box, at); } }, 'Try Again'));
    return null;
  }
  if (!box.isConnected) return null;
  const view = notebookView(x, box, d, at);
  view.draw();
  return d;
}

function notebookView(x, box, d, at) {
  const { h, fill } = x;
  const me = x.me();
  const key = at.key || null;
  const kept = key ? TAB.get(key) : null;
  let bookId = (at.page && (d.notebooks.find((n) => n.pages.some((p) => p.id === at.page)) || {}).id) || d.open || (kept && kept.book) || (d.notebooks[0] || {}).id || null;
  if (!d.notebooks.some((n) => n.id === bookId)) bookId = (d.notebooks[0] || {}).id || null;
  let pageId = at.page || (kept && kept.page) || null;
  let leave = null; // closes the page that's open: saves it and takes its listeners off
  const folded = new Set();

  const book = () => d.notebooks.find((n) => n.id === bookId) || null;
  const pageIn = (id) => { for (const n of d.notebooks) { const p = n.pages.find((q) => q.id === id); if (p) return p; } return d.shown.find((p) => p.id === id) || null; };
  const childrenOf = (n, id) => n.pages.filter((p) => (p.parent_id || null) === id);
  const remember = () => { if (key) TAB.set(key, { book: bookId, page: pageId }); if (at.full && bookId) history.replaceState(null, '', `#/notebook/${bookId}${pageId ? `/${pageId}` : ''}`); };

  const pane = h('div', { class: 'nb-page' });
  const listBox = h('nav', { class: 'nb-list', 'aria-label': 'Pages' });
  const grid = h('div', { class: 'nb-grid' }, [listBox, pane]);
  const top = h('div', { class: 'nb-top' });
  const root = h('section', { class: `nb${at.full ? ' nb-full' : ''}`, 'aria-label': 'Notebook' }, [top, grid]);

  /** Asks for the notebooks again and redraws the list; the open page stays as it is. */
  async function refresh({ book: goBook, page: goPage } = {}) {
    try { d = await x.api(`${API}?kind=${d.entry.kind}&ref=${encodeURIComponent(d.entry.id)}`); } catch (e) { x.fail(e); return; }
    if (goBook !== undefined) bookId = goBook;
    if (!d.notebooks.some((n) => n.id === bookId)) bookId = (d.notebooks[0] || {}).id || null;
    if (!d.notebooks.length || !root.isConnected) { pageId = null; draw(); return; }
    if (goPage !== undefined) { drawTop(); await go(goPage); return; }
    draw({ keepPage: true });
  }
  const run = async (body, msg) => { try { const r = await post(x, body); if (msg) x.toast(msg); return r; } catch (e) { x.fail(e); return null; } };

  /* ----- nothing here yet ----- */

  function empty() {
    const make = async (e) => { const b = e.currentTarget; b.disabled = true; const r = await run({ op: 'create', kind: d.entry.kind, ref: d.entry.id }); if (r) await refresh({ book: r.id }); else b.disabled = false; };
    return h('div', { class: 'nb-start' }, [
      h('button', { class: 'nb-plus', type: 'button', 'aria-label': `Start the ${d.entry.one.toLowerCase()} notebook`, 'data-tour': 'notebook-start', onclick: make }, icon('plus', 30)),
      h('h2', {}, `Start the ${d.entry.one} Notebook`),
      h('p', { class: 'muted' }, 'Notes, meetings, files and plans worth keeping. Nothing here goes into the activity or sends a notification.'),
      h('div', { class: 'nb-starts' }, d.starts.map((t) => h('span', {}, t))),
      h('button', { class: 'btn btn-link', type: 'button', onclick: () => newBook(true) }, 'Start a Private One Instead'),
      oldNote(), linked()
    ]);
  }
  // The record's old notebook from before MKC Core, brought in with one tap (lib/notebook-import.js).
  const oldNote = () => {
    if (!d.old) return null;
    if (d.old.waiting) return h('p', { class: 'nb-old muted' }, 'This record’s old notebook is on its way here. Look again in a few minutes.');
    const btn = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => { btn.disabled = true; btn.textContent = 'Bringing it in…'; if (!(await bringOld())) { btn.disabled = false; btn.textContent = 'Bring It In'; } } }, 'Bring It In');
    return h('div', { class: 'note nb-old', 'data-tour': 'notebook-old' }, [h('span', {}, 'This record has an older notebook.'), btn]);
  };
  const bringOld = async () => {
    try {
      const r = await x.api('/api/notebooks', { method: 'POST', body: { op: 'bring_old', ref: d.entry.ref } });
      x.toast(r.status === 'running' ? 'It’s on its way. Look again in a minute.' : r.status === 'empty' ? 'Nobody had written in the old notebook, so there was nothing to bring.' : `Brought in ${r.pages} ${r.pages === 1 ? 'page' : 'pages'}${r.files_left ? `. ${r.files_left} ${r.files_left === 1 ? 'file' : 'files'} couldn’t be copied` : ''}.`);
      x.renderApp();
      return true;
    } catch (e) { x.fail(e); return false; }
  };

  /* ----- the notebooks at the top ----- */

  function drawTop() {
    const n = book();
    fill(top,
      h('div', { class: 'nb-books', role: 'group', 'aria-label': 'Notebooks' }, [
        ...d.notebooks.map((b) => h('button', { class: 'nb-book', type: 'button', 'aria-pressed': String(b.id === bookId), title: b.private ? (b.mine ? 'Only you can open this one' : `${b.owner}’s private notebook. Their account is off, so super admins can open it.`) : 'Everyone who can open this can see it', onclick: async () => { if (b.id === bookId) return; await shut(); bookId = b.id; pageId = null; draw(); } }, [icon(b.private ? 'lock' : 'notebook', 15), b.name])),
        h('button', { class: 'tool-btn nb-add-book', type: 'button', 'aria-label': 'Add another notebook', title: 'Add another notebook', 'data-tour': 'notebook-add', onclick: () => newBook() }, icon('plus', 18))
      ]),
      n ? moreMenu(x, 'More for this notebook', [
        { label: 'Export…', tour: 'notebook-export', onClick: () => exportDialog(null) },
        { label: 'Rename…', onClick: () => renameBook(n) },
        n.main ? null : n.private ? { label: 'Share It…', onClick: () => shareBook(n) } : n.mine ? { label: 'Make It Private', onClick: async () => { if (await run({ op: 'notebook', id: n.id, private: true }, 'Only you can open it now.')) refresh(); } } : null,
        { label: 'Pages Put Away…', onClick: () => awayDialog(n) },
        n.main && d.old && !d.old.waiting ? { label: 'Bring In the Old Notebook', onClick: async () => { await shut(); x.toast('Bringing it in…'); await bringOld(); } } : null,
        d.can_template ? { label: `Use as the ${d.entry.one} Template…`, onClick: () => templateDialog(n) } : null,
        d.can_template && d.own_template ? { label: `Back to the Built-In ${d.entry.one} Pages`, onClick: async () => { if (confirm(`New ${d.entry.one.toLowerCase()} notebooks will start with Core’s own pages again. Notebooks already made don’t change.`) && await run({ op: 'template', type: d.entry.type, reset: true }, 'Done.')) refresh(); } } : null,
        at.full ? { label: 'Copy Link', onClick: () => copyLink(null) } : { label: 'Open Full Page', href: `#/notebook/${n.id}${pageId ? `/${pageId}` : ''}` },
        { label: 'Put This Notebook Away', danger: true, onClick: async () => { if (!confirm(`Put away “${n.name}” and its ${n.pages.length} pages? Nothing is deleted.`)) return; await shut(); if (await run({ op: 'notebook', id: n.id, archived: true }, 'Put away.')) { undoAway(n); await refresh({ page: null }); } } }
      ], 'notebook-more') : null);
  }
  function undoAway(n) {
    // One tap brings it back while the page is open.
    const bar = h('div', { class: 'nb-note' }, [`“${n.name}” is put away. `, h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: async () => { bar.remove(); if (await run({ op: 'notebook', id: n.id, archived: false }, 'It’s back.')) refresh({ book: n.id }); } }, 'Bring It Back')]);
    setTimeout(() => root.before(bar), 0);
  }
  const copyLink = async (p) => { if (await copyText(`${location.origin}/#/notebook/${bookId}${p ? `/${p.id}` : ''}`)) x.toast('Link copied. It opens for people who can open this entry.'); };

  /* ----- the list of pages ----- */

  const stateDot = (s) => (s ? h('span', { class: 'nb-dot', style: `background:${STATE_COLORS[s]}`, title: STATES[s], role: 'img', 'aria-label': STATES[s] }) : null);
  function row(p, depth) {
    return h('button', { class: `nb-row${p.blank && !p.adds ? ' nb-new' : ''}`, type: 'button', 'data-page': p.id, style: depth ? `padding-left:${10 + depth * 18}px` : null, 'aria-current': p.id === pageId ? 'page' : null, onclick: () => go(p.id) }, [
      icon((KINDS[p.kind] || KINDS.page).icon, 16), h('span', { class: 'nb-row-t' }, titleOf(p)),
      p.pinned ? h('span', { class: 'nb-pin', title: 'Pinned' }, icon('tack', 13)) : null, p.met_on ? h('span', { class: 'nb-row-m' }, day(p.met_on)) : null, stateDot(p.state)
    ]);
  }
  function drawList() {
    const n = book();
    if (!n) { fill(listBox); return; }
    const out = [];
    const walk = (list, depth) => {
      for (const p of list) {
        const kids = childrenOf(n, p.id);
        if (p.adds && !depth) {
          const shutNow = folded.has(p.id);
          out.push(h('div', { class: 'nb-sec' }, [
            h('button', { class: 'nb-fold', type: 'button', 'aria-expanded': String(!shutNow), 'aria-label': `${shutNow ? 'Show' : 'Hide'} the pages in ${titleOf(p)}`, onclick: () => { if (shutNow) folded.delete(p.id); else folded.add(p.id); drawList(); } }, icon('next', 14)),
            h('button', { class: 'nb-sec-t', type: 'button', 'data-page': p.id, 'aria-current': p.id === pageId ? 'page' : null, onclick: () => go(p.id) }, [titleOf(p), kids.length ? h('span', { class: 'nb-n' }, String(kids.length)) : null]),
            h('button', { class: 'nb-sec-add', type: 'button', 'aria-label': `Add to ${titleOf(p)}`, title: `Add ${addWord(p.adds)}`, onclick: () => addPage(p.adds, p.id) }, icon('plus', 16))
          ]));
          if (!shutNow) walk(kids, 1);
        } else { out.push(row(p, depth)); walk(kids, depth + 1); }
      }
    };
    walk(childrenOf(n, null), 0);
    fill(listBox,
      n.missing.length ? h('div', { class: 'nb-hint' }, [
        h('p', {}, `This is a ${d.entry.one.toLowerCase()} now. Add the pages ${d.entry.one.toLowerCase()} notebooks start with? (${n.missing.join(', ')})`),
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async () => { if (await run({ op: 'missing', id: n.id }, 'Pages added.')) refresh(); } }, 'Add Them'),
        h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: async () => { if (await run({ op: 'as_is', id: n.id })) refresh(); } }, 'No Thanks')
      ]) : null,
      h('div', { class: 'nb-rows' }, out),
      addMenu(null, 'Add a Page'),
      d.shown.length ? h('div', { class: 'nb-group' }, [h('div', { class: 'nb-label' }, 'Kept on Another Entry'), ...d.shown.map((p) => h('button', { class: 'nb-row', type: 'button', 'data-page': p.id, 'aria-current': p.id === pageId ? 'page' : null, onclick: () => go(p.id) }, [icon((KINDS[p.kind] || KINDS.page).icon, 16), h('span', { class: 'nb-row-t' }, [titleOf(p), h('small', {}, p.entry.name)]), p.met_on ? h('span', { class: 'nb-row-m' }, day(p.met_on)) : null]))]) : null,
      linked(),
      mkcId(x, n.mkc_id, 'Notebook')
    );
  }
  function linked() {
    if (!d.linked.length) return null;
    return h('div', { class: 'nb-group' }, [h('div', { class: 'nb-label' }, 'Linked Notebooks'), ...d.linked.map((n) => h('a', { class: 'nb-row', href: `#/notebook/${n.id}` }, [icon('notebook', 16), h('span', { class: 'nb-row-t' }, [n.entry.name, h('small', {}, `${n.name} · ${n.pages} ${n.pages === 1 ? 'page' : 'pages'}`)])]))]);
  }
  const addWord = (kind) => ({ page: 'a page', meeting: 'a meeting', plan: 'a plan', process: 'a process', prompt: 'a prompt', media: 'media & copy' }[kind] || 'a page');
  /** + and the kinds of page. */
  function addMenu(parent, label) {
    const menu = h('details', { class: 'wk-more nb-addmenu', 'data-tour': parent ? null : 'notebook-page' }, [
      h('summary', { class: 'nb-addpage' }, [icon('plus', 16), label]),
      h('div', { class: 'wk-more-menu nb-kinds', role: 'menu' }, KIND_KEYS.map((k) => h('button', { type: 'button', role: 'menuitem', class: 'wk-menu-item', onclick: () => { menu.open = false; addPage(k, parent); } }, [icon(KINDS[k].icon, 18), h('span', {}, [h('b', {}, KINDS[k].label), h('small', {}, KINDS[k].about)])])))
    ]);
    return menu;
  }
  async function addPage(kind, parent) {
    await shut();
    const r = await run({ op: 'page', notebook: bookId, kind, parent, ...(kind === 'meeting' ? { met_on: today() } : {}) });
    if (!r) return;
    RECENT.set(r.page.id, { page: r.page, entry: d.entry, notebook: { id: bookId, private: book().private } });
    if (parent) folded.delete(parent);
    try { d = await x.api(`${API}?kind=${d.entry.kind}&ref=${encodeURIComponent(d.entry.id)}`); } catch { /* the page still opens */ }
    pageId = null;
    await go(r.page.id, { write: true });
  }

  /* ----- going to a page ----- */

  const narrow = () => root.offsetWidth < 720;
  /** On a phone the page takes the list's place, with its title at the top of the screen. */
  function toTop() { const host = root.closest('.wk-panel') || window; const gap = host === window ? 66 : 12; host.scrollBy({ top: root.getBoundingClientRect().top - (host === window ? 0 : host.getBoundingClientRect().top) - gap }); }
  async function shut() { if (leave) { const l = leave; leave = null; await l(); } }
  async function go(id, { write = false } = {}) {
    if (id && id === pageId && leave && !write) { root.classList.add('nb-open'); return; }
    await shut();
    pageId = id;
    root.classList.toggle('nb-open', Boolean(id));
    remember();
    drawList();
    if (!id) { fill(pane, home()); return; }
    leave = await pageView(id, { write });
    if (pageId === id && narrow() && !write) toTop();
  }
  /** What the page side shows on a wide screen before a page is chosen. */
  function home() {
    const n = book();
    const done = n.pages.filter((p) => !p.blank).sort((a, b) => Number(b.pinned) - Number(a.pinned) || String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 8);
    return h('div', { class: 'nb-home' }, [
      done.length ? [h('h3', {}, 'Latest'), h('div', { class: 'nb-cards' }, done.map((p) => h('button', { class: 'nb-card', type: 'button', onclick: () => go(p.id) }, [h('span', { class: 'nb-card-k' }, [icon((KINDS[p.kind] || KINDS.page).icon, 15), KINDS[p.kind].label === 'Blank Page' ? 'Page' : KINDS[p.kind].label, stateDot(p.state)]), h('b', {}, titleOf(p)), h('small', {}, `${ago(p.updated_at)}${p.by ? ` · ${p.by}` : ''}`)])))] : h('p', { class: 'muted' }, 'Choose a page to write on, or add one. Pages nobody has written on stay out of search and exports.'),
      n.private ? h('p', { class: 'nb-who' }, [icon('lock', 14), n.mine ? ' Only you can open this notebook.' : ` ${n.owner}’s private notebook. Their account is off.`]) : null
    ].flat());
  }

  /* ----- one page ----- */

  async function pageView(id, { write }) {
    let got = RECENT.get(id);
    if (!got) fill(pane, h('div', { class: 'loading' }, 'Loading…'));
    if (!got) { try { got = await x.api(`${API}?page=${encodeURIComponent(id)}`); } catch (e) { if (pageId === id) fill(pane, h('div', { class: 'err-box', role: 'alert' }, (e && e.message) || 'The page didn’t load.'), h('button', { class: 'btn btn-link', type: 'button', onclick: () => go(null) }, 'Back to the Pages')); return null; } }
    else if (!write) {
      // Shown at once, then checked for anything newer.
      x.api(`${API}?page=${encodeURIComponent(id)}`).then((now) => { RECENT.set(id, now); if (pageId === id && !editor && !keep.pending() && now.page.version > page.version) { Object.assign(page, now.page); drawPage(); } else if (pageId === id) Object.assign(page.files, now.page.files); }).catch(() => {});
    }
    if (pageId !== id || !root.isConnected) return null;
    RECENT.set(id, got);
    const { page } = got;
    const away = got.notebook.id !== bookId; // it lives in another entry's notebook
    let editor = null;
    const status = h('span', { class: 'nb-status', role: 'status' });
    const editedAt = h('span', {});
    const say = (t, bad) => { status.textContent = t; status.classList.toggle('nb-bad', Boolean(bad)); editedAt.hidden = Boolean(t); };
    const edited = () => (page.blank ? '' : `Edited ${ago(page.updated_at)}${page.by ? ` by ${page.by}` : ''}`);
    const inList = () => pageIn(id);
    const sync = () => { const p = inList(); if (p) Object.assign(p, { title: page.title, kind: page.kind, state: page.state, met_on: page.met_on, pinned: page.pinned, blank: page.blank, updated_at: page.updated_at, by: me.fullName || p.by }); drawList(); };
    const keep = saver(x, page, {
      say,
      onSaved: () => { page.by = me.fullName || page.by; sync(); },
      onClash: (theirs, mine) => clash(theirs, mine)
    });

    const title = h('textarea', { class: 'nb-title', rows: 1, maxlength: 200, placeholder: KINDS[page.kind].label === 'Blank Page' ? 'Page title' : `${KINDS[page.kind].label} title`, 'aria-label': 'Page title', value: page.title });
    const fit = () => { title.style.height = 'auto'; title.style.height = `${title.scrollHeight}px`; };
    title.addEventListener('input', () => { if (/\n/.test(title.value)) title.value = title.value.replace(/\n/g, ' '); fit(); keep.change({ title: title.value }); });
    title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (editor) editor.focus(); else edit(); } else if (e.key === 'Escape') { e.stopPropagation(); title.blur(); } });

    const slot = h('div', { class: 'nb-body' });
    const tools = h('div', { class: 'nb-tools' });
    const meta = h('div', { class: 'nb-meta' });
    const notice = h('div', {});
    const under = h('div', {});
    const extra = h('div', {});

    function drawMeta() {
      const state = h('select', { class: 'nb-state', 'aria-label': 'Status', style: page.state ? `border-color:${STATE_COLORS[page.state]};color:${STATE_COLORS[page.state]}` : null, value: page.state || '', onchange: (e) => { page.state = e.target.value || null; keep.change({ state: page.state }, 0); drawMeta(); } }, [h('option', { value: '' }, 'No Status'), ...Object.entries(STATES).map(([v, l]) => h('option', { value: v }, l))]);
      const kind = h('select', { class: 'nb-state', 'aria-label': 'Kind of page', value: page.kind, onchange: (e) => changeKind(e.target.value) }, KIND_KEYS.map((k) => h('option', { value: k }, KINDS[k].label === 'Blank Page' ? 'Page' : KINDS[k].label)));
      const inSection = inList() && inList().adds;
      fill(meta,
        inSection ? null : kind, inSection ? null : state,
        page.kind === 'meeting' && !inSection ? h('label', { class: 'nb-date' }, ['Held ', h('input', { type: 'date', value: page.met_on || '', 'aria-label': 'Date of the meeting', onchange: (e) => { page.met_on = e.target.value || null; keep.change({ met_on: page.met_on }, 0); } })]) : null,
        away ? h('a', { class: 'nb-from', href: `#/notebook/${got.notebook.id}/${id}` }, `Kept on ${got.entry.name}`) : null,
        h('span', { class: 'nb-edited' }, [editedAt, status]), mkcId(x, page.mkc_id));
      editedAt.textContent = edited();
    }
    async function changeKind(k) {
      if (keep.pending()) await keep.flush();
      const r = await run({ op: 'save', id, version: page.version, kind: k });
      if (!r) { drawMeta(); return; }
      page.kind = k;
      if (r.page.body !== undefined) page.body = r.page.body;
      if (r.page.version) page.version = r.page.version;
      sync(); drawPage();
    }

    function drawTools() {
      const canCopy = page.kind === 'prompt' && page.body.trim();
      fill(tools,
        h('button', { class: 'btn btn-link btn-sm nb-back', type: 'button', onclick: () => go(null) }, [icon('prev', 16), 'Pages']),
        h('span', { class: 'nb-gap' }),
        canCopy && !editor ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', 'data-tour': 'notebook-copy', onclick: async () => { if (await copyText(page.body)) x.toast('Prompt copied.'); } }, withIcon('copy', 'Copy Prompt')) : null,
        editor ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => finish() }, 'Done') : h('button', { class: `btn ${canCopy ? 'btn-secondary' : 'btn-primary'} btn-sm`, type: 'button', onclick: () => edit() }, 'Edit'),
        moreMenu(x, 'More for this page', [
          { label: 'Export This Page…', onClick: () => exportDialog(id) },
          { label: page.pinned ? 'Unpin' : 'Pin', onClick: () => { page.pinned = !page.pinned; keep.change({ pinned: page.pinned }, 0); x.toast(page.pinned ? 'Pinned: it’s at the top of Notebooks too.' : 'Unpinned.'); drawTools(); } },
          page.has_versions || !page.blank ? { label: 'Past Versions…', tour: 'notebook-versions', onClick: () => versionsDialog() } : null,
          { label: 'Copy the Text', onClick: async () => { if (await copyText(`# ${titleOf(page)}\n\n${page.body}`)) x.toast('Copied, with its formatting as Markdown.'); } },
          { label: 'Copy Link', onClick: () => copyLink(page) },
          away ? null : { label: 'Move…', onClick: () => moveDialog() },
          away ? null : { label: 'Duplicate', onClick: async () => { if (keep.pending()) await keep.flush(); const r = await run({ op: 'copy', id }, 'Copy made.'); if (r) refresh({ page: r.page.id }); } },
          book().private && !away ? null : { label: 'Show on Another Entry…', onClick: () => showDialog() },
          away ? null : { label: 'Put Away', danger: true, onClick: async () => { const kids = childrenOf(book(), id).length; if (!confirm(`Put away “${titleOf(page)}”${kids ? ` and the ${kids} ${kids === 1 ? 'page' : 'pages'} under it` : ''}? You can bring it back from the notebook’s ⋯ menu.`)) return; await shut(); if (await run({ op: 'archive', id, archived: true }, 'Put away.')) refresh({ page: null }); } }
        ], 'notebook-page-more'));
    }

    function read() {
      const p = inList();
      const blank = isBlank(page);
      if (blank && !page.body.trim()) {
        const section = p && p.adds;
        fill(slot, page.hint || section ? h('p', { class: 'nb-hintline' }, page.hint) : null, h('button', { class: section ? 'btn btn-link btn-sm' : 'rt-empty', type: 'button', onclick: () => edit() }, section ? 'Write a Note Here' : 'Tap to write'));
        return;
      }
      const view = h('div', { class: 'rt rt-tap' }, render(h, parse(page.body), {
        files: page.files || {}, onPicture: (s, all) => openPicture(x, s, all), fileCard: (f, label) => fileCard(x, f, label), codeTools: (t, l) => codeTools(x, t, l),
        onCheck: (n, on) => { page.body = setCheck(page.body, n, on); keep.change({ body: page.body }, 300); read(); }
      }));
      view.addEventListener('click', (e) => {
        if (e.target.closest('a, button, input, label, audio, video, .rt-table, pre') || String(window.getSelection() || '').trim()) return;
        edit((e.target.closest('li, p, h3, h4, h5, td, th, figcaption') || {}).textContent);
      });
      fill(slot, blank && page.hint ? h('p', { class: 'nb-hintline' }, page.hint) : null, view);
    }
    function edit(near) {
      if (editor) return;
      editor = pageEditor(x, {
        text: page.body, files: page.files || {}, label: titleOf(page),
        placeholder: page.kind === 'prompt' ? 'Paste or write the prompt here. Copy gives it back just like this.' : page.hint || 'Write here, or type / to add something.',
        upload: (f, on) => upload(x, page.notebook_id, f, on).then((file) => { page.files = { ...page.files, [file.id]: file }; return file; }),
        onInput: () => { page.body = editor.value(); keep.change({ body: page.body }); },
        onDone: () => finish()
      });
      fill(slot, editor.el);
      drawTools();
      editor.focus(near ? String(near).trim().slice(0, 40) : '');
    }
    async function finish() {
      if (!editor) return;
      const e = editor;
      if (e.busy()) { say('Finishing the upload…'); await e.settled(); }
      page.body = e.value();
      e.close();
      editor = null;
      keep.flush();
      drawTools(); read(); drawExtra();
    }

    /** Someone else saved this page while it was being written on. */
    function clash(theirs, mine) {
      const name = theirs.by || 'Someone';
      const use = (which) => async () => {
        fill(notice);
        const wasEditing = Boolean(editor);
        if (editor) { editor.close(); editor = null; }
        if (which === 'theirs') { Object.assign(page, theirs); title.value = page.title; fit(); keep.resume(theirs.version); say(''); keepDraft(id, null); drawPage(); }
        else { Object.assign(page, theirs, mine); keep.resume(theirs.version); keep.change({ ...mine, keep: true }, 0); drawPage(); if (wasEditing) edit(); }
      };
      say('Not saved', true);
      fill(notice, h('div', { class: 'nb-clash', role: 'alert' }, [
        h('p', {}, [h('b', {}, `${name} changed this page while you were writing.`), ' Keep yours and theirs goes to Past Versions, or use theirs.']),
        h('div', { class: 'nb-clash-b' }, [h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: use('mine') }, 'Keep Mine'), h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: use('theirs') }, 'Use Theirs'), h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: async () => { if (await copyText(mine.body || '')) x.toast('Yours is copied.'); } }, 'Copy Mine')])
      ]));
    }

    /** Under the writing: the pages under this one, a meeting's transcript, where else it shows. */
    function drawExtra() {
      const n = away ? null : book();
      const p = n && n.pages.find((q) => q.id === id);
      const kids = n ? childrenOf(n, id) : [];
      const depth = (() => { let k = 0; for (let q = p; q && q.parent_id; q = n.pages.find((z) => z.id === q.parent_id)) k += 1; return k; })();
      fill(under, p && depth < 2 && (kids.length || p.adds) ? h('div', { class: 'nb-under' }, [
        kids.length ? h('div', { class: 'nb-cards' }, kids.map((k) => h('button', { class: 'nb-card', type: 'button', onclick: () => go(k.id) }, [h('span', { class: 'nb-card-k' }, [icon(KINDS[k.kind].icon, 15), k.met_on ? day(k.met_on) : KINDS[k.kind].label === 'Blank Page' ? 'Page' : KINDS[k.kind].label, stateDot(k.state)]), h('b', {}, titleOf(k)), h('small', {}, k.blank ? 'Not started' : `${ago(k.updated_at)}${k.by ? ` · ${k.by}` : ''}`)]))) : null,
        p.adds ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => addPage(p.adds, id) }, `+ Add ${addWord(p.adds)}`) : addMenu(id, 'Add a Page Under This')
      ]) : p && depth < 2 && !p.adds && !p.blank ? h('div', { class: 'nb-under' }, addMenu(id, 'Add a Page Under This')) : null);
      fill(extra,
        page.kind === 'meeting' && !(p && p.adds) ? transcript() : null,
        page.shown_on && page.shown_on.length ? h('p', { class: 'nb-shown' }, ['Also shows on ', ...page.shown_on.flatMap((e, k) => [k ? ', ' : '', h('a', { href: e.href }, e.name), ' ', h('button', { class: 'nb-unshow', type: 'button', 'aria-label': `Stop showing it on ${e.name}`, title: 'Stop showing it there', onclick: async () => { if (await run({ op: 'show', page: id, kind: e.kind, ref: e.id, on: false }, 'It doesn’t show there any more.')) { page.shown_on = page.shown_on.filter((z) => z.id !== e.id); drawExtra(); } } }, icon('close', 12))])]) : null);
    }
    function transcript() {
      const has = page.transcript && page.transcript.trim();
      const write = () => {
        const ta = h('textarea', { rows: 10, value: page.transcript || '', placeholder: 'Paste the transcript here.', 'aria-label': 'Transcript' });
        x.modal({ title: 'Transcript', sub: 'Kept folded under the notes, and found by search.', body: ta, onSubmit: async () => { const r = await post(x, { op: 'save', id, version: page.version, transcript: ta.value }); page.transcript = ta.value.trim(); page.version = r.page.version; if (r.page.blank !== undefined) page.blank = r.page.blank; sync(); drawExtra(); drawTools(); } });
      };
      if (!has) return h('button', { class: 'wk-chip', type: 'button', onclick: write }, '+ Transcript');
      return h('details', { class: 'nb-transcript' }, [
        h('summary', {}, [h('b', {}, 'Transcript'), h('span', { class: 'muted' }, ` ${page.transcript.split(/\s+/).length.toLocaleString('en-US')} words`)]),
        h('div', { class: 'nb-transcript-t' }, page.transcript),
        h('div', { class: 'nb-transcript-b' }, [
          h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: (e) => draftDialog(e.currentTarget) }, withIcon('spark', 'Draft Notes From It')),
          h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: write }, 'Change')
        ])
      ]);
    }
    async function draftDialog(btn) {
      btn.disabled = true;
      const r = await run({ op: 'draft', id });
      btn.disabled = false;
      if (!r) return;
      const ta = h('textarea', { rows: 14, value: r.text, 'aria-label': 'Drafted notes' });
      x.modal({ title: 'Drafted Notes', sub: 'Read them over and change what you like. Nothing is saved until you add them.', body: ta, submitLabel: isBlank(page) || !page.body.trim() ? 'Use These' : 'Add to the Page', onSubmit: async () => {
        if (editor) await finish();
        const body = isBlank({ ...page, transcript: '' }) ? ta.value : `${page.body}\n\n${ta.value}`;
        const s = await post(x, { op: 'save', id, version: page.version, body });
        page.body = body.trim(); page.version = s.page.version; page.blank = false;
        sync(); drawPage();
      } });
    }

    async function versionsDialog() {
      if (keep.pending()) await keep.flush();
      let v;
      try { v = await x.api(`${API}?view=versions&page=${id}`); } catch (e) { x.fail(e); return; }
      if (!v.versions.length) { x.toast('No past versions yet. One is kept about every ten minutes of writing.'); return; }
      let at2 = v.versions[0];
      const view = h('div', { class: 'nb-ver-view rt' });
      const list = h('div', { class: 'nb-ver-list' });
      const show = (one) => { at2 = one; fill(list, v.versions.map((k) => h('button', { type: 'button', class: 'nb-row', 'aria-current': k === at2 ? 'true' : null, onclick: () => show(k) }, h('span', { class: 'nb-row-t' }, [x.fmtDate(k.at), h('small', {}, k.by)])))); fill(view, one.title !== page.title ? h('p', { class: 'muted' }, `Title then: ${one.title || 'Untitled'}`) : null, render(h, parse(one.body), { files: page.files || {}, fileCard: (f, l) => fileCard(x, f, l) }), one.body.trim() ? null : h('p', { class: 'muted' }, 'Nothing on the page then.')); };
      show(at2);
      const bodyBox = h('div', { class: 'nb-ver' }, [list, view]);
      x.modal({ title: 'Past Versions', sub: `${titleOf(page)}. Putting one back keeps what’s there now as a version too.`, body: bodyBox, submitLabel: 'Put This One Back', cancelLabel: 'Close', onSubmit: async () => {
        if (editor) { editor.close(); editor = null; }
        const r = await post(x, { op: 'save', id, version: page.version, title: at2.title, body: at2.body, keep: true });
        page.title = at2.title; page.body = at2.body; page.version = r.page.version; title.value = page.title; fit(); sync();
        const now = await x.api(`${API}?page=${id}`).catch(() => null);
        if (now) { page.files = now.page.files; page.has_versions = true; }
        drawPage(); x.toast('Put back.');
      } });
      bodyBox.closest('.modal').classList.add('nb-wide');
    }

    function moveDialog() {
      const n = book();
      const below = (pid) => childrenOf(n, pid).flatMap((k) => [k.id, ...below(k.id)]);
      const not = new Set([id, ...below(id)]);
      const opts = [];
      const walk = (pid, depth) => childrenOf(n, pid).forEach((k) => { if (not.has(k.id)) return; if (depth < 2) opts.push([k.id, `${'   '.repeat(depth)}${titleOf(k)}`]); walk(k.id, depth + 1); });
      walk(null, 0);
      const p = inList();
      const parent = h('select', { value: p.parent_id || '' }, [h('option', { value: '' }, 'No page (top of the notebook)'), ...opts.map(([v, l]) => h('option', { value: v }, l))]);
      const after = h('select', {});
      const places = () => { const kids = childrenOf(n, parent.value || null).filter((k) => k.id !== id); fill(after, h('option', { value: '' }, 'First'), kids.map((k) => h('option', { value: k.id }, `After ${titleOf(k)}`))); const all = childrenOf(n, p.parent_id || null); const i = all.findIndex((k) => k.id === id); after.value = (parent.value || null) === (p.parent_id || null) ? (i > 0 ? all[i - 1].id : '') : (kids.length ? kids[kids.length - 1].id : ''); };
      parent.addEventListener('change', places); places();
      x.modal({ title: 'Move the Page', body: [x.field('Under', parent), x.field('Place', after)], submitLabel: 'Move', onSubmit: async () => { await post(x, { op: 'move', id, parent: parent.value || null, after: after.value || null }); await refresh(); drawExtra(); } });
    }

    function showDialog() {
      const input = h('input', { type: 'search', placeholder: 'Find a record or a task', 'aria-label': 'Find a record or a task', autocomplete: 'off' });
      const out = h('div', { class: 'nb-find' }, h('p', { class: 'muted' }, 'Type two letters or more.'));
      let timer = null;
      let asked = 0;
      const add = async (kind, ref) => { const r = await run({ op: 'show', page: id, kind, ref, on: true }, 'It shows there too now.'); if (r) { page.shown_on = [...(page.shown_on || []).filter((e) => e.id !== r.entry.id), r.entry]; close(); drawExtra(); } };
      const look = async () => {
        const q = input.value.trim();
        if (q.length < 2) return;
        const mine = ++asked;
        const r = await x.api(`/api/work?view=search&q=${encodeURIComponent(q)}`).catch(() => null);
        if (mine !== asked || !r) return;
        const rows = [...r.sales.map((s) => ['record', s.id, s.name, s.one]), ...r.work.map((w) => ['item', w.id, w.title, w.where])].filter(([, ref]) => ref !== d.entry.ref);
        fill(out, rows.length ? rows.map(([k, ref, name, what]) => h('button', { type: 'button', class: 'nb-row', onclick: () => add(k, ref) }, h('span', { class: 'nb-row-t' }, [name, h('small', {}, what)]))) : h('p', { class: 'muted' }, `Nothing matches “${q}”.`));
      };
      input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(look, 250); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); look(); } });
      const close = x.modal({ title: 'Show on Another Entry', sub: 'It stays one page, kept here. Changes show in both places.', body: [input, out], submitLabel: 'Done', cancel: false, onSubmit: () => {} });
    }

    function drawPage() {
      title.value = page.title;
      drawMeta(); drawTools(); if (!editor) read(); drawExtra();
      requestAnimationFrame(fit);
    }
    fill(pane, h('article', { class: 'nb-article', 'data-kind': page.kind }, [tools, notice, title, meta, slot, extra, under]));
    drawPage();

    // Writing from this device that never reached the server.
    const draft = readDraft(id);
    if (draft && !(draft.body !== undefined && draft.body === page.body) && !(draft.body === undefined && draft.title === page.title)) {
      fill(notice, h('div', { class: 'nb-clash' }, [
        h('p', {}, `There’s writing on this device from ${day(new Date(draft.at).toLocaleDateString('en-CA'))}, ${clock(draft.at)} that wasn’t saved.`),
        h('div', { class: 'nb-clash-b' }, [
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => { fill(notice); const { version, at: when, keep: k, ...mine } = draft; Object.assign(page, mine); keep.change({ ...mine, keep: true }, 0); drawPage(); } }, 'Put It Back'),
          h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => { keepDraft(id, null); fill(notice); } }, 'Discard')
        ])
      ]));
    } else if (draft) keepDraft(id, null);

    if (write) { if (page.title) edit(); else title.focus(); if (!page.title && !editor) edit(''); if (!page.title) title.focus({ preventScroll: true }); }

    return async () => {
      if (editor) { const e = editor; if (e.busy()) { x.toast('Finishing the upload first…'); await e.settled(); } page.body = e.value(); e.close(); editor = null; }
      if (keep.pending()) await keep.flush();
    };
  }

  /* ----- pop-ups for the notebook ----- */

  function newBook(only = false) {
    const name = h('input', { type: 'text', maxlength: 120, placeholder: 'My Notes' });
    const who = h('select', { value: 'me' }, [h('option', { value: 'me' }, 'Only me'), h('option', { value: 'all' }, 'Everyone who can open this')]);
    const start = h('select', { value: 'blank' }, [h('option', { value: 'blank' }, 'One blank page'), h('option', { value: 'starts' }, `The ${d.entry.one.toLowerCase()} pages (${d.starts.join(', ')})`)]);
    x.modal({
      title: only ? 'A Private Notebook' : 'Add Another Notebook', sub: `Beside ${d.notebooks.length ? 'the others' : 'the shared one'} on ${d.entry.name}.`,
      body: [x.field('Name', name, null, '(optional)'), x.field('Who can open it', who, 'You can share a private notebook later.'), x.field('Start with', start)], submitLabel: 'Add',
      onSubmit: async () => { const r = await post(x, { op: 'create', kind: d.entry.kind, ref: d.entry.id, private: who.value === 'me', title: name.value.trim(), ...(start.value === 'starts' ? { starts: true } : { blank: true }) }); await shut(); await refresh({ book: r.id, page: null }); }
    });
  }
  function renameBook(n) {
    const name = h('input', { type: 'text', maxlength: 120, value: n.title, placeholder: n.name });
    x.modal({ title: 'Rename the Notebook', body: x.field('Name', name, n.main ? `Leave it empty and it’s named for what it’s on: “${d.entry.one} Notebook”.` : null), onSubmit: async () => { await post(x, { op: 'notebook', id: n.id, title: name.value.trim() }); refresh(); } });
  }
  function shareBook(n) {
    x.modal({ title: `Share “${n.name}”?`, body: h('p', {}, `Everyone who can open ${d.entry.name} will see its ${n.pages.length} ${n.pages.length === 1 ? 'page' : 'pages'} and can write in them.`), submitLabel: 'Share It', onSubmit: async () => { await post(x, { op: 'notebook', id: n.id, private: false }); x.toast('Shared.'); refresh(); } });
  }
  function templateDialog(n) {
    const text = h('input', { type: 'checkbox' });
    x.modal({ title: `Use These Pages for Every New ${d.entry.one} Notebook?`, sub: 'Notebooks already made don’t change.', body: [h('ul', { class: 'nb-tpl' }, childrenOf(n, null).map((p) => h('li', {}, titleOf(p)))), h('label', { class: 'check-row' }, [text, ' Keep what’s written on them too'])], submitLabel: 'Use These', onSubmit: async () => { await post(x, { op: 'template', id: n.id, with_text: text.checked }); x.toast(`New ${d.entry.one.toLowerCase()} notebooks start with these.`); refresh(); } });
  }
  async function awayDialog(n) {
    let r;
    try { r = await x.api(`${API}?view=away&notebook=${n.id}`); } catch (e) { x.fail(e); return; }
    if (!r.pages.length) { x.toast('No pages are put away.'); return; }
    const list = h('div', { class: 'nb-find' }, r.pages.map((p) => h('div', { class: 'nb-awayrow' }, [h('span', { class: 'nb-row-t' }, [titleOf(p), h('small', {}, `Put away ${ago(p.archived_at)}`)]), h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async (e) => { e.currentTarget.disabled = true; if (await run({ op: 'archive', id: p.id, archived: false }, 'It’s back.')) { close(); refresh({ page: p.id }); } } }, 'Bring Back')])));
    const close = x.modal({ title: 'Pages Put Away', body: list, submitLabel: 'Done', cancel: false, onSubmit: () => {} });
  }

  /** Export: a page, a section, or whichever pages are ticked, as PDF, HTML or Markdown. */
  async function exportDialog(only) {
    const n = book();
    if (OPEN.size) flushAll();
    const written = (p) => !p.blank;
    const some = (p) => written(p) || childrenOf(n, p.id).some(some);
    const pages = [];
    const walk = (pid, depth) => childrenOf(n, pid).forEach((p) => { if (some(p)) { pages.push({ p, depth }); walk(p.id, depth + 1); } });
    walk(null, 0);
    if (only && !pages.some((e) => e.p.id === only)) { x.toast('There’s nothing on this page to export yet.'); return; }
    if (!pages.length) { x.toast('There’s nothing written in this notebook yet.'); return; }
    const below = (pid) => childrenOf(n, pid).flatMap((k) => [k.id, ...below(k.id)]);
    const first = only ? new Set([only, ...below(only)]) : new Set(pages.map((e) => e.p.id));
    const ticks = new Map();
    const count = h('p', { class: 'muted', role: 'status' });
    const recount = () => { const k = pages.filter((e) => ticks.get(e.p.id).checked && written(e.p)).length; count.textContent = k === 1 ? '1 page' : `${k} pages`; };
    const list = h('div', { class: 'nb-ticks' }, pages.map(({ p, depth }) => {
      const t = h('input', { type: 'checkbox', checked: first.has(p.id), onchange: () => { below(p.id).forEach((k) => { if (ticks.has(k)) ticks.get(k).checked = t.checked; }); recount(); } });
      ticks.set(p.id, t);
      return h('label', { class: 'check-row', style: depth ? `padding-left:${depth * 22}px` : null }, [t, h('span', { class: p.adds ? 'nb-tick-sec' : null }, titleOf(p))]);
    }));
    const all = h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => { const on = [...ticks.values()].some((t) => !t.checked); ticks.forEach((t) => { t.checked = on; }); recount(); } }, 'All or None');
    let how = x.readPref('nb.export') || 'pdf';
    const forms = [['pdf', 'PDF', 'To read, print or send'], ['html', 'HTML', 'A web page in one file'], ['md', 'Markdown', 'Plain text, for AI tools and other apps']];
    const pick = h('div', { class: 'nb-forms', role: 'radiogroup', 'aria-label': 'Format' }, forms.map(([v, l, about]) => h('button', { type: 'button', role: 'radio', class: 'nb-form', 'aria-checked': String(v === how), onclick: (e) => { how = v; pick.querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', String(b === e.currentTarget))); } }, [h('b', {}, l), h('small', {}, about)])));
    const files = h('input', { type: 'checkbox' });
    const scripts = h('input', { type: 'checkbox' });
    const meetings = pages.some((e) => e.p.kind === 'meeting');
    recount();
    x.modal({
      title: 'Export', sub: `${d.entry.name} · ${n.name}`,
      body: [pick, h('div', { class: 'nb-ticks-top' }, [count, all]), list, h('label', { class: 'check-row' }, [files, ' Put the attached files in too (makes a ZIP)']), meetings ? h('label', { class: 'check-row' }, [scripts, ' With the meeting transcripts']) : null],
      submitLabel: 'Export',
      onSubmit: async () => {
        const ids = pages.filter((e) => ticks.get(e.p.id).checked).map((e) => e.p.id);
        if (!ids.length) throw new Error('Tick at least one page.');
        x.writePref('nb.export', how === 'pdf' ? '' : how);
        const [{ makeExport, handOver }, got] = await Promise.all([import('./notebook-export.js'), x.api(`${API}?view=export&notebook=${n.id}&pages=${ids.join(',')}`)]);
        const file = await makeExport(got, how, { files: files.checked, transcripts: scripts.checked });
        setTimeout(() => handOver(x, file), 0);
      }
    });
  }

  /* ----- drawing it all ----- */

  function draw({ keepPage = false } = {}) {
    if (!d.notebooks.length) { fill(box, empty()); return; }
    if (!root.isConnected) fill(box, root);
    drawTop(); drawList(); remember();
    if (keepPage) return;
    const has = pageId && pageIn(pageId);
    if (!has) pageId = null;
    go(pageId);
  }
  return { draw };
}

/* ---------- its own page, and the Notebooks page ---------- */

export async function viewNotebook(main, seq, x, id, page) {
  const { h, fill } = x;
  if (!id) { location.hash = '#/notebooks'; return; }
  const box = h('div', {});
  const head = h('div', {});
  fill(main, head, box);
  const d = await openNotebook(x, box, { notebook: id, page, full: true });
  if (!d || x.stale(seq)) return;
  document.title = `${d.entry.name} · Notebook · MKC Core`;
  fill(head, itemHead(x, {
    crumbs: [h('a', { href: '#/notebooks' }, 'Notebooks'), ' › ', h('a', { href: d.entry.href }, d.entry.name)],
    tools: [h('a', { class: 'btn btn-secondary btn-sm', href: d.entry.href }, `Open the ${d.entry.kind === 'item' ? 'Task' : d.entry.one}`)],
    title: d.entry.name, under: [h('span', {}, d.entry.where || d.entry.one)]
  }));
}

/** Every page this person can open: found by any word in it, pinned, and the latest. */
export async function viewNotebooks(main, seq, x) {
  const { h, fill, pageHead } = x;
  document.title = 'Notebooks · MKC Core';
  const input = h('input', { type: 'search', placeholder: 'Search every page', 'aria-label': 'Search every page', autocomplete: 'off', 'data-tour': 'notebooks-search' });
  const out = h('div', {}, h('div', { class: 'loading' }, 'Loading…'));
  fill(main, pageHead('Notebooks', 'Pages from the records and tasks you can open. Start one from a record’s or a task’s Notebook tab.'), h('div', { class: 'nb-search' }, input), out);
  const card = (p, words) => h('a', { class: 'nb-card', href: `#/notebook/${p.notebook_id}/${p.id}` }, [
    h('span', { class: 'nb-card-k' }, [icon((KINDS[p.kind] || KINDS.page).icon, 15), `${p.entry.one} · ${p.entry.name}`, p.private ? h('span', { title: 'Only yours' }, icon('lock', 13)) : null]),
    h('b', {}, titleOf(p)), words ? h('span', { class: 'nb-snip' }, words) : null, h('small', {}, `${ago(p.updated_at)}${p.by ? ` · ${p.by}` : ''}`)
  ]);
  let first;
  try { first = await x.api(`${API}?view=recent`); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const part = (name, ico, kids) => (kids.length ? h('section', { class: 'nb-part' }, [h('h2', { class: 'has-ico' }, withIcon(ico, name)), h('div', { class: 'nb-cards' }, kids)]) : null);
  const home = () => fill(out,
    part('Pinned', 'tack', first.pinned.map((p) => card(p))), part('Latest', 'clock', first.recent.map((p) => card(p))),
    part('Only Yours', 'lock', first.private.map((n) => h('a', { class: 'nb-card', href: `#/notebook/${n.id}` }, [h('span', { class: 'nb-card-k' }, [icon('notebook', 15), `${n.entry.one} · ${n.entry.name}`]), h('b', {}, n.name)]))),
    first.pinned.length || first.recent.length || first.private.length ? null : h('div', { class: 'empty' }, 'No pages yet. Open a lead, contact, deal, account or task, choose Notebook, and tap +.'));
  home();
  let timer = null;
  let asked = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim();
      const mine = ++asked;
      if (q.length < 2) { home(); return; }
      let r;
      try { r = await x.api(`${API}?view=search&q=${encodeURIComponent(q)}`); } catch (e) { if (mine === asked) fill(out, h('p', { class: 'form-err' }, (e && e.message) || 'Search didn’t work. Try again.')); return; }
      if (mine !== asked) return;
      fill(out, r.pages.length ? h('div', { class: 'nb-cards' }, r.pages.map((p) => card(p, p.text))) : h('div', { class: 'empty' }, `No page has “${r.q}” in it.`));
    }, 250);
  });
}
