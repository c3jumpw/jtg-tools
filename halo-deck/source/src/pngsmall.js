/* ---- smaller PNGs: a palette ("PNG-8") encoder with a strength slider, a live size check and a report.
   The colour work runs in a worker so the page stays responsive. No library, nothing uploaded. */
function pngPaletteCore(){
  const CRC = new Uint32Array(256);
  for(let n = 0; n < 256; n++){ let c = n; for(let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; }
  const WR = 0.30, WG = 0.59, WB = 0.25;            // how much an error in each channel is noticed

  // every colour in the picture, or null once there are more than `max`
  function exactColors(px, max){
    const seen = new Set(); let last = -1;
    for(let i = 0; i < px.length; i++){
      const c = px[i] & 0xFFFFFF;
      if(c !== last){ last = c; if(!seen.has(c)){ if(seen.size === max) return null; seen.add(c); } }
    }
    return Array.from(seen);
  }
  // pixels are little-endian ABGR: r is the low byte
  function choosePalette(px, max){
    const NB = 1 << 18, cnt = new Uint32Array(NB), sr = new Float64Array(NB), sg = new Float64Array(NB), sb = new Float64Array(NB);
    const cand = new Uint32Array(NB), vote = new Int32Array(NB), hits = new Uint32Array(NB);
    const key = c => (c & 255) >> 2 | (c >> 10 & 63) << 6 | (c >> 18 & 63) << 12;
    for(let i = 0; i < px.length; i++){
      const c = px[i] & 0xFFFFFF, k = key(c);
      cnt[k]++; sr[k] += c & 255; sg[k] += c >> 8 & 255; sb[k] += c >> 16;
      if(!vote[k]){ cand[k] = c; vote[k] = 1; } else if(cand[k] === c) vote[k]++; else vote[k]--;
    }
    for(let i = 0; i < px.length; i++){ const c = px[i] & 0xFFFFFF, k = key(c); if(cand[k] === c) hits[k]++; }
    const pts = [];
    for(let k = 0; k < NB; k++) if(cnt[k]){
      const n = cnt[k];
      // damped weight, so a thin coloured ring still gets a colour next to a big white page
      pts.push({r:sr[k] / n, g:sg[k] / n, b:sb[k] / n, w:Math.pow(n, 0.6), top:cand[k], hits:hits[k], c:0});
    }
    const box = list => {
      let w = 0, r = 0, g = 0, b = 0;
      for(const p of list){ w += p.w; r += p.r * p.w; g += p.g * p.w; b += p.b * p.w; }
      r /= w; g /= w; b /= w;
      let vr = 0, vg = 0, vb = 0;
      for(const p of list){ vr += p.w * (p.r - r) ** 2; vg += p.w * (p.g - g) ** 2; vb += p.w * (p.b - b) ** 2; }
      vr *= WR; vg *= WG; vb *= WB;
      const ax = vg >= vr && vg >= vb ? "g" : vr >= vb ? "r" : "b";
      return {list, r, g, b, ax, mid:ax === "g" ? g : ax === "r" ? r : b, v:list.length > 1 ? vr + vg + vb : 0};
    };
    const boxes = [box(pts)];
    while(boxes.length < max){
      let bi = -1, bv = 1e-6;
      boxes.forEach((b, i) => { if(b.v > bv){ bv = b.v; bi = i; } });
      if(bi < 0) break;
      const b = boxes[bi], lo = [], hi = [];
      for(const p of b.list) (p[b.ax] <= b.mid ? lo : hi).push(p);
      if(!lo.length || !hi.length){ b.v = 0; continue; }
      boxes[bi] = box(lo); boxes.push(box(hi));
    }
    let pal = boxes.map(b => [b.r, b.g, b.b]);
    const rounds = pts.length > 40000 ? 2 : 5;
    for(let it = 0; it <= rounds; it++){
      const acc = pal.map(() => [0, 0, 0, 0]);
      for(const p of pts){
        let best = 0, bd = Infinity;
        for(let j = 0; j < pal.length; j++){
          const q = pal[j], d = WR * (p.r - q[0]) ** 2 + WG * (p.g - q[1]) ** 2 + WB * (p.b - q[2]) ** 2;
          if(d < bd){ bd = d; best = j; }
        }
        p.c = best;
        const a = acc[best]; a[0] += p.r * p.w; a[1] += p.g * p.w; a[2] += p.b * p.w; a[3] += p.w;
      }
      if(it < rounds) pal = pal.map((q, j) => acc[j][3] ? [acc[j][0] / acc[j][3], acc[j][1] / acc[j][3], acc[j][2] / acc[j][3]] : q);
    }
    // a colour that makes up most of its group (a white page, a brand blue) is kept exactly
    const total = pal.map(() => 0), top = pal.map(() => null);
    pts.forEach(p => { total[p.c] += p.hits; if(!top[p.c] || p.hits > top[p.c].hits) top[p.c] = p; });
    const out = new Set();
    pal.forEach((q, j) => {
      if(!top[j]) return;
      out.add(top[j].hits > total[j] * 0.5 && top[j].hits > px.length * 0.0005 ? top[j].top
        : Math.round(q[0]) | Math.round(q[1]) << 8 | Math.round(q[2]) << 16);
    });
    return Array.from(out);
  }
  function mapPixels(px, w, h, pal, smooth){
    const n = pal.length, R = pal.map(c => c & 255), G = pal.map(c => c >> 8 & 255), B = pal.map(c => c >> 16);
    const lut = new Int16Array(1 << 21).fill(-1), exact = new Map(pal.map((c, i) => [c, i])), out = new Uint8Array(w * h);
    const near = (r, g, b) => {
      const k = r >> 1 | (g >> 1) << 7 | (b >> 1) << 14;
      let j = lut[k];
      if(j < 0){
        let bd = Infinity;
        for(let i = 0; i < n; i++){ const x = r - R[i], y = g - G[i], z = b - B[i], d = WR * x * x + WG * y * y + WB * z * z; if(d < bd){ bd = d; j = i; } }
        lut[k] = j;
      }
      return j;
    };
    let e0 = new Float32Array((w + 2) * 3), e1 = new Float32Array((w + 2) * 3);
    let lastC = -1, lastJ = -1;
    for(let y = 0, i = 0; y < h; y++){
      for(let x = 0; x < w; x++, i++){
        const c = px[i] & 0xFFFFFF;
        if(c !== lastC){ lastC = c; const j = exact.get(c); lastJ = j === undefined ? -1 : j; }
        if(lastJ >= 0){ out[i] = lastJ; continue; }
        const r = c & 255, g = c >> 8 & 255, b = c >> 16;
        let blend = smooth;
        if(blend){                                  // blend gradients and photos; leave the edges of text and shapes crisp
          const l = x ? px[i - 1] : c, u = y ? px[i - w] : c;
          const d = Math.max(Math.abs((l & 255) - r), Math.abs((l >> 8 & 255) - g), Math.abs((l >> 16 & 255) - b),
            Math.abs((u & 255) - r), Math.abs((u >> 8 & 255) - g), Math.abs((u >> 16 & 255) - b));
          if(d > 40) blend = false;
        }
        if(!blend){ out[i] = near(r, g, b); continue; }
        const o = (x + 1) * 3;
        const cl = v => v < 0 ? 0 : v > 255 ? 255 : v;
        const rr = cl(r + e0[o]), gg = cl(g + e0[o + 1]), bb = cl(b + e0[o + 2]);
        const j = near(rr | 0, gg | 0, bb | 0); out[i] = j;
        const q = [(rr - R[j]) * 0.05, (gg - G[j]) * 0.05, (bb - B[j]) * 0.05];   // 0.8 of the error, in sixteenths
        for(let k = 0; k < 3; k++){ const v = q[k]; e0[o + 3 + k] += v * 7; e1[o - 3 + k] += v * 3; e1[o + k] += v * 5; e1[o + 3 + k] += v; }
      }
      const t = e0; e0 = e1; e1 = t; e1.fill(0);
    }
    return out;
  }
  async function deflate(u8){
    return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer());
  }
  function chunk(type, data){
    const u = new Uint8Array(12 + data.length), dv = new DataView(u.buffer);
    dv.setUint32(0, data.length);
    for(let i = 0; i < 4; i++) u[4 + i] = type.charCodeAt(i);
    u.set(data, 8);
    let c = 0xFFFFFFFF;
    for(let i = 4; i < 8 + data.length; i++) c = CRC[(c ^ u[i]) & 255] ^ (c >>> 8);
    dv.setUint32(8 + data.length, (c ^ 0xFFFFFFFF) >>> 0);
    return u;
  }
  /* RGBA pixels in, PNG parts out; null if the picture has see-through pixels (kept as it was) */
  return async function encode(buf, w, h, max){
    const px = new Uint32Array(buf);
    for(let i = 0; i < px.length; i++) if(px[i] >>> 24 !== 255) return null;
    const few = exactColors(px, max), pal = few || choosePalette(px, max);
    const idx = mapPixels(px, w, h, pal, !few);
    const bits = pal.length <= 2 ? 1 : pal.length <= 4 ? 2 : pal.length <= 16 ? 4 : 8;
    const per = 8 / bits, stride = Math.ceil(w / per), raw = new Uint8Array((stride + 1) * h);
    for(let y = 0, i = 0; y < h; y++){
      const o = y * (stride + 1) + 1;
      if(bits === 8){ raw.set(idx.subarray(i, i + w), o); i += w; }
      else for(let x = 0; x < w; x++, i++) raw[o + (x / per | 0)] |= idx[i] << (8 - bits - (x % per) * bits);
    }
    const head = new Uint8Array(13), hv = new DataView(head.buffer);
    hv.setUint32(0, w); hv.setUint32(4, h); head[8] = bits; head[9] = 3;
    const plte = new Uint8Array(pal.length * 3);
    pal.forEach((c, i) => { plte[i * 3] = c & 255; plte[i * 3 + 1] = c >> 8 & 255; plte[i * 3 + 2] = c >> 16; });
    return [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("PLTE", plte), chunk("IDAT", await deflate(raw)), chunk("IEND", new Uint8Array(0))];
  };
}

