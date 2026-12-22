/* ============================================================ layouts, templates & placeholders
   A layout is a ready-made arrangement of placeholders: picture frames and text boxes waiting for content.
   Pasting, dropping or inserting a picture fills the selected (or first empty) picture placeholder at its
   size and position; pasted text fills a text placeholder. Empty placeholders show a prompt while you
   work and are left out of every export. "Apply to this slide" moves what's already on the slide into the
   layout's places (arrows and highlights drawn on a picture travel with it). Any slide can be saved as a
   template (kept in this browser) and reused, placeholders, logos, footers and all. */

const PH_ROLES = ["title", "subtitle", "body", "caption", "footer", "text", "picture"];
const PH_HINT = {title:"Click to add a title", subtitle:"Click to add a subtitle", body:"Click to add text", caption:"Caption",
  footer:"Footer text", text:"Click to add text", picture:"Paste or drop a picture"};
const isPh = el => !!(el && el.ph);
const emptyPh = el => isPh(el) && (el.type === "image" ? !el.asset : !(el.text || "").trim());

function phText(role, x, y, w, size, opts){
  const t = newText(x, y, w);
  Object.assign(t, {text:"", ph:role, size:Math.round(size)}, opts || {});
  return t;
}
function phPicture(x, y, w, h, fit){
  return Object.assign(newImage("", x, y, w, h), {ph:"picture", fit:fit || "contain"});
}
/* Built-in layouts, drawn for the deck's current page size. */
const LAYOUTS = [
  {id:"title", name:"Title", make(W, H, k, m){
    const ts = 64 * k, ss = 30 * k;
    return [phText("title", m, H * 0.34, W - 2 * m, ts, {bold:true, align:"center"}),
            phText("subtitle", m, H * 0.34 + ts * 1.5 + 24 * k, W - 2 * m, ss, {align:"center", color:"#5B5650"})];
  }},
  {id:"title-text", name:"Title and text", make(W, H, k, m){
    const ts = 52 * k;
    return [phText("title", m, m, W - 2 * m, ts, {bold:true}),
            phText("body", m, m + ts * 1.5 + 30 * k, W - 2 * m, 30 * k)];
  }},
  {id:"pic-left", name:"Picture left, text right", make(W, H, k, m){
    const g = W * 0.04, half = (W - 2 * m - g) / 2;
    return [phPicture(m, m, half, H - 2 * m),
            phText("title", m + half + g, H * 0.26, half, 44 * k, {bold:true}),
            phText("body", m + half + g, H * 0.26 + 44 * k * 1.5 + 24 * k, half, 26 * k)];
  }},
  {id:"pic-right", name:"Text left, picture right", make(W, H, k, m){
    const g = W * 0.04, half = (W - 2 * m - g) / 2;
    return [phText("title", m, H * 0.26, half, 44 * k, {bold:true}),
            phText("body", m, H * 0.26 + 44 * k * 1.5 + 24 * k, half, 26 * k),
            phPicture(m + half + g, m, half, H - 2 * m)];
  }},
  {id:"full-pic", name:"Full picture", make(W, H){
    return [phPicture(0, 0, W, H, "cover")];
  }},
  {id:"pic-footer", name:"Picture with footer", make(W, H, k, m){
    const band = Math.round(H * 0.15), fs = 24 * k;
    const bar = newShape("rect", 0, H - band, W, band);
    Object.assign(bar, {strokeW:0, fill:"#1C1B1A", fillOpacity:1, radius:0, locked:true});
    return [phPicture(0, 0, W, H - band, "contain"), bar,
            phText("footer", m, H - band + (band - fs * LINE_H) / 2 - 10 * k, W - 2 * m, fs, {color:"#FFFFFF"})];
  }},
  {id:"title-pic", name:"Title and picture", make(W, H, k, m){
    const ts = 44 * k, top = m + ts * 1.5 + 24 * k;
    return [phText("title", m, m, W - 2 * m, ts, {bold:true}), phPicture(m, top, W - 2 * m, H - top - m)];
  }},
  {id:"two-pics", name:"Two pictures", make(W, H, k, m){
    const g = W * 0.04, half = (W - 2 * m - g) / 2, cs = 24 * k, ph = H - 2 * m - cs * 2.2;
    return [phPicture(m, m, half, ph), phPicture(m + half + g, m, half, ph),
            phText("caption", m, m + ph + 10 * k, half, cs, {align:"center"}),
            phText("caption", m + half + g, m + ph + 10 * k, half, cs, {align:"center"})];
  }},
];
function layoutElements(id){
  const L = LAYOUTS.find(l => l.id === id); if(!L) return [];
  const W = PW(), H = PH(), k = K(), m = Math.round(Math.min(W, H) * 0.07);
  return L.make(W, H, k, m).map(e => { e.id = uid("e"); return e; });
}

