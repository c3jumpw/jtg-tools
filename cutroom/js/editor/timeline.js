// Editor timeline: three tracks (text, video, music). Video clips sit back to
// back and are reordered by dragging; text and music are placed freely.
// Edges trim, everything snaps to the playhead and to other edges.
import { layout, mediaMap, duration, clipLen, MIN_LEN } from './model.js';
import { clamp, formatTime, formatDuration } from '../util.js';
import { icon } from '../icons.js';

const PAD = 16;
const RULER_H = 24;
const SNAP_PX = 8;

export class EditorTimeline {
  constructor(root, h) {
    this.root = root;
    this.h = h; // { getProject, posterOf, onSeek, onSelect, onBeginEdit, onChange, onDropMedia }
    this.zoom = 1;
    this.t = 0;
    this.selectedId = null;      // the item the inspector shows (last clicked)
    this.selected = new Set();   // every selected item
    root.classList.add('et');
    root.innerHTML = `
      <div class="et-heads">
        <div class="et-head et-head-ruler"></div>
        <div class="et-head" data-track="text" title="Text">${icon('text')}</div>
        <div class="et-head" data-track="video" title="Video and photos">${icon('film')}</div>
        <div class="et-head" data-track="audio" title="Music and voice-over">${icon('music')}</div>
      </div>
      <div class="et-scroll">
        <div class="et-content">
          <canvas class="et-ruler"></canvas>
          <div class="et-track" data-track="text"><span class="et-empty">Text appears here</span></div>
          <div class="et-track" data-track="video"><span class="et-empty">Drag videos and photos here</span></div>
          <div class="et-track" data-track="audio"><span class="et-empty">Drag music here</span></div>
          <div class="et-marker"></div>
          <div class="et-band"></div>
          <div class="et-playhead"><i></i></div>
          <div class="et-tip"></div>
        </div>
      </div>`;
    this.scroll = root.querySelector('.et-scroll');
    this.content = root.querySelector('.et-content');
    this.ruler = root.querySelector('.et-ruler');
    this.tracks = Object.fromEntries([...root.querySelectorAll('.et-track')].map(n => [n.dataset.track, n]));
    this.marker = root.querySelector('.et-marker');
    this.playhead = root.querySelector('.et-playhead');
    this.tip = root.querySelector('.et-tip');
    this.band = root.querySelector('.et-band');

    this.scroll.addEventListener('scroll', () => this.drawRuler(), { passive: true });
    this.scroll.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    this.content.addEventListener('pointerdown', e => this.onPointerDown(e));
    this.content.addEventListener('dragover', e => this.onDragOver(e));
    this.content.addEventListener('dragleave', e => { if (!this.content.contains(e.relatedTarget)) this.hideMarker(); });
    this.content.addEventListener('drop', e => this.onDrop(e));
    new ResizeObserver(() => this.render()).observe(this.scroll);
  }

  // ---- geometry ----
  get viewW() { return this.scroll.clientWidth || 1; }
  get span() { return Math.max(10, duration(this.h.getProject()) * 1.15 + 2); }
  get pps() { return ((this.viewW - PAD * 2) / this.span) * this.zoom; }
  t2x(t) { return PAD + t * this.pps; }
  x2t(x) { return Math.max(0, (x - PAD) / this.pps); }
  evT(e) { return this.x2t(e.clientX - this.content.getBoundingClientRect().left); }

  setZoom(z, anchor = this.t) {
    const ax = this.t2x(anchor) - this.scroll.scrollLeft;
    this.zoom = clamp(z, 1, 400);
    this.render();
    this.scroll.scrollLeft = this.t2x(anchor) - ax;
  }
  zoomIn() { this.setZoom(this.zoom * 1.6); }
  zoomOut() { this.setZoom(this.zoom / 1.6); }
  fit() { this.zoom = 1; this.render(); this.scroll.scrollLeft = 0; }