const PNG_LEVELS = [
  {name:"Off", colors:0, note:"Original quality. Slide right for smaller files."},
  {name:"Light", colors:256, note:"Up to 256 colors per slide. Best for photos and gradients."},
  {name:"Medium", colors:128, note:"Up to 128 colors per slide. Good for most screenshots."},
  {name:"Strong", colors:64, note:"Up to 64 colors per slide. Photos may look grainy."},
  {name:"Very strong", colors:32, note:"Up to 32 colors per slide. Fine for plain screens and text."},
  {name:"Smallest", colors:16, note:"Up to 16 colors per slide. Check the preview first."}
];
const pngSmall = {level:0, worker:null, jobs:new Map(), nextJob:1, inline:null, samples:new Map(), run:0, timer:0, previewUrls:[], ok:typeof CompressionStream !== "undefined"};
try{ const v = parseInt(localStorage.getItem("halodeck_png_level"), 10); if(PNG_LEVELS[v]) pngSmall.level = v; }catch(_){}
const pngLevel = () => pngSmall.ok && ex.format === "png" && ex.imgType === "png" ? pngSmall.level : 0;
function fmtSize(n){
  if(n < 1000) return n + " B";
  if(n < 999500) return Math.round(n / 1000) + " KB";
  return (n / 1e6).toFixed(n < 99.95e6 ? 1 : 0) + " MB";
}
function savedPct(before, after){
  if(after >= before) return 0;
  return clamp(Math.round((1 - after / before) * 100), 1, 99);
}

