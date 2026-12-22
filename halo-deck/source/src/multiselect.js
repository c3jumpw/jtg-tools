/* ============================================================ selecting several things
   ui.sel is the one selected element; ui.group holds two or more when several are selected
   (Ctrl/⌘+A, Shift-click, or dragging a box on an empty part of the slide with a mouse).
   A group moves, nudges, copies, duplicates, aligns, locks, reorders and deletes together.
   Slides work the same way in the slides panel: ui.slideSel holds the picked slides. */

function groupEls(){ return (ui.group || []).map(id => findEl(id)).filter(Boolean); }
function selection(){ return ui.group && ui.group.length ? groupEls() : (selEl() ? [selEl()] : []); }
function unionBounds(list){
  if(!list.length) return null;
  let x = Infinity, y = Infinity, r = -Infinity, b = -Infinity;
  list.forEach(el => { const bb = elBounds(el); x = Math.min(x, bb.x); y = Math.min(y, bb.y); r = Math.max(r, bb.x + bb.w); b = Math.max(b, bb.y + bb.h); });
  return {x, y, w:r - x, h:b - y};
}
function setGroup(ids){
  const s = curSlide(), seen = new Set();
  ids = (ids || []).filter(id => { const el = findEl(id); if(!el || el.hidden || seen.has(id)) return false; seen.add(id); return true; })
    .sort((a, b) => s.elements.findIndex(e => e.id === a) - s.elements.findIndex(e => e.id === b));
  if(ui.editing) endEdit();
  if(ids.length <= 1){ ui.group = []; ui.sel = null; select(ids[0] || null); renderLayers(); renderProps(); return; }
  ui.sel = null; ui.group = ids;
  renderOverlay(); renderLayers(); renderProps();
}
function toggleInSelection(id){
  const cur = selection().map(e => e.id), i = cur.indexOf(id);
  if(i >= 0) cur.splice(i, 1); else cur.push(id);
  setGroup(cur);
}
function selectAllEls(){
  if(ui.tool !== "select") setTool("select");
  const ids = curSlide().elements.filter(e => !e.hidden).map(e => e.id);
  if(!ids.length){ toast("Nothing on this slide to select yet."); return; }
  setGroup(ids);
  if(ids.length > 1) toast(ids.length + " layers selected — drag one to move them all, or use Align in Style.");
}
function clearGroup(){ if(ui.group && ui.group.length){ ui.group = []; renderOverlay(); renderLayers(); renderProps(); } }

/* overlay: a thin outline on each member and a dashed box round the lot */
function groupOverlayHtml(z){
  let h = "";
  groupEls().forEach(el => {
    if(el.type === "arrow"){
      const b = elBounds(el);
      h += '<div class="selbox member" style="left:' + b.x * z + "px;top:" + b.y * z + "px;width:" + b.w * z + "px;height:" + b.h * z + 'px"></div>';
    } else {
      const b = elBox(el);
      h += '<div class="selbox member' + (el.locked ? " locked" : "") + '" style="left:' + b.x * z + "px;top:" + b.y * z + "px;width:" + b.w * z
        + "px;height:" + b.h * z + "px;transform:rotate(" + (el.rot || 0) + 'deg)"></div>';
    }
  });
  const u = unionBounds(groupEls());
  if(u) h += '<div class="groupbox" style="left:' + (u.x * z - 6) + "px;top:" + (u.y * z - 6) + "px;width:" + (u.w * z + 12) + "px;height:" + (u.h * z + 12)
    + 'px"><span class="groupcount">' + ui.group.length + " selected</span></div>";
  return h;
}

