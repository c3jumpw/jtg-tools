/* Formatted text back into the Markdown js/richtext.js reads.
 *
 * Two uses, one walk: what's in the notebook editor (js/editor.js) when it's
 * saved, and what's pasted from somewhere else (Google Docs, ClickUp, Word, a
 * web page), which arrives as HTML. Only words, structure, links and pictures
 * come out: styles, scripts and anything else in pasted HTML have no way
 * through. toMarkdown(parse(x)) reads the same as x (test/notebook-editor.test.js).
 */

import { inline, linkTarget, shortLabel } from './richtext.js';

const SKIP = new Set(['STYLE', 'SCRIPT', 'META', 'TITLE', 'HEAD', 'LINK', 'TEMPLATE', 'NOSCRIPT', 'BUTTON', 'SELECT', 'TEXTAREA', 'SVG', 'IFRAME', 'OBJECT', 'VIDEO', 'AUDIO', 'CANVAS']);
const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'TABLE', 'HR', 'FIGURE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'NAV', 'DL', 'DT', 'DD', 'FORM', 'FIELDSET', 'DETAILS', 'SUMMARY', 'ADDRESS', 'CENTER', 'BODY', 'HTML']);

const tag = (n) => String(n.nodeName || '').toUpperCase();
const attr = (n, name) => (n.getAttribute ? n.getAttribute(name) : null) || '';
const kidsOf = (n) => [...(n.childNodes || [])];
const isBlock = (n) => n.nodeType === 1 && (BLOCKS.has(tag(n)) || attr(n, 'data-md') !== '' || (tag(n) === 'IMG'));
/** An inline element with a block somewhere inside (Google Docs puts a whole document in one <b>). */
const holdsBlock = (n) => n.nodeType === 1 && !SKIP.has(tag(n)) && kidsOf(n).some((k) => isBlock(k) || holdsBlock(k));

/* ---------- words ---------- */

/** What an element does to the words in it. */
function styled(n, on) {
  const t = tag(n);
  const css = attr(n, 'style').toLowerCase().replace(/\s+/g, '');
  const out = { ...on };
  const weight = (/font-weight:(\w+)/.exec(css) || [])[1];
  if (weight) out.b = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600;
  else if (t === 'B' || t === 'STRONG') out.b = true;
  if (/font-style:(italic|oblique)/.test(css)) out.i = true; else if (/font-style:normal/.test(css)) out.i = false; else if (t === 'I' || t === 'EM') out.i = true;
  if (/line-through/.test(css) || ['S', 'STRIKE', 'DEL'].includes(t)) out.s = true;
  if (['CODE', 'TT', 'KBD', 'SAMP'].includes(t)) out.code = true;
  if (t === 'A') {
    const file = attr(n, 'data-file');
    const to = linkTarget(file ? `file:${file}` : attr(n, 'href'));
    // A heading's own anchor isn't a link worth keeping.
    if (to) out.href = to.file ? `file:${to.file}` : to.href;
  }
  return out;
}

/** Runs of words with what's on them: [{ text, b, i, s, code, href } | { br: true }]. */
function runs(nodes, on = {}) {
  const out = [];
  for (const n of nodes) {
    if (n.nodeType === 3) {
      const text = String(n.nodeValue ?? n.textContent ?? '').replace(/[\u200b\ufeff]/g, '').replace(/[\s\u00a0]+/g, ' ');
      if (text) out.push({ ...on, text });
    } else if (n.nodeType === 1 && !SKIP.has(tag(n)) && attr(n, 'data-skip') === '') {
      if (tag(n) === 'BR') out.push({ br: true });
      else if (tag(n) === 'IMG' || tag(n) === 'INPUT') continue;
      else out.push(...runs(kidsOf(n), styled(n, on)));
    }
  }
  return out;
}