/* ---- your templates (kept in this browser, with their pictures) */
let templates = null;
async function loadTemplates(){
  if(templates) return templates;
  try{ const t = await KV.get("templates"); templates = Array.isArray(t) ? t : []; }catch(_){ templates = []; }
  return templates;
}
async function storeTemplates(){
  try{ await KV.setMany([["templates", templates]]); return true; }
  catch(_){ toast("Your browser didn't let HaloDeck store the template.", {warn:true}); return false; }
}
async function saveSlideAsTemplate(name){
  await loadTemplates();
  const s = curSlide();
  if(ui.editing) endEdit();
  const els = JSON.parse(JSON.stringify(s.elements.filter(e => !e.hidden)));
  const a = {};
  els.forEach(e => { if(e.type === "image" && e.asset && assets.has(e.asset)) a[e.asset] = assets.get(e.asset); });
  if(s.bgAsset && assets.has(s.bgAsset)) a[s.bgAsset] = assets.get(s.bgAsset);
  const t = {id:uid("t"), name:String(name || "My template").slice(0, 60), page:{w:PW(), h:PH()}, bg:s.bg, bgAsset:s.bgAsset || null,
    elements:els, assets:a, savedAt:Date.now()};
  templates.unshift(t);
  if(await storeTemplates()) toast("Saved “" + t.name + "” — it's under Your templates.");
  return t;
}
/* A template's elements, ready to place: new ids, pictures added to this deck, scaled to this page. */
function templateElements(t){
  const sx = PW() / t.page.w, sy = PH() / t.page.h, s = Math.min(sx, sy);
  const map = {};
  Object.keys(t.assets || {}).forEach(id => { map[id] = addAsset(t.assets[id]); });
  return t.elements.map(raw => {
    const e = normEl(raw); if(!e) return null;
    e.id = uid("e");
    if(e.type === "image") e.asset = e.asset ? (map[e.asset] || (assets.has(e.asset) ? e.asset : "")) : "";
    if(e.type === "image" && !e.asset && !e.ph) return null;
    if(e.type === "arrow"){ e.x1 *= sx; e.x2 *= sx; e.y1 *= sy; e.y2 *= sy; e.strokeW *= s; }
    else {
      e.x *= sx; e.y *= sy; e.w *= sx; e.h *= sy;
      if(e.type === "text"){ e.size *= s; e.pad *= s; }
      if(e.type === "shape"){ e.strokeW *= s; e.radius *= s; }
      if(e.type === "image"){ e.radius *= s; e.borderW *= s; }
    }
    return e;
  }).filter(Boolean);
}

/* ---- filling placeholders */
function picturePlaceholders(onlyEmpty){
  return curSlide().elements.filter(e => e.type === "image" && e.ph && !e.hidden && (!onlyEmpty || !e.asset))
    .sort((a, b) => (a.y - b.y) || (a.x - b.x));
}
function textPlaceholders(onlyEmpty){
  return curSlide().elements.filter(e => e.type === "text" && e.ph && !e.hidden && (!onlyEmpty || !(e.text || "").trim()))
    .sort((a, b) => (a.y - b.y) || (a.x - b.x));
}
/* Which picture frames a batch of incoming pictures goes into: the one asked for, the placeholder under the
   drop point, the selected placeholder, or (with nothing selected) the slide's empty placeholders in order. */
function pictureTargets(opts){
  opts = opts || {};
  if(opts.replace){ const el = findEl(opts.replace); return el && el.type === "image" ? [el] : []; }
  if(opts.at){
    const hit = curSlide().elements.slice().reverse().find(e => e.type === "image" && e.ph && !e.hidden && hitsEl(e, opts.at));
    if(hit) return [hit].concat(picturePlaceholders(true).filter(e => e !== hit));
    return [];
  }
  const sel = selEl();
  if(sel && sel.type === "image" && sel.ph) return [sel].concat(picturePlaceholders(true).filter(e => e !== sel));
  if(!sel && !(ui.group && ui.group.length)) return picturePlaceholders(true);
  return [];
}
function fillPicture(el, a){
  if(el.ph){
    el.asset = a.id;                           // a placeholder keeps its frame; the picture fits inside it
    if(!el.fit) el.fit = "contain";
  } else {
    const cx = el.x + el.w / 2, cy = el.y + el.h / 2, area = el.w * el.h, ar = a.w / a.h;
    el.asset = a.id; el.w = Math.sqrt(area * ar); el.h = el.w / ar; el.x = cx - el.w / 2; el.y = cy - el.h / 2;
  }
}
function textTarget(opts){
  opts = opts || {};
  if(opts.replace){ const el = findEl(opts.replace); return el && el.type === "text" ? el : null; }
  if(opts.at){
    return curSlide().elements.slice().reverse().find(e => e.type === "text" && e.ph && !e.hidden && hitsEl(e, opts.at)) || null;
  }
  const sel = selEl();
  if(sel && sel.type === "text" && sel.ph) return sel;
  if(!sel && !(ui.group && ui.group.length)) return textPlaceholders(true)[0] || null;
  return null;
}

