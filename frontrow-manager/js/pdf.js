/* A small PDF writer for exports (js/notebook-export.js): real text you can
 * select and search, embedded fonts, pictures, links, bookmarks. No library:
 * Core has none, and this does only what a page of notes needs.
 *
 * Works in the browser and in Node (tests). Measurements are in points (72 to
 * an inch) from the top left. Fonts are TrueType files (assets/fonts/pdf),
 * subsets of Inter and JetBrains Mono, embedded only when used. */

const te = new TextEncoder();
const num = (n) => String(Math.round(n * 100) / 100);
const hex4 = (n) => n.toString(16).padStart(4, '0').toUpperCase();

/** A TrueType font: which characters it has and how wide they are. */
export class Font {
  constructor(bytes, name) {
    this.bytes = bytes;
    this.name = name;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const tables = {};
    for (let i = 0, n = v.getUint16(4); i < n; i += 1) {
      const at = 12 + i * 16;
      tables[String.fromCharCode(...bytes.subarray(at, at + 4))] = v.getUint32(at + 8);
    }
    const { head, hhea, hmtx, cmap } = tables;
    this.em = v.getUint16(head + 18);
    this.box = [0, 2, 4, 6].map((o) => Math.round((v.getInt16(head + 36 + o) / this.em) * 1000));
    this.up = v.getInt16(hhea + 4) / this.em;
    this.down = v.getInt16(hhea + 6) / this.em;
    this.angle = tables.post ? v.getInt32(tables.post + 4) / 65536 : 0;
    const metrics = v.getUint16(hhea + 34);
    this.wide = (g) => v.getUint16(hmtx + Math.min(g, metrics - 1) * 4) / this.em;
    // Unicode → glyph, from the format 12 or 4 table.
    this.map = new Map();
    let best = null;
    for (let i = 0, n = v.getUint16(cmap + 2); i < n; i += 1) {
      const at = cmap + v.getUint32(cmap + 4 + i * 8 + 4);
      const f = v.getUint16(at);
      if (f === 12 || (f === 4 && !best)) best = [f, at];
    }
    const [format, at] = best;
    if (format === 12) {
      for (let i = 0, n = v.getUint32(at + 12); i < n; i += 1) {
        const g = at + 16 + i * 12;
        const from = v.getUint32(g);
        for (let c = from, to = v.getUint32(g + 4), id = v.getUint32(g + 8); c <= to; c += 1) this.map.set(c, id + c - from);
      }
    } else {
      const seg = v.getUint16(at + 6) / 2;
      const [ends, starts] = [at + 14, at + 16 + seg * 2];
      const [deltas, offs] = [starts + seg * 2, starts + seg * 4];
      for (let i = 0; i < seg; i += 1) {
        const [a, z, delta, off] = [v.getUint16(starts + i * 2), v.getUint16(ends + i * 2), v.getUint16(deltas + i * 2), v.getUint16(offs + i * 2)];
        for (let c = a; c <= z && c !== 0xffff; c += 1) {
          const g = off ? v.getUint16(offs + i * 2 + off + (c - a) * 2) : c;
          if (g) this.map.set(c, (g + delta) & 0xffff);
        }
      }
    }
    this.used = new Map(); // glyph → character
  }

  /** Whether it can write this. Accents kept apart from their letter need placing it can't do. */
  has(text) { for (const c of text) { const k = c.codePointAt(0); if ((!this.map.has(k) && k !== 0xfe0f) || (k >= 0x300 && k < 0x370)) return false; } return true; }

  width(text, size) { let w = 0; for (const c of text) w += this.wide(this.map.get(c.codePointAt(0)) || 0); return w * size; }

  encode(text) {
    let out = '';
    for (const c of text) { const g = this.map.get(c.codePointAt(0)); if (g === undefined) continue; if (!this.used.has(g)) this.used.set(g, c); out += hex4(g); }
    return out;
  }
}