const MARKS = /([\\`*_~[\]])/g;
/** Words as they were typed: escaped only where they'd read as formatting. beside: marks or other words sit around them. */
function plain(text, beside = false) {
  if (!/[\\`*_~[\]<]/.test(text)) return text;
  const literal = (p) => p.replace(MARKS, (c, _, n) => {
    const a = p[n - 1] || '';
    const z = p[n + 1] || '';
    return (c === '_' && /[\p{L}\p{N}]/u.test(a) && /[\p{L}\p{N}]/u.test(z)) || (c === '*' && /\s/.test(a) && /\s/.test(z)) ? c : `\\${c}`;
  });
  if (beside) return text.split(/(https?:\/\/[^\s<>"'`|]+)/i).map((p, n) => (n % 2 ? p : literal(p))).join('');
  const got = inline(text);
  const same = got.every((k) => k.t === 'text' || (k.t === 'link' && !/\[/.test(text))) && (got.some((k) => k.t === 'link') || got.map((k) => k.text).join('') === text);
  if (same) return text;
  // Addresses keep their underscores.
  return text.split(/(https?:\/\/[^\s<>"'`|]+)/i).map((p, n) => (n % 2 ? p : p.replace(MARKS, '\\$1'))).join('');
}

const ends = (s) => { const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s); return [m[1], m[2], m[3]]; };

/** before: what's already written on the line; after: the words that follow. */
function emit(list, order, before = '', after = '') {
  if (!order.length) return list.map((r) => plain(r.text, r.beside)).join('');
  // The mark that changes least goes outside, so *italic with **bold** in it* nests as it was written.
  const turns = (m) => list.reduce((n, r, k) => n + (k && (list[k - 1][m] || null) !== (r[m] || null) ? 1 : 0), list.some((r) => r[m]) ? 0 : 99);
  const mark = order[0] === 'href' || order.length === 1 ? order[0] : order.slice(0, -1).reduce((a, b) => (turns(b) < turns(a) ? b : a));
  const rest = order.filter((m) => m !== mark);
  let out = '';
  for (let i = 0; i < list.length;) {
    let j = i + 1;
    while (j < list.length && (list[j][mark] || null) === (list[i][mark] || null)) j += 1;
    const part = list.slice(i, j);
    const on = part[0][mark];
    const next = list[j] ? list[j].text : after;
    if (!on) out += emit(part, rest, before + out, next);
    else {
      if (mark === 'code') {
        const [a, text, z] = ends(part.map((r) => r.text).join(''));
        out += text ? `${a}${text.includes('`') ? plain(text) : `\`${text}\``}${z}` : a;
      } else {
        const [a, text, z] = ends(emit(part, rest, '', ''));
        if (!text) out += a;
        else if (mark === 'href') {
          const words = part.map((r) => r.text).join('').trim();
          const href = on.replace(/[()\s<>]/g, (c) => ({ '(': '%28', ')': '%29', '<': '%3C', '>': '%3E' }[c] || '%20'));
          const web = /^https?:/i.test(on);
          let bare = '';
          if (web && (words === shortLabel(on) || linkTarget(words)?.href === on)) bare = !z && next && !/^\s/.test(next) || (before + out && !/[\s(]$/.test(before + out + a)) ? `<${href}>` : href;
          out += `${a}${bare || `[${text}](${href})`}${z}`;
        } else {
          // *italic* right after **bold** would read as one long mark.
          const m = mark === 'b' ? '**' : mark === 's' ? '~~' : /\*$/.test(before + out + a) && !/^[\p{L}\p{N}]/u.test(z + next) ? '_' : '*';
          out += `${a}${m}${text}${m}${z}`;
        }
      }
    }
    i = j;
  }
  return out;
}

const START = /^(\s*)([-*+](?=\s)|#{1,6}(?=\s)|>|```|([-*_])(?=(?:\s*\3){2,}\s*$))/;
/** One line of a paragraph, so it doesn't turn into a heading, a list or a quote. */
const lineStart = (s) => (START.test(s) ? s.replace(/^(\s*)/, '$1\\') : s.replace(/^(\s*\d{1,3})([.)])(?=\s)/, '$1\\$2'));

/** Inline content as lines. heading: bold means nothing there. */
function linesOf(nodes, { heading = false, guard = true } = {}) {
  const rows = [[]];
  for (const r of runs(nodes)) { if (r.br) rows.push([]); else rows[rows.length - 1].push(heading ? { ...r, b: false } : r); }
  // One plain run is checked as a whole; among others, each mark in it is taken literally.
  for (const row of rows) if (row.length > 1 || (row[0] && Object.keys(row[0]).length > 1)) row.forEach((r) => { r.beside = true; });
  return rows.map((row) => emit(row, ['href', 'b', 's', 'i', 'code']).replace(/ {2,}/g, ' ').trim()).map((s) => (guard ? lineStart(s) : s));
}

/* ---------- blocks ---------- */

const pad = (s, n) => s.split('\n').map((l) => (l ? ' '.repeat(n) + l : l)).join('\n');
const HEADS = { H1: 1, H2: 2, H3: 3, H4: 4, H5: 4, H6: 4 };

function code(n) {
  const grab = (x) => (x.nodeType === 3 ? String(x.nodeValue ?? x.textContent ?? '') : tag(x) === 'BR' ? '\n' : kidsOf(x).map((k) => grab(k) + (k.nodeType === 1 && ['DIV', 'P', 'LI'].includes(tag(k)) ? '\n' : '')).join(''));
  const text = grab(n).replace(/\u200b/g, '').replace(/\u00a0/g, ' ').replace(/\n+$/, '').replace(/^(\s{0,3})```/gm, '$1\u200b```');
  const inner = kidsOf(n).find((k) => tag(k) === 'CODE');
  const lang = attr(n, 'data-lang') || (/(?:language|lang)-([\w+#.-]{1,20})/.exec(`${attr(n, 'class')} ${inner ? attr(inner, 'class') : ''}`) || [])[1] || '';
  return text.trim() ? `\`\`\`${lang}\n${text}\n\`\`\`` : '';
}

function picture(n) {
  const md = attr(n, 'data-md');
  if (md) return md;
  const src = attr(n, 'src');
  if (!/^https:\/\//i.test(src) || !linkTarget(src)) return '';
  // Tracking dots and spacers.
  if (Number(attr(n, 'width')) === 1 || Number(attr(n, 'height')) === 1) return '';
  return `![${attr(n, 'alt').replace(/[[\]\n]/g, ' ').trim().slice(0, 120)}](${src.replace(/[()\s]/g, (c) => ({ '(': '%28', ')': '%29' }[c] || '%20'))})`;
}

function list(n) {
  const ordered = tag(n) === 'OL';
  const items = [];
  for (const li of kidsOf(n)) {
    if (li.nodeType !== 1 || SKIP.has(tag(li))) continue;
    // <ul><li>a</li><ul>…</ul></ul>: a list inside a list belongs to the item before it.
    if (tag(li) === 'UL' || tag(li) === 'OL') { const inner = list(li); if (inner) { if (!items.length) items.push({ lines: [''], check: null, blocks: [] }); items[items.length - 1].blocks.push({ list: true, text: inner }); } continue; }
    const item = { lines: [], check: null, blocks: [] };
    const done = attr(li, 'data-done');
    if (done !== '') item.check = done === '1';
    else {
      const box = findBox(li);
      if (box) item.check = box.getAttribute('checked') !== null || box.checked === true || attr(box, 'aria-checked') === 'true';
      else if (attr(li, 'aria-checked')) item.check = attr(li, 'aria-checked') === 'true';
    }
    let run = [];
    const flush = () => { if (run.length) { const l = linesOf(run, { guard: false }).filter((s, k, all) => s || all.length === 1); if (l.some(Boolean)) { if (item.blocks.length) item.blocks.push({ text: l.map(lineStart).join('\n') }); else item.lines.push(...l); } run = []; } };
    const take = (nodes) => {
      for (const k of nodes) {
        if (k.nodeType === 1 && (isBlock(k) || holdsBlock(k)) && !SKIP.has(tag(k)) && attr(k, 'data-skip') === '') {
          flush();
          if (['UL', 'OL'].includes(tag(k))) { const t = list(k); if (t) item.blocks.push({ list: true, text: t }); }
          else if (['P', 'DIV', 'LABEL', 'SPAN'].includes(tag(k)) || holdsBlock(k) && !isBlock(k)) { take(kidsOf(k)); flush(); }
          else blocks([k]).forEach((t) => item.blocks.push({ text: t }));
        } else run.push(k);
      }
    };
    take(kidsOf(li));
    flush();
    items.push(item);
  }
  while (items.length && !items[items.length - 1].lines.some(Boolean) && !items[items.length - 1].blocks.length) items.pop();
  let at = ordered ? Number(attr(n, 'start')) || 1 : 0;
  return items.map((it) => {
    const mark = ordered ? `${at++}. ` : '- ';
    const deep = it.blocks.some((b) => !b.list) ? 4 : ordered ? 3 : 2;
    const [first = '', ...more] = it.lines;
    const head = `${mark}${it.check === null ? '' : it.check ? '[x] ' : '[ ] '}${first}`;
    return [head, ...more.filter(Boolean).map((s) => pad(lineStart(s), deep)), ...it.blocks.map((b) => (b.list ? '' : '\n') + pad(b.text, deep))].join('\n');
  }).join('\n');
}
function findBox(n) {
  for (const k of kidsOf(n)) {
    if (k.nodeType !== 1 || ['UL', 'OL'].includes(tag(k))) continue;
    if (tag(k) === 'INPUT' && attr(k, 'type').toLowerCase() === 'checkbox') return k;
    const inner = findBox(k);
    if (inner) return inner;
  }
  return null;
}

function table(n) {
  const rows = [];
  const walk = (x) => { for (const k of kidsOf(x)) { if (k.nodeType !== 1) continue; if (tag(k) === 'TR') rows.push(kidsOf(k).filter((c) => ['TD', 'TH'].includes(tag(c)))); else if (['THEAD', 'TBODY', 'TFOOT'].includes(tag(k))) walk(k); } };
  walk(n);
  const full = rows.filter((r) => r.length);
  const wide = Math.max(0, ...full.map((r) => r.length));
  if (!wide) return [];
  // A table of one column is how old emails lay a page out: its cells are just text.
  if (wide === 1) return full.flatMap((r) => blocks(kidsOf(r[0])));
  const cell = (c) => {
    if (!c) return '';
    const parts = kidsOf(c).some((k) => isBlock(k) || holdsBlock(k)) ? blocks(kidsOf(c)).flatMap((b) => b.split('\n')).map((s) => s.replace(/^\s*[-*]\s+(\[[ x]\]\s+)?/, '• ')) : linesOf(kidsOf(c), { guard: false });
    return parts.map((s) => s.trim()).filter(Boolean).join('<br>').replace(/\\?\|/g, '\\|');
  };
  const line = (r) => `| ${Array.from({ length: wide }, (_, k) => cell(r[k]) || ' ').join(' | ')} |`.replace(/ {2,}/g, ' ');
  if (!full.some((r) => r.some((c) => cell(c)))) return [];
  return [[line(full[0]), `|${' --- |'.repeat(wide)}`, ...full.slice(1).map(line)].join('\n')];
}

/** The blocks some nodes hold, each as its Markdown. */
function blocks(nodes) {
  const out = [];
  let run = [];
  const flush = () => {
    if (!run.length) return;
    let para = [];
    const end = () => { if (para.length) { out.push(para.join('\n')); para = []; } };
    for (const l of linesOf(run)) { if (l) para.push(l); else end(); }
    end();
    run = [];
  };
  for (const n of nodes) {
    if (n.nodeType !== 1 || SKIP.has(tag(n)) || attr(n, 'data-skip') !== '') { if (n.nodeType === 3) run.push(n); continue; }
    if (!isBlock(n)) { if (holdsBlock(n)) { flush(); out.push(...blocks(kidsOf(n))); } else run.push(n); continue; }
    flush();
    const t = tag(n);
    if (attr(n, 'data-md') || t === 'IMG') { const p = picture(n); if (p) out.push(p); }
    else if (HEADS[t]) {
      if (kidsOf(n).some((k) => isBlock(k) || holdsBlock(k))) { out.push(...blocks(kidsOf(n))); continue; }
      const text = linesOf(kidsOf(n), { heading: true, guard: false }).filter(Boolean).join(' ');
      if (text) out.push(`${'#'.repeat(HEADS[t])} ${text}`);
    } else if (t === 'UL' || t === 'OL') { const l = list(n); if (l) out.push(l); }
    else if (t === 'LI') { const l = list({ nodeName: 'UL', childNodes: [n] }); if (l) out.push(l); }
    else if (t === 'BLOCKQUOTE') { const q = blocks(kidsOf(n)).join('\n\n'); if (q) out.push(q.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')); }
    else if (t === 'PRE') { const c = code(n); if (c) out.push(c); }
    else if (t === 'TABLE') out.push(...table(n));
    else if (t === 'HR') out.push('---');
    else out.push(...blocks(kidsOf(n)));
  }
  flush();
  return out;
}

/** An element's content (the editor, or pasted HTML's body) as Markdown. */
export function toMarkdown(root) {
  return blocks(kidsOf(root)).join('\n\n').trim();
}

/* ---------- into the editor ---------- */

/** Parsed blocks as plain, editable elements (js/richtext.js render is the reading view). card(pic) draws a picture or a file. */
export function editable(h, list, card) {
  const span = (k) => {
    if (k.t === 'text') return k.text;
    if (k.t === 'br') return h('br');
    if (k.t === 'code') return h('code', {}, k.text);
    if (k.t === 'pic') return `[${k.alt || 'picture'}]`;
    if (k.t === 'link') return h('a', k.file ? { 'data-file': k.file } : { href: k.href }, k.kids.map(span));
    return h({ b: 'strong', i: 'em', s: 's' }[k.t], {}, k.kids.map(span));
  };
  const rows = (lines) => lines.flatMap((l, n) => (n ? [h('br'), ...l.map(span)] : l.map(span)));
  const some = (kids) => (kids.length ? kids : [h('br')]);
  const block = (b) => {
    if (b.t === 'h') return [h(`h${b.level}`, {}, b.kids.map(span))];
    if (b.t === 'p') {
      // A picture in the middle of a sentence gets its own line here.
      const out = [];
      let run = [];
      const flush = () => { if (run.length) out.push(h('p', {}, rows(run))); run = []; };
      for (const l of b.lines) { if (l.some((k) => k.t === 'pic')) { const words = l.filter((k) => k.t !== 'pic'); if (words.some((k) => k.t !== 'text' || k.text.trim())) run.push(words); flush(); l.filter((k) => k.t === 'pic').forEach((k) => out.push(card(k))); } else run.push(l); }
      flush();
      return out;
    }
    if (b.t === 'hr') return [h('hr')];
    if (b.t === 'pics') return b.pics.map(card);
    if (b.t === 'pre') return [h('pre', b.lang ? { 'data-lang': b.lang } : {}, b.text || '\n')];
    if (b.t === 'quote') return [h('blockquote', {}, some(b.blocks.flatMap(block)))];
    if (b.t === 'table') return [h('table', {}, [
      h('thead', {}, h('tr', {}, b.head.map((c) => h('th', {}, some(c.map(span)))))),
      h('tbody', {}, b.rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, some(c.map(span)))))))
    ])];
    if (b.t === 'list') {
      const checks = b.items.some((i) => i.check !== null);
      return [h(b.ordered ? 'ol' : 'ul', { ...(checks ? { class: 'ed-checks' } : {}), ...(b.ordered && b.start !== 1 ? { start: b.start } : {}) }, b.items.map((i) => h('li', i.check === null ? {} : { 'data-done': i.check ? '1' : '0' }, [...some(rows(i.lines)), ...i.blocks.flatMap(block)])))];
    }
    return [];
  };
  return list.flatMap(block);
}
