/* Requests: a client asks for a change to their own website (lib/client-requests.js).
 *
 *   #/requests          every request, across all their accounts, in one list
 *   #/requests/new      which page, three questions, "Show us", a last look
 *   #/requests/<id>     where it stands, our read-back, before and after, messages
 *
 * One board, one picture: circle, arrow, numbered note and undo, made for a
 * thumb. It sends the picture's id and numbers from 0 to 1; our server draws the
 * page. Pictures are redrawn here before they go, which shrinks them and leaves
 * out where they were taken. */

const NEW = '#/requests/new';
const STEPS = [['received', 'Received'], ['confirmed', 'Confirmed'], ['in_progress', 'In progress'], ['ready', 'Ready to review'], ['live', 'Live']];
const WORDS = { received: 'We’re reading it', confirmed: 'Confirmed', in_progress: 'In progress', ready: 'We’re looking at it', live: 'Live', closed: 'Closed' };
const TURN = { readback: 'Your turn: is this right?', review: 'Your turn: before and after' };
const statusWords = (r) => (r.inLine ? 'In line' : r.approved ? 'Approved by you' : TURN[r.turn] || WORDS[r.status]);
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs, kids = []) => { const el = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); for (const kid of kids) el.append(kid); return el; };
let draft = null;
const blank = () => ({ step: 'page', siteId: '', pageId: '', what: '', instead: '', when: 'none', day: '', urgent: false, files: [], picture: null, marks: [] });

export async function requestsView(x, id) {
  if (id === 'new') return newRequest(x);
  if (id) return oneRequest(x, id);
  return list(x);
}
/** From a finished request, or "Something isn't right": the form, with the page filled in. */
function begin(more = {}) { draft = { ...blank(), ...more }; if (location.hash === NEW) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = NEW; }

const btn = (x, label, onclick, kind = 'btn-primary', more = {}) => x.h('button', { class: `btn ${kind} btn-block`, type: 'button', onclick, ...more }, label);
const back = (x, label, onclick) => x.h('button', { class: 'link rq-back', type: 'button', onclick }, label);
const viewUrl = (id) => `/api/request-view?id=${encodeURIComponent(id)}`;

/* ---------- the list ---------- */

async function list(x) {
  const { h, put } = x;
  const box = h('div', {}, h('p', { class: 'boot', role: 'status' }, 'Loading your requests…'));
  x.frame([h('h1', { class: 'page-title' }, 'Your websites'), h('p', { class: 'page-sub' }, 'Ask for a change, and see where each one stands.'), x.tabs(), box], 'Requests');
  let d;
  try { d = await x.api('/api/site-requests'); } catch (e) { return x.failed(e, box); }
  const several = new Set([...d.sites.map((s) => s.company), ...d.requests.map((r) => r.company)]).size > 1;
  put(box, h('div', { class: 'rq' }, [
    d.canAsk && d.sites.length ? btn(x, 'Request a change', () => begin(d.sites.length === 1 && d.sites[0].pages.length === 1 ? { siteId: d.sites[0].id, pageId: d.sites[0].pages[0].id } : {})) : null,
    d.canAsk && !d.sites.length ? h('p', { class: 'empty' }, 'Your team is adding your pages here. You’ll be able to ask for a change soon.') : null,
    d.canAsk ? h('p', { class: 'rq-line' }, `${d.open ? `${d.open} request${d.open === 1 ? '' : 's'} open.` : 'Nothing open right now.'} You can have ${['no', 'one', 'two', 'three', 'four', 'five'][d.atOnce] || d.atOnce} going at once. You can send more, and they start in order.`) : null,
    d.requests.length ? h('ul', { class: 'rq-list' }, d.requests.map((r) => h('li', {}, h('a', { class: 'rq-row', href: `#/requests/${r.id}` }, [
      h('span', { class: 'rq-row-t' }, r.title),
      h('span', { class: `rq-row-s${r.turn ? ' mine' : r.status === 'live' ? ' done' : ''}` }, [several ? `${r.company}. ` : '', r.status === 'live' && r.liveAt ? `Live since ${x.fmtDate(r.liveAt)}` : statusWords(r)].join(''))
    ])))) : null
  ]));
}

