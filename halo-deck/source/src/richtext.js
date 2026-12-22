/* ============================================================ rich text & links
   A text box can mix bold, italic, underline and links. Its words are kept as runs, [{t, b, i, u, href}],
   where b/i/u are stored only where they differ from the box's own Bold / Italic / Underline (so switching
   those for the whole box clears any partial formatting). el.text stays the plain text, for layers,
   search and older versions. A box without runs is plain text in the box's style.
   Any element can also carry a link (el.link): the whole picture, shape, arrow or text box is clickable
   in the HTML export and the PDF. */

/* ---- links */
function normalizeLink(s){
  s = String(s == null ? "" : s).trim();
  if(!s) return "";
  if(/^(javascript|data|vbscript|file):/i.test(s)) return "";
  if(/^(https?:\/\/|mailto:|tel:)\S+$/i.test(s)) return s.slice(0, 2000);
  if(/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(s)) return "mailto:" + s;
  if(/^\+?\d[\d\s().-]{5,}$/.test(s)) return "tel:" + s.replace(/[^\d+]/g, "");
  if(/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#]\S*)?$/i.test(s)) return "https://" + s;
  return "";
}
function linkLabel(href){
  return String(href || "").replace(/^(mailto|tel):/i, "").replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}
function openLinkSafely(href){
  if(!normalizeLink(href)) return;
  try{ window.open(href, "_blank", "noopener,noreferrer"); }catch(_){}
}

/* ---- runs */
const baseFlag = (el, k) => !!(k === "b" ? el.bold : k === "i" ? el.italic : el.underline);
const sameStyle = (a, b) => a.b === b.b && a.i === b.i && a.u === b.u && (a.href || "") === (b.href || "");
function normRuns(raw, el){
  if(!Array.isArray(raw)) return undefined;
  const out = [];
  raw.slice(0, 5000).forEach(r => {
    if(!r || typeof r.t !== "string" || !r.t) return;
    const n = {t:r.t};
    ["b", "i", "u"].forEach(k => { if(typeof r[k] === "boolean" && r[k] !== baseFlag(el, k)) n[k] = r[k]; });
    const h = r.href ? normalizeLink(r.href) : "";
    if(h) n.href = h;
    const p = out[out.length - 1];
    if(p && sameStyle(p, n)) p.t += n.t; else out.push(n);
  });
  if(!out.length || out.every(r => r.b === undefined && r.i === undefined && r.u === undefined && !r.href)) return undefined;
  return out;
}
function textRuns(el){ return el.runs && el.runs.length ? el.runs : [{t:el.text || ""}]; }
function runFlags(el, r){
  return {b:r.b !== undefined ? r.b : !!el.bold, i:r.i !== undefined ? r.i : !!el.italic,
    u:r.u !== undefined ? r.u : !!el.underline, href:r.href || ""};
}
function sliceRuns(runs, a, b){
  const out = [];
  let pos = 0;
  runs.forEach(r => {
    const s = pos, e = pos + r.t.length; pos = e;
    const x = Math.max(a, s), y = Math.min(b, e);
    if(x < y) out.push(Object.assign({}, r, {t:r.t.slice(x - s, y - s)}));
  });
  return out;
}
/* A plain-text edit (the Text box in Properties) keeps the formatting around the change. */
function editRuns(el, newText){
  newText = String(newText);
  if(!el.runs){ el.text = newText; return; }
  const old = el.text || "";
  let p = 0;
  while(p < old.length && p < newText.length && old[p] === newText[p]) p++;
  let s = 0;
  while(s < old.length - p && s < newText.length - p && old[old.length - 1 - s] === newText[newText.length - 1 - s]) s++;
  const mid = newText.slice(p, newText.length - s);
  const near = sliceRuns(el.runs, Math.max(0, p - 1), Math.max(1, p))[0] || el.runs[0] || {};
  const runs = sliceRuns(el.runs, 0, p).concat(mid ? [Object.assign({}, near, {t:mid})] : [], sliceRuns(el.runs, old.length - s, old.length));
  el.runs = normRuns(runs, el);
  el.text = newText;
  if(!el.runs) delete el.runs;
}
/* Switching Bold / Italic / Underline for the whole box clears that kind of partial formatting. */
function clearRunFlag(el, k){
  if(!el.runs) return;
  el.runs.forEach(r => { delete r[k]; });
  el.runs = normRuns(el.runs, el);
  if(!el.runs) delete el.runs;
}

/* ---- the DOM version (editor, thumbnails, HTML export) */
function fillTextDom(n, el, mode, force){
  n.textContent = "";
  if(!el.runs && !force){ n.textContent = el.text || ""; return; }
  const boxLink = mode === "export" && !!el.link;          // no links inside a linked box: anchors can't nest
  textRuns(el).forEach(r => {
    const f = runFlags(el, r), linked = !!f.href && !boxLink;
    const s = document.createElement(linked ? "a" : "span");
    if(linked){
      s.setAttribute("href", f.href);
      if(mode === "export"){ s.setAttribute("target", "_blank"); s.setAttribute("rel", "noopener noreferrer"); }
      else s.title = f.href;
    }
    let css = "";
    if(r.b !== undefined || force) css += "font-weight:" + (f.b ? 700 : 400) + ";";
    if(r.i !== undefined || force) css += "font-style:" + (f.i ? "italic" : "normal") + ";";
    if(f.u || f.href) css += "text-decoration:underline;";
    if(css) s.setAttribute("style", css);
    s.textContent = r.t;
    n.appendChild(s);
  });
}
const textSig = el => (el.runs ? JSON.stringify(el.runs) : "") + "\u0000" + (el.text || "");

/* Read what's in the box being edited back into runs: computed weight and style for bold / italic,
   <u> or an inline underline for underline, the nearest <a> for links, <br> and blocks for new lines. */
function domToRuns(root, el){
  const raw = [];
  const flagsOf = node => {
    const cs = getComputedStyle(node);
    const b = (parseInt(cs.fontWeight, 10) || 400) >= 600, i = /italic|oblique/.test(cs.fontStyle);
    let u = null, href = "";
    for(let p = node; p && p !== root; p = p.parentNode){
      if(p.nodeType !== 1) continue;
      if(!href && p.tagName === "A" && p.getAttribute("href")) href = p.getAttribute("href");
      if(u === null){
        if(p.tagName === "U" || p.tagName === "INS") u = true;
        else if(p.tagName !== "A" && p.style){
          const td = (p.style.textDecorationLine || p.style.textDecoration || "");
          if(/underline/.test(td)) u = true; else if(/none/.test(td)) u = false;
        }
      }
    }
    return {b, i, u:!!u, href};
  };
  const push = (t, f) => { if(t) raw.push(Object.assign({t}, f)); };
  const BLOCK = /^(DIV|P|LI|H[1-6]|BLOCKQUOTE|PRE|UL|OL)$/;
  (function walk(node){
    node.childNodes.forEach(c => {
      if(c.nodeType === 3) push(c.data.replace(/\r/g, "").replace(/\u00a0/g, " "), flagsOf(c.parentNode));
      else if(c.nodeType === 1){
        if(c.tagName === "BR"){ push("\n", flagsOf(c.parentNode)); return; }
        if(BLOCK.test(c.tagName) && raw.length && !/\n$/.test(raw[raw.length - 1].t)) push("\n", flagsOf(c));
        walk(c);
      }
    });
  })(root);
  // like innerText: one trailing line break is the browser's, not the writer's
  const last = raw[raw.length - 1];
  if(last && /\n$/.test(last.t)){ last.t = last.t.slice(0, -1); if(!last.t) raw.pop(); }
  const text = raw.map(r => r.t).join("");
  return {text, runs:normRuns(raw, el)};
}

/* ---- canvas version (PNG and PDF): wrap word by word, each word in its own style */
function runFont(el, f){ return (f.i ? "italic " : "") + (f.b ? "700" : "400") + " " + el.size + "px " + fontCss(el.font); }
function layoutRuns(ctx, el, maxW){
  const measure = (t, f) => { ctx.font = runFont(el, f); return ctx.measureText(t).width; };
  const paras = [[]];
  textRuns(el).forEach(r => {
    const f = runFlags(el, r);
    r.t.split("\n").forEach((part, k) => {
      if(k > 0) paras.push([]);
      (part.match(/\s+|\S+/g) || []).forEach(t => paras[paras.length - 1].push({t, f}));
    });
  });
  const lines = [];
  paras.forEach(toks => {
    let line = [];
    const lw = () => line.reduce((a, s) => a + s.w, 0);
    const hasText = () => line.some(s => /\S/.test(s.t));
    const flush = () => { lines.push(line); line = []; };
    toks.forEach(tok => {
      const ws = /^\s+$/.test(tok.t), w = measure(tok.t, tok.f);
      if(ws){ line.push({t:tok.t, f:tok.f, w}); return; }
      if(lw() + w <= maxW){ line.push({t:tok.t, f:tok.f, w}); return; }
      if(hasText()) flush(); else line = [];
      let word = tok.t;
      while(word.length > 1 && measure(word, tok.f) > maxW){
        let lo = 1, hi = word.length - 1;
        while(lo < hi){ const mid = (lo + hi + 1) >> 1; if(measure(word.slice(0, mid), tok.f) <= maxW) lo = mid; else hi = mid - 1; }
        line.push({t:word.slice(0, lo), f:tok.f, w:measure(word.slice(0, lo), tok.f)}); flush();
        word = word.slice(lo);
      }
      line.push({t:word, f:tok.f, w:measure(word, tok.f)});
    });
    flush();
  });
  // trim trailing spaces, then join neighbours in the same style and measure them together (kerning)
  return lines.map(segs => {
    while(segs.length && /^\s+$/.test(segs[segs.length - 1].t)) segs.pop();
    if(segs.length){ const l = segs[segs.length - 1]; const t = l.t.replace(/\s+$/, ""); if(t !== l.t){ l.t = t; l.w = measure(t, l.f); } }
    const merged = [];
    segs.forEach(s => {
      const p = merged[merged.length - 1];
      if(p && p.f.b === s.f.b && p.f.i === s.f.i && p.f.u === s.f.u && p.f.href === s.f.href) p.t += s.t; else merged.push({t:s.t, f:s.f});
    });
    merged.forEach(s => { s.w = measure(s.t, s.f); });
    return {segs:merged, w:merged.reduce((a, s) => a + s.w, 0)};
  });
}
/* Draws the text of a laid-out box at its local origin; reports each line (for the PDF's searchable text)
   and each linked word span (for clickable areas in the PDF). */
function drawRunLines(ctx, el, layout, w, out){
  const m = (ctx.font = runFont(el, {b:!!el.bold, i:!!el.italic}), ctx.measureText("Hg"));
  const asc = m.fontBoundingBoxAscent || el.size * 0.8, desc = m.fontBoundingBoxDescent || el.size * 0.2;
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left"; ctx.fillStyle = el.color;
  const ulY = el.size * 0.11, ulH = Math.max(1, el.size * 0.06);
  layout.lines.forEach((ln, i) => {
    const by = el.pad + i * layout.lh + (layout.lh - (asc + desc)) / 2 + asc;
    let x = el.align === "center" ? (w - ln.w) / 2 : el.align === "right" ? w - el.pad - ln.w : el.pad;
    const x0 = x;
    ln.segs.forEach(sg => {
      ctx.font = runFont(el, sg.f);
      ctx.fillText(sg.t, x, by);
      if((sg.f.u || sg.f.href) && /\S/.test(sg.t)) ctx.fillRect(x, by + ulY, sg.w, ulH);
      if(out && out.links && sg.f.href && !el.link && /\S/.test(sg.t)) out.links.push({x, y:by - asc, w:sg.w, h:asc + desc, href:sg.f.href});
      x += sg.w;
    });
    const text = ln.segs.map(s => s.t).join("");
    if(out && out.lines && text.trim()) out.lines.push({text, lx:x0, by, lw:ln.w});
  });
}

/* ---- the editing format bar: B / I / U / link, kept on screen above the box being typed in */
const fmtBar = $("#fmtBar");
function fmtCommand(cmd){
  if(!ui.editing) return;
  const n = nodeOf(ui.editing);
  if(!n) return;
  if(document.activeElement !== n) n.focus({preventScroll:true});
  try{ document.execCommand("styleWithCSS", false, false); }catch(_){}
  document.execCommand(cmd, false, null);
  n.dispatchEvent(new Event("input", {bubbles:true}));
  syncFmtBar();
}
function syncFmtBar(){
  if(!fmtBar || fmtBar.hidden) return;
  [["bold", "b"], ["italic", "i"], ["underline", "u"]].forEach(([cmd, k]) => {
    let on = false; try{ on = document.queryCommandState(cmd); }catch(_){}
    const b = fmtBar.querySelector('[data-fmt="' + k + '"]'); if(b){ b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false"); }
  });
  const a = linkAtSelection();
  const lb = fmtBar.querySelector('[data-fmt="link"]');
  if(lb) lb.classList.toggle("on", !!a);
}
function showFmtBar(){
  if(!fmtBar) return;
  fmtBar.hidden = !ui.editing;
  if(!ui.editing) return;
  positionFmtBar(); syncFmtBar();
}
function positionFmtBar(){
  if(!fmtBar || fmtBar.hidden || !ui.editing) return;
  const el = findEl(ui.editing); if(!el) return;
  const z = ui.zoom, wr = wrap.getBoundingClientRect(), ar = area.getBoundingClientRect(), bb = elBounds(el);
  const top = wr.top - ar.top + bb.y * z, bottom = wr.top - ar.top + (bb.y + bb.h) * z;
  const bw = fmtBar.offsetWidth, bh = fmtBar.offsetHeight;
  let y = top - bh - 12;
  if(y < 8) y = bottom + 12;
  y = clamp(y, 8, Math.max(8, ar.height - bh - 8));
  const x = clamp(wr.left - ar.left + bb.x * z, 8, Math.max(8, ar.width - bw - 8));
  fmtBar.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)";
}
if(fmtBar){
  fmtBar.addEventListener("pointerdown", e => { if(e.target.closest("button")) e.preventDefault(); });   // keep the text selection
  fmtBar.addEventListener("click", e => {
    const b = e.target.closest("[data-fmt]"); if(!b) return;
    const k = b.dataset.fmt;
    if(k === "b") fmtCommand("bold");
    else if(k === "i") fmtCommand("italic");
    else if(k === "u") fmtCommand("underline");
    else if(k === "link") openLinkPop({mode:"text"});
    else if(k === "clear"){ fmtCommand("removeFormat"); fmtCommand("unlink"); }
  });
  document.addEventListener("selectionchange", () => { if(ui.editing) syncFmtBar(); });
}

/* ---- the link box: for a selection while typing, or for the selected element */
const linkPop = $("#linkPop"), linkInput = $("#linkInput");
const linkUI = {open:false, mode:null, range:null, id:null};
function linkAtSelection(){
  if(!ui.editing) return null;
  const n = nodeOf(ui.editing), s = getSelection();
  if(!n || !s || !s.rangeCount) return null;
  let node = s.anchorNode;
  while(node && node !== n){ if(node.nodeType === 1 && node.tagName === "A") return node; node = node.parentNode; }
  return null;
}
function openLinkPop(opts){
  opts = opts || {};
  let href = "", rect = null;
  if(opts.mode === "text"){
    if(!ui.editing) return;
    const s = getSelection(), n = nodeOf(ui.editing);
    if(!s || !s.rangeCount || !n.contains(s.anchorNode)) return;
    const a = linkAtSelection();
    let r = s.getRangeAt(0).cloneRange();
    if(a && r.collapsed){ r = document.createRange(); r.selectNodeContents(a); }
    linkUI.range = r;
    href = a ? a.getAttribute("href") : "";
    rect = r.getBoundingClientRect();
    if(!rect || (!rect.width && !rect.height)) rect = n.getBoundingClientRect();
  } else {
    const el = selEl();
    if(!el) return;
    linkUI.id = el.id;
    href = el.link || "";
    const z = ui.zoom, wr = wrap.getBoundingClientRect(), bb = elBounds(el);
    rect = {left:wr.left + bb.x * z, top:wr.top + bb.y * z, bottom:wr.top + (bb.y + bb.h) * z, width:bb.w * z};
  }
  linkUI.mode = opts.mode; linkUI.open = true;
  linkInput.value = href;
  $("#linkErr").hidden = true;
  $("#linkRemove").hidden = !href;
  $("#linkOpen").hidden = !href;
  $("#linkWhat").textContent = opts.mode === "text" ? "Link for the selected words" : "Link for the whole " + (findEl(linkUI.id) ? layerKind(findEl(linkUI.id)) : "item");
  linkPop.hidden = false;
  const pw = linkPop.offsetWidth, ph = linkPop.offsetHeight;
  let y = rect.bottom + 10;
  if(y + ph > innerHeight - 8) y = Math.max(8, rect.top - ph - 10);
  linkPop.style.left = clamp(rect.left, 8, Math.max(8, innerWidth - pw - 8)) + "px";
  linkPop.style.top = y + "px";
  ctxBar.hidden = true; if(fmtBar) fmtBar.hidden = true;
  setTimeout(() => { linkInput.focus(); linkInput.select(); }, 20);
}
function closeLinkPop(restore){
  if(!linkUI.open) return;
  linkUI.open = false; linkPop.hidden = true;
  if(linkUI.mode === "text" && ui.editing){
    const n = nodeOf(ui.editing);
    if(n){
      n.focus({preventScroll:true});
      if(restore !== false && linkUI.range){ const s = getSelection(); s.removeAllRanges(); s.addRange(linkUI.range); }
    }
    showFmtBar();
  } else renderCtxBar();
  linkUI.range = null; linkUI.id = null;
}
function applyLink(remove){
  const raw = linkInput.value;
  const href = remove ? "" : normalizeLink(raw);
  if(!remove && !href){
    $("#linkErr").hidden = false;
    $("#linkErr").textContent = raw.trim() ? "That doesn't look like a web address, email or phone number." : "Type or paste a link first.";
    linkInput.focus(); return;
  }
  if(linkUI.mode === "text"){
    const range = linkUI.range;
    closeLinkPop(true);
    const n = nodeOf(ui.editing); if(!n) return;
    const s = getSelection();
    if(range){ s.removeAllRanges(); s.addRange(range); }
    if(!href){ document.execCommand("unlink", false, null); }
    else if(s.isCollapsed){
      document.execCommand("insertHTML", false, '<a href="' + esc(href) + '">' + esc(linkLabel(href)) + "</a>");
    } else {
      document.execCommand("createLink", false, href);
    }
    n.dispatchEvent(new Event("input", {bubbles:true}));
    toast(href ? "Link added — it's clickable in the HTML and PDF exports." : "Link removed");
  } else {
    const el = findEl(linkUI.id);
    closeLinkPop(false);
    if(!el) return;
    if(href) el.link = href; else delete el.link;
    refreshEl(el); renderOverlay(); renderLayers(); renderProps(); commit();
    toast(href ? "Link added to the " + layerKind(el) + " — clickable in the HTML and PDF exports." : "Link removed");
  }
}
function layerKind(el){
  return el.type === "text" ? "text box" : el.type === "image" ? "picture" : el.type === "arrow" ? "arrow" : el.shape === "ellipse" ? "circle" : "rectangle";
}
if(linkPop){
  $("#linkApply").addEventListener("click", () => applyLink(false));
  $("#linkRemove").addEventListener("click", () => applyLink(true));
  $("#linkOpen").addEventListener("click", () => openLinkSafely(normalizeLink(linkInput.value)));
  $("#linkCancel").addEventListener("click", () => closeLinkPop(true));
  linkInput.addEventListener("keydown", e => {
    if(e.key === "Enter"){ e.preventDefault(); e.stopPropagation(); applyLink(false); }
    else if(e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); closeLinkPop(true); }
  });
  linkInput.addEventListener("input", () => { $("#linkErr").hidden = true; });
  document.addEventListener("pointerdown", e => {
    if(linkUI.open && !linkPop.contains(e.target) && !(fmtBar && fmtBar.contains(e.target))) closeLinkPop(false);
  }, true);
}