async function deflate(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  const s = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

const words = (s) => { // a PDF text string, in UTF-16 when it needs to be
  if (/^[\x20-\x7e]*$/.test(s)) return `(${s.replace(/[\\()]/g, '\\$&')})`;
  let out = 'FEFF';
  for (let i = 0; i < s.length; i += 1) out += hex4(s.charCodeAt(i));
  return `<${out}>`;
};
const rgb = (c) => [1, 3, 5].map((i) => num(parseInt(c.slice(i, i + 2), 16) / 255)).join(' ');

export class Pdf {
  constructor({ width = 612, height = 792, title = '' } = {}) {
    Object.assign(this, { width, height, title, pages: [], images: [], marks: [], fonts: new Map() });
  }

  page() { const p = { ops: [], links: [], images: new Set() }; this.pages.push(p); this.now = p; return p; }

  /** Text with its baseline at y. */
  text(x, y, text, font, size, color = '#12263F', page = this.now) {
    if (!this.fonts.has(font)) this.fonts.set(font, `F${this.fonts.size + 1}`);
    const code = font.encode(text);
    if (code) page.ops.push(`BT /${this.fonts.get(font)} ${num(size)} Tf ${rgb(color)} rg 1 0 0 1 ${num(x)} ${num(this.height - y)} Tm <${code}> Tj ET`);
  }

  rect(x, y, w, h, fill, { stroke = null, line = 0.75, round = 0 } = {}) {
    const [l, b, r, t] = [x, this.height - y - h, x + w, this.height - y];
    let path = `${num(l)} ${num(b)} ${num(w)} ${num(h)} re`;
    if (round) {
      const k = round * 0.5523;
      const p = (...n) => n.map(num).join(' ');
      path = `${p(l + round, b)} m ${p(r - round, b)} l ${p(r - round + k, b, r, b + round - k, r, b + round)} c ${p(r, t - round)} l ${p(r, t - round + k, r - round + k, t, r - round, t)} c ${p(l + round, t)} l ${p(l + round - k, t, l, t - round + k, l, t - round)} c ${p(l, b + round)} l ${p(l, b + round - k, l + round - k, b, l + round, b)} c h`;
    }
    this.now.ops.push(`q ${fill ? `${rgb(fill)} rg ` : ''}${stroke ? `${rgb(stroke)} RG ${num(line)} w ` : ''}${path} ${fill && stroke ? 'B' : fill ? 'f' : 'S'} Q`);
  }

  path(points, color, line = 1) { this.now.ops.push(`q ${rgb(color)} RG ${num(line)} w 1 J 1 j ${points.map(([x, y], n) => `${num(x)} ${num(this.height - y)} ${n ? 'l' : 'm'}`).join(' ')} S Q`); }

  /** pic: { jpeg, w, h } or { rgba, w, h } (with see-through parts). */
  image(x, y, w, h, pic) {
    let n = this.images.indexOf(pic);
    if (n < 0) n = this.images.push(pic) - 1;
    this.now.images.add(n);
    this.now.ops.push(`q ${num(w)} 0 0 ${num(h)} ${num(x)} ${num(this.height - y - h)} cm /I${n} Do Q`);
  }

  /** A box that opens an address, or a place in this file ({ page, y }). */
  link(x, y, w, h, to, page = this.now) { page.links.push({ box: [x, this.height - y - h, x + w, this.height - y], to }); }

  /** A bookmark to here. depth 0 is the top level. */
  mark(title, depth, y) { this.marks.push({ title, depth, page: this.pages.length - 1, y }); }

  async save() {
    const parts = [];
    const at = [];
    let size = 0;
    const put = (b) => { const u = typeof b === 'string' ? te.encode(b) : b; parts.push(u); size += u.length; };
    const ids = { next: 1 };
    const id = () => ids.next++;
    const obj = (n, body) => { at[n] = size; put(`${n} 0 obj\n`); put(body); put('\nendobj\n'); };
    const stream = async (n, dict, bytes, { packed = false } = {}) => {
      const small = packed ? null : await deflate(bytes);
      const data = small || bytes;
      at[n] = size;
      put(`${n} 0 obj\n<< ${dict}${small ? ' /Filter /FlateDecode' : ''} /Length ${data.length} >>\nstream\n`); put(data); put('\nendstream\nendobj\n');
    };
    put('%PDF-1.7\n'); put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
    const [catalog, tree, info] = [id(), id(), id()];
    const pageIds = this.pages.map(() => id());

    const fontIds = new Map();
    let k = 0;
    for (const [font, key] of this.fonts) {
      const [top, cid, desc, file, uni] = [id(), id(), id(), id(), id()];
      fontIds.set(key, top);
      // Six letters in front of the name say it's a subset.
      const name = `${String.fromCharCode(65 + (k += 1))}ACORE+${font.name}`;
      const used = [...font.used].sort((a, b) => a[0] - b[0]);
      obj(top, `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${uni} 0 R >>`);
      obj(cid, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${desc} 0 R /CIDToGIDMap /Identity /DW 600 /W [${used.map(([g]) => `${g} [${Math.round(font.wide(g) * 1000)}]`).join(' ')}] >>`);
      obj(desc, `<< /Type /FontDescriptor /FontName /${name} /Flags ${font.angle ? 100 : 36} /FontBBox [${font.box.join(' ')}] /ItalicAngle ${num(font.angle)} /Ascent ${Math.round(font.up * 1000)} /Descent ${Math.round(font.down * 1000)} /CapHeight 727 /StemV ${/Bold/.test(font.name) ? 140 : 80} /FontFile2 ${file} 0 R >>`);
      await stream(file, `/Length1 ${font.bytes.length}`, font.bytes);
      const chars = used.map(([g, c]) => `<${hex4(g)}> <${[...Array(c.length).keys()].map((i) => hex4(c.charCodeAt(i))).join('')}>`);
      let map = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def /CMapName /Adobe-Identity-UCS def /CMapType 2 def 1 begincodespacerange <0000> <FFFF> endcodespacerange\n';
      for (let i = 0; i < chars.length; i += 100) { const part = chars.slice(i, i + 100); map += `${part.length} beginbfchar\n${part.join('\n')}\nendbfchar\n`; }
      await stream(uni, '', te.encode(`${map}endcmap CMapName currentdict /CMap defineresource pop end end`));
    }

    const imageIds = [];
    for (const pic of this.images) {
      const n = id();
      imageIds.push(n);
      const dict = `/Type /XObject /Subtype /Image /Width ${pic.w} /Height ${pic.h} /ColorSpace /DeviceRGB /BitsPerComponent 8`;
      if (pic.jpeg) { await stream(n, `${dict} /Filter /DCTDecode`, pic.jpeg, { packed: true }); continue; }
      const mask = id();
      const dots = pic.w * pic.h;
      const color = new Uint8Array(dots * 3);
      const clear = new Uint8Array(dots);
      for (let i = 0; i < dots; i += 1) { color[i * 3] = pic.rgba[i * 4]; color[i * 3 + 1] = pic.rgba[i * 4 + 1]; color[i * 3 + 2] = pic.rgba[i * 4 + 2]; clear[i] = pic.rgba[i * 4 + 3]; }
      await stream(n, `${dict} /SMask ${mask} 0 R`, color);
      await stream(mask, `/Type /XObject /Subtype /Image /Width ${pic.w} /Height ${pic.h} /ColorSpace /DeviceGray /BitsPerComponent 8`, clear);
    }

    const place = (to) => `[${pageIds[to.page]} 0 R /XYZ null ${num(this.height - to.y)} null]`;
    for (const [n, p] of this.pages.entries()) {
      const body = id();
      const links = p.links.map((l) => { const a = id(); const act = typeof l.to === 'string' ? `/A << /S /URI /URI ${words(encodeURI(decodeSafe(l.to)))} >>` : `/Dest ${place(l.to)}`; obj(a, `<< /Type /Annot /Subtype /Link /Rect [${l.box.map(num).join(' ')}] /Border [0 0 0] ${act} >>`); return `${a} 0 R`; });
      await stream(body, '', te.encode(p.ops.join('\n')));
      obj(pageIds[n], `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Contents ${body} 0 R /Resources << /Font << ${[...fontIds].map(([key, f]) => `/${key} ${f} 0 R`).join(' ')} >> /XObject << ${[...p.images].map((i) => `/I${i} ${imageIds[i]} 0 R`).join(' ')} >> >>${links.length ? ` /Annots [${links.join(' ')}]` : ''} >>`);
    }
    obj(tree, `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((p) => `${p} 0 R`).join(' ')}] >>`);

    // Bookmarks, nested by depth.
    let outline = '';
    if (this.marks.length > 1) {
      const root = { id: id(), kids: [], depth: -1 };
      const stack = [root];
      for (const m of this.marks) {
        const node = { ...m, id: id(), kids: [] };
        while (stack[stack.length - 1].depth >= m.depth) stack.pop();
        node.up = stack[stack.length - 1];
        node.up.kids.push(node);
        stack.push(node);
      }
      const all = (n) => n.kids.reduce((s, c) => s + 1 + all(c), 0);
      const write = (n) => n.kids.forEach((c, i) => { obj(c.id, `<< /Title ${words(c.title)} /Parent ${n.id} 0 R /Dest ${place(c)}${i ? ` /Prev ${n.kids[i - 1].id} 0 R` : ''}${n.kids[i + 1] ? ` /Next ${n.kids[i + 1].id} 0 R` : ''}${c.kids.length ? ` /First ${c.kids[0].id} 0 R /Last ${c.kids[c.kids.length - 1].id} 0 R /Count ${all(c)}` : ''} >>`); write(c); });
      obj(root.id, `<< /Type /Outlines /First ${root.kids[0].id} 0 R /Last ${root.kids[root.kids.length - 1].id} 0 R /Count ${all(root)} >>`);
      write(root);
      outline = ` /Outlines ${root.id} 0 R /PageMode /UseOutlines`;
    }
    obj(catalog, `<< /Type /Catalog /Pages ${tree} 0 R /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >>${outline} >>`);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    obj(info, `<< /Title ${words(this.title)} /Producer (MKC Core) /CreationDate (D:${stamp}Z) >>`);

    const start = size;
    put(`xref\n0 ${ids.next}\n0000000000 65535 f \n${Array.from({ length: ids.next - 1 }, (_, n) => `${String(at[n + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${ids.next} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF\n`);
    const out = new Uint8Array(size);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
}
const decodeSafe = (u) => { try { return decodeURI(u); } catch { return u; } };