/* ---------- a new one ---------- */

async function newRequest(x) {
  const { h, put } = x;
  const box = h('div', { class: 'rq' }, h('p', { class: 'boot', role: 'status' }, 'One moment…'));
  x.frame([box], 'Request a change');
  let d;
  try { d = await x.api('/api/site-requests'); } catch (e) { return x.failed(e, box); }
  if (!d.canAsk || !d.sites.length) { location.hash = '#/requests'; return; }
  draft = draft || blank();
  const q = draft;
  const pageOf = () => d.sites.flatMap((s) => s.pages.map((p) => ({ ...p, site: s }))).find((p) => p.id === q.pageId);
  if (q.pageId && pageOf()) { q.siteId = pageOf().site.id; if (q.step === 'page') q.step = 'ask'; } else { q.pageId = ''; q.step = 'page'; }
  if (!d.sites.some((s) => s.id === q.siteId)) q.siteId = d.sites[0].id;
  const go = (step) => { q.step = step; draw(); window.scrollTo(0, 0); const t = box.querySelector('h1'); if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); } };
  const pick = (label, on, onclick) => h('button', { type: 'button', class: 'rq-pick', 'aria-pressed': String(on), onclick }, label);

  const steps = {
    page() {
      const site = d.sites.find((s) => s.id === q.siteId);
      const twice = (s) => d.sites.filter((o) => o.name === s.name).length > 1;
      const choose = d.sites.length > 1 ? h('select', { onchange: (e) => { q.siteId = e.target.value; q.pageId = ''; draw(); } }, d.sites.map((s) => h('option', { value: s.id, selected: s.id === q.siteId }, twice(s) || s.name !== s.company ? `${s.name} (${s.company})` : s.name))) : null;
      return [back(x, 'Back', () => { draft = null; location.hash = '#/requests'; }), h('h1', {}, 'Which page is it on?'),
        choose ? x.field('Which website?', choose) : null,
        h('div', { class: 'rq-picks' }, site.pages.map((p) => pick([p.title, h('small', {}, p.address)], p.id === q.pageId, () => { q.pageId = p.id; q.picture = null; q.marks = []; go('ask'); })))];
    },
    ask() {
      const p = pageOf();
      const what = h('textarea', { rows: '3', maxlength: '5000', oninput: (e) => { q.what = e.target.value; } }), instead = h('textarea', { rows: '3', maxlength: '5000', oninput: (e) => { q.instead = e.target.value; } });
      what.value = q.what; instead.value = q.instead;
      const day = h('input', { type: 'date', value: q.day, min: new Date().toISOString().slice(0, 10), 'aria-label': 'The day you need it by', oninput: (e) => { q.day = e.target.value; } });
      const when = h('div', { class: 'rq-when', role: 'group', 'aria-label': 'By when?' });
      const drawWhen = () => put(when, [['none', 'No rush'], ['week', 'This week'], ['day', 'By a day']].map(([k, l]) => pick(l, q.when === k, () => { q.when = k; drawWhen(); day.hidden = k !== 'day'; if (k === 'day') day.focus(); })));
      drawWhen(); day.hidden = q.when !== 'day';
      const broken = h('input', { type: 'checkbox', onchange: (e) => { q.urgent = e.target.checked; } }); broken.checked = q.urgent;
      const files = h('ul', { class: 'rq-files' });
      const drawFiles = () => put(files, q.files.map((f, i) => h('li', {}, [h('span', {}, f.name), h('button', { class: 'link', type: 'button', 'aria-label': `Remove ${f.name}`, onclick: () => { q.files.splice(i, 1); drawFiles(); } }, 'Remove')])));
      drawFiles();
      const add = fileInput(x, { multiple: true, onfiles: (got) => { const room = 5 - q.files.length; q.files.push(...got.slice(0, room)); if (got.length > room) x.toast('Five files is the most for one request.', true); drawFiles(); } });
      return [back(x, 'Back', () => go('page')), h('h1', {}, 'Tell us what you need'), h('p', { class: 'rq-sub' }, `${p.title} page, ${p.address}. Your own words are perfect.`),
        x.field('What should change?', what), x.field('What should it say or show instead?', instead),
        h('div', { class: 'field' }, [h('span', { class: 'rq-label' }, 'By when?'), when, day]),
        h('button', { type: 'button', class: 'rq-show', onclick: () => go('board') }, [
          svg('svg', { width: 44, height: 44, viewBox: '0 0 44 44', 'aria-hidden': 'true' }, [svg('rect', { x: 6, y: 4, width: 28, height: 36, rx: 4, fill: '#fff', stroke: '#15161D', 'stroke-width': 2.5 }), svg('ellipse', { cx: 25, cy: 25, rx: 14, ry: 8, fill: 'none', stroke: '#FF5A36', 'stroke-width': 4 })]),
          h('span', {}, [h('b', {}, 'Show us'), h('small', {}, q.marks.length ? 'Your marks are saved. Tap to change them.' : p.picture ? 'Circle it on a picture of your page.' : 'Circle it on a screenshot of your page.')])]),
        h('div', { class: 'field' }, [h('span', { class: 'rq-label' }, 'Add files, if you have any'), files, add, h('span', { class: 'hint' }, 'Pictures or PDFs, up to five, 10 MB each.')]),
        h('label', { class: 'rq-check' }, [broken, h('span', {}, [h('b', {}, 'Something is wrong or broken'), h('small', {}, 'We look at these first.')])]),
        h('div', { class: 'rq-foot' }, btn(x, 'Look it over', () => { if (!q.what.trim()) { x.toast('Tell us what should change.', true); what.focus(); return; } if (q.when === 'day' && !q.day) { x.toast('Choose the day, or tap No rush.', true); day.focus(); return; } go('look'); }))];
    },
    board() { return board(x, q, pageOf(), () => go('ask')); },
    look() {
      const p = pageOf(), send = btn(x, 'Send request', () => sendIt());
      const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
      const row = (k, v) => h('div', {}, [h('dt', {}, k), h('dd', {}, v)]);
      const sendIt = async () => {
        send.disabled = true;
        const say = (t) => { status.textContent = t; };
        say('Sending…');
        let rid;
        try { rid = (await x.api('/api/site-requests', { method: 'POST', body: { op: 'send', pageId: q.pageId, what: q.what, instead: q.instead, needBy: needBy(q), urgent: q.urgent } })).id; } catch (e) { send.disabled = false; say(''); return x.problem(e); }
        // The request is in. A file that doesn't make it can be added from its page.
        const lost = [];
        for (const f of q.files) { say(`Adding ${f.name}…`); try { await upload(x, rid, f); } catch { lost.push(f.name); } }
        if (q.marks.length) {
          say('Adding your marks…');
          try {
            const picture = q.picture ? await upload(x, rid, q.picture, true) : 'page';
            await x.api('/api/site-requests', { method: 'POST', body: { op: 'board', id: rid, picture, marks: q.marks } });
          } catch { lost.push('your marks'); }
        }
        draft = null;
        location.hash = `#/requests/${rid}`;
        x.toast(lost.length ? `Your request is in, but this didn’t arrive: ${lost.join(', ')}. You can add files from here.` : 'Sent. We have it.', lost.length > 0);
      };
      return [back(x, 'Back', () => go('ask')), h('h1', {}, 'Ready to send?'),
        h('dl', { class: 'rq-look' }, [row('Page', `${p.title}, ${p.address}`), row('Change', q.what), q.instead.trim() ? row('Instead', q.instead) : null, row('By', whenWords(x, q)), q.files.length ? row('Files', q.files.map((f) => f.name).join(', ')) : null, q.urgent ? row('Marked', 'Something is wrong or broken') : null]),
        q.marks.length ? picture(x, q, p) : null,
        h('p', { class: 'rq-sub' }, 'We’ll read it back to you first. Nothing on your website changes until you approve it.'),
        h('div', { class: 'rq-foot' }, [send, status])];
    }
  };
  const draw = () => put(box, steps[q.step]());
  draw();
}