function pngWorker(){
  if(pngSmall.worker || pngSmall.inline) return pngSmall.worker;
  try{
    const src = "const encode = (" + pngPaletteCore.toString() + ")();\nonmessage = async e => { const d = e.data; try{ const parts = await encode(d.buf, d.w, d.h, d.max);"
      + " postMessage({id:d.id, parts}); }catch(err){ postMessage({id:d.id, error:String(err && err.message || err)}); } };";
    const url = URL.createObjectURL(new Blob([src], {type:"text/javascript"}));
    const w = new Worker(url);
    w.onmessage = e => { const j = pngSmall.jobs.get(e.data.id); if(!j) return; pngSmall.jobs.delete(e.data.id); e.data.error ? j.rej(new Error(e.data.error)) : j.res(e.data.parts); };
    w.onerror = () => {                              // no workers here: do it on the page instead
      pngSmall.worker = null; pngSmall.inline = pngPaletteCore();
      pngSmall.jobs.forEach(j => j.rej(new Error("worker"))); pngSmall.jobs.clear();
    };
    pngSmall.worker = w;
  }catch(_){ pngSmall.inline = pngPaletteCore(); }
  return pngSmall.worker;
}
async function compressCanvas(cv, colors){
  const w = cv.width, h = cv.height, pixels = () => cv.getContext("2d").getImageData(0, 0, w, h).data.buffer;
  let parts;
  if(pngWorker()){
    try{
      parts = await new Promise((res, rej) => {
        const id = pngSmall.nextJob++, buf = pixels();
        pngSmall.jobs.set(id, {res, rej}); pngSmall.worker.postMessage({id, buf, w, h, max:colors}, [buf]);
      });
    }catch(err){ if(!pngSmall.inline) throw err; }
  }
  if(parts === undefined) parts = await pngSmall.inline(pixels(), w, h, colors);
  return parts ? new Blob(parts, {type:"image/png"}) : null;
}
/* one slide as PNG: the normal file, and the smaller one when it really is smaller */
async function slidePng(cv, orig, level){
  const small = await compressCanvas(cv, PNG_LEVELS[level].colors);
  return small && small.size < orig.size ? small : orig;
}