/* ---- applying a layout or template to the slide you're on */
function displayedRect(el){
  // where the picture actually appears inside its frame
  if(el.type !== "image" || !el.fit || el.fit === "stretch") return {x:el.x, y:el.y, w:el.w, h:el.h};
  const nat = assetSizes.get(el.asset);
  if(!nat) return {x:el.x, y:el.y, w:el.w, h:el.h};
  const s = el.fit === "cover" ? Math.max(el.w / nat.w, el.h / nat.h) : Math.min(el.w / nat.w, el.h / nat.h);
  const w = nat.w * s, h = nat.h * s;
  return {x:el.x + (el.w - w) / 2, y:el.y + (el.h - h) / 2, w, h};
}
const assetSizes = new Map();
async function rememberAssetSize(id){
  if(!id || assetSizes.has(id)) return;
  try{ const im = await loadImg(assetUrl(id)); assetSizes.set(id, {w:im.naturalWidth || 1, h:im.naturalHeight || 1}); }catch(_){}
}
async function applyPlacesToSlide(places, opts){
  opts = opts || {};
  if(ui.editing) endEdit();
  const s = curSlide();
  const existing = s.elements.filter(e => !e.hidden);
  await Promise.all(existing.filter(e => e.type === "image" && e.asset).map(e => rememberAssetSize(e.asset)));
  const pics = existing.filter(e => e.type === "image" && e.asset).sort((a, b) => b.w * b.h - a.w * a.h);
  // annotations: anything drawn over a picture (above it, centred inside it) moves with that picture
  const ridesOn = new Map();
  pics.forEach(p => {
    const r = displayedRect(p), zi = s.elements.indexOf(p);
    s.elements.forEach((e, i) => {
      if(i <= zi || e === p || e.hidden || ridesOn.has(e.id) || (e.type === "image" && e.asset)) return;
      const b = elBounds(e), cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      if(cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) ridesOn.set(e.id, p);
    });
  });
  const texts = existing.filter(e => e.type === "text" && !ridesOn.has(e.id)).sort((a, b) => (a.y - b.y) || (a.x - b.x));
  let movedPics = 0, movedTexts = 0;
  const added = [];
  places.forEach(ph => {
    if(ph.type === "image" && ph.ph){
      const p = pics.shift();
      if(!p){ added.push(ph); return; }
      const before = displayedRect(p);
      p.x = ph.x; p.y = ph.y; p.w = ph.w; p.h = ph.h; p.rot = 0; p.ph = "picture"; p.fit = ph.fit || "contain";
      const after = displayedRect(p), sc = before.w ? after.w / before.w : 1;
      s.elements.forEach(e => {
        if(ridesOn.get(e.id) !== p) return;
        scaleEl(e, sc, 0, 0);
        if(e.type === "arrow"){ e.x1 += after.x - before.x * sc; e.x2 += after.x - before.x * sc; e.y1 += after.y - before.y * sc; e.y2 += after.y - before.y * sc; }
        else { e.x += after.x - before.x * sc; e.y += after.y - before.y * sc; }
      });
      movedPics++;
    } else if(ph.type === "text" && ph.ph){
      const t = texts.shift();
      if(!t){ added.push(ph); return; }
      Object.assign(t, {x:ph.x, y:ph.y, w:ph.w, size:ph.size, align:ph.align, rot:0, ph:ph.ph});
      if(ph.bold !== t.bold){ t.bold = ph.bold; clearRunFlag(t, "b"); }
      if(ph.color && ph.color.toUpperCase() === "#FFFFFF") t.color = ph.color;
      movedTexts++;
    } else added.push(ph);                     // fixed parts of a template: logo, footer band, …
  });
  // a template's fixed pictures and shapes go behind what's there; its fixed text and the placeholders on top
  const back = added.filter(e => !e.ph && e.type !== "text"), front = added.filter(e => !e.ph && e.type === "text"), phs = added.filter(e => e.ph);
  s.elements = back.concat(s.elements, front, phs);
  if(opts.bg){ s.bg = opts.bg; if(opts.bgAsset !== undefined) s.bgAsset = opts.bgAsset; }
  ui.sel = null; ui.group = [];
  renderCanvas(); renderLayers(); renderProps(); renderSlideFields(); markDirty(); commit();
  const bits = [];
  if(movedPics) bits.push(movedPics + " picture" + (movedPics > 1 ? "s" : ""));
  if(movedTexts) bits.push(movedTexts + " text box" + (movedTexts > 1 ? "es" : ""));
  toast((bits.length ? "Layout applied — moved " + bits.join(" and ") + " into place." : "Layout applied — paste or drop a picture to fill it."), {action:{label:"Undo", fn:undo}});
}
function addSlideWithPlaces(places, opts){
  opts = opts || {};
  if(ui.editing) endEdit();
  const s = newSlide();
  s.bg = opts.bg || (curSlide() ? curSlide().bg : "#ffffff");
  if(opts.bgAsset) s.bgAsset = opts.bgAsset;
  s.elements = places.filter(e => !e.ph).concat(places.filter(e => e.ph));
  doc.slides.splice(ui.cur + 1, 0, s);
  ui.cur++; ui.sel = null; ui.group = [];
  renderAll(); commit();
  const empty = places.filter(e => e.type === "image" && e.ph).length;
  toast(empty ? "New slide — paste or drop a picture and it lands in the frame." : "New slide added");
}

