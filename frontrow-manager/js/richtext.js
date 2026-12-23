/* Formatted text for Work descriptions and comments (MK, Dec 22: task
 * descriptions were "too plain and hard to read and act on").
 *
 * parse(text) reads a small, forgiving part of Markdown into plain objects;
 * render(h, blocks, ctx) turns those into elements with the app's own h().
 * Nothing is ever set as HTML, and only http(s), mail, phone, in-app and
 * stored-file links become links, so text from a person, an assistant or an
 * import can't run anything.
 *
 * What it reads (the same list is given to the assistants):
 *   # Heading, ## Heading, ### Heading       **bold**  *italic*  ~~struck~~  `code`
 *   - bullet (two spaces in for a sub-bullet)       1. numbered
 *   - [ ] to do    - [x] done                       ---  a separator
 *   > a quote      | tables |                       ``` a block of code ```
 *   [label](https://…)     a bare link shows as a short label ("Canva design")
 *   ![caption](file:<id>)  a picture stored with the item
 *   ![caption](https://…)  a picture from the web
 * A new line is a new line, and "text" over "---" is text and a separator,
 * not a heading: descriptions written before this read as they were meant.
 */

const FILE_RE = /^file:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const HR_RE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const HEAD_RE = /^\s{0,3}(#{1,6})\s+(\S.*)$/;
const ITEM_RE = /^(\s*)(?:([-*+•])\s+|(\d{1,3})[.)]\s+)(.*)$/;
const CHECK_RE = /^\[([ xX])\](?:\s+(.*))?$/;
const FENCE_RE = /^\s{0,3}```/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const MAX_DEPTH = 6;

/* ---------- links ---------- */

/** What a link in the text may open: { href } or { file: id }, or null when it isn't a link we open. */
export function linkTarget(raw) {
  const u = String(raw || '').trim();
  const f = FILE_RE.exec(u);
  if (f) return { file: f[1].toLowerCase() };
  if (/^https?:\/\/[^\s<>"]+$/i.test(u)) { try { return { href: new URL(u).href }; } catch { return null; } }
  if (/^mailto:[^\s<>"]+@[^\s<>"]+$/i.test(u) || /^tel:\+?[\d().\- ]+$/i.test(u)) return { href: u };
  if (/^#\/[^\s<>"]*$/.test(u)) return { href: u, inApp: true };
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,12}(?:\/[^\s<>"]*)?$/i.test(u)) return { href: `https://${u}` };
  return null;
}