/* ---- live size check in the Export window: up to three of the chosen slides, really compressed */
function pngSampleSlides(){
  const sl = selectedSlides(), n = sl.length;
  return n <= 3 ? sl : [sl[0], sl[n >> 1], sl[n - 1]];
}
function dropPngSamples(){
  clearTimeout(pngSmall.timer); pngSmall.run++; pngSmall.samples.clear();
  pngSmall.previewUrls.forEach(u => URL.revokeObjectURL(u)); pngSmall.previewUrls = [];
  $("#exPreview").hidden = true; $("#exPreviewBtn").setAttribute("aria-expanded", "false"); $("#exPreviewImg").removeAttribute("src");
}
function syncPngSmall(){
  const row = $("#exSmall"), on = pngSmall.ok && ex.format === "png" && ex.imgType === "png", L = PNG_LEVELS[pngSmall.level];
  row.hidden = !on;
  const r = $("#exLevel");
  r.value = pngSmall.level; r.setAttribute("aria-valuetext", L.name);
  $("#exLevelName").textContent = L.name; $("#exLevelNote").textContent = L.note;
  clearTimeout(pngSmall.timer); pngSmall.run++;
  const active = on && pngSmall.level > 0 && ex.sel.size > 0 && !ex.busy;
  $("#exSaving").hidden = !active;
  if(!active){ $("#exPreview").hidden = true; $("#exPreviewBtn").setAttribute("aria-expanded", "false"); return; }
  $("#exSaving").classList.add("wait"); $("#exSavingText").textContent = "Checking the size…";
  pngSmall.timer = setTimeout(measurePng, 220);
}
async function measurePng(){
  const run = ++pngSmall.run, live = () => run === pngSmall.run && !exModal.hidden && !ex.busy;
  const level = pngSmall.level, scale = ex.scale, list = pngSampleSlides(), total = ex.sel.size;
  const keep = new Set(list.map(s => s.id + "@" + scale));
  Array.from(pngSmall.samples.keys()).forEach(k => { if(!keep.has(k)) pngSmall.samples.delete(k); });
  try{
    await prepareFonts(list);
    let before = 0, after = 0;
    for(const s of list){
      if(!live()) return;
      const key = s.id + "@" + scale;
      let m = pngSmall.samples.get(key);
      if(!m){
        const cv = await renderSlideCanvas(s, scale);
        m = {cv, orig:await canvasBlob(cv, "image/png"), by:{}};
        if(!live()) return;
        pngSmall.samples.set(key, m);
      }
      if(!m.by[level]) m.by[level] = await slidePng(m.cv, m.orig, level);
      before += m.orig.size; after += m.by[level].size;
    }
    if(!live()) return;
    const part = total > list.length, k = total / list.length, pct = savedPct(before, after);
    $("#exSaving").classList.remove("wait");
    $("#exSavingBar").style.width = clamp(after / before * 100, 2, 100) + "%";
    $("#exSavingText").innerHTML = pct ? (part ? "About " : "") + fmtSize(before * k) + " → <b>" + fmtSize(after * k) + "</b> · saves " + (part ? "about " : "") + pct + "%"
      + (part ? ' <span class="dim">(estimate from ' + list.length + " of " + total + " slides)</span>" : "")
      : "Already as small as it gets: " + fmtSize(before * k);
    showPngPreview();
  }catch(err){
    if(!live()) return;
    console.error(err); $("#exSaving").classList.remove("wait"); $("#exSavingText").textContent = "Couldn't check the size. You can still export.";
  }
}
function showPngPreview(){
  if($("#exPreview").hidden) return;
  // show the slide you're on when it was measured, otherwise the first one
  const cur = curSlide().id + "@" + ex.scale, m = pngSmall.samples.get(cur) || pngSmall.samples.values().next().value;
  if(!m || !m.by[pngSmall.level]) return;
  pngSmall.previewUrls.forEach(u => URL.revokeObjectURL(u));
  pngSmall.previewUrls = [m.by[pngSmall.level], m.orig].map(b => URL.createObjectURL(b));
  const img = $("#exPreviewImg");
  img.style.width = PW() + "px"; img.style.height = PH() + "px"; img.src = pngSmall.previewUrls[0];
  $("#exPreviewTag").textContent = PNG_LEVELS[pngSmall.level].name;
}
function holdOriginal(on){
  if(!pngSmall.previewUrls.length) return;
  $("#exPreviewImg").src = pngSmall.previewUrls[on ? 1 : 0];
  $("#exPreviewTag").textContent = on ? "Original" : PNG_LEVELS[pngSmall.level].name;
  $("#exHold").classList.toggle("on", on);
}
$("#exLevel").addEventListener("input", e => {
  pngSmall.level = clamp(+e.target.value || 0, 0, PNG_LEVELS.length - 1);
  try{ localStorage.setItem("halodeck_png_level", pngSmall.level); }catch(_){}
  syncPngSmall();
});
$("#exPreviewBtn").addEventListener("click", () => {
  const p = $("#exPreview"); p.hidden = !p.hidden;
  $("#exPreviewBtn").setAttribute("aria-expanded", p.hidden ? "false" : "true");
  showPngPreview();
});
$("#exHold").addEventListener("pointerdown", e => { e.preventDefault(); try{ e.target.setPointerCapture(e.pointerId); }catch(_){} holdOriginal(true); });
["pointerup", "pointercancel", "lostpointercapture", "blur"].forEach(t => $("#exHold").addEventListener(t, () => holdOriginal(false)));
$("#exHold").addEventListener("contextmenu", e => e.preventDefault());
$("#exHold").addEventListener("keydown", e => { if(e.key === " " || e.key === "Enter"){ e.preventDefault(); e.stopPropagation(); holdOriginal(true); } });
$("#exHold").addEventListener("keyup", () => holdOriginal(false));

