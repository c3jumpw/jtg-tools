/* Notebook pages as a PDF, a web page or Markdown (MK, Dec 23: "easy to export
 * by page, section, or selection of pages"). Made in the browser from
 * /api/notebooks?view=export, so a file is ready in a moment and nothing is
 * left on a server. Pictures go in; other files are named, or put beside it in
 * a ZIP when asked. env stands in for the browser in tests. */

import { parse, shortLabel } from './richtext.js';
import { Font, Pdf } from './pdf.js';
import { zip } from './zip.js';
import { KINDS, STATES, filledIn } from './notebook-kinds.js';

const PICTURE = /^image\/(png|jpe?g|gif|webp|svg\+xml|avif)$/;
const enc = new TextEncoder();
const longDay = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const size = (n) => (!n ? '' : n < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** Letters, digits, spaces, dots, dashes: a name every computer takes. */
export const fileName = (s) => String(s || '').normalize('NFC').replace(/['’‘]/g, '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 90) || 'Notebook';

const BROWSER = {
  async get(url) { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status}`); return new Uint8Array(await r.arrayBuffer()); },
  font: async (name) => new Uint8Array(await (await fetch(new URL(`../assets/fonts/pdf/${name}.ttf`, import.meta.url))).arrayBuffer()),
  /** Any picture the browser can show, turned the right way up, as a JPEG no wider than it needs to be. */
  async picture(bytes, type, max = 1700) {
    const img = new Image();
    // As data, not a blob: the page's security policy lets pictures in from those.
    img.src = `data:${type};base64,${b64(bytes)}`;
    await img.decode();
    const [w0, h0] = [img.naturalWidth || 800, img.naturalHeight || 600];
    const k = Math.min(1, max / Math.max(w0, h0));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise((done) => c.toBlob(done, 'image/jpeg', 0.88));
    return { jpeg: new Uint8Array(await b.arrayBuffer()), w: c.width, h: c.height };
  },
  /** A word with characters the PDF's fonts don't have (an emoji, Arabic), drawn with the phone's own. */
  glyph(word, px, color, bold) {
    const c = document.createElement('canvas');
    const g = c.getContext('2d', { willReadFrequently: true });
    const font = `${bold ? 700 : 400} ${px}px Inter, system-ui, sans-serif`;
    g.font = font;
    c.width = Math.max(1, Math.ceil(g.measureText(word).width)); c.height = Math.ceil(px * 1.4);
    g.font = font; g.fillStyle = color; g.textBaseline = 'alphabetic';
    g.fillText(word, 0, px * 1.05);
    return { rgba: g.getImageData(0, 0, c.width, c.height).data, w: c.width, h: c.height, base: px * 1.05 };
  }
};

/** A page's line under its title: "Meeting · December 20, 2026 · Done". */
const about = (p) => [p.kind !== 'page' ? KINDS[p.kind] && KINDS[p.kind].label : null, p.met_on ? longDay(p.met_on) : null, p.state ? STATES[p.state] : null].filter(Boolean).join(' · ');
const pageTitle = (p) => p.title || 'Untitled';

/**
 * got: the server's answer (view=export). how: 'pdf' | 'html' | 'md'.
 * Answers { name, type, bytes }.
 */
export async function makeExport(got, how, { files: withFiles = false, transcripts = false } = {}, env = BROWSER) {
  const { pages, entry, notebook } = got;
  const only = pages.length === 1 ? pages[0] : null;
  const name = fileName(`${entry.name} - ${only ? pageTitle(only) : notebook.name}`);
  // Each file once, under a name no other has.
  const files = {};
  const taken = new Set();
  for (const [id, f] of Object.entries(got.files || {})) {
    const m = /^(.*?)(\.[a-z0-9]{1,8})?$/i.exec(f.name || 'File');
    let as = `${fileName(m[1])}${m[2] || ''}`;
    for (let n = 2; taken.has(as.toLowerCase()); n += 1) as = `${fileName(m[1])} ${n}${m[2] || ''}`;
    taken.add(as.toLowerCase());
    files[id] = { ...f, as, picture: PICTURE.test(f.type || ''), bytes: null };
  }
  const needed = Object.values(files).filter((f) => f.picture || withFiles);
  for (let i = 0; i < needed.length; i += 4) await Promise.all(needed.slice(i, i + 4).map(async (f) => { try { f.bytes = await env.get(f.url); } catch { f.bytes = null; } }));
  const asked = pages.map((p) => ({ ...p, body: filledIn(p), transcript: transcripts ? p.transcript : '' }));
  // Markdown can't hold a picture, so its pictures always come beside it.
  const beside = Object.values(files).filter((f) => f.bytes && (withFiles || (how === 'md' && f.picture)));
  const inZip = beside.length > 0;
  const ctx = { files, inZip: (f) => beside.includes(f), entry, notebook, env };

  let bytes; let ext; let type;
  if (how === 'md') { bytes = enc.encode(markdown(asked, ctx)); ext = 'md'; type = 'text/markdown'; }
  else if (how === 'html') { bytes = enc.encode(await html(asked, ctx, name)); ext = 'html'; type = 'text/html'; }
  else { bytes = await pdf(asked, ctx, only ? pageTitle(only) : `${entry.name} · ${notebook.name}`); ext = 'pdf'; type = 'application/pdf'; }
  if (!inZip) return { name: `${name}.${ext}`, type, bytes };
  return { name: `${name}.zip`, type: 'application/zip', bytes: zip([{ name: `${name}.${ext}`, bytes }, ...beside.map((f) => ({ name: `files/${f.as}`, bytes: f.bytes }))]) };
}

/* ---------- Markdown ---------- */

function markdown(pages, { files, inZip }) {
  const body = (text) => text.replace(/(!?)\[((?:\\.|[^\]\n])*)\]\(\s*<?file:([0-9a-f-]{36})>?\s*\)/gi, (m, pic, label, id) => {
    const f = files[id.toLowerCase()];
    if (!f) return label ? `${label} (file not available)` : '(file not available)';
    if (inZip(f)) return `${f.picture && pic ? '!' : ''}[${label || f.as}](${encodeURI(`files/${f.as}`).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))})`;
    return `${label || f.name}${label && label !== f.name ? ` (${f.name})` : ''}`;
  });
  return `${pages.map((p) => [`# ${pageTitle(p)}`, about(p) ? `*${about(p)}*` : '', body(p.body || '').trim(), p.transcript ? `## Transcript\n\n${p.transcript}` : ''].filter(Boolean).join('\n\n')).join('\n\n---\n\n')}\n`;
}

/* ---------- a web page ---------- */

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const CSS = `:root{--ink:#12263F;--soft:#4A5870;--line:#E1E6EE;--fill:#F4F6F9;--link:#2152C4}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;overflow-wrap:anywhere}
main{max-width:760px;margin:0 auto;padding:40px 20px 80px}header.top{border-bottom:1px solid var(--line);padding-bottom:18px;margin-bottom:28px}header.top p{margin:4px 0 0;color:var(--soft);font-size:14px}
h1{font-size:28px;line-height:1.2;margin:0}h2.t{font-size:24px;line-height:1.25;margin:0}h3{font-size:20px}h4{font-size:17.5px}h5{font-size:15.5px}h6{font-size:14px;color:var(--soft)}h3,h4,h5,h6{line-height:1.3;margin:26px 0 8px}
nav ol{list-style:none;margin:0 0 32px;padding:0}nav a{display:block;padding:5px 0}a{color:var(--link)}article{margin:0 0 48px;padding-top:28px;border-top:1px solid var(--line)}article:first-of-type{border-top:0;padding-top:0}.about{color:var(--soft);font-size:14px;margin:4px 0 14px}
p{margin:0 0 12px}ul,ol{margin:0 0 14px;padding-left:24px}li{margin:0 0 5px}li>ul,li>ol{margin:5px 0 0}ul.checks{list-style:none;padding-left:0}ul.checks ul.checks{padding-left:26px}ul.checks input{margin:0 9px 0 0;vertical-align:-1px;width:16px;height:16px;accent-color:var(--link)}
blockquote{margin:0 0 14px;padding:4px 0 4px 16px;border-left:3px solid #C5D5F3;color:var(--soft)}code{font:.9em ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--fill);border-radius:5px;padding:1px 5px}pre{background:var(--fill);border:1px solid var(--line);border-radius:8px;padding:14px;overflow-x:auto;line-height:1.5;margin:0 0 16px}pre code{background:none;padding:0;font-size:13.5px;overflow-wrap:normal}
.table{overflow-x:auto;margin:0 0 16px}table{border-collapse:collapse;width:100%;font-size:15px}th,td{border:1px solid var(--line);padding:8px 11px;text-align:left;vertical-align:top}th{background:var(--fill)}hr{border:0;border-top:1px solid var(--line);margin:24px 0}
figure{margin:0 0 16px}img{max-width:100%;height:auto;border-radius:8px;display:block}figcaption{font-size:14px;color:var(--soft);margin-top:6px}.pics{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:14px}.file{border:1px solid var(--line);border-radius:8px;padding:10px 14px;margin:0 0 14px;font-size:15px}.file small{color:var(--soft)}details{margin:18px 0}summary{cursor:pointer;font-weight:600}.words{white-space:pre-wrap;color:var(--soft);font-size:15px;margin-top:10px}
@media print{main{max-width:none;padding:0}article{break-before:page;border:0}article:first-of-type{break-before:auto}figure,pre,tr{break-inside:avoid}}`;

const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

async function html(pages, { files, inZip, entry, notebook, env }, name) {
  for (const f of Object.values(files)) {
    if (!f.picture || !f.bytes) continue;
    try {
      const plain = f.bytes.length < 1.5e6 && /^image\/(png|jpe?g|gif|webp)$/.test(f.type);
      f.src = plain ? `data:${f.type};base64,${b64(f.bytes)}` : `data:image/jpeg;base64,${b64((await env.picture(f.bytes, f.type)).jpeg)}`;
    } catch { f.src = null; }
  }
  const inApp = (href) => (href.startsWith('#/') ? `https://core.mkcworkspace.com/${href}` : href);
  const fileLink = (f, label) => (inZip(f) ? `<a href="${esc(encodeURI(`files/${f.as}`))}">${label}</a>` : `<span>${label}</span>`);
  const span = (k) => {
    if (k.t === 'text') return esc(k.text);
    if (k.t === 'br') return '<br>';
    if (k.t === 'code') return `<code>${esc(k.text)}</code>`;
    if (k.t === 'pic') return pic(k);
    if (k.t === 'link') { const label = k.kids.map(span).join(''); if (k.file) return files[k.file] ? fileLink(files[k.file], label) : label; return `<a href="${esc(inApp(k.href))}">${label}</a>`; }
    const t = { b: 'strong', i: 'em', s: 's' }[k.t];
    return `<${t}>${k.kids.map(span).join('')}</${t}>`;
  };
  const pic = (k) => {
    const f = k.file ? files[k.file] : null;
    if (f && !f.picture) return `<div class="file">${fileLink(f, esc(k.alt || f.name))} <small>${esc([(/\.(\w{1,8})$/.exec(f.name || '') || [])[1]?.toUpperCase(), size(f.size)].filter(Boolean).join(' · '))}</small></div>`;
    const src = k.file ? f && f.src : k.href;
    return src ? `<figure><img src="${esc(src)}" alt="${esc(k.alt || 'Picture')}">${k.alt ? `<figcaption>${esc(k.alt)}</figcaption>` : ''}</figure>` : `<div class="file">${esc(k.alt || 'Picture')} <small>(picture not available)</small></div>`;
  };
  const rows = (lines) => lines.map((l) => l.map(span).join('')).join('<br>');
  const block = (b) => {
    if (b.t === 'h') return `<h${b.level + 2}>${b.kids.map(span).join('')}</h${b.level + 2}>`;
    if (b.t === 'p') return `<p>${rows(b.lines)}</p>`;
    if (b.t === 'hr') return '<hr>';
    if (b.t === 'pics') return b.pics.length > 1 ? `<div class="pics">${b.pics.map(pic).join('')}</div>` : pic(b.pics[0]);
    if (b.t === 'pre') return `<pre><code>${esc(b.text)}</code></pre>`;
    if (b.t === 'quote') return `<blockquote>${b.blocks.map(block).join('')}</blockquote>`;
    if (b.t === 'table') return `<div class="table"><table><thead><tr>${b.head.map((c) => `<th>${c.map(span).join('')}</th>`).join('')}</tr></thead><tbody>${b.rows.map((r) => `<tr>${r.map((c) => `<td>${c.map(span).join('')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    if (b.t === 'list') { const t = b.ordered ? 'ol' : 'ul'; return `<${t}${b.items.some((i) => i.check !== null) ? ' class="checks"' : ''}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ''}>${b.items.map((i) => `<li>${i.check === null ? '' : `<input type="checkbox" disabled${i.check ? ' checked' : ''}>`}${rows(i.lines)}${i.blocks.map(block).join('')}</li>`).join('')}</${t}>`; }
    return '';
  };
  const only = pages.length === 1;
  const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)}</title><style>${CSS}</style></head>
<body><main>
<header class="top"><h1>${esc(only ? pageTitle(pages[0]) : entry.name)}</h1><p>${esc(only ? [entry.name, about(pages[0])].filter(Boolean).join(' · ') : notebook.name)} · ${today}</p></header>
${only ? '' : `<nav><ol>${pages.map((p, n) => `<li style="padding-left:${p.depth * 20}px"><a href="#p${n + 1}">${esc(pageTitle(p))}</a></li>`).join('')}</ol></nav>`}
${pages.map((p, n) => `<article id="p${n + 1}">${only ? '' : `<h2 class="t">${esc(pageTitle(p))}</h2>${about(p) ? `<p class="about">${esc(about(p))}</p>` : ''}`}
${parse(p.body || '').map(block).join('\n')}${p.transcript ? `<details><summary>Transcript</summary><div class="words">${esc(p.transcript)}</div></details>` : ''}</article>`).join('\n')}
</main></body></html>
`;
}

/* ---------- a PDF ---------- */

const C = { ink: '#12263F', soft: '#4A5870', dim: '#5F6B80', line: '#D5DCE8', fill: '#F4F6F9', link: '#2152C4', bar: '#C5D5F3' };
const M = 56; // the margin
const FACES = { regular: 'inter-regular', bold: 'inter-bold', italic: 'inter-italic', both: 'inter-bold-italic', mono: 'jetbrains-mono' };
const FACE_NAMES = { regular: 'Inter-Regular', bold: 'Inter-Bold', italic: 'Inter-Italic', both: 'Inter-BoldItalic', mono: 'JetBrainsMono-Regular' };

async function pdf(pages, { files, inZip, entry, notebook, env }, title) {
  const face = {};
  await Promise.all(Object.entries(FACES).map(async ([k, f]) => { face[k] = new Font(await env.font(f), FACE_NAMES[k]); }));
  for (const f of Object.values(files)) if (f.picture && f.bytes) { try { f.pic = await env.picture(f.bytes, f.type); } catch { f.pic = null; } }

  const doc = new Pdf({ title });
  const bottom = doc.height - 62;
  const right = doc.width - M;
  let y = M;
  const bars = []; // quote bars, redrawn on each page they reach
  const endBars = () => bars.forEach((b) => { if (y > b.y) doc.rect(b.x, b.y, 2.5, y - b.y, C.bar); });
  const next = () => { endBars(); doc.page(); y = M; bars.forEach((b) => { b.y = y; }); };
  const need = (h) => { if (y + h > bottom && y > M + 1) next(); };
  doc.page();

  /* Words: a line is pieces { text, font, size, color, link, strike, code, w } or { pic }. */
  const pieces = (kids, base) => {
    const out = [];
    const walk = (list, on) => {
      for (const k of list) {
        if (k.t === 'text') out.push({ ...on, text: k.text });
        else if (k.t === 'br') out.push({ br: true });
        else if (k.t === 'code') out.push({ ...on, text: k.text, code: true });
        else if (k.t === 'pic') out.push({ ...on, text: `[${k.alt || 'picture'}]`, color: C.dim });
        else if (k.t === 'link') { const f = k.file && files[k.file]; walk(k.kids, k.file ? { ...on, color: f ? C.ink : C.dim } : { ...on, color: C.link, link: k.href.startsWith('#/') ? `https://core.mkcworkspace.com/${k.href}` : k.href }); }
        else walk(k.kids, { ...on, [k.t]: true });
      }
    };
    walk(kids, base);
    return out;
  };
  const fontOf = (p) => (p.code ? face.mono : p.b && p.i ? face.both : p.b ? face.bold : p.i ? face.italic : face.regular);
  const measure = (raw, p) => {
    const text = raw.normalize('NFC');
    const font = fontOf(p);
    const s = p.code ? p.size * 0.9 : p.size;
    if (font.has(text)) return { text, font, s, w: font.width(text, s) };
    if (env.glyph) { const px = Math.round(p.size * 4); const pic = env.glyph(text, px, p.color, p.b); if (pic) return { text, pic, s, w: pic.w / 4, h: pic.h / 4, base: pic.base / 4 }; }
    const known = [...text].filter((c) => font.map.has(c.codePointAt(0))).join('');
    return { text: known, font, s, w: font.width(known, s) };
  };
  /** Wraps pieces into lines no wider than `wide`. */
  const wrap = (list, wide) => {
    const lines = [[]];
    let w = 0;
    const put = (bit) => { lines[lines.length - 1].push(bit); w += bit.w; };
    const fresh = () => { const l = lines[lines.length - 1]; while (l.length && l[l.length - 1].text === ' ') l.pop(); lines.push([]); w = 0; };
    for (const p of list) {
      if (p.br) { fresh(); continue; }
      for (const t of p.text.split(/( +|(?<=[-/–—])(?=\p{L}))/u)) {
        if (!t) continue;
        if (/^ +$/.test(t)) { if (w) put({ ...p, ...measure(' ', p) }); continue; }
        const m = measure(t, p);
        if (w + m.w <= wide + 0.01) { put({ ...p, ...m }); continue; }
        if (w && m.w <= wide) { fresh(); put({ ...p, ...m }); continue; }
        // One word wider than the line: it breaks where it must.
        let run = '';
        for (const c of t) { if (w + measure(run + c, p).w > wide && (run || w)) { if (run) put({ ...p, ...measure(run, p) }); fresh(); run = c; } else run += c; }
        if (run) put({ ...p, ...measure(run, p) });
      }
    }
    const l = lines[lines.length - 1];
    while (l.length && l[l.length - 1].text === ' ') l.pop();
    return lines;
  };
  const drawLine = (bits, x, at, size) => {
    const base = at + size * 1.08;
    for (let i = 0; i < bits.length; i += 1) {
      const b = bits[i];
      let j = i;
      let text = b.text;
      let w = b.w;
      // Neighbours that look alike are written together, so a line copies as a line.
      while (!b.pic && bits[j + 1] && !bits[j + 1].pic && bits[j + 1].font === b.font && bits[j + 1].color === b.color && bits[j + 1].link === b.link && bits[j + 1].s === b.s && Boolean(bits[j + 1].strike) === Boolean(b.strike) && Boolean(bits[j + 1].code) === Boolean(b.code)) { j += 1; text += bits[j].text; w += bits[j].w; }
      if (b.code) doc.rect(x - 1.5, at + 1, w + 3, size * 1.42, C.fill, { round: 2.5 });
      if (b.pic) doc.image(x, base - b.base, b.w, b.h, b.pic); else doc.text(x, base, text, b.font, b.s, b.color);
      if (b.strike || b.s === true) doc.path([[x, base - size * 0.28], [x + w, base - size * 0.28]], b.color, 0.7);
      if (b.link) { doc.path([[x, base + 1.8], [x + w, base + 1.8]], b.color, 0.5); doc.link(x, at, w, size * 1.45, b.link); }
      x += w;
      i = j;
    }
  };
  const LINE = 1.5;
  /** Text at x, wrapped to `wide`, over as many pages as it takes. */
  const flow = (kids, x, wide, { size: s = 11, color = C.ink, b = false, gap = 7, keep = 0 } = {}) => {
    const lines = wrap(pieces(kids, { size: s, color, b }).map((p) => (p.s === true ? { ...p, strike: true } : p)), wide);
    const lh = s * LINE;
    need(Math.min(lines.length, 2) * lh + keep);
    for (const l of lines) { need(lh); drawLine(l, x, y, s); y += lh; }
    y += gap;
  };
  const linesOf = (lines) => lines.flatMap((l, n) => (n ? [{ t: 'br' }, ...l] : l));
  const words = (text) => [{ t: 'text', text: String(text) }];

  const picture = (list, x, wide) => {
    // Pictures side by side; anything else as a box, in the order they come.
    const known = list.map((k) => ({ k, pic: k.file ? files[k.file] && files[k.file].pic : null, f: k.file ? files[k.file] : null }));
    let run = [];
    for (const r of known) { if (r.pic) { run.push(r); continue; } if (run.length) gallery(run, x, wide); run = []; fileBox(r.k, r.f, x, wide); }
    if (run.length) gallery(run, x, wide);
  };
  const gallery = (pics, x, wide) => {
    const across = pics.length > 1 && wide > 240 ? 2 : 1;
    const each = (wide - (across - 1) * 12) / across;
    for (let i = 0; i < pics.length; i += across) {
      const row = pics.slice(i, i + across).map((p) => {
        // At most as wide as its own pixels (150 to an inch), and never taller than most of a page.
        const k = Math.min(each / p.pic.w, (across > 1 ? 240 : 430) / p.pic.h, 72 / 110);
        const cap = p.k.alt ? wrap(pieces(words(p.k.alt), { size: 9, color: C.soft }), each) : [];
        return { ...p, w: p.pic.w * k, h: p.pic.h * k, cap };
      });
      const tall = Math.max(...row.map((r) => r.h + (r.cap.length ? 5 + r.cap.length * 13 : 0)));
      need(tall + 4);
      row.forEach((r, n) => { const px = x + n * (each + 12); doc.image(px, y, r.w, r.h, r.pic); doc.rect(px, y, r.w, r.h, null, { stroke: C.line, line: 0.5 }); r.cap.forEach((l, q) => drawLine(l, px, y + r.h + 5 + q * 13, 9)); });
      y += tall + 12;
    }
  };
  const fileBox = (k, f, x, wide) => {
    const label = k.alt || (f && f.name) || (k.href ? shortLabel(k.href) : 'Picture');
    const kind = f ? (/\.(\w{1,8})$/.exec(f.name || '') || [])[1]?.toUpperCase() : '';
    const more = f ? [kind, size(f.size), inZip(f) ? `in the files folder as ${f.as}` : ''].filter(Boolean).join(' · ') : k.href ? k.href.replace(/^https?:\/\//, '').slice(0, 70) : 'not available';
    need(40);
    doc.rect(x, y, wide, 34, '#FFFFFF', { stroke: C.line, round: 5 });
    drawLine(wrap(pieces(words(label), { size: 10.5, color: C.ink, b: true }), wide - 24)[0], x + 12, y + 3.5, 10.5);
    drawLine(wrap(pieces(words(more), { size: 8.5, color: C.soft }), wide - 24)[0], x + 12, y + 18.5, 8.5);
    if (k.href) doc.link(x, y, wide, 34, k.href);
    y += 44;
  };

  const table = (b, x, wide) => {
    const cols = b.head.length;
    const s = cols > 5 ? 8.5 : 9.5;
    const lh = s * 1.45;
    const all = [b.head, ...b.rows].map((r, n) => r.map((c) => pieces(c, { size: s, color: C.ink, b: !n }).map((p) => (p.s === true ? { ...p, strike: true } : p))));
    // Each column gets what its words need, then a share of what's left by how much text it has.
    const least = Array.from({ length: cols }, (_, c) => Math.min(wide / cols, 14 + Math.max(24, ...all.flatMap((r) => r[c].flatMap((p) => (p.text || '').split(/\s+/).map((w) => measure(w, p).w))))));
    const most = Array.from({ length: cols }, (_, c) => 14 + Math.max(...all.map((r) => r[c].reduce((n, p) => n + (p.br ? 0 : measure(p.text, p).w), 0)), 24));
    const spare = wide - least.reduce((a, n) => a + n, 0);
    const want = most.map((m, c) => Math.max(0, m - least[c]));
    const sum = want.reduce((a, n) => a + n, 0) || 1;
    const w = least.map((n, c) => n + (sum > spare ? (spare * want[c]) / sum : want[c]));
    const left = wide - w.reduce((a, n) => a + n, 0);
    if (left > 0) w.forEach((_, c) => { w[c] += left / cols; });
    const cells = all.map((r) => r.map((c, n) => wrap(c, w[n] - 14)));
    const drawRow = (r, head) => {
      let from = 0;
      const tall = Math.max(1, ...r.map((c) => c.length));
      while (from < tall) {
        const room = Math.floor((bottom - y - 9) / lh);
        if (room < Math.min(tall - from, 3)) { next(); if (!head) drawRow(cells[0], true); continue; }
        const n = Math.min(tall - from, room);
        const high = n * lh + 9;
        let cx = x;
        r.forEach((c, k) => { doc.rect(cx, y, w[k], high, head ? C.fill : null, { stroke: C.line, line: 0.6 }); c.slice(from, from + n).forEach((l, q) => drawLine(l, cx + 7, y + 4 + q * lh, s)); cx += w[k]; });
        y += high;
        from += n;
      }
    };
    need(Math.min(3, cells.length) * (lh + 9));
    cells.forEach((r, n) => drawRow(r, !n));
    y += 12;
  };

  const code = (text, x, wide) => {
    const s = 8.8;
    const lh = s * 1.5;
    const p = { size: s / 0.9, color: C.ink, code: true };
    const lines = text.replace(/\t/g, '  ').split('\n').flatMap((l) => {
      const out = [];
      let run = '';
      const max = Math.floor((wide - 22) / face.mono.width('m', s));
      for (const c of l) { run += face.mono.has(c) ? c : '?'; if (run.length >= max) { out.push(run); run = ''; } }
      return [...out, ...(run || !out.length ? [run] : [])];
    });
    need(Math.min(lines.length, 4) * lh + 16);
    for (let i = 0; i < lines.length;) {
      const n = Math.max(1, Math.min(lines.length - i, Math.floor((bottom - y - 16) / lh)));
      doc.rect(x, y, wide, n * lh + 16, C.fill, { stroke: C.line, line: 0.5, round: 5 });
      for (let k = 0; k < n; k += 1) doc.text(x + 11, y + 8 + k * lh + s * 1.05, lines[i + k], face.mono, s, p.color);
      y += n * lh + 16;
      i += n;
      if (i < lines.length) next();
    }
    y += 12;
  };

  const block = (b, x, wide, tight = false) => {
    if (b.t === 'h') { const s = [17, 14.5, 12.5, 11][b.level - 1]; if (y > M + 1) y += s * 0.55; flow(b.kids, x, wide, { size: s, b: true, gap: 5, keep: 30, color: b.level === 4 ? C.soft : C.ink }); }
    else if (b.t === 'p') flow(linesOf(b.lines), x, wide, { gap: tight ? 3 : 8 });
    else if (b.t === 'hr') { need(20); y += 6; doc.path([[x, y], [x + wide, y]], C.line, 0.8); y += 14; }
    else if (b.t === 'pics') picture(b.pics, x, wide);
    else if (b.t === 'pre') code(b.text, x, wide);
    else if (b.t === 'table') table(b, x, wide);
    else if (b.t === 'quote') { need(18); const bar = { x, y }; bars.push(bar); b.blocks.forEach((k) => block(k, x + 14, wide - 14)); y -= 4; if (y > bar.y) doc.rect(bar.x, bar.y, 2.5, y - bar.y, C.bar); bars.pop(); y += 10; }
    else if (b.t === 'list') {
      let n = b.start || 1;
      for (const i of b.items) {
        const s = 11;
        const mark = b.ordered ? `${n++}.` : '';
        const inn = Math.max(17, b.ordered ? face.regular.width(mark, s) + 6 : 17);
        need(s * LINE);
        if (b.ordered) doc.text(x + inn - 5 - face.regular.width(mark, s), y + s * 1.08, mark, face.regular, s, C.soft);
        else if (i.check !== null) { doc.rect(x + 1, y + 3, 9.5, 9.5, i.check ? C.link : '#FFFFFF', { stroke: i.check ? C.link : C.dim, line: 0.9, round: 2 }); if (i.check) doc.path([[x + 3.2, y + 7.9], [x + 5.1, y + 9.9], [x + 8.6, y + 5.6]], '#FFFFFF', 1.2); }
        else doc.rect(x + 5, y + 6.6, 3.6, 3.6, C.link, { round: 1.8 });
        flow(linesOf(i.lines), x + inn, wide - inn, { gap: 3, color: i.check ? C.dim : C.ink });
        i.blocks.forEach((k) => block(k, x + inn, wide - inn, true));
      }
      y += tight ? 0 : 6;
    }
  };

  /* The heading, a list of what's inside when there's more than one page, then the pages. */
  const wide = right - M;
  const only = pages.length === 1;
  const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  flow(words(only ? pageTitle(pages[0]) : entry.name), M, wide, { size: 22, b: true, gap: 0 });
  flow(words([only ? entry.name : notebook.name, only ? about(pages[0]) : `${pages.filter((p) => !p.blank).length} pages`, today].filter(Boolean).join('  ·  ')), M, wide, { size: 9.5, color: C.soft, gap: 10 });
  doc.path([[M, y], [right, y]], C.line, 0.8);
  y += 18;
  const lines = [];
  if (!only) {
    for (const p of pages) { need(18); lines.push({ page: doc.pages.length - 1, y, p }); y += 18; }
    y += 14;
  }
  pages.forEach((p, n) => {
    if (!only) {
      // A page starts on this sheet only when a good part of it fits.
      if (n || y > 420) { if (y > bottom - 150) next(); else if (n) { y += 10; if (!pages[n - 1].blank) { doc.path([[M, y], [right, y]], C.line, 0.8); y += 20; } } }
      Object.assign(lines[n], { at: { page: doc.pages.length - 1, y: y - 6 } });
      doc.mark(pageTitle(p), p.depth, y - 6);
      flow(words(pageTitle(p)), M, wide, { size: p.depth ? 16 : 18.5, b: true, gap: about(p) ? 0 : 8, keep: 40 });
      if (about(p)) flow(words(about(p)), M, wide, { size: 9.5, color: C.soft, gap: 10 });
      if (p.blank) y -= 4;
    }
    parse(p.body || '').forEach((b) => block(b, M, wide));
    if (p.transcript) { y += 6; flow(words('Transcript'), M, wide, { size: 12.5, b: true, gap: 4, keep: 30 }); p.transcript.split(/\n+/).filter((l) => l.trim()).forEach((l) => flow(words(l.trim()), M, wide, { size: 9.5, color: C.soft, gap: 4 })); }
  });
  // The list's page numbers are known only now.
  for (const l of lines) {
    const on = doc.pages[l.page];
    const x = M + l.p.depth * 16;
    const no = String(l.at.page + 1);
    const label = wrap(pieces(words(pageTitle(l.p)), { size: 11, color: C.ink, b: !l.p.depth }), wide - 40 - l.p.depth * 16)[0];
    const was = doc.now;
    doc.now = on;
    drawLine(label, x, l.y, 11);
    doc.text(right - face.regular.width(no, 11), l.y + 11.9, no, face.regular, 11, C.soft);
    doc.link(M, l.y - 1, wide, 18, l.at);
    doc.now = was;
  }
  doc.pages.forEach((p, n) => {
    const foot = `${n + 1} of ${doc.pages.length}`;
    const by = wrap(pieces(words(`${entry.name} · ${notebook.name}`), { size: 8.5, color: C.dim }), wide - 80)[0];
    doc.now = p;
    drawLine(by, M, doc.height - 38, 8.5);
    doc.text(right - face.regular.width(foot, 8.5), doc.height - 38 + 9.2, foot, face.regular, 8.5, C.dim);
  });
  return doc.save();
}

/* ---------- into their hands ---------- */

/** Downloads the file; on a phone, a button opens the share sheet (Files, Mail, Messages…), which needs a tap of its own. */
export function handOver(x, made) {
  const { h } = x;
  const file = new File([made.bytes], made.name, { type: made.type });
  const save = () => { const url = URL.createObjectURL(file); const a = h('a', { href: url, download: made.name }); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000); };
  const phone = window.matchMedia('(pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [file] });
  if (!phone) { save(); x.toast(`Saved to your downloads: ${made.name}`); return; }
  x.modal({
    title: 'Your File Is Ready', sub: `${made.name} · ${size(made.bytes.length)}`, submitLabel: 'Save or Share', cancelLabel: 'Close',
    body: h('p', { class: 'muted' }, 'Save it to Files, or send it in an email or a message.'),
    onSubmit: async () => { try { await navigator.share({ files: [file] }); } catch (e) { if (e && e.name === 'AbortError') return; save(); } }
  });
}
