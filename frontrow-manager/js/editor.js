/* The notebook page editor: you see the formatting as you write, and what is
 * kept is Markdown (js/markdown.js turns one into the other).
 *
 * Made for a phone first: the buttons sit on the keyboard, pictures and files
 * go in with one tap, and text pasted from Google Docs, ClickUp, Word or a web
 * page keeps its headings, lists, tables and links. Typing "# ", "- ", "1. ",
 * "[] ", "> ", "```" or "---" formats as you go, and "/" lists everything
 * that can be added.
 *
 * Elements are only ever made with h(): pasted HTML is read for its words and
 * structure and never put on the page. Undo is the editor's own, because the
 * browser's can't follow changes like "make this a checklist". */

import { parse } from './richtext.js';
import { toMarkdown, editable } from './markdown.js';
import { icon } from './icons.js';

const TOPS = 'p,h1,h2,h3,h4,ul,ol,blockquote,pre,table,figure,hr';
const TEXTS = 'p,h1,h2,h3,h4,li,td,th,pre';
const PICTURE = /^image\/(png|jpe?g|gif|webp|svg\+xml|avif)$/;
const el = (n) => (n && n.nodeType === 3 ? n.parentElement : n);
const words = (n) => String(n.textContent || '').replace(/\u200b/g, '');
const looksMarkdown = (t) => /^(#{1,4}\s|[-*+]\s|\d{1,3}[.)]\s|>\s|```|\|.+\|)/m.test(t) || /\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)/.test(t);

/** What a file is called on its card and in the text, without characters that would end its label. */
export const labelOf = (name) => String(name || '').replace(/[[\]\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
const nameless = (s) => /^(image|img|picture|photo|screenshot|screen ?shot|pxl|dsc)?[\s_\d.()-]*(at[\s\d.]*(am|pm)?)?$/i.test(s);

/**
 * opts: { text, files: { id: { url, type, name } }, upload(file, onProgress) → file, label, placeholder, onInput(), onDone() }
 * Answers { el, value(), focus(words?), settled(), insert(markdown), close() }.
 */
export function pageEditor(x, opts) {
  const { h, toast } = x;
  const files = { ...(opts.files || {}) };
  const touch = window.matchMedia('(pointer: coarse)').matches;
  let working = [];
  let closed = false;

  const root = h('div', { class: 'rt ed', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': opts.label || 'Page', spellcheck: 'true', autocapitalize: 'sentences', 'data-hint': opts.placeholder || 'Write here, or type / to add something.' });
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); document.execCommand('styleWithCSS', false, false); } catch { /* the walk that saves reads either way */ }

  /* ---------- cards: a picture or a file, with its caption ---------- */

  const mdOf = (d) => `![${labelOf(d.alt)}](${d.file ? `file:${d.file}` : d.href})`;
  function card(pic) {
    const f = pic.file ? files[pic.file] : null;
    const src = pic.file ? f && f.url : pic.href;
    const isPic = pic.file ? f && PICTURE.test(f.type || '') : true;
    const d = { file: pic.file || null, href: pic.href || null, alt: pic.alt || '' };
    const fig = h('figure', { class: isPic ? 'ed-card ed-pic' : 'ed-card ed-file', contenteditable: 'false', 'data-md': mdOf(d), ...(d.file ? { 'data-fid': d.file } : { 'data-href': d.href }) }, [
      isPic && src ? h('img', { src, alt: d.alt || 'Picture', draggable: 'false', referrerpolicy: 'no-referrer' }) : h('span', { class: 'ed-ico' }, icon(f && /^(audio|video)\//.test(f.type) ? 'skip' : 'prompts', 20)),
      h('input', { class: 'ed-cap', type: 'text', value: d.alt || (isPic ? '' : (f && f.name) || ''), maxlength: 120, placeholder: isPic ? 'Caption' : 'Name', 'aria-label': isPic ? 'Caption' : 'File name' }),
      h('button', { class: 'ed-x', type: 'button', 'data-act': 'remove', 'aria-label': `Take out ${d.alt || (f && f.name) || 'the picture'}`, title: 'Take out' }, icon('close', 16))
    ]);
    return fig;
  }

  /* ---------- where the cursor is ---------- */

  const sel = () => window.getSelection();
  const inside = (n) => Boolean(n) && root.contains(n);
  function range() {
    const s = sel();
    if (s && s.rangeCount && inside(s.getRangeAt(0).commonAncestorContainer)) return s.getRangeAt(0);
    return null;
  }
  let last = null; // the cursor's place, kept while a pop-up or the file picker has the focus
  const setRange = (r) => { const s = sel(); s.removeAllRanges(); s.addRange(r); last = r.cloneRange(); };
  function caret(node, at) {
    const r = document.createRange();
    if (node.nodeType === 3) r.setStart(node, Math.min(at ?? node.length, node.length));
    else if (at === 'start') r.setStart(node, 0);
    else { r.selectNodeContents(node); r.collapse(false); if (node.lastChild && node.lastChild.nodeName === 'BR') r.setStartBefore(node.lastChild); }
    r.collapse(true);
    setRange(r);
  }
  function wake() {
    root.focus({ preventScroll: true });
    if (range()) return range();
    if (last && inside(last.startContainer)) setRange(last);
    else caret(root.lastElementChild && root.lastElementChild.matches('p,h1,h2,h3,h4') ? root.lastElementChild : endLine());
    return range();
  }
  /** Runs fn, then puts the cursor back where it was, even when the elements around it were swapped. */
  function keeping(fn) {
    const r = range();
    const was = r && [r.startContainer, r.startOffset, r.endContainer, r.endOffset];
    const swapped = fn() || new Map();
    if (!was) return;
    const [a, ao, b, bo] = was;
    const na = swapped.get(a) || a;
    const nb = swapped.get(b) || b;
    if (!inside(na) || !inside(nb)) return;
    const long = (n) => (n.nodeType === 3 ? n.length : n.childNodes.length);
    const back = document.createRange();
    back.setStart(na, Math.min(ao, long(na)));
    back.setEnd(nb, Math.min(bo, long(nb)));
    setRange(back);
  }
  const blockAt = (n) => { const b = el(n) && el(n).closest(TEXTS); return b && inside(b) && b !== root ? b : null; };
  /** The element directly in the page (or in a quote) that holds a node. */
  const topOf = (n) => { let t = el(n); while (t && t !== root && t.parentElement !== root && !(t.parentElement && t.parentElement.nodeName === 'BLOCKQUOTE' && t.matches(TOPS))) t = t.parentElement; return t === root ? null : t; };
  function beforeCaret(block) { const r = range(); if (!r) return ''; const t = document.createRange(); t.selectNodeContents(block); t.setEnd(r.startContainer, r.startOffset); return t.toString().replace(/\u200b/g, ''); }
  function afterCaret(block) { const r = range(); if (!r) return ''; const t = document.createRange(); t.selectNodeContents(block); t.setStart(r.endContainer, r.endOffset); return t.toString().replace(/\u200b/g, ''); }

  const line = () => h('p', {}, h('br'));
  function endLine() { const lastEl = root.lastElementChild; if (lastEl && lastEl.nodeName === 'P' && !words(lastEl).trim() && !lastEl.querySelector('img')) return lastEl; const p = line(); root.appendChild(p); return p; }
  const fillEmpty = (n) => { if (!n.textContent && !n.querySelector('br,img,figure,li')) n.replaceChildren(h('br')); return n; };

  /* ---------- undo ---------- */

  const past = [];
  let future = [];
  let typedAt = 0;
  const pathOf = (n, o) => { const p = [o]; while (n && n !== root) { p.unshift([...n.parentNode.childNodes].indexOf(n)); n = n.parentNode; } return p; };
  const shot = () => { const r = range(); return { nodes: [...root.childNodes].map((n) => n.cloneNode(true)), at: r ? [pathOf(r.startContainer, r.startOffset), pathOf(r.endContainer, r.endOffset)] : null }; };
  function mark(typing = false) {
    const now = Date.now();
    if (typing && now - typedAt < 900) { typedAt = now; return; }
    typedAt = typing ? now : 0;
    past.push(shot());
    if (past.length > 120) past.shift();
    future = [];
  }
  function restore(s) {
    root.replaceChildren(...s.nodes.map((n) => n.cloneNode(true)));
    if (s.at) {
      const find = (path) => { let n = root; for (const k of path.slice(0, -1)) n = n.childNodes[k] || n; return [n, Math.min(path[path.length - 1], n.nodeType === 3 ? n.length : n.childNodes.length)]; };
      try { const r = document.createRange(); r.setStart(...find(s.at[0])); r.setEnd(...find(s.at[1])); setRange(r); } catch { caret(endLine()); }
    }
    typedAt = 0;
    changed();
  }
  const undo = () => { if (!past.length) return; future.push(shot()); restore(past.pop()); };
  const redo = () => { if (!future.length) return; past.push(shot()); restore(future.pop()); };

  /* ---------- keeping the page tidy ---------- */

  const rename = (n, tagName) => { const to = h(tagName); to.append(...n.childNodes); n.replaceWith(to); return to; };
  function tidyUp() {
    keeping(() => {
      const swapped = new Map();
      // What a browser adds by itself when lines are joined: spans and fonts carrying the old line's looks.
      root.querySelectorAll('span:not(.ed-ico), font').forEach((s) => { if (!s.closest('figure')) s.replaceWith(...s.childNodes); });
      let run = null;
      for (const n of [...root.childNodes]) {
        const block = n.nodeType === 1 && n.matches(TOPS);
        if (block) { run = null; continue; }
        if (n.nodeType === 1 && n.nodeName === 'DIV') { run = null; if (n.querySelector(TOPS)) n.replaceWith(...n.childNodes); else swapped.set(n, rename(n, 'p')); continue; }
        if (n.nodeType === 3 && !n.data.trim() && !run) { n.remove(); continue; }
        if (n.nodeType === 8) { n.remove(); continue; }
        if (!run) { run = h('p'); n.before(run); }
        run.appendChild(n);
      }
      root.querySelectorAll('p > ul, p > ol, p > p, p > pre, p > blockquote, h1 > p, h2 > p, h3 > p, li > div').forEach((n) => {
        if (n.nodeName === 'DIV') { n.replaceWith(...n.childNodes); return; }
        const p = n.parentElement;
        p.after(n);
        if (!words(p).trim() && !p.querySelector('br')) p.remove();
      });
      root.querySelectorAll('pre br').forEach((b) => b.replaceWith('\n'));
      root.querySelectorAll('ul, ol').forEach((l) => { if (!l.querySelector('li')) l.remove(); });
      root.querySelectorAll('ul.ed-checks > li:not([data-done])').forEach((li) => li.setAttribute('data-done', '0'));
      root.querySelectorAll('ul:not(.ed-checks) > li[data-done], ol:not(.ed-checks) > li[data-done]').forEach((li) => li.removeAttribute('data-done'));
      if (!root.firstElementChild) { const p = line(); root.appendChild(p); swapped.set(root, p); }
      const end = root.lastElementChild;
      // There's always a line to go on writing under a picture, a table or a block of code.
      if (end && end.matches('pre,table,figure,hr,blockquote')) root.appendChild(line());
      return swapped;
    });
    root.classList.toggle('ed-blank', root.children.length === 1 && root.firstElementChild.matches('p') && !words(root) && !root.querySelector('figure'));
  }
  function changed() { tidyUp(); paint(); if (opts.onInput) opts.onInput(); }

  /* ---------- lines: headings, lists, quotes, code ---------- */

  /** Every line the selection touches: paragraphs, headings, list items, code. */
  function lines() {
    const r = range();
    if (!r) return [];
    const all = [...root.querySelectorAll('p,h1,h2,h3,h4,li,pre')].filter((b) => {
      if (b.closest('table, figure')) return false;
      if (r.collapsed) return b === blockAt(r.startContainer);
      if (!r.intersectsNode(b)) return false;
      // An item counts for its own words, not for a list inside it.
      if (b.nodeName !== 'LI') return true;
      const own = [...b.childNodes].filter((k) => !(k.nodeType === 1 && k.matches('ul,ol')));
      return own.some((k) => r.intersectsNode(k));
    });
    return all.filter((b) => !(b.nodeName !== 'LI' && b.closest('li')));
  }
  /** A list item out of its list, as a paragraph; the items after it stay a list. */
  function unlist(li, tagName = 'p') {
    const listEl = li.parentElement;
    const p = h(tagName);
    const inner = [];
    for (const k of [...li.childNodes]) { if (k.nodeType === 1 && k.matches('ul,ol')) inner.push(k); else if (k.nodeType === 1 && k.nodeName === 'P') p.append(...k.childNodes); else p.appendChild(k); }
    fillEmpty(p);
    const rest = listEl.cloneNode(false);
    rest.removeAttribute('start');
    while (li.nextSibling) rest.appendChild(li.nextSibling);
    const host = listEl.parentElement.nodeName === 'LI' ? topOf(listEl) : listEl;
    if (host !== listEl) {
      // Nested: it steps out one level at a time.
      const parent = listEl.parentElement;
      if (rest.firstElementChild) li.appendChild(rest);
      parent.after(li);
      if (!listEl.firstElementChild) listEl.remove();
      const outer = li.parentElement;
      if (outer.classList.contains('ed-checks')) { if (!li.hasAttribute('data-done')) li.setAttribute('data-done', '0'); } else li.removeAttribute('data-done');
      li.append(...[...p.childNodes].filter((k) => k.nodeName !== 'BR' || p.childNodes.length === 1), ...inner, ...[...li.children].filter((k) => k.matches('ul,ol')));
      return li;
    }
    listEl.after(p, ...inner, ...(rest.firstElementChild ? [rest] : []));
    li.remove();
    if (!listEl.firstElementChild) listEl.remove();
    return p;
  }
  function plainLine(b, tagName = 'p') {
    if (b.nodeName === 'LI') {
      let out = b;
      for (let n = 0; n < 8 && out.nodeName === 'LI'; n += 1) out = unlist(out, tagName);
      return [out];
    }
    if (b.nodeName === 'PRE') { const ps = words(b).replace(/\n$/, '').split('\n').map((t) => h(tagName, {}, t || h('br'))); b.replaceWith(...ps); return ps; }
    return [b.nodeName.toLowerCase() === tagName ? b : rename(b, tagName)];
  }
  const kindOf = (b) => {
    if (!b) return 'p';
    if (b.nodeName === 'LI') return b.parentElement.nodeName === 'OL' ? 'ol' : b.parentElement.classList.contains('ed-checks') ? 'checks' : 'ul';
    if (b.nodeName === 'PRE') return 'code';
    if (b.closest('blockquote')) return 'quote';
    return b.nodeName.toLowerCase();
  };
  const newList = (kind) => h(kind === 'ol' ? 'ol' : 'ul', kind === 'checks' ? { class: 'ed-checks' } : {});

  /** Makes the lines the cursor is on headings, a list, a quote or code; the same button again makes them text. */
  function make(kind) {
    wake();
    mark();
    let set = lines();
    if (!set.length) {
      const b = blockAt(range().startContainer);
      if (b && b.matches('td,th')) return;
      set = [endLine()];
    }
    const r = range();
    const same = set.every((b) => kindOf(b) === kind);
    const anchor = r.startContainer;
    const at = r.startOffset;
    const end = r.endContainer;
    const endAt = r.endOffset;
    if (kind === 'quote') {
      if (same) { const q = set[0].closest('blockquote'); q.replaceWith(...q.childNodes); }
      else {
        const tops = [...new Set(set.map((b) => topOf(b)))].filter((t) => t.parentElement === root);
        if (tops.length) { const q = h('blockquote'); tops[0].before(q); q.append(...tops); }
      }
    } else if (['ul', 'ol', 'checks'].includes(kind)) {
      if (same) set.forEach((b) => { if (b.isConnected && b.nodeName === 'LI') plainLine(b); });
      else {
        const items = set.filter((b) => b.nodeName === 'LI');
        // Whole lists change their kind; loose lines become items of one list.
        for (const l of new Set(items.map((b) => b.parentElement))) {
          const to = newList(kind);
          to.append(...l.childNodes);
          [...to.children].forEach((li) => { if (kind === 'checks') { if (!li.hasAttribute('data-done')) li.setAttribute('data-done', '0'); } else li.removeAttribute('data-done'); });
          l.replaceWith(to);
        }
        let list = null;
        for (const b of set) {
          if (b.nodeName === 'LI' || !b.isConnected) { list = null; continue; }
          for (const p of plainLine(b)) {
            if (!list || list.nextSibling !== p) { const prev = p.previousElementSibling; list = prev && kindOf(prev.querySelector(':scope > li')) === kind && prev.matches('ul,ol') ? prev : newList(kind); if (list !== prev) p.before(list); }
            const li = h('li', kind === 'checks' ? { 'data-done': '0' } : {});
            li.append(...p.childNodes);
            p.remove();
            list.appendChild(li);
          }
        }
      }
    } else if (kind === 'code') {
      if (same) set.forEach((b) => plainLine(b));
      else {
        const text = set.map((b) => (b.nodeName === 'LI' ? [...b.childNodes].filter((k) => !(k.nodeType === 1 && k.matches('ul,ol'))).map((k) => (k.nodeName === 'BR' ? '\n' : k.textContent)).join('') : [...b.childNodes].map((k) => (k.nodeName === 'BR' ? '\n' : k.textContent)).join(''))).join('\n').replace(/\n+$/, '');
        const pre = h('pre', {}, text || '\n');
        const first = topOf(set[0]);
        first.before(pre);
        set.forEach((b) => { const l = b.parentElement; b.remove(); let up = l; while (up && up !== root && up.matches('ul,ol,li') && !words(up).trim()) { const next = up.parentElement; up.remove(); up = next; } });
        changed();
        caret(pre.firstChild, text.length);
        return;
      }
    } else {
      const tagName = same ? 'p' : kind;
      set.forEach((b) => { if (b.isConnected) plainLine(b, tagName); });
    }
    if (inside(anchor) && inside(end) && anchor !== root) { try { const back = document.createRange(); back.setStart(anchor, Math.min(at, anchor.nodeType === 3 ? anchor.length : anchor.childNodes.length)); back.setEnd(end, Math.min(endAt, end.nodeType === 3 ? end.length : end.childNodes.length)); setRange(back); } catch { /* the cursor stays where the browser put it */ } }
    else if (set[0]) { const b = set[0].isConnected ? set[0] : null; if (b) caret(b); else { const found = [...root.querySelectorAll('li,p,h1,h2,h3')].find((n) => !words(n).trim()); if (found) caret(found); } }
    changed();
  }

  /** A list item one level in, or out. */
  function shift(out) {
    const r = wake();
    const li = el(r.startContainer).closest('li');
    if (!li || !inside(li)) return false;
    mark();
    keeping(() => {
      if (out) unlist(li);
      else {
        const prev = li.previousElementSibling;
        if (!prev) return;
        let l = [...prev.children].reverse().find((k) => k.matches('ul,ol'));
        if (!l) { l = li.parentElement.cloneNode(false); l.removeAttribute('start'); prev.appendChild(l); }
        l.appendChild(li);
      }
    });
    changed();
    return true;
  }

  /* ---------- words: bold, italic, links ---------- */

  function style(command) {
    wake();
    mark();
    try { document.execCommand('styleWithCSS', false, false); document.execCommand(command); } catch { /* not in this browser */ }
    changed();
  }
  function inlineCode() {
    const r = wake();
    mark();
    const on = el(r.startContainer).closest('code');
    if (on && inside(on)) { keeping(() => { on.replaceWith(...on.childNodes); }); changed(); return; }
    if (r.collapsed) { make('code'); return; }
    const text = r.toString();
    if (text.includes('\n') || lines().length > 1) { make('code'); return; }
    r.deleteContents();
    const c = h('code', {}, text);
    r.insertNode(c);
    setRange((() => { const n = document.createRange(); n.selectNodeContents(c); return n; })());
    changed();
  }
  function link() {
    const r = wake();
    const on = el(r.startContainer).closest('a');
    const have = on && inside(on) ? on : null;
    const place = r.cloneRange();
    const text = h('input', { type: 'text', maxlength: 300, value: have ? words(have) : r.toString().replace(/\s+/g, ' ') });
    const url = h('input', { type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', placeholder: 'https://', value: have ? have.getAttribute('href') || '' : '' });
    x.modal({
      title: have ? 'Change the Link' : 'Add a Link', submitLabel: have ? 'Save' : 'Add',
      body: [x.field('Address', url), x.field('Words to show', text, null, '(optional)'), have ? h('button', { class: 'btn btn-link', type: 'button', onclick: (e) => { mark(); have.replaceWith(...have.childNodes); changed(); e.target.closest('.modal-back').remove(); } }, 'Remove the link') : null],
      onSubmit: () => {
        const raw = url.value.trim();
        const href = /^(https?:|mailto:|tel:|#\/)/i.test(raw) ? raw : /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(raw) ? `mailto:${raw}` : raw ? `https://${raw}` : '';
        const p = parse(`[x](${href})`)[0];
        if (!href || !p || !p.lines || p.lines[0][0].t !== 'link') throw new Error('That address doesn’t look right.');
        root.focus({ preventScroll: true });
        mark();
        if (have) { have.setAttribute('href', href); have.textContent = text.value.trim() || href; setRange((() => { const n = document.createRange(); n.setStartAfter(have); n.collapse(true); return n; })()); }
        else { setRange(place); const a = h('a', { href }, text.value.trim() || href); const now = range(); now.deleteContents(); now.insertNode(a); const n = document.createRange(); n.setStartAfter(a); n.collapse(true); setRange(n); }
        changed();
      }
    });
    setTimeout(() => url.focus(), 30);
  }

  /* ---------- putting things in ---------- */

  /** Puts blocks after the line the cursor is on (in its place, when that line is empty). */
  function putBlocks(nodes, { after = true } = {}) {
    if (!nodes.length) return;
    const r = wake();
    if (!r.collapsed) r.deleteContents();
    const block = blockAt(range().startContainer);
    let top = topOf(range().startContainer) || endLine();
    if (block && block.matches('p,h1,h2,h3,h4') && words(block).trim() && afterCaret(block).trim() && beforeCaret(block).trim()) {
      // In the middle of a paragraph: it splits around them.
      const cut = range().cloneRange();
      cut.setEndAfter(block.lastChild);
      const tail = h(block.nodeName.toLowerCase());
      tail.appendChild(cut.extractContents());
      block.after(tail);
    } else if (block && block.matches('p,h1,h2,h3,h4') && words(block).trim() && !beforeCaret(block).trim() && !after) {
      top.before(...nodes);
      top = null;
    }
    if (top) {
      const empty = top.matches('p,h1,h2,h3,h4') && !words(top).trim() && !top.querySelector('img');
      top.after(...nodes);
      if (empty) top.remove();
    }
    const end = nodes[nodes.length - 1];
    if (end.matches('p,h1,h2,h3,h4,pre')) caret(end);
    else if (end.matches('ul,ol')) { const items = end.querySelectorAll('li'); caret(items[items.length - 1]); }
    else { let next = end.nextElementSibling; if (!next || !next.matches('p,h1,h2,h3,h4,ul,ol')) { next = line(); end.after(next); } caret(next.matches('ul,ol') ? next.querySelector('li') : next, 'start'); }
  }
  /** Markdown put in at the cursor: a few words join the line; blocks go under it. */
  function insert(md) {
    const blocks = editable(h, parse(md), card);
    if (!blocks.length) return;
    wake();
    mark();
    const cell = blockAt(range().startContainer);
    const only = blocks.length === 1 && blocks[0].nodeName === 'P';
    if (only || (cell && cell.matches('td,th'))) {
      const r = range();
      r.deleteContents();
      const bits = document.createDocumentFragment();
      if (only) bits.append(...blocks[0].childNodes);
      else blocks.forEach((b, n) => { if (n) bits.append(h('br')); bits.append(words(b)); });
      const end = bits.lastChild;
      r.insertNode(bits);
      const n = document.createRange();
      n.setStartAfter(end); n.collapse(true); setRange(n);
    } else {
      const li = cell && cell.nodeName === 'LI' ? cell : null;
      if (li && blocks.length === 1 && blocks[0].matches('ul,ol')) {
        // A list pasted into a list carries it on.
        const items = [...blocks[0].children];
        const checks = li.parentElement.classList.contains('ed-checks');
        items.forEach((i) => { if (checks && !i.hasAttribute('data-done')) i.setAttribute('data-done', '0'); });
        li.after(...items);
        if (!words(li).trim()) li.remove();
        caret(items[items.length - 1]);
      } else putBlocks(blocks);
    }
    changed();
  }

  function table() {
    mark();
    const row = (t) => h('tr', {}, [1, 2, 3].map(() => h(t, {}, h('br'))));
    const t = h('table', {}, [h('thead', {}, row('th')), h('tbody', {}, [row('td'), row('td')])]);
    putBlocks([t]);
    changed();
    caret(t.querySelector('th'), 'start');
  }
  function cellNow() { const r = range(); const c = r && el(r.startContainer).closest('td,th'); return c && inside(c) ? c : null; }
  function tableChange(what) {
    const c = cellNow();
    if (!c) return;
    mark();
    const t = c.closest('table');
    const tr = c.parentElement;
    const at = [...tr.children].indexOf(c);
    const rows = [...t.querySelectorAll('tr')];
    let to = c;
    if (what === 'row') { const n = h('tr', {}, [...tr.children].map(() => h('td', {}, h('br')))); if (tr.parentElement.nodeName === 'THEAD') t.querySelector('tbody').prepend(n); else tr.after(n); to = n.children[at]; }
    else if (what === 'col') rows.forEach((r) => { const n = h(r.children[at].nodeName.toLowerCase(), {}, h('br')); r.children[at].after(n); if (r === tr) to = n; });
    else if (what === 'norow') { if (tr.parentElement.nodeName === 'THEAD' || rows.length <= 2) { t.replaceWith(to = line()); } else { const next = tr.nextElementSibling || tr.previousElementSibling; tr.remove(); to = next.children[at]; } }
    else if (what === 'nocol') { if (tr.children.length <= 1) t.replaceWith(to = line()); else { const k = Math.max(0, at - 1); rows.forEach((r) => r.children[at].remove()); to = tr.children[k]; } }
    caret(to, 'start');
    changed();
  }
  /** Tab goes to the next cell, and past the last one makes a new row. */
  function nextCell(back) {
    const c = cellNow();
    const all = [...c.closest('table').querySelectorAll('td,th')];
    const n = all.indexOf(c) + (back ? -1 : 1);
    if (n < 0) return;
    if (n >= all.length) { tableChange('row'); const t = cellNow(); caret(t.parentElement.firstElementChild, 'start'); return; }
    caret(all[n]);
  }

  /* ---------- pictures and files ---------- */

  const picker = (accept) => {
    const p = h('input', { type: 'file', multiple: true, hidden: true, tabindex: '-1', ...(accept ? { accept } : {}) });
    p.addEventListener('change', () => { const list = [...p.files]; p.value = ''; if (list.length) add(list); });
    return p;
  };
  const pickPics = picker('image/*');
  const pickFiles = picker('');
  function add(list) {
    wake();
    mark();
    for (const file of list) {
      const note = h('span', { class: 'ed-cap' }, `Adding ${labelOf(file.name) || 'the file'}…`);
      const spot = h('figure', { class: 'ed-card ed-file ed-adding', contenteditable: 'false', 'data-skip': '1' }, [h('span', { class: 'ed-ico' }, icon('download', 20)), note]);
      putBlocks([spot]);
      const job = Promise.resolve(opts.upload(file, (pc) => { note.textContent = `Adding ${labelOf(file.name) || 'the file'}… ${pc}%`; })).then((f) => {
        files[f.id] = f;
        const own = String(file.name || '').replace(/\.\w+$/, '');
        const alt = PICTURE.test(f.type) ? (nameless(own) ? '' : labelOf(own).slice(0, 80)) : labelOf(f.name);
        const made = card({ file: f.id, alt });
        if (spot.isConnected) spot.replaceWith(made);
        else if (!closed) root.appendChild(made);
        // A step back in time while it was arriving would bring its placeholder back.
        for (const s of [...past, ...future]) for (const n of s.nodes) { const all = n.matches && n.matches('[data-skip]') ? [n] : n.querySelectorAll ? [...n.querySelectorAll('[data-skip]')] : []; all.forEach((a) => a.setAttribute('hidden', '')); }
        changed();
      }).catch((e) => { spot.remove(); toast((e && e.message) || 'The file couldn’t be added.', 'err'); changed(); });
      working.push(job);
      job.finally(() => { working = working.filter((j) => j !== job); });
    }
    changed();
  }

  /* ---------- typing that formats ---------- */

  const STARTS = [[/^#$/, 'h1'], [/^##$/, 'h2'], [/^###$/, 'h3'], [/^[-*+•]$/, 'ul'], [/^1[.)]$/, 'ol'], [/^(\[\s?\]|-\s?\[\s?\])$/, 'checks'], [/^\[x\]$/i, 'checks'], [/^>$/, 'quote'], [/^```$/, 'code']];
  /** "# ", "- ", "[] " at the start of a line. True when it did something. */
  function onSpace() {
    const r = range();
    const b = r && r.collapsed && blockAt(r.startContainer);
    if (!b || !b.matches('p,li')) return false;
    const typed = beforeCaret(b).trim();
    const hit = STARTS.find(([re]) => re.test(typed));
    if (!hit || (b.nodeName === 'LI' && hit[1] !== 'checks')) return false;
    mark();
    const cut = document.createRange();
    cut.selectNodeContents(b);
    cut.setEnd(r.startContainer, r.startOffset);
    cut.deleteContents();
    fillEmpty(b);
    caret(b, 'start');
    if (b.nodeName === 'LI' && b.parentElement.classList.contains('ed-checks')) { b.setAttribute('data-done', /x/i.test(typed) ? '1' : '0'); changed(); return true; }
    make(hit[1]);
    past.pop();
    if (/x/i.test(typed)) { const li = el(range().startContainer).closest('li'); if (li) li.setAttribute('data-done', '1'); }
    return true;
  }
  const INLINE = [[/\*\*([^*\s][^*]*?[^*\s]|[^*\s])\*\*$/, 'strong'], [/~~([^~\s][^~]*?[^~\s]|[^~\s])~~$/, 's'], [/`([^`]+)`$/, 'code'], [/(?:^|[^*\w])\*([^*\s][^*]*?[^*\s]|[^*\s])\*$/, 'em']];
  /** **bold**, *italic*, ~~struck~~ and `code` as the last mark is typed. */
  function onMark() {
    const r = range();
    const n = r && r.collapsed && r.startContainer;
    if (!n || n.nodeType !== 3 || el(n).closest('pre,code')) return;
    const before = n.data.slice(0, r.startOffset);
    for (const [re, tagName] of INLINE) {
      const m = re.exec(before);
      if (!m) continue;
      const len = tagName === 'strong' || tagName === 's' ? 2 : 1;
      const from = before.length - m[1].length - len * 2;
      mark();
      const cut = document.createRange();
      cut.setStart(n, from); cut.setEnd(n, before.length); cut.deleteContents();
      const made = h(tagName, {}, m[1]);
      cut.insertNode(made);
      // What's typed next is plain again.
      const gap = document.createTextNode('\u200b');
      made.after(gap);
      caret(gap, 1);
      changed();
      return;
    }
  }

  function onEnter(e) {
    const r = range();
    const b = r && blockAt(r.startContainer);
    if (!b) return;
    const put = (n, where) => { where.after(n); caret(n, 'start'); };
    if (b.nodeName === 'PRE') {
      e.preventDefault();
      mark();
      const before = beforeCaret(b);
      const rest = afterCaret(b);
      if (!rest.trim() && /\n$/.test(before)) { b.textContent = before.replace(/\n+$/, '') || '\n'; put(line(), topOf(b)); changed(); return; }
      r.deleteContents();
      const t = document.createTextNode(rest ? '\n' : '\n\n');
      r.insertNode(t);
      caret(t, 1);
      changed();
      return;
    }
    if (b.matches('td,th')) { e.preventDefault(); mark(); r.deleteContents(); const br = h('br'); r.insertNode(br); if (!br.nextSibling) br.after(h('br')); const n = document.createRange(); n.setStartAfter(br); n.collapse(true); setRange(n); changed(); return; }
    if (r.collapsed && b.matches('p') && /^```\w*$/.test(words(b).trim())) { e.preventDefault(); mark(); const lang = words(b).trim().slice(3); const pre = h('pre', lang ? { 'data-lang': lang } : {}, '\n'); b.replaceWith(pre); caret(pre.firstChild, 0); changed(); return; }
    if (r.collapsed && b.matches('p') && /^(-{3,}|\*{3,}|—-|—)$/.test(words(b).trim()) && b.parentElement === root && words(b).trim() !== '—') { e.preventDefault(); mark(); const hr = h('hr'); b.replaceWith(hr); put(line(), hr); changed(); return; }
    if (r.collapsed && b.matches('h1,h2,h3,h4') && !afterCaret(b).trim()) { e.preventDefault(); mark(); put(line(), b); changed(); return; }
    if (r.collapsed && b.matches('p') && b.parentElement.nodeName === 'BLOCKQUOTE' && !words(b).trim()) { e.preventDefault(); mark(); const q = b.parentElement; b.remove(); put(line(), q); if (!words(q).trim()) q.remove(); changed(); return; }
    if (r.collapsed && b.nodeName === 'LI' && !words(b).trim() && !b.querySelector('ul,ol')) { e.preventDefault(); mark(); caret(unlist(b), 'start'); changed(); return; }
    mark();
    if (b.nodeName === 'LI' && b.hasAttribute('data-done')) setTimeout(() => { const now = range() && el(range().startContainer).closest('li'); if (now && now !== b) now.setAttribute('data-done', '0'); }, 0);
  }

  /** Backspace at the start of a line first takes its formatting off. */
  function onBack(e) {
    const r = range();
    const b = r && r.collapsed && blockAt(r.startContainer);
    if (!b || beforeCaret(b)) return;
    if (b.matches('h1,h2,h3,h4') || (b.nodeName === 'PRE' && !words(b).trim())) { e.preventDefault(); mark(); caret(plainLine(b)[0], 'start'); changed(); }
    else if (b.nodeName === 'LI') { e.preventDefault(); mark(); caret(unlist(b), 'start'); changed(); }
    else if (b.nodeName === 'P' && b.parentElement.nodeName === 'BLOCKQUOTE' && !b.previousElementSibling) { e.preventDefault(); mark(); const q = b.parentElement; q.before(b); if (!words(q).trim()) q.remove(); caret(b, 'start'); changed(); }
    else if (b.nodeName === 'P' && b.parentElement === root && b.previousElementSibling && b.previousElementSibling.matches('figure,hr,table,pre')) {
      const prev = b.previousElementSibling;
      e.preventDefault();
      mark();
      if (prev.nodeName === 'PRE') { if (!words(b).trim() && b.nextElementSibling) b.remove(); caret(prev.lastChild || prev); }
      else if (prev.nodeName === 'HR') prev.remove();
      else if (!words(b).trim() && b.nextElementSibling) { b.remove(); }
      else if (prev.nodeName === 'FIGURE' && !prev.hasAttribute('data-skip')) prev.remove();
      changed();
    }
  }

  /* ---------- "/": everything that can be added ---------- */

  const ADDS = [
    ['Heading', 'H', 'h2 title', () => make('h2')], ['Big Heading', 'H', 'h1 title', () => make('h1')], ['Small Heading', 'H', 'h3', () => make('h3')],
    ['Bullets', 'list', 'list ul', () => make('ul')], ['Numbers', 'numbers', 'list steps ol', () => make('ol')], ['Checklist', 'checks', 'to do tasks list', () => make('checks')],
    ['Picture', 'picture', 'photo image media', () => pickPics.click()], ['File', 'prompts', 'document pdf audio video upload', () => pickFiles.click()],
    ['Table', 'table', 'grid columns rows', () => table()], ['Code', 'code', 'snippet script', () => make('code')], ['Quote', 'quote', 'said', () => make('quote')],
    ['Line', 'line', 'divider separator', () => { mark(); putBlocks([h('hr')]); changed(); }], ['Link', 'link', 'url web address', () => link()]
  ];
  let menu = null;
  function shutMenu() { if (menu) { menu.box.remove(); menu = null; } }
  function openMenu(anchor, { slash = null } = {}) {
    shutMenu();
    const box = h('div', { class: 'ed-menu', role: 'menu', 'aria-label': 'Add to the page' });
    menu = { box, slash, at: 0, shown: ADDS };
    (anchor || root.parentElement).appendChild(box);
    drawMenu('');
    if (slash) {
      const r = slash.getBoundingClientRect();
      const host = root.parentElement.getBoundingClientRect();
      box.style.left = `${Math.max(0, Math.min(r.left - host.left, host.width - 230))}px`;
      const below = window.innerHeight - r.bottom > 260;
      box.style.top = below ? `${r.top - host.top + 28}px` : '';
      box.style.bottom = below ? '' : `${host.bottom - r.top + 6}px`;
    }
  }
  function drawMenu(q) {
    const find = q.toLowerCase();
    menu.shown = ADDS.filter(([name, , more]) => !find || name.toLowerCase().includes(find) || more.includes(find));
    menu.at = Math.min(menu.at, Math.max(0, menu.shown.length - 1));
    menu.box.replaceChildren(...menu.shown.map(([name, ico], n) => h('button', { type: 'button', role: 'menuitem', class: n === menu.at && menu.slash ? 'on' : null, onmousedown: (e) => e.preventDefault(), onclick: () => pick(n) }, [ico === 'H' ? h('b', {}, 'H') : icon(ico, 18), h('span', {}, name)])));
    if (!menu.shown.length) shutMenu();
  }
  function pick(n) {
    const [, , , run] = menu.shown[n];
    const { slash } = menu;
    shutMenu();
    if (slash && slash.isConnected) { mark(); slash.replaceChildren(h('br')); root.focus({ preventScroll: true }); caret(slash, 'start'); }
    run();
  }
  function watchSlash() {
    const r = range();
    const b = r && r.collapsed && blockAt(r.startContainer);
    const t = b && b.matches('p') ? words(b) : '';
    if (/^\/[\w ]{0,14}$/.test(t)) { if (!menu || menu.slash !== b) openMenu(null, { slash: b }); if (menu) drawMenu(t.slice(1).trim()); }
    else if (menu && menu.slash) shutMenu();
  }

  /* ---------- the buttons ---------- */

  const stay = (e) => e.preventDefault(); // a tap on a button must not close the keyboard
  const btns = {};
  const button = (id, label, face, fn, attrs = {}) => (btns[id] = h('button', { class: 'rt-btn', type: 'button', title: label, 'aria-label': label, onmousedown: stay, onclick: fn, ...attrs }, face));
  const sep = () => h('span', { class: 'ed-sep', 'aria-hidden': 'true' });
  const tableBar = h('div', { class: 'ed-tablebar', role: 'group', 'aria-label': 'Table', hidden: true }, [['row', '+ Row'], ['col', '+ Column'], ['norow', '− Row'], ['nocol', '− Column']].map(([k, l]) => h('button', { class: 'wk-chip', type: 'button', onmousedown: stay, onclick: () => tableChange(k) }, l)));
  const bar = h('div', { class: 'ed-bar' }, [
    tableBar,
    h('div', { class: 'rt-bar', role: 'toolbar', 'aria-label': 'Formatting' }, [
      button('h1', 'Big heading', h('b', {}, ['H', h('sub', {}, '1')]), () => make('h1')),
      button('h2', 'Heading', h('b', {}, ['H', h('sub', {}, '2')]), () => make('h2')),
      sep(),
      button('b', 'Bold (Ctrl B)', h('b', {}, 'B'), () => style('bold')),
      button('i', 'Italic (Ctrl I)', h('i', {}, 'I'), () => style('italic')),
      button('link', 'Link (Ctrl K)', icon('link', 18), link),
      sep(),
      button('ul', 'Bullets', icon('list', 18), () => make('ul')),
      button('ol', 'Numbers', icon('numbers', 18), () => make('ol')),
      button('checks', 'Checklist', icon('checks', 18), () => make('checks')),
      button('in', 'Move in', icon('indent', 18), () => shift(false), { hidden: true }),
      button('out', 'Move out', icon('outdent', 18), () => shift(true), { hidden: true }),
      sep(),
      button('pic', 'Add pictures', icon('picture', 18), () => { wake(); pickPics.click(); }),
      button('file', 'Add files', icon('clip', 18), () => { wake(); pickFiles.click(); }),
      button('more', 'More to add', icon('plus', 18), (e) => { if (menu) shutMenu(); else { wake(); openMenu(e.currentTarget.closest('.ed-bar')); } }, { 'aria-haspopup': 'menu' }),
      sep(),
      button('s', 'Strike through', h('s', {}, 'S'), () => style('strikeThrough')),
      button('code', 'Code', icon('code', 18), inlineCode),
      button('quote', 'Quote', icon('quote', 18), () => make('quote')),
      sep(),
      button('undo', 'Undo (Ctrl Z)', icon('undo', 18), undo),
      button('redo', 'Redo', icon('redo', 18), redo)
    ])
  ]);
  function paint() {
    const r = range();
    const at = r && el(r.startContainer);
    const b = r && blockAt(r.startContainer);
    const kind = kindOf(b);
    const on = (id, yes) => btns[id].setAttribute('aria-pressed', String(Boolean(yes)));
    for (const k of ['h1', 'h2', 'ul', 'ol', 'checks', 'quote']) on(k, kind === k);
    on('code', kind === 'code' || (at && at.closest('code')));
    on('b', at && at.closest('b,strong')); on('i', at && at.closest('i,em')); on('s', at && at.closest('s,strike,del')); on('link', at && at.closest('a'));
    btns.in.hidden = btns.out.hidden = !(b && b.nodeName === 'LI');
    btns.undo.disabled = !past.length; btns.redo.disabled = !future.length;
    tableBar.hidden = !cellNow();
  }

  /* ---------- events ---------- */

  root.addEventListener('beforeinput', (e) => {
    if (e.target !== root) return;
    if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); return; }
    if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); return; }
    if (e.isComposing) { mark(true); return; }
    if (e.inputType === 'formatUnderline') { e.preventDefault(); return; }
    if (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop') { if (!e.defaultPrevented && e.inputType === 'insertFromDrop') e.preventDefault(); return; }
    if (e.inputType === 'insertText' && e.data === ' ' && onSpace()) { e.preventDefault(); return; }
    if (e.inputType === 'insertParagraph') { onEnter(e); return; }
    if (e.inputType === 'insertLineBreak' && range() && blockAt(range().startContainer) && blockAt(range().startContainer).nodeName === 'PRE') { onEnter(e); return; }
    if (e.inputType === 'deleteContentBackward') { onBack(e); if (e.defaultPrevented) return; }
    mark(/^(insertText|insertReplacementText|delete)/.test(e.inputType));
  });
  root.addEventListener('input', (e) => {
    if (e.target !== root) {
      // A caption: the card's line in the text follows it.
      const fig = e.target.closest && e.target.closest('figure');
      if (fig && fig.hasAttribute('data-md')) { fig.setAttribute('data-md', mdOf({ file: fig.getAttribute('data-fid'), href: fig.getAttribute('data-href'), alt: e.target.value })); if (opts.onInput) opts.onInput(); }
      return;
    }
    if (!e.isComposing && e.inputType === 'insertText' && /^[*`~]$/.test(e.data || '')) onMark();
    changed();
    watchSlash();
  });
  root.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (e.target !== root) { if (e.key === 'Enter' && e.target.matches('.ed-cap')) { e.preventDefault(); const fig = e.target.closest('figure'); let n = fig.nextElementSibling; if (!n || !n.matches('p')) { n = line(); fig.after(n); } root.focus({ preventScroll: true }); caret(n, 'start'); } return; }
    if (menu && menu.slash && ['ArrowDown', 'ArrowUp', 'Enter', 'Escape', 'Tab'].includes(e.key)) {
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') shutMenu();
      else if (e.key === 'Enter' || e.key === 'Tab') pick(menu.at);
      else { menu.at = (menu.at + (e.key === 'ArrowDown' ? 1 : -1) + menu.shown.length) % menu.shown.length; drawMenu(words(menu.slash).slice(1).trim()); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (menu) shutMenu(); else if (opts.onDone) opts.onDone(); return; }
    // Safari says nothing (no beforeinput) for a Backspace with nothing before it.
    if (e.key === 'Backspace' && !mod && !e.altKey && !e.isComposing) { onBack(e); if (e.defaultPrevented) return; }
    if (mod && e.key === 'Enter') { e.preventDefault(); if (opts.onDone) opts.onDone(); return; }
    if (mod && key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && key === 'y') { e.preventDefault(); redo(); return; }
    if (mod && key === 'k') { e.preventDefault(); e.stopPropagation(); link(); return; }
    if (mod && key === 'u') { e.preventDefault(); return; }
    if (e.key === 'Tab') {
      if (cellNow()) { e.preventDefault(); nextCell(e.shiftKey); }
      else if (range() && el(range().startContainer).closest('li')) { e.preventDefault(); shift(e.shiftKey); }
      else if (range() && el(range().startContainer).closest('pre') && !e.shiftKey) { e.preventDefault(); mark(); const r = range(); r.deleteContents(); const t = document.createTextNode('  '); r.insertNode(t); caret(t, 2); changed(); }
    }
  });
  root.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act="remove"]');
    if (act) { mark(); const fig = act.closest('figure'); const next = fig.nextElementSibling; fig.remove(); changed(); if (!touch) { root.focus({ preventScroll: true }); if (next && next.isConnected) caret(next, 'start'); } return; }
    const a = e.target.closest('a');
    if (a && inside(a) && (e.ctrlKey || e.metaKey)) window.open(a.href, '_blank', 'noopener');
  });
  // A tap on a checklist's box ticks it.
  const boxAt = (e) => { const li = e.target.closest && e.target.closest('li[data-done]'); if (!li || !inside(li)) return null; const r = li.getBoundingClientRect(); return e.clientX < r.left + 30 && e.clientY < r.top + 34 ? li : null; };
  root.addEventListener('mousedown', (e) => { if (boxAt(e)) e.preventDefault(); });
  root.addEventListener('click', (e) => { const li = boxAt(e); if (li) { e.preventDefault(); mark(); li.setAttribute('data-done', li.getAttribute('data-done') === '1' ? '0' : '1'); changed(); } });

  root.addEventListener('paste', (e) => {
    if (e.target.closest && e.target.closest('figure')) return;
    const d = e.clipboardData;
    if (!d) return;
    e.preventDefault();
    const got = [...(d.files || [])];
    const html = d.getData('text/html');
    const text = d.getData('text/plain').replace(/\r\n?/g, '\n');
    // Copied words can carry a picture of themselves; the words win.
    if (got.length && !text.trim()) { add(got); return; }
    const r = wake();
    const where = blockAt(r.startContainer);
    if (where && where.nodeName === 'PRE') { mark(); r.deleteContents(); const t = document.createTextNode(text); r.insertNode(t); caret(t, t.length); changed(); return; }
    if (/^https?:\/\/\S+$/.test(text.trim())) {
      // An address pasted over words links them.
      const over = r.toString().trim();
      if (over && !over.includes('\n')) { mark(); const a = h('a', { href: text.trim() }, over); r.deleteContents(); r.insertNode(a); const n = document.createRange(); n.setStartAfter(a); n.collapse(true); setRange(n); changed(); return; }
      insert(text.trim());
      return;
    }
    let md = '';
    if (html && !(looksMarkdown(text) && !/<(h[1-6]|ul|ol|table|li|strong|b|em)\b/i.test(html))) {
      try { md = toMarkdown(new DOMParser().parseFromString(html, 'text/html').body); } catch { md = ''; }
    }
    if (!md) md = looksMarkdown(text) ? text : text.split('\n').map((l) => { const holder = h('div', {}, h('p', {}, l)); return toMarkdown(holder); }).join('\n');
    if (md.trim()) insert(md);
  });
  root.addEventListener('copy', (e) => copyOut(e));
  root.addEventListener('cut', (e) => { if (copyOut(e)) { mark(); range().deleteContents(); changed(); } });
  /** Copies as text that pastes back here just as it was, and well elsewhere. */
  function copyOut(e) {
    const r = range();
    if (!r || r.collapsed || !e.clipboardData || e.target !== root && e.target.closest && e.target.closest('input')) return false;
    const holder = h('div');
    holder.appendChild(r.cloneContents());
    const md = toMarkdown(holder);
    if (!md) return false;
    e.preventDefault();
    e.clipboardData.setData('text/plain', md);
    return true;
  }
  root.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { e.preventDefault(); box.classList.add('rt-drop'); } });
  root.addEventListener('dragleave', () => box.classList.remove('rt-drop'));
  root.addEventListener('drop', (e) => {
    box.classList.remove('rt-drop');
    if (!e.dataTransfer || !e.dataTransfer.files.length) return;
    e.preventDefault();
    const p = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
    if (p && inside(p.startContainer)) setRange(p);
    add([...e.dataTransfer.files]);
  });
  // Redrawn away without being closed: it lets go of the page by itself.
  const onSelect = () => { if (!root.isConnected && root.dataset.shown) { api.close(); return; } if (root.isConnected) root.dataset.shown = '1'; const r = range(); if (r) { last = r.cloneRange(); paint(); } };
  const outside = (e) => { if (menu && !menu.box.contains(e.target) && !(btns.more && btns.more.contains(e.target))) shutMenu(); };
  document.addEventListener('selectionchange', onSelect);
  document.addEventListener('pointerdown', outside, true);

  // On a phone the buttons ride on top of the keyboard.
  const vv = touch && window.visualViewport;
  const ride = () => {
    const up = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    bar.style.transform = up > 60 ? `translateY(-${Math.round(up)}px)` : '';
    bar.classList.toggle('ed-riding', up > 60);
  };
  if (vv) { vv.addEventListener('resize', ride); vv.addEventListener('scroll', ride); }

  const box = h('div', { class: `ed-box${touch ? ' ed-touch' : ''}` }, [bar, root, pickPics, pickFiles]);

  root.replaceChildren(...editable(h, parse(opts.text || ''), card));
  // A heading with nothing under it (a new meeting's) gets a line to write on. Lines left empty aren't kept.
  root.querySelectorAll('h1,h2,h3,h4').forEach((n) => { if (!n.nextElementSibling || n.nextElementSibling.matches('h1,h2,h3,h4')) n.after(line()); });
  tidyUp();
  paint();

  const api = {
    el: box,
    value: () => toMarkdown(root),
    insert,
    settled: () => Promise.allSettled(working),
    busy: () => working.length > 0,
    files: () => files,
    /** The cursor goes near the words that were tapped, or to the first empty line, or the end. */
    focus(near) {
      root.focus({ preventScroll: true });
      const all = [...root.querySelectorAll('p,h1,h2,h3,h4,li,td,th,pre')];
      const hit = near && all.filter((b) => words(b).includes(near)).pop();
      if (hit) { caret(hit); return; }
      const empty = all.find((b) => !words(b).trim());
      if (empty) caret(empty, 'start'); else caret(all[all.length - 1] || endLine());
    },
    close() {
      closed = true;
      shutMenu();
      document.removeEventListener('selectionchange', onSelect);
      document.removeEventListener('pointerdown', outside, true);
      if (vv) { vv.removeEventListener('resize', ride); vv.removeEventListener('scroll', ride); }
    }
  };
  return api;
}