/* moving a group */
function startGroupMove(e, clicked){
  const items = groupEls().filter(el => !el.locked).map(el => ({id:el.id, orig:geomOf(el)}));
  gest = {type:"gmove", pid:e.pointerId, sx:e.clientX, sy:e.clientY, moved:false, items, clicked, touch:e.pointerType !== "mouse",
    box:unionBounds(groupEls().filter(el => !el.locked)) || {x:0, y:0, w:0, h:0}};
  capture(e);
}
MOVE.gmove = e => {
  const g = gest, dxs = e.clientX - g.sx, dys = e.clientY - g.sy;
  if(!g.moved){
    if(Math.hypot(dxs, dys) < (g.touch ? 8 : 3)) return;
    g.moved = true; ctxBar.hidden = true;
  }
  let dx = dxs / ui.zoom, dy = dys / ui.zoom;
  if(e.shiftKey){ if(Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
  if(!e.altKey){
    const s = snapPos(g.box.x + dx, g.box.y + dy, g.box.w, g.box.h, false);
    dx = s.x - g.box.x; dy = s.y - g.box.y; ui.guides = s.guides;
  }
  g.items.forEach(it => {
    const el = findEl(it.id); if(!el) return;
    const o = it.orig;
    if(el.type === "arrow"){ el.x1 = o.x1 + dx; el.y1 = o.y1 + dy; el.x2 = o.x2 + dx; el.y2 = o.y2 + dy; }
    else { el.x = o.x + dx; el.y = o.y + dy; }
    refreshEl(el);
  });
  renderOverlay();
};
UP.gmove = (g, e, cancelled) => {
  if(g.moved){ commit(); return; }
  if(!cancelled && g.clicked && !e.shiftKey) select(g.clicked);   // a plain click on one member picks just that one
};

/* dragging a box on an empty part of the slide */
function startMarquee(e, p){
  const keep = e.shiftKey ? selection().map(x => x.id) : [];
  if(!e.shiftKey && (ui.sel || (ui.group && ui.group.length))){ ui.group = []; select(null); }
  gest = {type:"marquee", pid:e.pointerId, p0:p, sx:e.clientX, sy:e.clientY, moved:false, keep};
  capture(e);
}
MOVE.marquee = e => {
  const g = gest;
  if(!g.moved){ if(Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 4) return; g.moved = true; }
  const p = logical(e.clientX, e.clientY);
  const r = {x:Math.min(g.p0.x, p.x), y:Math.min(g.p0.y, p.y), w:Math.abs(p.x - g.p0.x), h:Math.abs(p.y - g.p0.y)};
  ui.marquee = r;
  const hit = curSlide().elements.filter(el => {
    if(el.hidden) return false;
    const b = elBounds(el);
    return b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y;
  }).map(el => el.id);
  const ids = g.keep.concat(hit.filter(id => !g.keep.includes(id)));
  if(ids.length >= 2){ ui.sel = null; ui.group = ids; }
  else { ui.group = []; ui.sel = ids[0] || null; }
  renderOverlay();
};
UP.marquee = () => {
  ui.marquee = null;
  const ids = selection().map(e => e.id);
  setGroup(ids);
};

/* group actions */
function groupDelete(){
  const els = groupEls(); if(!els.length) return;
  const s = curSlide();
  s.elements = s.elements.filter(e => !ui.group.includes(e.id));
  ui.group = []; ui.sel = null;
  renderCanvas(); renderLayers(); renderProps(); commit();
  toast("Deleted " + els.length + " layers", {action:{label:"Undo", fn:undo}});
}
function groupDuplicate(){
  const s = curSlide(), els = groupEls(); if(!els.length) return;
  const copies = els.map(el => { const c = cloneEl(el); offsetEl(c, 24 * K(), 24 * K()); return c; });
  copies.forEach(c => s.elements.push(c));
  renderCanvas(); setGroup(copies.map(c => c.id)); commit();
}
function groupReorder(where){
  const s = curSlide(), set = new Set(ui.group);
  const mine = s.elements.filter(e => set.has(e.id)), rest = s.elements.filter(e => !set.has(e.id));
  s.elements = where === "back" ? mine.concat(rest) : rest.concat(mine);
  renderCanvas(); renderLayers(); commit();
}
function groupLock(){
  const els = groupEls(), lock = els.some(e => !e.locked);
  els.forEach(e => { e.locked = lock; refreshEl(e); });
  renderOverlay(); renderLayers(); renderProps(); commit();
  toast(lock ? "Locked " + els.length + " layers" : "Unlocked " + els.length + " layers");
}
function groupNudge(dx, dy){
  groupEls().forEach(el => { if(!el.locked){ offsetEl(el, dx, dy); refreshEl(el); } });
  renderOverlay();
}
function alignGroup(how){
  const all = groupEls(), u = unionBounds(all); if(!u) return;
  all.forEach(el => {
    if(el.locked) return;
    const b = elBounds(el);
    const dx = how === "left" ? u.x - b.x : how === "right" ? u.x + u.w - (b.x + b.w) : how === "hcenter" ? u.x + u.w / 2 - (b.x + b.w / 2) : 0;
    const dy = how === "top" ? u.y - b.y : how === "bottom" ? u.y + u.h - (b.y + b.h) : how === "vcenter" ? u.y + u.h / 2 - (b.y + b.h / 2) : 0;
    offsetEl(el, dx, dy); refreshEl(el);
  });
  renderOverlay(); commit();
}
function groupPropsHtml(){
  const els = groupEls(), locked = els.every(e => e.locked);
  const kinds = {};
  els.forEach(e => { const k = layerKind(e); kinds[k] = (kinds[k] || 0) + 1; });
  const what = Object.keys(kinds).map(k => kinds[k] + " " + k + (kinds[k] > 1 ? (k.endsWith("x") ? "es" : "s") : "")).join(", ");
  const ab = (how, ic, t) => '<button data-align="' + how + '" title="' + t + '" aria-label="' + t + '">' + icon(ic) + "</button>";
  return '<div class="group-sum"><b>' + els.length + " layers selected</b><span>" + esc(what) + "</span></div>"
    + field("Align", '<div class="segs"><div class="seg">' + ab("left", "alignL", "Align left edges") + ab("hcenter", "alignC", "Align centres") + ab("right", "alignR", "Align right edges") + "</div>"
      + '<div class="seg">' + ab("top", "alignT", "Align tops") + ab("vcenter", "alignM", "Align middles") + ab("bottom", "alignB", "Align bottoms") + "</div></div>", "to each other")
    + '<div class="btnrow"><button class="sqbtn" data-act="dup">' + icon("dup") + "Duplicate</button>"
    + '<button class="sqbtn danger" data-act="del">' + icon("trash") + "Delete</button></div>"
    + '<div class="btnrow"><button class="sqbtn" data-act="front">' + icon("front") + "Front</button>"
    + '<button class="sqbtn" data-act="back">' + icon("back") + "Back</button>"
    + '<button class="sqbtn' + (locked ? " on" : "") + '" data-act="lock">' + icon(locked ? "lock" : "unlock") + (locked ? "Locked" : "Lock all") + "</button></div>"
    + '<p class="group-tip">Drag any of them to move them together. Click one on its own to pick just that one; Shift-click adds or removes.</p>';
}

/* ---- slides */
ui.slideSel = new Set();
ui.area = "canvas";
let slideAnchor = null;
function slideIds(){ return doc.slides.map(s => s.id); }
function setSlideSel(ids){
  ui.slideSel = new Set(ids);
  if(ui.slideSel.size < 2) ui.slideSel.clear();
  renderSlideSel();
}
function renderSlideSel(){
  $$(".thumb", slideList).forEach(t => {
    const on = ui.slideSel.has(t.dataset.key);
    t.classList.toggle("picked", on);
    t.setAttribute("aria-selected", on ? "true" : "false");
  });
  const bar = $("#slideSelBar"), n = ui.slideSel.size;
  bar.hidden = n < 2;
  $("#slideSelCount").textContent = n + " selected";
  $("#slideSelCount").title = n + " slides selected";
}
function selectAllSlides(){
  if(doc.slides.length < 2){ toast("There's only one slide."); return; }
  setSlideSel(slideIds());
  toast(doc.slides.length + " slides selected — duplicate, delete or export them together.");
}
function pickedSlides(){ return doc.slides.filter(s => ui.slideSel.has(s.id)); }
function deletePickedSlides(){
  const ids = pickedSlides().map(s => s.id);
  if(!ids.length) return;
  if(ids.length >= doc.slides.length){ toast("A deck needs at least one slide — leave one unselected.", {warn:true}); return; }
  if(ui.editing) endEdit();
  const curId = curSlide().id;
  doc.slides = doc.slides.filter(s => !ui.slideSel.has(s.id));
  const keep = doc.slides.findIndex(s => s.id === curId);
  ui.cur = keep >= 0 ? keep : clamp(ui.cur, 0, doc.slides.length - 1);
  ui.sel = null; ui.group = []; ui.slideSel.clear();
  renderAll(); commit();
  toast("Deleted " + ids.length + " slides", {action:{label:"Undo", fn:undo}});
}
function duplicatePickedSlides(){
  const picked = pickedSlides(); if(!picked.length) return;
  if(ui.editing) endEdit();
  const lastIdx = Math.max(...picked.map(s => doc.slides.indexOf(s)));
  const copies = picked.map(s => { const c = JSON.parse(JSON.stringify(s)); c.id = uid("s"); c.elements.forEach(e => { e.id = uid("e"); }); return c; });
  doc.slides.splice(lastIdx + 1, 0, ...copies);
  ui.cur = lastIdx + 1; ui.sel = null; ui.group = [];
  renderAll(); setSlideSel(copies.map(c => c.id)); commit();
  toast("Duplicated " + copies.length + " slides");
}
function exportPickedSlides(){
  const ids = pickedSlides().map(s => s.id); if(!ids.length) return;
  openExport(null, ids);
}
/* click handling for thumbnails: Ctrl/⌘ toggles, Shift picks a run, a plain click goes to the slide */
function slideClick(e, i){
  const id = doc.slides[i].id;
  if(e.shiftKey){
    const a = slideAnchor != null ? doc.slides.findIndex(s => s.id === slideAnchor) : ui.cur;
    const lo = Math.min(a < 0 ? ui.cur : a, i), hi = Math.max(a < 0 ? ui.cur : a, i);
    setSlideSel(doc.slides.slice(lo, hi + 1).map(s => s.id));
    return true;
  }
  if(e.ctrlKey || e.metaKey || (ui.slideSel.size && e.pointerType !== "mouse" && coarsePointer)){
    const set = ui.slideSel.size ? new Set(ui.slideSel) : new Set([curSlide().id]);
    if(set.has(id)) set.delete(id); else set.add(id);
    slideAnchor = id;
    setSlideSel(Array.from(set));
    return true;
  }
  slideAnchor = id;
  if(ui.slideSel.size) setSlideSel([]);
  return false;
}
$("#slideSelBar").addEventListener("click", e => {
  const b = e.target.closest("[data-sact]"); if(!b) return;
  const a = b.dataset.sact;
  if(a === "dup") duplicatePickedSlides();
  else if(a === "del") deletePickedSlides();
  else if(a === "export") exportPickedSlides();
  else if(a === "clear") setSlideSel([]);
});
/* which part of the window Ctrl/⌘+A means: the slides list or the slide being edited */
document.addEventListener("pointerdown", e => {
  if(!e.target.closest) return;
  if(e.target.closest("#slidesPanel")) ui.area = "slides";
  else if(e.target.closest("#stage") || e.target.closest("#rightPanel")) ui.area = "canvas";
}, true);
document.addEventListener("focusin", e => {
  if(e.target.closest && e.target.closest("#slidesPanel")) ui.area = "slides";
});