const friday = () => { const t = new Date(); t.setDate(t.getDate() + ((5 - t.getDay() + 7) % 7)); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const needBy = (q) => (q.when === 'week' ? friday() : q.when === 'day' ? q.day : null);
const dayWords = (x, d) => x.fmtDate(`${d}T12:00:00`);
const whenWords = (x, q) => { const d = needBy(q); return d ? dayWords(x, d) : 'No rush'; };

/* ---------- files ---------- */

/** A picture, redrawn: smaller, turned the right way, and without where it was taken. */
async function redraw(file) {
  // As data:, which the page's security policy lets a picture be; blob: it doesn't.
  const img = await new Promise((ok, no) => {
    const bad = () => no(new Error(`${file.name} can’t be opened as a picture.`)), i = new Image(), r = new FileReader();
    i.onload = () => ok(i); i.onerror = bad; r.onerror = bad; r.onload = () => { i.src = r.result; }; r.readAsDataURL(file);
  });
  const k = Math.min(1, 1600 / img.naturalWidth, 8000 / img.naturalHeight), w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
  const blob = await new Promise((ok) => { c.toBlob(ok, 'image/jpeg', 0.86); });
  if (!blob) throw new Error(`${file.name} can’t be opened as a picture.`);
  return { name: file.name.replace(/\.[a-z0-9]{1,5}$/i, '') + '.jpg', type: 'image/jpeg', blob, w, h, url: c.toDataURL('image/jpeg', 0.86) };
}
async function ready(file) {
  if (file.type === 'application/pdf') { if (file.size > 10 * 1024 * 1024) throw new Error(`${file.name} is over 10 MB.`); return { name: file.name, type: file.type, blob: file }; }
  if (!/^image\//.test(file.type)) throw new Error('Add pictures or PDFs.');
  return redraw(file);
}
function fileInput(x, { multiple = false, only = 'image/*,application/pdf', label = 'Choose files', onfiles }) {
  const input = x.h('input', { type: 'file', accept: only, multiple, class: 'sr-only', onchange: async () => {
    const got = [];
    for (const f of input.files) { try { got.push(await ready(f)); } catch (e) { x.toast(e.message, true); } }
    input.value = '';
    if (got.length) onfiles(got);
  } });
  return x.h('label', { class: 'btn btn-ghost rq-choose' }, [label, input]);
}
/** One file: ask where, put it there, and have it checked. Answers its id. */
async function upload(x, id, f, forBoard = false) {
  const post = (body) => x.api('/api/site-requests', { method: 'POST', body: { id, ...body } });
  const s = await post({ op: 'file-start', name: f.name, type: f.type, size: f.blob.size, forBoard });
  const res = await fetch(s.uploadUrl, { method: 'PUT', headers: { 'Content-Type': f.type }, body: f.blob });
  if (!res.ok) throw new Error('That file didn’t arrive.');
  await post({ op: 'file-done', fileId: s.id });
  return s.id;
}

/* ---------- the board ---------- */

/** One mark as a line, on a picture w wide and h high. */
function path(m, w, h) {
  const x = m.x * w, y = m.y * h, X = m.X * w, Y = m.Y * h;
  if (m.k === 'circle') { const rx = Math.max(Math.abs(X - x) / 2, w / 30), ry = Math.max(Math.abs(Y - y) / 2, w / 36); return `M${(x + X) / 2 - rx} ${(y + Y) / 2}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`; }
  const a = Math.atan2(Y - y, X - x), n = w / 18;
  return `M${x} ${y}L${X} ${Y}M${X - n * Math.cos(a - 0.55)} ${Y - n * Math.sin(a - 0.55)}L${X} ${Y}L${X - n * Math.cos(a + 0.55)} ${Y - n * Math.sin(a + 0.55)}`;
}
function drawMarks(layer, marks, w, h) {
  layer.setAttribute('viewBox', `0 0 ${w} ${h}`);
  let n = 0;
  layer.replaceChildren(...marks.map((m) => {
    if (m.k !== 'note') return svg('path', { d: path(m, w, h), fill: 'none', stroke: '#FF5A36', 'stroke-width': Math.max(w / 110, 3), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    const r = Math.max(w / 24, 12), t = svg('text', { x: m.x * w, y: m.y * h + r * 0.36, 'text-anchor': 'middle', 'font-weight': 700, 'font-size': r, fill: '#15161D' });
    t.textContent = String(++n);
    return svg('g', {}, [svg('circle', { cx: m.x * w, cy: m.y * h, r, fill: '#FF5A36', stroke: '#fff', 'stroke-width': r / 8 }), t]);
  }));
}
const pageShot = (id) => `/api/request-view?page=${encodeURIComponent(id)}`;

/** The marked picture, to look at. */
function picture(x, q, p) {
  const img = x.h('img', { alt: 'Your page with your marks on it' }), layer = svg('svg', { 'aria-hidden': 'true' });
  img.onload = () => drawMarks(layer, q.marks, img.naturalWidth, img.naturalHeight);
  img.src = q.picture ? q.picture.url : pageShot(p.id);
  const notes = q.marks.filter((m) => m.k === 'note' && m.text);
  return x.h('div', {}, [x.h('div', { class: 'rq-pic small' }, [img, layer]), notes.length ? x.h('ol', { class: 'rq-notes' }, notes.map((m) => x.h('li', {}, m.text))) : null]);
}

function board(x, q, p, done) {
  const { h, put } = x;
  if (!q.picture && !p.picture) {
    return [back(x, 'Back', done), h('h1', {}, 'Show us on a screenshot'), h('p', { class: 'rq-sub' }, 'We don’t have a picture of this page yet. Take a screenshot of it on your phone, then choose it here.'),
      fileInput(x, { only: 'image/*', label: 'Choose a screenshot', onfiles: ([f]) => { q.picture = f; q.marks = []; again(); } })];
  }
  let tool = 'circle', drag = null;
  const img = h('img', { alt: '', draggable: 'false' }), layer = svg('svg', { 'aria-hidden': 'true' });
  const pad = h('div', { class: 'rq-pad', role: 'img', 'aria-label': 'Picture of your page. Drag on it to mark a part.' });
  const say = h('p', { class: 'rq-hint', 'aria-live': 'polite' }), notes = h('div', { class: 'rq-note-list' }), tools = h('div', { class: 'rq-tools', role: 'group', 'aria-label': 'Drawing tools' });
  const size = () => [img.naturalWidth || 1, img.naturalHeight || 1];
  const paint = () => drawMarks(layer, drag ? [...q.marks, drag] : q.marks, ...size());
  const HINT = { circle: 'Drag around the part you mean.', arrow: 'Drag toward the part you mean.', note: 'Tap the spot, then type your note below.', move: 'Drag to move up and down the page.' };
  const drawTools = () => {
    say.textContent = HINT[tool];
    pad.classList.toggle('moving', tool === 'move');
    put(tools, [['circle', 'Circle', 'M3 11a10 8 0 1 0 20 0a10 8 0 1 0 -20 0'], ['arrow', 'Arrow', 'M4 19L21 4M12 4h9v8'], ['note', 'Note', 'M4 3h18v12H12l-5 5v-5H4z'], ['move', 'Move', 'M13 2v18M9 6l4-4l4 4M9 16l4 4l4-4']].map(([k, label, d]) => h('button', { type: 'button', 'aria-pressed': String(tool === k), onclick: () => { tool = k; drawTools(); } }, [svg('svg', { width: 26, height: 22, viewBox: '0 0 26 22', 'aria-hidden': 'true' }, [svg('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })]), label])));
  };
  const drawNotes = (focus) => {
    let n = 0;
    put(notes, q.marks.filter((m) => m.k === 'note').map((m) => { const i = h('input', { type: 'text', maxlength: '300', value: m.text, placeholder: 'Say what you mean by the mark', oninput: (e) => { m.text = e.target.value; } }); return x.field(`Note ${++n}`, i); }));
    if (focus) { const last = [...notes.querySelectorAll('input')].at(-1); if (last) last.focus(); }
  };
  const at = (e) => { const r = pad.getBoundingClientRect(), k = (v) => Math.min(1, Math.max(0, Math.round(v * 1e4) / 1e4)); return { x: k((e.clientX - r.left) / r.width), y: k((e.clientY - r.top) / r.height) }; };
  const full = () => { if (q.marks.length < 40) return false; x.toast('Forty marks is the most. Undo one first.', true); return true; };
  pad.addEventListener('pointerdown', (e) => {
    if (tool === 'move' || (e.button && e.button !== 0) || full()) return;
    e.preventDefault();
    const a = at(e);
    if (tool === 'note') { q.marks.push({ k: 'note', ...a, text: '' }); paint(); drawNotes(true); return; }
    try { pad.setPointerCapture(e.pointerId); } catch { /* drawing still works inside the picture */ }
    drag = { k: tool, ...a, X: a.x, Y: a.y }; paint();
  });
  pad.addEventListener('pointermove', (e) => { if (!drag) return; const b = at(e); drag.X = b.x; drag.Y = b.y; paint(); });
  const end = () => {
    if (!drag) return;
    const r = pad.getBoundingClientRect(), m = drag; drag = null;
    // A tap makes a mark of a useful size around it.
    if (Math.abs(m.X - m.x) * r.width + Math.abs(m.Y - m.y) * r.height < 14) {
      const dx = 50 / r.width, dy = 26 / r.height, k = (v) => Math.min(1, Math.max(0, v));
      if (m.k === 'circle') Object.assign(m, { x: k(m.x - dx), X: k(m.X + dx), y: k(m.y - dy), Y: k(m.Y + dy) }); else Object.assign(m, { x: k(m.x - dx), y: k(m.y - 2 * dy) });
    }
    q.marks.push(m); paint();
  };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', () => { drag = null; paint(); });
  img.onload = paint;
  img.onerror = () => { say.textContent = 'The picture didn’t load. Go back and try again, or use a screenshot.'; };
  img.src = q.picture ? q.picture.url : pageShot(p.id);
  drawTools(); drawNotes();
  return [h('div', { class: 'rq-board' }, [
    h('div', { class: 'rq-board-top' }, [back(x, 'Back', done), h('button', { class: 'link', type: 'button', onclick: () => { q.marks.pop(); paint(); drawNotes(); } }, 'Undo')]),
    h('h1', { class: 'sr-only' }, 'Show us'), say, h('div', { class: 'rq-pic' }, [img, layer, pad]), notes,
    fileInput(x, { only: 'image/*', label: 'Use another picture', onfiles: ([f]) => { q.picture = f; q.marks = []; img.src = f.url; drawNotes(); } }),
    h('div', { class: 'rq-foot' }, [tools, btn(x, 'Save to my request', done)])
  ])];
  function again() { window.dispatchEvent(new HashChangeEvent('hashchange')); }
}

/* ---------- one request ---------- */

async function oneRequest(x, id) {
  const { h, put } = x;
  const box = h('div', { class: 'rq' }, h('p', { class: 'boot', role: 'status' }, 'Loading…'));
  x.frame([box], 'Request');
  let r;
  try { r = await x.api(`/api/site-requests?id=${encodeURIComponent(id)}`); } catch (e) { return x.failed(e, box, [back(x, 'All requests', () => { location.hash = '#/requests'; })]); }
  let answer = '', side = 'after', fixing = false;
  const go = async (body, said) => {
    try { r = await x.api('/api/site-requests', { method: 'POST', body: { id, ...body } }); answer = ''; side = 'after'; fixing = false; draw(); if (said) x.toast(said); window.scrollTo(0, 0); } catch (e) {
      if (e.data && e.data.changed) { try { r = await x.api(`/api/site-requests?id=${encodeURIComponent(id)}`); } catch (err) { return x.problem(err); } answer = ''; fixing = false; draw(); }
      x.problem(e);
    }
  };
  const card = (title, lines, kind = '') => h('section', { class: `rq-card ${kind}` }, [h('h2', {}, title), ...lines.map((l) => (typeof l === 'string' ? h('p', {}, l) : l))]);
  const write = (label, send, said, cancel) => {
    const t = h('textarea', { rows: '3', maxlength: '5000', placeholder: 'In your own words' });
    const s = btn(x, 'Send this note', async () => { if (!t.value.trim()) { x.toast('Write your note first.', true); t.focus(); return; } s.disabled = true; await go(send(t.value), said); s.disabled = false; });
    setTimeout(() => t.focus({ preventScroll: true }), 0);
    return [x.field(label, t), s, btn(x, 'Never mind', cancel, 'btn-ghost')];
  };

  const now = () => {
    if (r.status === 'closed') return [card('This request is closed', [r.closedWhy ? `${r.closedWhy}.` : ''])];
    if (r.status === 'live') return [card('It’s live', ['Your change is on your website now.', h('p', {}, h('a', { href: `https://${r.address}`, target: '_blank', rel: 'noopener noreferrer' }, `See ${r.address}`)), 'If something isn’t right, tell us and we’ll fix it first.', r.canAct ? btn(x, 'Something isn’t right', () => begin({ pageId: r.pageId, urgent: true, step: 'ask' }), 'btn-ghost') : null], 'good'), review(true)];
    if (r.turn === 'readback') {
      const b = r.readback, needs = Boolean(b.question);
      const yes = btn(x, needs && !answer ? 'Answer the question first' : 'Yes, that’s it', () => go({ op: 'yes', words: b.words, answer }, 'Thank you. We’re lining it up.'), 'btn-primary', { disabled: needs && !answer });
      const free = needs && !b.choices.length ? h('input', { type: 'text', maxlength: '500', 'aria-label': 'Your answer', oninput: (e) => { answer = e.target.value.trim(); yes.disabled = !answer; yes.textContent = answer ? 'Yes, that’s it' : 'Answer the question first'; } }) : null;
      return [card('Did we get this right?', [h('p', { class: 'rq-read' }, b.text), needs ? h('p', { class: 'rq-ask' }, `One question: ${b.question}`) : null, needs && b.choices.length ? h('div', { class: 'rq-two', role: 'group', 'aria-label': 'Your answer' }, b.choices.map((c) => h('button', { type: 'button', class: 'rq-pick', 'aria-pressed': String(answer === c), onclick: () => { answer = c; draw(); } }, c))) : free], 'mine'),
        r.canAct ? h('div', { class: 'rq-foot' }, fixing ? write('What should we fix?', (text) => ({ op: 'not-quite', words: b.words, text }), 'Thank you. We’ll read it back again.', () => { fixing = false; draw(); }) : [yes, btn(x, 'Not quite, let me fix it', () => { fixing = true; draw(); }, 'btn-ghost')]) : reader()];
    }
    if (r.turn === 'review' && r.review) {
      return [h('h2', { class: 'rq-h2' }, 'Here’s before and after'), review(),
        r.canAct ? h('div', { class: 'rq-foot' }, fixing ? write('What should be different?', (text) => ({ op: 'change', version: r.review.version, text }), 'Thank you. We’re on it.', () => { fixing = false; draw(); }) : [btn(x, 'Looks good', () => go({ op: 'good', version: r.review.version }, 'Approved. We’ll put it live.')), btn(x, 'Change something', () => { fixing = true; draw(); }, 'btn-ghost')]) : reader()];
    }
    if (r.inLine) return [card('It’s in line', ['We have it. It starts when one of your open requests is finished.'])];
    if (r.status === 'received') return [card('We have it.', ['Next, we’ll read it back to you in plain words. That takes one business day at most.'])];
    if (r.status === 'confirmed') return [card('Thank you. We’re lining it up.', ['We’ll show you before and after when it’s ready.'])];
    if (r.status === 'in_progress') return [card('We’re making the change.', ['We work on a private copy, so your website hasn’t changed yet.'])];
    return [card('Approved. We’ll put it live.', ['We do one last check on our side first, within one business day.']), review(true)];
  };
  const reader = () => h('p', { class: 'rq-sub' }, 'Someone who owns this account can answer this.');
  const review = (quiet) => {
    if (!r.review) return null;
    const show = (k) => h('button', { type: 'button', class: 'rq-pick', 'aria-pressed': String(side === k), onclick: () => { side = k; draw(); } }, k === 'before' ? 'Before' : 'After');
    const body = [h('div', { class: 'rq-two', role: 'group', 'aria-label': 'Before or after' }, [show('before'), show('after')]), h('div', { class: 'rq-pic' }, h('img', { src: viewUrl(r.review[side].id), alt: side === 'before' ? 'Your page before the change' : 'Your page after the change' }))];
    return quiet ? h('details', { class: 'rq-more' }, [h('summary', {}, 'Before and after'), ...body]) : h('div', {}, body);
  };

  const draw = () => {
    const at = STEPS.findIndex(([k]) => k === r.status), finished = ['live', 'closed'].includes(r.status);
    const msg = h('textarea', { rows: '2', maxlength: '5000', placeholder: 'Write to your team' });
    const openNow = [...box.querySelectorAll('details')].filter((d) => d.open).map((d) => d.dataset.k);
    const fold = (k, title, kids) => { const d = h('details', { class: 'rq-more', 'data-k': k }, [h('summary', {}, title), ...kids]); d.open = openNow.includes(k); return d; };
    put(box, [
      back(x, 'All requests', () => { location.hash = '#/requests'; }),
      h('h1', {}, r.title), h('p', { class: 'rq-sub' }, [`Request ${r.number}, ${r.page} page`, r.company].join(' · ')),
      r.status === 'closed' ? null : h('ol', { class: 'rq-steps', 'aria-label': 'Progress' }, STEPS.map(([k, label], i) => h('li', { class: i < at || r.status === 'live' ? 'past' : i === at ? 'here' : '', 'aria-current': i === at ? 'step' : null }, label))),
      ...now().filter(Boolean),
      fold('asked', 'What you asked for', [h('p', {}, r.what), r.instead ? h('p', {}, [h('b', {}, 'Instead: '), r.instead]) : null, r.needBy ? h('p', {}, [h('b', {}, 'By: '), dayWords(x, r.needBy)]) : null,
        ...r.files.map((f) => (f.kind === 'board'
          ? h('div', {}, h('iframe', { class: 'rq-frame', src: viewUrl(f.id), title: 'Your marks', sandbox: '', referrerpolicy: 'no-referrer', loading: 'lazy' }))
          : h('p', {}, h('a', { href: viewUrl(f.id), target: f.pdf ? null : '_blank', rel: 'noopener noreferrer' }, f.pdf ? `Save ${f.name}` : f.name))))].filter(Boolean)),
      h('section', { class: 'rq-log', 'aria-labelledby': 'rq-log-h' }, [h('h2', { id: 'rq-log-h' }, 'What’s happened'), h('ul', {}, [...r.log].reverse().map((l) => h('li', { class: l.message ? 'said' : null }, [h('span', {}, l.message ? [h('b', {}, `${l.from}${l.lead ? ` (${l.lead.toLowerCase()})` : ''}: `), l.text] : l.text), h('time', { datetime: l.at }, x.fmtDate(l.at))])))]),
      r.canAct ? fold('write', 'Send a message', [msg, h('div', { class: 'rq-row2' }, [h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => (msg.value.trim() ? go({ op: 'message', text: msg.value }, 'Sent.') : msg.focus()) }, 'Send'),
        finished ? null : fileInput(x, { multiple: true, label: 'Add a file', onfiles: async (got) => { for (const f of got) { try { await upload(x, id, f); x.toast(`${f.name} is added.`); } catch (e) { x.problem(e); } } try { r = await x.api(`/api/site-requests?id=${encodeURIComponent(id)}`); draw(); } catch { /* it shows next time */ } } })])]) : null,
      r.canAct && !finished ? fold('stop', 'Withdraw this request', [h('p', {}, 'We’ll stop, and nothing on your website changes.'), btn(x, 'Withdraw it', () => go({ op: 'withdraw' }, 'Withdrawn.'), 'btn-ghost')]) : null
    ].filter(Boolean));
  };
  draw();
}