  onWheel(e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.0025), this.evT(e));
    } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && this.zoom > 1) {
      e.preventDefault();
      this.scroll.scrollLeft += e.deltaY;
    }
  }

  setTime(t, follow = false) {
    this.t = t;
    this.playhead.style.transform = `translateX(${this.t2x(t)}px)`;
    if (follow) {
      const x = this.t2x(t), l = this.scroll.scrollLeft, w = this.viewW;
      if (x < l + 20 || x > l + w - 40) this.scroll.scrollLeft = x - w * 0.25;
    }
  }

  // ---- drawing ----
  render() {
    const p = this.h.getProject();
    if (!p) return;
    const mm = mediaMap(p);
    const width = Math.max(this.viewW, this.span * this.pps + PAD * 2);
    this.content.style.width = `${width}px`;

    const vt = this.tracks.video;
    vt.querySelectorAll('.et-item').forEach(n => n.remove());
    for (const e of layout(p, mm)) vt.append(this.itemEl('clip', e.clip, e.start, e.end - e.start, e.media));
    vt.classList.toggle('empty', !p.video.length);

    const tt = this.tracks.text;
    tt.querySelectorAll('.et-item').forEach(n => n.remove());
    for (const x of p.text) tt.append(this.itemEl('text', x, x.start, x.dur));
    tt.classList.toggle('empty', !p.text.length);

    const at = this.tracks.audio;
    at.querySelectorAll('.et-item').forEach(n => n.remove());
    for (const a of p.audio) at.append(this.itemEl('audio', a, a.start, a.out - a.in, mm.get(a.mediaId)));
    at.classList.toggle('empty', !p.audio.length);

    this.setTime(this.t);
    this.drawRuler();
  }

  itemEl(kind, item, start, len, media) {
    const n = document.createElement('div');
    const sel = this.selected.has(item.id) || item.id === this.selectedId;
    n.className = `et-item et-${kind}${sel ? ' selected' : ''}${sel && this.selected.size > 1 && item.id === this.selectedId ? ' primary' : ''}`;
    n.dataset.id = item.id;
    n.dataset.kind = kind;
    n.style.left = `${this.t2x(start)}px`;
    n.style.width = `${Math.max(4, len * this.pps)}px`;
    let label = '';
    if (kind === 'clip') {
      const poster = media && this.h.posterOf(media);
      if (poster) n.style.backgroundImage = `url("${poster}")`;
      if (!media || this.h.isMissing?.(media)) n.classList.add('missing');
      label = `${media?.name || 'Missing file'}`;
      if (item.muted) n.classList.add('muted');
    } else if (kind === 'text') {
      label = item.text.replace(/\s+/g, ' ');
    } else {
      label = media?.name || 'Missing file';
      if (!media || this.h.isMissing?.(media)) n.classList.add('missing');
    }
    n.innerHTML = `<div class="et-h et-h-l" data-edge="start"></div><span class="et-label"></span><span class="et-len"></span><div class="et-h et-h-r" data-edge="end"></div>`;
    n.querySelector('.et-label').textContent = label;
    n.querySelector('.et-len').textContent = len * this.pps > 90 ? formatDuration(len) : '';
    return n;
  }

  drawRuler() {
    const c = this.ruler, dpr = window.devicePixelRatio || 1, W = this.viewW;
    c.width = Math.round(W * dpr); c.height = Math.round(RULER_H * dpr);
    c.style.width = `${W}px`; c.style.height = `${RULER_H}px`;
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, RULER_H);
    const left = this.scroll.scrollLeft, pps = this.pps;
    const steps = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const major = steps.find(s => s * pps >= 70) || 600;
    const minor = major / ([1, 2, 5, 10].reduce((b, k) => ((major / k) * pps >= 9 ? k : b), 1));
    const tA = Math.max(0, this.x2t(left) - major), tB = this.x2t(left + W) + major;
    ctx.strokeStyle = '#3a4252'; ctx.beginPath();
    for (let t = Math.floor(tA / minor) * minor; t <= tB; t += minor) {
      const x = Math.round(this.t2x(t) - left) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      ctx.moveTo(x, isMajor ? 8 : 16); ctx.lineTo(x, RULER_H);
    }
    ctx.stroke();
    ctx.fillStyle = '#8d95a8'; ctx.font = '10.5px ui-sans-serif, system-ui, sans-serif'; ctx.textBaseline = 'top';
    const dec = major < 1 ? 1 : 0;
    for (let t = Math.floor(tA / major) * major; t <= tB; t += major) ctx.fillText(formatTime(t, { decimals: dec }), this.t2x(t) - left + 4, 5);
  }

  // ---- interaction ----
  snapPoints(except) {
    const p = this.h.getProject();
    const skip = id => (except instanceof Set ? except.has(id) : id === except);
    const pts = [0, this.t];
    for (const e of layout(p)) { if (!skip(e.clip.id)) pts.push(e.start, e.end); }
    for (const x of p.text) if (!skip(x.id)) pts.push(x.start, x.start + x.dur);
    for (const a of p.audio) if (!skip(a.id)) pts.push(a.start, a.start + a.out - a.in);
    return pts;
  }

  snap(t, exceptId) {
    const tol = SNAP_PX / this.pps;
    let best = t, d = tol;
    for (const s of this.snapPoints(exceptId)) { const dd = Math.abs(s - t); if (dd < d) { best = s; d = dd; } }
    return best;
  }

  showTip(text, x) {
    this.tip.textContent = text;
    this.tip.style.transform = `translateX(${x}px)`;
    this.tip.classList.add('show');
  }

  hideMarker() { this.marker.classList.remove('show'); }

  showMarker(track, x) {
    const tr = this.tracks[track];
    this.marker.style.top = `${tr.offsetTop}px`;
    this.marker.style.height = `${tr.offsetHeight}px`;
    this.marker.style.transform = `translateX(${x}px)`;
    this.marker.classList.add('show');
  }

  /** Where a clip dropped at x would land on the main track. */
  insertIndexAt(x, except = new Set()) {
    const ex = except instanceof Set ? except : new Set([except]);
    const p = this.h.getProject();
    const t = this.x2t(x);
    let i = 0;
    for (const e of layout(p)) {
      if (ex.has(e.clip.id)) continue;
      if (t > (e.start + e.end) / 2) i++;
    }
    return i;
  }

  /** Where the gap would be if the clips in `except` were lifted out and dropped at `index`. */
  markerXForIndex(index, except = new Set()) {
    const ex = except instanceof Set ? except : new Set([except]);
    const lay = layout(this.h.getProject());
    let t = 0, n = 0;
    for (const e of lay) {
      if (ex.has(e.clip.id)) continue;
      if (n === index) break;
      t += e.end - e.start;
      n++;
    }
    return this.t2x(t);
  }

  onPointerDown(e) {
    if (e.button !== 0) return;
    const itemEl = e.target.closest('.et-item');
    const p = this.h.getProject();
    const add = e.ctrlKey || e.metaKey;
    const range = e.shiftKey;
    const t0 = this.evT(e);
    const y = e.clientY - this.content.getBoundingClientRect().top;
    let drag;
    if (itemEl) {
      const id = itemEl.dataset.id, kind = itemEl.dataset.kind;
      if (add || range) {
        // Ctrl/⌘-click adds or removes one item; Shift-click adds a run of items on that row.
        this.h.onSelect(id, { toggle: add, range });
        return;
      }
      const item = kind === 'clip' ? p.video.find(x => x.id === id) : kind === 'text' ? p.text.find(x => x.id === id) : p.audio.find(x => x.id === id);
      if (!item) return;
      const inGroup = this.selected.has(id) && this.selected.size > 1;
      if (!inGroup) this.h.onSelect(id);
      else this.h.onSelect(id, { keep: true });
      const mode = e.target.dataset.edge || 'move';
      const group = mode === 'move' && inGroup ? [...this.selected] : [id];
      drag = {
        mode, kind, id, item, t0, x0: e.clientX, moved: false, inGroup,
        group: new Set(group),
        orig: new Map(group.map(gid => { const f = findAny(p, gid); return [gid, f && structuredClone(f)]; })),
      };
      drag.orig1 = drag.orig.get(id);
    } else if (y < RULER_H) {
      drag = { mode: 'scrub' };
      this.h.onSeek(t0);
    } else {
      // Empty space: a click moves the playhead; a drag draws a box that selects.
      drag = { mode: 'band', x0: e.clientX, y0: e.clientY, cx0: e.clientX - this.content.getBoundingClientRect().left, cy0: y, add: add || range, before: new Set(this.selected), moved: false, t0 };
    }
    this.content.setPointerCapture(e.pointerId);
    const move = ev => this.onDrag(ev, drag);
    const up = ev => {
      this.content.removeEventListener('pointermove', move);
      this.content.removeEventListener('pointerup', up);
      this.content.removeEventListener('pointercancel', up);
      this.tip.classList.remove('show');
      this.band.classList.remove('show');
      this.hideMarker();
      if (drag.mode === 'scrub') return;
      if (drag.mode === 'band') {
        if (!drag.moved) { if (!drag.add) this.h.onSelect(null); this.h.onSeek(drag.t0); }
        return;
      }
      if (!drag.moved) {
        if (drag.inGroup) this.h.onSelect(drag.id);   // a plain click inside a group picks just that item
        this.h.onSeekOnClick?.(this.evT(ev), drag.id);
        return;
      }
      if (drag.mode === 'move' && drag.index != null) {
        // Lift the dragged clips (in their current order) and drop them as a block.
        const moving = p.video.filter(c => drag.group.has(c.id));
        if (moving.length) {
          const rest = p.video.filter(c => !drag.group.has(c.id));
          rest.splice(clamp(drag.index, 0, rest.length), 0, ...moving);
          p.video.splice(0, p.video.length, ...rest);
        }
      }
      this.h.onChange('commit');
    };
    this.content.addEventListener('pointermove', move);
    this.content.addEventListener('pointerup', up);
    this.content.addEventListener('pointercancel', up);
  }

  /** Selects the items a drag box touches. */
  bandSelect(d, e) {
    const r = this.content.getBoundingClientRect();
    const x1 = Math.min(d.cx0, e.clientX - r.left), x2 = Math.max(d.cx0, e.clientX - r.left);
    const y1 = Math.min(d.cy0, e.clientY - r.top), y2 = Math.max(d.cy0, e.clientY - r.top);
    Object.assign(this.band.style, { left: `${x1}px`, top: `${y1}px`, width: `${x2 - x1}px`, height: `${y2 - y1}px` });
    this.band.classList.add('show');
    const ids = new Set(d.add ? d.before : []);
    for (const n of this.content.querySelectorAll('.et-item')) {
      const top = n.offsetTop + n.parentElement.offsetTop, left = n.offsetLeft;
      if (left < x2 && left + n.offsetWidth > x1 && top < y2 && top + n.offsetHeight > y1) ids.add(n.dataset.id);
    }
    this.h.onSelectMany([...ids]);
  }

  onDrag(e, d) {
    const t = this.evT(e);
    this.autoScroll(e);
    if (d.mode === 'scrub') { this.h.onSeek(t); return; }
    if (d.mode === 'band') {
      if (!d.moved && Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) < 5) return;
      d.moved = true;
      this.bandSelect(d, e);
      return;
    }
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x0) < 3) return;
      d.moved = true;
      this.h.onBeginEdit();
    }
    if (d.mode === 'move' && d.group.size > 1) { this.dragGroup(e, d, t); return; }
    const p = this.h.getProject();
    const mm = mediaMap(p);
    const dt = t - d.t0;
    const o = d.orig1, it = d.item;
    const x = e.clientX - this.content.getBoundingClientRect().left;
    if (d.kind === 'clip') {
      const media = mm.get(it.mediaId);
      const photo = media?.kind === 'image';
      if (d.mode === 'move') {
        d.index = this.insertIndexAt(x, it.id);
        this.showMarker('video', this.markerXForIndex(d.index, it.id));
        return;
      }
      if (d.mode === 'start') {
        if (photo) it.dur = clamp(o.dur - dt, MIN_LEN, 3600);
        else it.in = clamp(o.in + dt, 0, o.out - MIN_LEN);
      } else if (photo) {
        it.dur = clamp(o.dur + dt, MIN_LEN, 3600);
      } else {
        it.out = clamp(o.out + dt, o.in + MIN_LEN, media?.duration ?? o.out);
      }
      this.showTip(formatDuration(clipLen(it, media)), x);
    } else if (d.kind === 'text') {
      if (d.mode === 'move') it.start = Math.max(0, this.snap(o.start + dt, it.id));
      else if (d.mode === 'start') {
        const end = o.start + o.dur;
        it.start = clamp(this.snap(o.start + dt, it.id), 0, end - MIN_LEN);
        it.dur = end - it.start;
      } else it.dur = Math.max(MIN_LEN, this.snap(o.start + o.dur + dt, it.id) - o.start);
      this.showTip(`${formatTime(it.start)} · ${formatDuration(it.dur)}`, x);
    } else {
      const media = mm.get(it.mediaId);
      if (d.mode === 'move') {
        it.start = Math.max(0, this.snap(o.start + dt, it.id));
      } else if (d.mode === 'start') {
        const delta = clamp(dt, -o.in, o.out - o.in - MIN_LEN);
        const snapped = this.snap(o.start + delta, it.id) - o.start;
        const dd = clamp(snapped, -o.in, o.out - o.in - MIN_LEN);
        it.in = o.in + dd;
        it.start = Math.max(0, o.start + dd);
      } else {
        const end = this.snap(o.start + (o.out - o.in) + dt, it.id);
        it.out = clamp(o.in + (end - o.start), o.in + MIN_LEN, media?.duration ?? o.out);
      }
      this.showTip(`${formatTime(it.start)} · ${formatDuration(it.out - it.in)}`, x);
    }
    this.h.onChange('preview');
  }

  /** Moves several selected items together: text and music shift in time, clips move as a block. */
  dragGroup(e, d, t) {
    const p = this.h.getProject();
    const x = e.clientX - this.content.getBoundingClientRect().left;
    let dt = t - d.t0;
    const free = [...d.group].map(id => [id, d.orig.get(id)]).filter(([, o]) => o && o.start != null && (o.dur != null || o.out != null) && !p.video.some(c => c.id === o.id));
    if (free.length) {
      // Snap using the dragged item if it moves freely, else the earliest one.
      const lead = d.orig.get(d.id)?.start != null && free.some(([id]) => id === d.id) ? d.orig.get(d.id) : free.map(([, o]) => o).sort((a, b) => a.start - b.start)[0];
      dt = this.snap(lead.start + dt, d.group) - lead.start;
      const minStart = Math.min(...free.map(([, o]) => o.start));
      dt = Math.max(dt, -minStart);
      for (const [id, o] of free) {
        const live = findAny(p, id);
        if (live) live.start = o.start + dt;
      }
    }
    const hasClips = p.video.some(c => d.group.has(c.id));
    if (hasClips) {
      d.index = this.insertIndexAt(x, d.group);
      this.showMarker('video', this.markerXForIndex(d.index, d.group));
    }
    this.showTip(`${d.group.size} items${free.length ? ` · ${dt >= 0 ? '+' : '−'}${formatDuration(Math.abs(dt))}` : ''}`, x);
    this.h.onChange('preview');
  }

  autoScroll(e) {
    const r = this.scroll.getBoundingClientRect();
    if (e.clientX < r.left + 30) this.scroll.scrollLeft -= 14;
    else if (e.clientX > r.right - 30) this.scroll.scrollLeft += 14;
  }

  // ---- dropping media from the library ----
  trackAt(e) {
    const tr = e.target.closest?.('.et-track');
    if (tr) return tr.dataset.track;
    const y = e.clientY - this.content.getBoundingClientRect().top;
    for (const [k, n] of Object.entries(this.tracks)) if (y >= n.offsetTop && y < n.offsetTop + n.offsetHeight) return k;
    return 'video';
  }

  onDragOver(e) {
    if (![...(e.dataTransfer?.types || [])].includes('application/x-cutroom-media')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    const track = this.trackAt(e);
    const x = e.clientX - this.content.getBoundingClientRect().left;
    if (track === 'video') this.showMarker('video', this.markerXForIndex(this.insertIndexAt(x)));
    else this.showMarker(track === 'text' ? 'audio' : track, this.t2x(this.snap(this.x2t(x))));
  }

  onDrop(e) {
    const raw = e.dataTransfer?.getData('application/x-cutroom-media');
    this.hideMarker();
    if (!raw) return;
    e.preventDefault();
    e.stopPropagation();
    const ids = raw.split(',').filter(Boolean);
    const track = this.trackAt(e);
    const x = e.clientX - this.content.getBoundingClientRect().left;
    this.h.onDropMedia(ids, track === 'text' ? 'audio' : track, { index: this.insertIndexAt(x), time: this.snap(this.x2t(x)) });
  }
}

function findAny(p, id) {
  return p.video.find(x => x.id === id) || p.text.find(x => x.id === id) || p.audio.find(x => x.id === id) || null;
}