/* ---- the report after a compressed export: exact sizes of the files just saved */
function showPngReport(rows, fileName, level){
  const before = rows.reduce((a, r) => a + r.before, 0), after = rows.reduce((a, r) => a + r.after, 0), pct = savedPct(before, after);
  $("#exReportHead").innerHTML = pct ? "<b>" + pct + "% smaller</b><span>You saved " + fmtSize(before - after) + "</span>"
    : "<b>No space saved</b><span>These slides were already as small as they get, so the originals were kept.</span>";
  $("#exReportBefore").textContent = fmtSize(before); $("#exReportAfter").textContent = fmtSize(after);
  $("#exReportBar").style.width = clamp(after / before * 100, 2, 100) + "%";
  $("#exReportFile").textContent = fileName + " · compression: " + PNG_LEVELS[level].name;
  $("#exReportRows").innerHTML = rows.map(r => { const p = savedPct(r.before, r.after);
    return "<tr><td>Slide " + r.n + "</td><td>" + fmtSize(r.before) + "</td><td>" + fmtSize(r.after) + "</td><td>" + (p ? p + "%" : "kept as is") + "</td></tr>"; }).join("");
  setExportView("report");
  setTimeout(() => $("#exDone").focus(), 30);
}
function setExportView(v){
  const rep = v === "report";
  $("#exMain").hidden = rep; $("#exFootMain").hidden = rep;
  $("#exReport").hidden = !rep; $("#exFootReport").hidden = !rep;
  $("#exTitle").textContent = rep ? "Exported" : "Export";
}
$("#exDone").addEventListener("click", closeExport);
$("#exAgain").addEventListener("click", () => { setExportView("main"); renderExportOpts(); $("#exLevel").focus(); });