const NAMED = [
  [/(^|\.)canva\.(com|link)$/, () => 'Canva design'],
  [/^docs\.google\.com$/, (p) => (p.startsWith('/spreadsheets') ? 'Google Sheet' : p.startsWith('/presentation') ? 'Google Slides' : p.startsWith('/forms') ? 'Google Form' : 'Google Doc')],
  [/^drive\.google\.com$/, (p) => (p.includes('/folders/') ? 'Google Drive folder' : 'Google Drive file')],
  [/^calendar\.google\.com$/, () => 'Google Calendar'],
  [/^meet\.google\.com$/, () => 'Google Meet'],
  [/^(app|sharing)\.clickup\.com$/, (p) => (/\/t\//.test(p) ? 'ClickUp task' : 'ClickUp')],
  [/^(www\.)?notion\.so$|^app\.notion\.com$|\.notion\.site$/, () => 'Notion page'],
  [/^core\.mkcworkspace\.com$|^frontrow-manager\.mkcworkspace\.com$/, () => 'MKC Core'],
  [/^github\.com$/, (p) => { const [, owner, repo, kind, n] = p.split('/'); return !owner ? 'GitHub' : kind === 'pull' ? `GitHub ${repo} #${n}` : repo ? `GitHub ${repo}` : `GitHub ${owner}`; }],
  [/^(www\.|m\.)?youtube\.com$|^youtu\.be$/, () => 'YouTube video'],
  [/^(www\.)?figma\.com$/, () => 'Figma file'],
  [/^(www\.)?dropbox\.com$/, () => 'Dropbox file'],
  [/^(www\.)?loom\.com$/, () => 'Loom video'],
  [/^fathom\.video$/, () => 'Fathom recording'],
  [/zoom\.us$/, () => 'Zoom meeting'],
  [/^claude\.ai$/, (p) => (p.includes('artifact') ? 'Claude artifact' : p.includes('chat') ? 'Claude chat' : 'Claude')]
];

/** A bare link's short label: "Canva design", "GitHub frontrow #12", "amchar.com › sale". */
export function shortLabel(href) {
  let u;
  try { u = new URL(href); } catch { return String(href).slice(0, 40); }
  if (u.protocol === 'mailto:' || u.protocol === 'tel:') return decodeURIComponent(u.pathname);
  const host = u.hostname.toLowerCase();
  for (const [re, name] of NAMED) if (re.test(host)) return name(u.pathname);
  const site = host.replace(/^www\./, '');
  let last = u.pathname.split('/').filter(Boolean).pop() || '';
  try { last = decodeURIComponent(last); } catch { /* keep it as it is */ }
  // Only a page's own readable name is worth showing; ids and long names aren't.
  last = last.replace(/\.(html?|php|aspx?)$/i, '');
  return last && last.length <= 28 && !/\d{5,}|[0-9a-f]{12,}/i.test(last) ? `${site} › ${last}` : site;
}

/* ---------- inside a line ---------- */

/** Where a ( … ) that started at `from` ends, allowing one pair of brackets inside; -1 when it doesn't. */
function closeParen(s, from) {
  let deep = 0;
  for (let i = from; i < s.length; i += 1) {
    const c = s[i];
    if (c === '\n' || c === ' ' && deep === 0 && !/^\s+"[^"]*"\)/.test(s.slice(i, i + 200))) return -1;
    if (c === '(') deep += 1;
    else if (c === ')') { if (deep === 0) return i; deep -= 1; }
  }
  return -1;
}

/** A link's or picture's [label](target) at i (i is on the "["); null when it isn't one. */
function bracket(s, i) {
  let deep = 0;
  let end = -1;
  for (let k = i; k < s.length && k < i + 600; k += 1) {
    if (s[k] === '\\') { k += 1; continue; }
    if (s[k] === '[') deep += 1;
    else if (s[k] === ']') { deep -= 1; if (deep === 0) { end = k; break; } }
  }
  if (end < 0 || s[end + 1] !== '(') return null;
  const close = closeParen(s, end + 2);
  if (close < 0) return null;
  const target = s.slice(end + 2, close).trim().replace(/\s+"[^"]*"$/, '').replace(/^<|>$/g, '');
  return { label: s.slice(i + 1, end), target, next: close + 1 };
}

const wordy = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/** One line into text, bold, italic, struck, code, links, pictures and breaks. */
export function inline(s, depth = 0) {
  const out = [];
  let text = '';
  const flush = () => { if (text) { out.push({ t: 'text', text }); text = ''; } };
  const gone = {}; // markers with no closer from here on: looked for once, not at every star
  const closer = (mark, from) => {
    if (gone[mark] !== undefined && from >= gone[mark]) return -1;
    let j = s.indexOf(mark, from);
    while (j > 0 && (/\s/.test(s[j - 1]) || s[j - 1] === '\\')) j = s.indexOf(mark, j + 1);
    if (j < 0) gone[mark] = from;
    return j;
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && /[\\`*_~[\]()#+\-.!>|{}]/.test(s[i + 1])) { text += s[i + 1]; i += 2; continue; }
    if (c === '`') {
      const j = s.indexOf('`', i + 1);
      if (j > i + 1) { flush(); out.push({ t: 'code', text: s.slice(i + 1, j) }); i = j + 1; continue; }
    }
    if (c === '!' && s[i + 1] === '[') {
      const b = bracket(s, i + 1);
      const to = b && linkTarget(b.target);
      if (to && !to.inApp && !/^(mailto|tel):/i.test(to.href || '')) { flush(); out.push({ t: 'pic', alt: b.label.trim(), ...to }); i = b.next; continue; }
    }
    if (c === '[') {
      const b = bracket(s, i);
      const to = b && linkTarget(b.target);
      if (to) {
        flush();
        const label = b.label.trim();
        // A label that is just the address again is no label.
        const bare = !label || /^https?:\/\//i.test(label);
        out.push({ t: 'link', ...to, kids: bare ? [{ t: 'text', text: to.href ? shortLabel(to.href) : 'File' }] : depth < MAX_DEPTH ? inline(label, depth + 1).filter((k) => k.t !== 'link') : [{ t: 'text', text: label }] });
        i = b.next; continue;
      }
    }
    if (c === '<') {
      const br = /^<br\s*\/?>/i.exec(s.slice(i, i + 8));
      if (br) { flush(); out.push({ t: 'br' }); i += br[0].length; continue; }
      const auto = /^<(https?:\/\/[^\s<>"]+)>/i.exec(s.slice(i, i + 2100));
      if (auto) { flush(); const to = linkTarget(auto[1]); if (to) { out.push({ t: 'link', ...to, kids: [{ t: 'text', text: shortLabel(to.href) }] }); i += auto[0].length; continue; } }
    }
    if ((c === 'h' || c === 'H') && !wordy(s[i - 1])) {
      const m = /^https?:\/\/[^\s<>"'`|]+/i.exec(s.slice(i, i + 2100));
      if (m) {
        let u = m[0];
        // Punctuation after an address belongs to the sentence; a ")" only when it was opened outside.
        for (;;) {
          const last = u[u.length - 1];
          if (/[.,;:!?*_~\]}”’…]/.test(last)) { u = u.slice(0, -1); continue; }
          if (last === ')' && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) { u = u.slice(0, -1); continue; }
          break;
        }
        const to = linkTarget(u);
        if (to) { flush(); out.push({ t: 'link', ...to, kids: [{ t: 'text', text: shortLabel(to.href) }] }); i += u.length; continue; }
      }
    }
    if (depth < MAX_DEPTH) {
      const pair = s.startsWith('***', i) ? ['***', 'both'] : s.startsWith('**', i) ? ['**', 'b'] : s.startsWith('__', i) ? ['__', 'b'] : s.startsWith('~~', i) ? ['~~', 's'] : c === '*' || c === '_' ? [c, 'i'] : null;
      if (pair) {
        const [mark, kind] = pair;
        const from = i + mark.length;
        const opens = from < s.length && !/\s/.test(s[from]) && !(mark[0] === '_' && wordy(s[i - 1]));
        let j = opens ? closer(mark, from + 1) : -1;
        // One star inside bold isn't the end of italics, and an underscore inside a_name isn't one at all.
        while (kind === 'i' && j > 0 && (s[j + 1] === mark || (mark === '_' && wordy(s[j + 1])))) j = closer(mark, j + (s[j + 1] === mark ? 2 : 1));
        // "**bold *and italic***": the last star of three closes the italics inside.
        if (j > 0 && kind === 'b' && s[j + 2] === mark[0]) j += 1;
        if (j > 0) {
          flush();
          const kids = inline(s.slice(from, j), depth + 1);
          out.push(kind === 'both' ? { t: 'b', kids: [{ t: 'i', kids }] } : { t: kind, kids });
          i = j + mark.length; continue;
        }
        text += mark; i = from; continue;
      }
    }
    text += c; i += 1;
  }
  flush();
  return out;
}

/* ---------- lines into blocks ---------- */

/** A heading's words, without the closing ## some people add. */
function headText(raw) {
  const r = raw.trimEnd();
  let e = r.length;
  while (r[e - 1] === '#') e -= 1;
  return e < r.length && e > 0 && /\s/.test(r[e - 1]) ? r.slice(0, e).trimEnd() : r;
}

const indentOf = (s) => { let n = 0; for (const c of s) { if (c === ' ') n += 1; else if (c === '\t') n += 4; else break; } return n; };

function cellsOf(line) {
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i += 1; continue; }
    if (s[i] === '`') code = !code;
    if (s[i] === '|' && !code) { cells.push(cur.trim()); cur = ''; } else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

/** The text as blocks. Each checkbox keeps the line it is on, so ticking it changes that line. */
export function parse(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  return blocksOf(lines.map((s, n) => ({ s, n })), 0);
}

function blocksOf(lines, depth) {
  const out = [];
  let para = [];
  const endPara = () => {
    if (!para.length) return;
    const rows = para.map((l) => inline(l.trim()));
    // Lines that are only pictures stand on their own, side by side when there are several.
    let run = [];
    const flushRun = () => { if (run.length) { out.push({ t: 'p', lines: run }); run = []; } };
    for (const r of rows) {
      const solid = r.filter((k) => k.t !== 'text' || k.text.trim());
      if (solid.length && solid.every((k) => k.t === 'pic')) {
        flushRun();
        const prev = out[out.length - 1];
        if (prev && prev.t === 'pics' && prev.open) prev.pics.push(...solid); else out.push({ t: 'pics', pics: solid, open: true });
      } else run.push(r);
    }
    flushRun();
    para = [];
  };
  let i = 0;
  while (i < lines.length) {
    const { s } = lines[i];
    if (!s.trim()) { endPara(); i += 1; continue; }
    if (FENCE_RE.test(s)) {
      endPara();
      const body = [];
      const lang = (/^\s*```+\s*([\w+#.-]{1,20})\s*$/.exec(s) || [])[1];
      i += 1;
      while (i < lines.length && !FENCE_RE.test(lines[i].s)) { body.push(lines[i].s); i += 1; }
      i += 1;
      out.push({ t: 'pre', text: body.join('\n'), ...(lang ? { lang } : {}) });
      continue;
    }
    if (HR_RE.test(s)) { endPara(); out.push({ t: 'hr' }); i += 1; continue; }
    const head = HEAD_RE.exec(s);
    if (head) { endPara(); out.push({ t: 'h', level: Math.min(head[1].length, 4), kids: inline(headText(head[2])) }); i += 1; continue; }
    if (/^\s{0,3}>/.test(s) && depth < MAX_DEPTH) {
      endPara();
      const inner = [];
      while (i < lines.length && /^\s{0,3}>/.test(lines[i].s)) { inner.push({ s: lines[i].s.replace(/^\s{0,3}>\s?/, ''), n: lines[i].n }); i += 1; }
      out.push({ t: 'quote', blocks: blocksOf(inner, depth + 1) });
      continue;
    }
    if (s.includes('|') && i + 1 < lines.length && lines[i + 1].s.includes('-') && lines[i + 1].s.includes('|') && TABLE_SEP_RE.test(lines[i + 1].s)) {
      endPara();
      const headCells = cellsOf(s);
      const rows = [];
      i += 2;
      while (i < lines.length && lines[i].s.trim() && lines[i].s.includes('|')) { rows.push(cellsOf(lines[i].s)); i += 1; }
      const width = headCells.length;
      out.push({ t: 'table', head: headCells.map((c) => inline(c)), rows: rows.map((r) => Array.from({ length: width }, (_, k) => inline(r[k] || ''))) });
      continue;
    }
    if (ITEM_RE.test(s)) {
      endPara();
      i = listAt(lines, i, out, depth);
      continue;
    }
    para.push(s);
    i += 1;
  }
  endPara();
  for (const b of out) delete b.open;
  return out;
}

/** Reads one list starting at line i into out; answers the line after it. */
function listAt(lines, i, out, depth) {
  const first = ITEM_RE.exec(lines[i].s);
  const base = indentOf(first[1]);
  const ordered = first[3] !== undefined;
  const list = { t: 'list', ordered, start: ordered ? Number(first[3]) : null, items: [] };
  while (i < lines.length) {
    const m = ITEM_RE.exec(lines[i].s);
    if (!m || HR_RE.test(lines[i].s) || indentOf(m[1]) < base || (m[3] !== undefined) !== ordered) break;
    const check = CHECK_RE.exec(m[4]);
    const item = { lines: [inline(check ? check[2] || '' : m[4])], check: check ? check[1] !== ' ' : null, line: lines[i].n, blocks: [] };
    list.items.push(item);
    i += 1;
    // What sits further in belongs to this item: more of its text, or a list inside it.
    const inner = [];
    for (;;) {
      let k = i;
      while (k < lines.length && !lines[k].s.trim()) k += 1;
      if (k >= lines.length || indentOf(lines[k].s) < base + 2) break;
      if (k > i && !ITEM_RE.test(lines[k].s) && indentOf(lines[k].s) < base + 3) break;
      while (i <= k) { inner.push(lines[i]); i += 1; }
    }
    if (inner.length && depth < MAX_DEPTH) {
      const cut = Math.min(...inner.filter((l) => l.s.trim()).map((l) => indentOf(l.s)));
      item.blocks = blocksOf(inner.map((l) => ({ s: l.s.replace(/\t/g, '    ').slice(cut), n: l.n })), depth + 1);
      // Plain text right under the item is the rest of its line.
      if (item.blocks[0] && item.blocks[0].t === 'p') item.lines.push(...item.blocks.shift().lines);
    }
    // One empty line between items keeps it one list.
    let k = i;
    while (k < lines.length && !lines[k].s.trim()) k += 1;
    const next = k < lines.length ? ITEM_RE.exec(lines[k].s) : null;
    if (k > i && next && indentOf(next[1]) === base && (next[3] !== undefined) === ordered && !HR_RE.test(lines[k].s)) i = k;
  }
  out.push(list);
  return i;
}

/* ---------- changing the text ---------- */

/** The text with the checkbox on one line ticked or cleared. */
export function setCheck(text, line, on) {
  const lines = String(text || '').split('\n');
  if (lines[line] === undefined) return text;
  lines[line] = lines[line].replace(/^(\s*(?:>\s*)*(?:[-*+•]|\d{1,3}[.)])\s+)\[[ xX]\]/, `$1[${on ? 'x' : ' '}]`);
  return lines.join('\n');
}

/** Every stored file the text shows or links. */
export function fileIds(text) {
  const ids = new Set();
  for (const m of String(text || '').matchAll(/\]\(\s*<?file:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi)) ids.add(m[1].toLowerCase());
  return [...ids];
}

/**
 * What a toolbar button does to the text: { from, to, put, select: [a, b] }
 * replaces from–to with `put` and selects a–b of it.
 */
export function edit(text, a, b, kind) {
  const sel = text.slice(a, b);
  const wrap = (mark, word) => {
    if (sel && text.slice(a - mark.length, a) === mark && text.slice(b, b + mark.length) === mark) return { from: a - mark.length, to: b + mark.length, put: sel, select: [0, sel.length] };
    const inner = sel || word;
    return { from: a, to: b, put: `${mark}${inner}${mark}`, select: [mark.length, mark.length + inner.length] };
  };
  if (kind === 'bold') return wrap('**', 'bold');
  if (kind === 'italic') return wrap('*', 'italic');
  if (kind === 'link') {
    const isUrl = /^https?:\/\/\S+$/.test(sel);
    const label = isUrl ? 'label' : sel || 'label';
    const url = isUrl ? sel : 'https://';
    const put = `[${label}](${url})`;
    return { from: a, to: b, put, select: isUrl || !sel ? [1, 1 + label.length] : [label.length + 3, put.length - 1] };
  }
  // The rest work on whole lines.
  const from = text.lastIndexOf('\n', a - 1) + 1;
  let to = text.indexOf('\n', b);
  if (to < 0) to = text.length;
  const rows = text.slice(from, to).split('\n');
  const STRIP = /^(\s*)(?:#{1,6}\s+|(?:[-*+•]|\d{1,3}[.)])\s+(?:\[[ xX]\]\s+)?)?/;
  const lead = { heading: () => '## ', bullets: () => '- ', numbers: (n) => `${n + 1}. `, checks: () => '- [ ] ' }[kind];
  if (!lead) return { from: a, to: b, put: sel, select: [0, sel.length] };
  const IS = { heading: /^\s*#{1,6}\s/, bullets: /^\s*[-*+•]\s+(?!\[[ xX]\])/, numbers: /^\s*\d{1,3}[.)]\s/, checks: /^\s*[-*+•]\s+\[[ xX]\]/ }[kind];
  const filled = rows.filter((r) => r.trim());
  const already = filled.length > 0 && filled.every((r) => IS.test(r));
  let n = 0;
  const put = rows.map((r) => {
    if (!r.trim() && rows.length > 1) return r;
    const bare = r.replace(STRIP, '$1');
    if (already) return bare;
    const m = /^\s*/.exec(bare)[0];
    return `${m}${lead(n++)}${bare.slice(m.length)}`;
  }).join('\n');
  return { from, to, put, select: a === b ? [put.length, put.length] : [0, put.length] };
}

/** Enter at the end of a list line starts the next one; on an empty one it ends the list. Null: a plain Enter. */
export function nextLine(text, at) {
  const from = text.lastIndexOf('\n', at - 1) + 1;
  const row = text.slice(from, at);
  const m = /^(\s*)(?:([-*+•])|(\d{1,3})([.)]))(\s+)(\[[ xX]\]\s+)?(.*)$/.exec(row);
  if (!m) return null;
  if (!m[7].trim()) return { from, to: at, put: '' };
  return { from: at, to: at, put: `\n${m[1]}${m[2] || `${Number(m[3]) + 1}${m[4]}`}${m[5]}${m[6] ? '[ ] ' : ''}` };
}

/* ---------- blocks into elements ---------- */

/**
 * ctx: { files: { id: { url, type, name } }, onCheck(line, on)?, onPicture(pic, all)?, fileCard(file, label)?, codeTools(text, lang)? }
 * Pictures given to onPicture: { src, caption }. fileCard draws a stored file that isn't a
 * picture (a recording, a document); codeTools adds buttons over a block of code.
 */
export function render(h, blocks, ctx = {}) {
  const files = ctx.files || {};
  const all = [];
  const out = { t: 'a', target: '_blank', rel: 'noopener noreferrer' };
  const external = (href, kids, title) => h('a', { class: 'rt-link', href, target: out.target, rel: out.rel, title: title || href }, kids);

  const picture = (pic) => {
    const f = pic.file ? files[pic.file] : null;
    if (pic.file && f && ctx.fileCard && !/^image\/(png|jpe?g|gif|webp|svg\+xml|avif)$/.test(f.type || '')) return ctx.fileCard(f, pic.alt || f.name || 'File');
    if (pic.file && f && !/^image\//.test(f.type || '')) return h('div', { class: 'rt-filebox' }, external(f.url, `📄 ${pic.alt || f.name || 'File'}`, f.name));
    const src = pic.file ? f && f.url : pic.href;
    if (!src) return h('div', { class: 'rt-missing' }, pic.alt ? `${pic.alt} (picture not available)` : 'Picture not available');
    const shot = { src, caption: pic.alt || '' };
    all.push(shot);
    const fig = h('figure', { class: 'rt-pic' });
    const img = h('img', {
      src, alt: pic.alt || 'Picture', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
      onerror: () => { const n = all.indexOf(shot); if (n >= 0) all.splice(n, 1); fig.replaceChildren(pic.href ? external(pic.href, pic.alt || shortLabel(pic.href)) : h('div', { class: 'rt-missing' }, `${pic.alt || 'Picture'} didn’t load`)); }
    });
    fig.appendChild(h('button', { class: 'rt-zoom', type: 'button', 'aria-label': `Enlarge ${pic.alt || 'picture'}`, onclick: () => { if (ctx.onPicture) ctx.onPicture(shot, all); } }, img));
    if (pic.alt) fig.appendChild(h('figcaption', {}, pic.alt));
    return fig;
  };

  const span = (k) => {
    if (k.t === 'text') return k.text;
    if (k.t === 'br') return h('br');
    if (k.t === 'code') return h('code', {}, k.text);
    if (k.t === 'b') return h('strong', {}, k.kids.map(span));
    if (k.t === 'i') return h('em', {}, k.kids.map(span));
    if (k.t === 's') return h('s', {}, k.kids.map(span));
    if (k.t === 'pic') return picture(k);
    if (k.t === 'link') {
      if (k.file) { const f = files[k.file]; return f ? external(f.url, k.kids.map(span), f.name) : h('span', { class: 'rt-missing' }, [...k.kids.map(span), ' (file not available)']); }
      if (k.inApp || /^https:\/\/core\.mkcworkspace\.com\/#\//.test(k.href)) return h('a', { class: 'rt-link', href: k.inApp ? k.href : k.href.slice(k.href.indexOf('#')), title: k.href }, k.kids.map(span));
      return external(k.href, k.kids.map(span));
    }
    return null;
  };
  const rowsOf = (lines) => lines.flatMap((l, n) => (n ? [h('br'), ...l.map(span)] : l.map(span)));

  const block = (b) => {
    if (b.t === 'h') return h(['h3', 'h3', 'h4', 'h5'][b.level - 1], { class: `rt-h rt-h${b.level}` }, b.kids.map(span));
    if (b.t === 'p') return h('p', {}, rowsOf(b.lines));
    if (b.t === 'hr') return h('hr');
    if (b.t === 'pics') {
      const row = (pics) => h('div', { class: pics.length > 1 ? 'rt-pics' : 'rt-one' }, pics.map(picture));
      // Where files have their own cards, only the pictures sit side by side.
      const card = (k) => Boolean(ctx.fileCard && k.file && files[k.file] && !/^image\//.test(files[k.file].type || ''));
      if (b.pics.length < 2 || !b.pics.some(card)) return row(b.pics);
      const parts = [];
      for (const k of b.pics) { const prev = parts[parts.length - 1]; if (prev && !card(k) && !card(prev[0])) prev.push(k); else parts.push([k]); }
      return h('div', { class: 'rt-mix' }, parts.map(row));
    }
    if (b.t === 'pre') {
      const pre = h('pre', { tabindex: '0' }, h('code', {}, b.text));
      return ctx.codeTools ? h('div', { class: 'rt-code' }, [ctx.codeTools(b.text, b.lang), pre]) : pre;
    }
    if (b.t === 'quote') return h('blockquote', {}, b.blocks.map(block));
    if (b.t === 'table') return h('div', { class: 'rt-table', tabindex: '0', role: 'group', 'aria-label': 'Table' }, h('table', {}, [
      h('thead', {}, h('tr', {}, b.head.map((c) => h('th', { scope: 'col' }, c.map(span))))),
      h('tbody', {}, b.rows.map((r) => h('tr', {}, r.map((c) => h('td', {}, c.map(span))))))
    ]));
    if (b.t === 'list') return h(b.ordered ? 'ol' : 'ul', { class: b.items.some((i) => i.check !== null) ? 'rt-checks' : null, start: b.ordered && b.start !== 1 ? b.start : null }, b.items.map((i) => {
      if (i.check === null) return h('li', {}, [...rowsOf(i.lines), ...i.blocks.map(block)]);
      const box = h('input', { type: 'checkbox', checked: i.check, disabled: ctx.onCheck ? null : true, onchange: (e) => { if (ctx.onCheck) ctx.onCheck(i.line, e.target.checked); } });
      return h('li', { class: i.check ? 'rt-done' : null }, [h('label', {}, [box, h('span', {}, rowsOf(i.lines))]), ...i.blocks.map(block)]);
    }));
    return null;
  };
  return blocks.map(block).filter(Boolean);
}

/** Plain words for a one-line preview. */
export function plainText(text, max = 200) {
  const words = [];
  const walk = (k) => { if (k.t === 'text' || k.t === 'code') words.push(k.text); else if (k.t === 'br') words.push(' '); else if (k.kids) k.kids.forEach(walk); };
  const blocks = (list) => list.forEach((b) => {
    if (b.kids) b.kids.forEach(walk);
    if (b.lines) b.lines.forEach((l) => { l.forEach(walk); words.push(' '); });
    if (b.items) b.items.forEach((i) => { i.lines.forEach((l) => l.forEach(walk)); words.push(' '); blocks(i.blocks); });
    if (b.blocks) blocks(b.blocks);
    if (b.text) words.push(b.text);
    if (b.head) { b.head.forEach((c) => c.forEach(walk)); b.rows.forEach((r) => r.forEach((c) => { words.push(' '); c.forEach(walk); })); }
    words.push(' ');
  });
  blocks(parse(text));
  const s = words.join('').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}