/* ---- the Layouts & templates dialog */
const layModal = $("#layoutModal");
const lay = {pick:null, kind:"layout"};
function previewInto(box, els, opts){
  opts = opts || {};
  box.innerHTML = "";
  box.style.aspectRatio = PW() + " / " + PH();
  box.style.backgroundColor = opts.bg || "#ffffff";
  const ctx = {page:doc.page, mode:"thumb", url:opts.url || assetUrl};
  if(opts.bgAsset){ const bg = document.createElement("img"); bg.className = "slide-bg"; bg.alt = ""; bg.src = ctx.url(opts.bgAsset); box.appendChild(bg); }
  els.forEach(el => { if(!el.hidden) box.appendChild(buildEl(el, ctx)); });
}
async function openLayouts(){
  if(ui.editing) endEdit();
  closeMenu(); closePanels(); flushThumbs();
  await loadTemplates();
  lay.pick = lay.pick || {kind:"layout", id:"pic-left"};
  renderLayouts();
  $("#laySave").hidden = true;
  layModal.hidden = false;
  setTimeout(() => { const b = layModal.querySelector(".lay-card.on") || layModal.querySelector(".lay-card"); if(b) b.focus(); }, 30);
}
function closeLayouts(){ layModal.hidden = true; }
function cardHtml(kind, id, name, extra){
  return '<div class="lay-item"><button type="button" class="lay-card" data-kind="' + kind + '" data-id="' + esc(id) + '" aria-pressed="false">'
    + '<div class="thumb-page"></div><span class="lay-name">' + esc(name) + "</span></button>" + (extra || "") + "</div>";
}
function renderLayouts(){
  const g = $("#layGrid"), mine = $("#layMine");
  g.innerHTML = LAYOUTS.map(L => cardHtml("layout", L.id, L.name)).join("");
  $$(".lay-card", g).forEach(b => previewInto(b.querySelector(".thumb-page"), layoutElements(b.dataset.id), {bg:"#ffffff"}));
  const ts = templates || [];
  mine.innerHTML = ts.length ? ts.map(t => cardHtml("template", t.id, t.name,
    '<button type="button" class="lay-del" data-del="' + esc(t.id) + '" title="Delete this template" aria-label="Delete template ' + esc(t.name) + '">' + icon("trash") + "</button>")).join("")
    : '<p class="lay-empty">Save any slide as a template to reuse it: logos, footers, colours and placeholders come along.</p>';
  $$(".lay-card", mine).forEach(b => {
    const t = ts.find(x => x.id === b.dataset.id); if(!t) return;
    const urlFn = id => (t.assets && t.assets[id]) || PLACEHOLDER;
    const sx = PW() / t.page.w, sy = PH() / t.page.h, s = Math.min(sx, sy);
    const els = t.elements.map(raw => {
      const e = normEl(raw); if(!e) return null;
      if(e.type === "arrow"){ e.x1 *= sx; e.x2 *= sx; e.y1 *= sy; e.y2 *= sy; e.strokeW *= s; }
      else { e.x *= sx; e.y *= sy; e.w *= sx; e.h *= sy; if(e.type === "text"){ e.size *= s; e.pad *= s; } if(e.type === "shape") e.strokeW *= s; }
      return e;
    }).filter(Boolean);
    previewInto(b.querySelector(".thumb-page"), els, {bg:t.bg, bgAsset:t.bgAsset, url:urlFn});
  });
  syncLayouts();
}
function syncLayouts(){
  $$(".lay-card", layModal).forEach(b => {
    const on = !!lay.pick && b.dataset.kind === lay.pick.kind && b.dataset.id === lay.pick.id;
    b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const name = lay.pick && (lay.pick.kind === "layout" ? (LAYOUTS.find(l => l.id === lay.pick.id) || {}).name : ((templates || []).find(t => t.id === lay.pick.id) || {}).name);
  $("#layChosen").textContent = name ? "“" + name + "”" : "Pick a layout";
  $("#layApply").disabled = $("#layAdd").disabled = !name;
}
function pickedPlaces(){
  if(!lay.pick) return null;
  if(lay.pick.kind === "layout") return {places:layoutElements(lay.pick.id), opts:{}};
  const t = (templates || []).find(x => x.id === lay.pick.id); if(!t) return null;
  const els = templateElements(t);
  const bgAsset = t.bgAsset && t.assets && t.assets[t.bgAsset] ? addAsset(t.assets[t.bgAsset]) : null;
  return {places:els, opts:{bg:t.bg, bgAsset}};
}
layModal.addEventListener("click", async e => {
  const del = e.target.closest("[data-del]");
  if(del){
    const t = (templates || []).find(x => x.id === del.dataset.del); if(!t) return;
    templates = templates.filter(x => x !== t);
    if(lay.pick && lay.pick.id === t.id) lay.pick = {kind:"layout", id:"pic-left"};
    await storeTemplates(); renderLayouts();
    toast("Deleted the template “" + t.name + "”", {action:{label:"Undo", fn:async () => { templates.unshift(t); await storeTemplates(); if(!layModal.hidden) renderLayouts(); }}});
    return;
  }
  const c = e.target.closest(".lay-card");
  if(c){ lay.pick = {kind:c.dataset.kind, id:c.dataset.id}; syncLayouts(); return; }
});
layModal.addEventListener("dblclick", e => { if(e.target.closest(".lay-card")) $("#layAdd").click(); });
$("#layAdd").addEventListener("click", () => { const p = pickedPlaces(); if(!p) return; closeLayouts(); addSlideWithPlaces(p.places, p.opts); });
$("#layApply").addEventListener("click", async () => { const p = pickedPlaces(); if(!p) return; closeLayouts(); await applyPlacesToSlide(p.places, p.opts); });
$("#layClose").addEventListener("click", closeLayouts);
layModal.addEventListener("pointerdown", e => { if(e.target === layModal) closeLayouts(); });
$("#layStartSave").addEventListener("click", () => {
  $("#laySave").hidden = false;
  const n = $("#layName");
  n.value = (doc.title && doc.title !== "Untitled deck" ? doc.title + " — " : "") + "slide " + (ui.cur + 1);
  setTimeout(() => { n.focus(); n.select(); }, 20);
});
$("#layCancelSave").addEventListener("click", () => { $("#laySave").hidden = true; });
async function confirmSaveTemplate(){
  const name = $("#layName").value.trim() || "My template";
  const t = await saveSlideAsTemplate(name);
  $("#laySave").hidden = true;
  lay.pick = {kind:"template", id:t.id};
  renderLayouts();
}
$("#layConfirmSave").addEventListener("click", confirmSaveTemplate);
$("#layName").addEventListener("keydown", e => {
  if(e.key === "Enter"){ e.preventDefault(); e.stopPropagation(); confirmSaveTemplate(); }
  else if(e.key === "Escape"){ e.preventDefault(); e.stopPropagation(); $("#laySave").hidden = true; }
});
$("#layGrid").addEventListener("keydown", layArrows);
$("#layMine").addEventListener("keydown", layArrows);
function layArrows(e){
  if(!/^Arrow/.test(e.key)) return;
  const cards = $$(".lay-card", layModal), i = cards.indexOf(document.activeElement);
  if(i < 0) return;
  e.preventDefault();
  const j = clamp(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1), 0, cards.length - 1);
  cards[j].focus(); cards[j].click();
}
