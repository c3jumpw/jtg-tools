/* A Work item's description: formatted to read, plain Markdown to edit
 * (js/richtext.js says what it reads). Tap the text (or Edit) to change it;
 * click away, Done or Ctrl/⌘ Enter saves, Esc puts it back. Pictures are
 * added with the button, by pasting or by dropping them in; tap one to
 * enlarge it. Everything stays usable with a thumb: MK reads these on his phone. */

import { parse, render, setCheck, edit, nextLine } from './richtext.js';
import { tidy } from './notes.js';
import { icon } from './icons.js';

const PIC_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const FILE_TYPES = [...PIC_TYPES, 'application/pdf'];
const MAX_BYTES = 25 * 1024 * 1024;
const MAX_SIDE = 2400;
const LIMIT = 20000;

/** Phone photos are far bigger than a screen: a JPEG over 1.5 MB (or any picture over 6 MB) is made smaller first. */
async function shrink(file) {
  const big = file.type === 'image/jpeg' ? file.size > 1.5e6 : ['image/png', 'image/webp'].includes(file.type) && file.size > 6e6;
  if (!big || typeof createImageBitmap !== 'function') return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.86));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

/** The picture over the whole screen: tap it (or +) for full size, arrows for the next one. */
export function openPicture(x, shot, all) {
  const { h } = x;
  const prev = document.activeElement;
  let at = Math.max(0, all.indexOf(shot));
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); document.documentElement.classList.remove('rt-locked'); if (prev && prev.focus) prev.focus({ preventScroll: true }); };
  const stage = h('div', { class: 'rt-stage' });
  const cap = h('div', { class: 'rt-cap', 'aria-live': 'polite' });
  const open = h('a', { class: 'rt-tool', target: '_blank', rel: 'noopener noreferrer', title: 'Open in a new tab', 'aria-label': 'Open the picture in a new tab' }, icon('external', 20));
  const step = (n) => { at = (at + n + all.length) % all.length; draw(); };
  const draw = () => {
    const s = all[at] || shot;
    const img = h('img', { src: s.src, alt: s.caption || 'Picture', referrerpolicy: 'no-referrer', title: 'Tap for full size' });
    img.addEventListener('click', () => { stage.classList.toggle('rt-full'); if (stage.classList.contains('rt-full')) { stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2; stage.scrollTop = 0; } });
    stage.classList.remove('rt-full');
    stage.replaceChildren(img);
    cap.textContent = [s.caption, all.length > 1 ? `${at + 1} of ${all.length}` : ''].filter(Boolean).join(' · ');
    open.setAttribute('href', s.src);
  };
  const shut = h('button', { class: 'rt-tool', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', onclick: close }, icon('close', 22));
  const many = all.length > 1;
  const back = h('div', { class: 'rt-back', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Picture', onclick: (e) => { if (e.target === back || e.target === stage) close(); } }, [
    h('div', { class: 'rt-top' }, [cap, open, shut]),
    stage,
    many ? h('button', { class: 'rt-tool rt-prev', type: 'button', 'aria-label': 'Previous picture', onclick: () => step(-1) }, icon('prev', 24)) : null,
    many ? h('button', { class: 'rt-tool rt-next', type: 'button', 'aria-label': 'Next picture', onclick: () => step(1) }, icon('next', 24)) : null
  ]);
  // Esc closes the picture, not the panel under it; Tab stays inside.
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (many && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); e.stopPropagation(); step(e.key === 'ArrowRight' ? 1 : -1); }
    else if (e.key === 'Tab') {
      const stops = [...back.querySelectorAll('a[href], button')];
      const n = stops.indexOf(document.activeElement);
      e.preventDefault();
      stops[(n + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
    }
  };
  draw();
  document.body.append(back);
  document.documentElement.classList.add('rt-locked');
  document.addEventListener('keydown', onKey, true);
  shut.focus();
}

/** Formatted text that is only read: a comment's, for instance. */
export function richText(x, text, files = {}) {
  return x.h('div', { class: 'rt' }, render(x.h, parse(text), { files, onPicture: (s, all) => openPicture(x, s, all) }));
}

/**
 * The description card. save(text) answers true when it was saved.
 * item: { id, body }; files: { id: { url, type, name } } from /api/work?view=item.
 * auto: an assistant wrote it, so one of their plain blocks is shown as short
 * lines (js/notes.js), with a way to see it as written. What is stored and
 * edited is always the text itself.
 */
export function descriptionCard(x, item, files, save, { auto = false } = {}) {
  const { h, toast } = x;
  const known = { ...files };
  let body = item.body || '';
  let editing = false;
  let asWritten = false;
  let opened = false;

  const slot = h('div', {});
  const editBtn = h('button', { class: 'btn btn-link btn-sm rt-edit', type: 'button', onclick: () => startEdit() }, 'Edit');
  const card = h('section', { class: 'card rt-card', 'aria-labelledby': 'wk-desc', 'data-tour': 'work-description' }, [
    h('div', { class: 'rt-head' }, [h('h2', { id: 'wk-desc', class: 'has-ico' }, [icon('prompts', 18), 'Description']), editBtn]),
    slot
  ]);

  const show = () => {
    editing = false;
    editBtn.hidden = false;
    if (!body.trim()) {
      slot.replaceChildren(h('button', { class: 'rt-empty', type: 'button', onclick: () => startEdit() }, 'Add a description'));
      return;
    }
    const short = auto && !asWritten ? tidy(body) : body;
    const view = h('div', { class: 'rt rt-tap' }, render(h, parse(short), {
      files: known,
      onPicture: (s, all) => openPicture(x, s, all),
      onCheck: async (line, on) => {
        const next = setCheck(body, line, on);
        const was = body;
        body = next;
        if (!(await save(next))) body = was;
        if (!editing) show();
      }
    }));
    // A tap on the text opens it; not on a link, a picture, a box or a scrolling table, nor at the end of selecting words.
    view.addEventListener('click', (e) => {
      if (e.target.closest('a, button, input, label, .rt-table, pre') || String(window.getSelection() || '').trim()) return;
      startEdit(e);
    });
    const foot = short !== body || asWritten ? h('p', { class: 'rt-asis' }, [short !== body ? 'Shown as short lines. ' : 'Shown as written. ', h('button', { class: 'ask-small', type: 'button', onclick: () => { asWritten = !asWritten; show(); } }, asWritten ? 'Short lines' : 'As written')]) : null;
    slot.replaceChildren(...[view, foot].filter(Boolean));
    // A long one on a phone opens with a tap, so what comes after it isn't screens away.
    if (!opened) requestAnimationFrame(() => {
      if (!view.isConnected || !window.matchMedia('(max-width: 900px)').matches || view.scrollHeight < 620) return;
      view.classList.add('rt-clip');
      const all = h('button', { class: 'rt-all', type: 'button', onclick: () => { opened = true; view.classList.remove('rt-clip'); all.remove(); } }, 'Show all');
      view.after(all);
    });
  };

  const startEdit = (e) => {
    if (editing) return;
    editing = true;
    editBtn.hidden = true;
    let working = 0; // uploads under way
    let leaving = false; // asked to save while one was
    let picking = false; // the phone's photo picker is open
    let closed = false;
    const ta = h('textarea', { class: 'rt-input', maxlength: LIMIT, 'aria-label': 'Description', placeholder: 'Write here. **bold**, - bullets, 1. numbers, --- for a line. Paste pictures straight in.', spellcheck: 'true' });
    // A stored picture is "(picture 1)" while editing, not its long id; put back when it's saved.
    const ids = [];
    const place = (fid, word) => { let n = ids.indexOf(fid); if (n < 0) n = ids.push(fid) - 1; return `(${word} ${n + 1})`; };
    const short = (t) => t.replace(/(!?)(\[[^\]\n]*\])\(file:([0-9a-f-]{36})\)/gi, (m, pic, label, fid) => `${pic}${label}${place(fid.toLowerCase(), pic ? 'picture' : 'file')}`);
    const full = (t) => t.replace(/\]\((?:picture|file) (\d{1,3})\)/g, (m, n) => (ids[n - 1] ? `](file:${ids[n - 1]})` : m));
    const text = short(body);
    ta.value = text;
    const grow = () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(Math.max(ta.scrollHeight + 4, 160), Math.round(window.innerHeight * 0.62))}px`; };
    const note = h('span', { class: 'rt-note', role: 'status' }, 'Saves when you click away.');

    // Typing it in keeps the browser's own Undo working.
    const put = (from, to, words, sel) => {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(from, to);
      let ok = false;
      try { ok = words ? document.execCommand('insertText', false, words) : document.execCommand('delete'); } catch { ok = false; }
      if (!ok) ta.setRangeText(words, from, to, 'end');
      if (sel) ta.setSelectionRange(from + sel[0], from + sel[1]);
      grow();
    };
    const tool = (kind) => { const r = edit(ta.value, ta.selectionStart, ta.selectionEnd, kind); put(r.from, r.to, r.put, r.select); };

    const upload = async (list) => {
      const good = [...list].filter((f) => FILE_TYPES.includes(f.type));
      if (!good.length) { toast('Add a picture (PNG, JPG, GIF or WebP) or a PDF.', 'err'); return; }
      for (const raw of good) {
        const word = raw.type === 'application/pdf' ? 'file' : 'picture';
        const mark = `[Adding ${word} ${Math.random().toString(36).slice(2, 6)}…]`;
        // Pictures sit on a line of their own.
        const at = ta.selectionEnd;
        const before = at > 0 && ta.value[at - 1] !== '\n' ? '\n' : '';
        const after = at < ta.value.length && ta.value[at] === '\n' ? '' : '\n';
        put(at, at, `${before}${mark}${after}`);
        working += 1;
        note.textContent = `Adding the ${word}…`;
        let line = '';
        try {
          const f = await shrink(raw);
          if (f.size > MAX_BYTES) throw new Error('That file is over 25 MB.');
          const name = raw.name || 'Picture';
          const start = await x.api('/api/work', { method: 'POST', body: { op: 'file_start', id: item.id, name, type: f.type, size: f.size } });
          const res = await fetch(start.uploadUrl, { method: 'PUT', headers: { 'Content-Type': start.contentType }, body: f });
          if (!res.ok) throw new Error('The upload didn’t go through. Try again.');
          const { file } = await x.api('/api/work', { method: 'POST', body: { op: 'file_finish', id: item.id, file: start.file } });
          known[file.id] = file;
          // "image.png" and "IMG_1234.jpeg" say nothing: no caption, unless someone writes one.
          const own = name.replace(/\.\w+$/, '');
          const caption = /^(image|img|picture|photo|screenshot|screen ?shot|pxl|dsc)?[\s_\d.()-]*(at[\s\d.]*(am|pm)?)?$/i.test(own) ? '' : own.replace(/[[\]]/g, '').slice(0, 80);
          line = word === 'file' ? `[${caption || 'PDF'}]${place(file.id, 'file')}` : `![${caption}]${place(file.id, 'picture')}`;
        } catch (err) { toast((err && err.message) || 'The picture couldn’t be added.', 'err'); }
        const where = ta.value.indexOf(mark);
        if (where >= 0) {
          const here = [ta.selectionStart, ta.selectionEnd].map((p) => (p >= where + mark.length ? p + line.length - mark.length : p));
          if (closed || document.activeElement !== ta) ta.setRangeText(line, where, where + mark.length, 'preserve');
          else { put(where, where + mark.length, line); ta.setSelectionRange(here[0], here[1]); }
        }
        working -= 1;
      }
      note.textContent = 'Saves when you click away.';
      grow();
      // Whoever clicked away while it was uploading meant to save.
      if (!closed && !working && (leaving || !box.contains(document.activeElement))) finish(true);
    };

    const pick = h('input', { type: 'file', accept: FILE_TYPES.join(','), multiple: true, hidden: true, tabindex: '-1' });
    pick.addEventListener('change', () => { picking = false; const list = [...pick.files]; pick.value = ''; if (list.length) upload(list); });
    pick.addEventListener('cancel', () => { picking = false; ta.focus(); });

    const finish = async (keep) => {
      if (closed) return;
      if (keep && working) { leaving = true; note.textContent = 'Saving once the picture is in…'; return; }
      stop();
      const next = full(ta.value).replace(/\s+$/, '');
      if (!keep || next === body.replace(/\s+$/, '')) { closed = true; show(); return; }
      closed = true;
      const was = body;
      body = next;
      show();
      if (!(await save(next))) { body = was; closed = false; editing = true; editBtn.hidden = true; slot.replaceChildren(box); listen(); grow(); }
    };

    // A toolbar tap must not take the cursor out of the text (that would save and close it).
    const stay = (ev) => ev.preventDefault();
    const button = (label, face, fn) => h('button', { class: 'rt-btn', type: 'button', title: label, 'aria-label': label, onmousedown: stay, onclick: fn }, face);
    const bar = h('div', { class: 'rt-bar', role: 'toolbar', 'aria-label': 'Formatting' }, [
      button('Bold (Ctrl B)', h('b', {}, 'B'), () => tool('bold')),
      button('Italic (Ctrl I)', h('i', {}, 'I'), () => tool('italic')),
      button('Heading', 'H', () => tool('heading')),
      button('Bullets', icon('list', 18), () => tool('bullets')),
      button('Numbers', icon('numbers', 18), () => tool('numbers')),
      button('Checklist', icon('checks', 18), () => tool('checks')),
      button('Link (Ctrl K)', icon('link', 18), () => tool('link')),
      button('Add a picture or PDF', icon('picture', 18), () => { picking = true; pick.click(); })
    ]);
    const box = h('div', { class: 'rt-editor' }, [bar, ta, pick, h('div', { class: 'rt-foot' }, [
      note,
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onmousedown: stay, onclick: () => finish(false) }, 'Cancel'),
      h('button', { class: 'btn btn-primary btn-sm', type: 'button', onmousedown: stay, onclick: () => finish(true) }, 'Done')
    ])]);

    ta.addEventListener('input', grow);
    ta.addEventListener('keydown', (ev) => {
      const mod = ev.ctrlKey || ev.metaKey;
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
      else if (mod && ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      else if (mod && !ev.shiftKey && !ev.altKey && ['b', 'i', 'k'].includes(ev.key.toLowerCase())) { ev.preventDefault(); ev.stopPropagation(); tool({ b: 'bold', i: 'italic', k: 'link' }[ev.key.toLowerCase()]); }
      else if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing && ta.selectionStart === ta.selectionEnd) {
        const r = nextLine(ta.value, ta.selectionStart);
        if (r) { ev.preventDefault(); put(r.from, r.to, r.put); }
      }
    });
    ta.addEventListener('paste', (ev) => {
      const got = [...((ev.clipboardData && ev.clipboardData.files) || [])];
      // Copied cells and text can carry a picture of themselves; the words win.
      if (!got.length || (ev.clipboardData.getData('text/plain') || '').trim()) return;
      ev.preventDefault();
      upload(got);
    });
    box.addEventListener('dragover', (ev) => { if (ev.dataTransfer && [...ev.dataTransfer.types].includes('Files')) { ev.preventDefault(); box.classList.add('rt-drop'); } });
    box.addEventListener('dragleave', () => box.classList.remove('rt-drop'));
    box.addEventListener('drop', (ev) => { box.classList.remove('rt-drop'); if (ev.dataTransfer && ev.dataTransfer.files.length) { ev.preventDefault(); upload(ev.dataTransfer.files); } });
    box.addEventListener('focusout', (ev) => {
      if (picking || (ev.relatedTarget && box.contains(ev.relatedTarget))) return;
      // Switching to another app or tab isn't clicking away; coming back finds the text as it was.
      setTimeout(() => { if (!closed && !picking && document.hasFocus() && !box.contains(document.activeElement)) finish(true); }, 0);
    });
    // Going to another page, or clicking the page after coming back from another tab, saves too.
    const away = () => finish(true);
    const outside = (ev) => { if (!picking && !box.contains(ev.target) && document.activeElement !== ta) finish(true); };
    // The photo picker closed without a choice, where there's no cancel event.
    const refocus = () => { if (picking) setTimeout(() => { picking = false; }, 800); };
    function listen() { window.addEventListener('hashchange', away); window.addEventListener('focus', refocus); document.addEventListener('pointerdown', outside, true); }
    function stop() { window.removeEventListener('hashchange', away); window.removeEventListener('focus', refocus); document.removeEventListener('pointerdown', outside, true); }
    listen();

    slot.replaceChildren(box);
    grow();
    // The cursor goes near where the text was tapped: the words under the finger, found again in the source.
    let caret = text.length;
    if (e && e.target) {
      const words = (e.target.closest('li, p, h3, h4, h5, td, th, figcaption') || e.target).textContent.trim().slice(0, 24);
      const n = words ? text.indexOf(words) : -1;
      if (n >= 0) caret = n + words.length;
    }
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(caret, caret);
  };

  show();
  return card;
}
