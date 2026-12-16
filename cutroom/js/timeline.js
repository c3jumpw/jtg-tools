// Zoomable timeline: ruler, thumbnail strip, waveform, clip ranges, playhead.
// The ruler/strip/waveform are painted on one viewport-sized canvas, so even a
// three-hour file at high zoom stays smooth. Clips and the playhead are DOM.
import { clamp, formatTime } from './util.js';

const RULER_H = 22;
const PAD = 14;
const MIN_CLIP = 0.1;
const SNAP_PX = 8;
const MAX_PPS = 400; // pixels per second at the deepest zoom
const WAVE_H = 46;  // height of the sound wave band under the thumbnails

export class Timeline {
  constructor(root, handlers) {
    this.root = root;
    this.h = handlers; // { onSeek(t, phase), onSelect(id), onClipEdit(id, range, phase) }
    this.duration = 0;
    this.zoom = 1;
    this.clips = [];
    this.selectedId = null;
    this.playhead = 0;
    this.pendingIn = null;
    this.thumbs = [];
    this.thumbImages = [];
    this.peaks = null;
    this.waveScale = 1;
    this.waveVisible = true;
    this.hasVideo = true;
    this.fps = 30;

    root.classList.add('tl');
    root.innerHTML = `
      <div class="tl-scroll" tabindex="-1">
        <div class="tl-content">
          <canvas class="tl-canvas"></canvas>
          <div class="tl-pending"></div>
          <div class="tl-clips"></div>
          <div class="tl-playhead"><div class="tl-playhead-knob"></div></div>
          <div class="tl-hover"><span></span></div>
        </div>
      </div>`;
    this.scroll = root.querySelector('.tl-scroll');
    this.content = root.querySelector('.tl-content');
    this.canvas = root.querySelector('.tl-canvas');
    this.ctx = this.canvas.getContext('2d');
    this.clipsLayer = root.querySelector('.tl-clips');
    this.pendingEl = root.querySelector('.tl-pending');
    this.playheadEl = root.querySelector('.tl-playhead');
    this.hoverEl = root.querySelector('.tl-hover');

    this.scroll.addEventListener('scroll', () => this.paint(), { passive: true });
    this.scroll.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    this.content.addEventListener('pointerdown', e => this.onPointerDown(e));
    this.content.addEventListener('pointermove', e => this.onHover(e));
    this.content.addEventListener('pointerleave', () => this.hoverEl.classList.remove('show'));
    // Pointer capture retargets the double-click to the timeline itself, so
    // remember which clip the last press landed on.
    this.content.addEventListener('dblclick', e => {
      const id = e.target.closest('.tl-clip')?.dataset.id
        || (this._lastPress && performance.now() - this._lastPress.at < 600 ? this._lastPress.id : null);
      if (id) this.h.onClipDblClick?.(id);
    });
    new ResizeObserver(() => this.layout()).observe(this.scroll);
  }

  // ---- geometry ---------------------------------------------------------
  get viewW() { return this.scroll.clientWidth || 1; }
  get height() { return this.scroll.clientHeight || 1; }
  get fitPps() { return this.duration > 0 ? (this.viewW - PAD * 2) / this.duration : 1; }
  get pps() { return this.fitPps * this.zoom; }
  get maxZoom() { return Math.max(1, MAX_PPS / this.fitPps); }
  get showWave() { return !!this.peaks && this.waveVisible; }
  t2x(t) { return PAD + t * this.pps; }
  x2t(x) { return clamp((x - PAD) / this.pps, 0, this.duration); }
  eventTime(e) {
    const rect = this.content.getBoundingClientRect();
    return this.x2t(e.clientX - rect.left);
  }

  // ---- data -------------------------------------------------------------
  setMedia({ duration, hasVideo, fps }) {
    this.duration = duration || 0;
    this.hasVideo = hasVideo;
    this.fps = fps || 30;
    this.zoom = 1;
    this.thumbs = []; this.thumbImages = []; this.peaks = null;
    this.root.classList.remove('has-wave');
    this.root.classList.toggle('audio-only', !hasVideo);
    this.layout();
  }
  setClips(clips, selectedId) { this.clips = clips; this.selectedId = selectedId; this.renderClips(); }
  setPlayhead(t) {
    this.playhead = t;
    this.placePlayhead();
  }
  setPendingIn(t) { this.pendingIn = t; this.renderPending(); }
  setThumb(index, url, count) {
    if (this.thumbs.length !== count) { this.thumbs = new Array(count).fill(null); this.thumbImages = new Array(count).fill(null); }
    this.thumbs[index] = url;
    if (!url) return;
    const img = new Image();
    img.onload = () => { this.thumbImages[index] = img; this.schedulePaint(); };
    img.src = url;
  }
  /** Raw peak levels. Scaled so one very loud moment (an explosion, a clap) doesn't flatten speech. */
  setPeaks(peaks) {
    this.peaks = peaks;
    if (peaks) {
      const sample = [];
      const step = Math.max(1, Math.floor(peaks.length / 20000));
      for (let i = 0; i < peaks.length; i += step) if (peaks[i] > 0) sample.push(peaks[i]);
      sample.sort((a, b) => a - b);
      const ref = sample.length ? sample[Math.floor(sample.length * 0.995)] : 1;
      this.waveScale = ref > 0 ? 1 / ref : 1;
    }
    this.root.classList.toggle('has-wave', !!peaks && this.waveVisible);
    this.schedulePaint();
  }
  setWaveVisible(v) {
    this.waveVisible = v;
    this.root.classList.toggle('has-wave', !!this.peaks && v);
    this.schedulePaint();
  }
  /** Zooms so [start, end] fills most of the view. */
  zoomToRange(start, end) {
    const len = Math.max(0.2, end - start);
    const z = (this.duration / len) / 1.35;
    this.setZoom(z, start, 0);
    this.scroll.scrollLeft = this.t2x(start) - (this.viewW - len * this.pps) / 2;
    this.paint();
  }

  // ---- zoom -------------------------------------------------------------
  setZoom(z, anchorTime = null, anchorX = null) {
    const old = this.zoom;
    this.zoom = clamp(z, 1, this.maxZoom);
    if (old === this.zoom) return;
    if (anchorTime == null) { anchorTime = this.playhead; anchorX = this.t2xAt(anchorTime, old) - this.scroll.scrollLeft; }
    this.layout();
    this.scroll.scrollLeft = this.t2x(anchorTime) - anchorX;
    this.paint();
    this.h.onZoom?.(this.zoomLevel());
  }
  t2xAt(t, zoom) { return PAD + t * this.fitPps * zoom; }
  zoomIn() { this.setZoom(this.zoom * 1.6); }
  zoomOut() { this.setZoom(this.zoom / 1.6); }
  fit() { this.setZoom(1); this.scroll.scrollLeft = 0; }
  /** 0..1 slider position (logarithmic). */
  zoomLevel() { const m = this.maxZoom; return m <= 1 ? 0 : Math.log(this.zoom) / Math.log(m); }
  setZoomLevel(v) {
    const m = this.maxZoom;
    const anchorX = this.t2x(this.playhead) - this.scroll.scrollLeft;
    const inView = anchorX >= 0 && anchorX <= this.viewW;
    this.setZoom(Math.exp(v * Math.log(m)), this.playhead, inView ? anchorX : this.viewW / 2);
  }

  onWheel(e) {
    if (!this.duration) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const rect = this.scroll.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const t = this.x2t(x + this.scroll.scrollLeft);
      this.setZoom(this.zoom * Math.exp(-e.deltaY * 0.0025), t, x);
    } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && this.zoom > 1) {
      e.preventDefault();
      this.scroll.scrollLeft += e.deltaY;
    }
  }

  /** Keeps the playhead visible while playing. */
  follow() {
    const x = this.t2x(this.playhead);
    const left = this.scroll.scrollLeft, w = this.viewW;
    if (x < left + 20 || x > left + w - 40) this.scroll.scrollLeft = x - w * 0.25;
  }

  reveal(t0, t1) {
    const x0 = this.t2x(t0), x1 = this.t2x(t1);
    const left = this.scroll.scrollLeft, w = this.viewW;
    if (x0 < left || x1 > left + w) this.scroll.scrollLeft = x0 - Math.max(40, (w - (x1 - x0)) / 2);
  }

  // ---- rendering --------------------------------------------------------
  layout() {
    const w = Math.max(this.viewW, this.duration * this.pps + PAD * 2);
    this.content.style.width = `${w}px`;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(this.viewW * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.canvas.style.width = `${this.viewW}px`;
    this.canvas.style.height = `${this.height}px`;
    this.renderClips();
    this.renderPending();
    this.placePlayhead();
    this.paint();
  }

  schedulePaint() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.paint(); });
  }

  paint() {
    const ctx = this.ctx, dpr = window.devicePixelRatio || 1;
    const W = this.viewW, H = this.height;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!this.duration) return;
    const left = this.scroll.scrollLeft;
    const css = getComputedStyle(this.root);
    const lane = { top: RULER_H, h: H - RULER_H };
    const x0 = this.t2x(0) - left, x1 = this.t2x(this.duration) - left;

    // lane background
    ctx.fillStyle = css.getPropertyValue('--tl-lane').trim() || '#1b1f27';
    ctx.fillRect(Math.max(0, x0), lane.top, Math.min(W, x1) - Math.max(0, x0), lane.h);

    // thumbnails
    if (this.hasVideo && this.thumbs.length) {
      const n = this.thumbs.length, slot = this.duration / n;
      const tStart = this.x2t(left), tEnd = this.x2t(left + W);
      const iStart = Math.max(0, Math.floor(tStart / slot)), iEnd = Math.min(n - 1, Math.floor(tEnd / slot));
      const stripH = this.showWave ? lane.h - WAVE_H : lane.h;
      for (let i = iStart; i <= iEnd; i++) {
        const img = this.thumbImages[i] || nearestImage(this.thumbImages, i);
        if (!img) continue;
        const sx = this.t2x(i * slot) - left, ex = this.t2x((i + 1) * slot) - left;
        const tw = Math.max(1, stripH * (img.naturalWidth / img.naturalHeight));
        ctx.save();
        ctx.beginPath(); ctx.rect(sx, lane.top, ex - sx, stripH); ctx.clip();
        for (let x = sx; x < ex; x += tw) ctx.drawImage(img, x, lane.top, tw, stripH);
        ctx.restore();
      }
      ctx.fillStyle = 'rgba(10,12,16,0.28)';
      ctx.fillRect(Math.max(0, x0), lane.top, Math.min(W, x1) - Math.max(0, x0), stripH);
    }

    // waveform
    if (this.showWave) {
      const p = this.peaks, n = p.length, k = this.waveScale;
      const wTop = this.hasVideo ? lane.top + lane.h - WAVE_H : lane.top + 6;
      const wH = this.hasVideo ? WAVE_H - 4 : lane.h - 12;
      const mid = wTop + (this.hasVideo ? 2 : 0) + wH / 2;
      if (this.hasVideo) {
        ctx.fillStyle = 'rgba(9,11,15,0.92)';
        ctx.fillRect(Math.max(0, x0), wTop, Math.min(W, x1) - Math.max(0, x0), WAVE_H);
      }
      ctx.fillStyle = css.getPropertyValue('--tl-wave').trim() || '#6ea8ff';
      const start = Math.max(0, Math.floor(x0 < 0 ? 0 : x0)), end = Math.min(W, Math.ceil(x1));
      for (let x = start; x < end; x += 2) {
        const ta = this.x2t(x + left), tb = this.x2t(x + 2 + left);
        const ia = Math.floor((ta / this.duration) * n), ib = Math.max(ia + 1, Math.floor((tb / this.duration) * n));
        let v = 0;
        for (let i = ia; i < ib && i < n; i++) if (p[i] > v) v = p[i];
        v = Math.pow(Math.min(1, v * k), 0.7);
        const hh = Math.max(1, v * wH);
        ctx.fillRect(x, mid - hh / 2, 1.5, hh);
      }
    }

    // ruler
    ctx.fillStyle = css.getPropertyValue('--tl-ruler').trim() || '#12151b';
    ctx.fillRect(0, 0, W, RULER_H);
    const pps = this.pps;
    const steps = [1 / this.fps, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
    let major = steps.find(s => s * pps >= 90) || 3600;
    const minorCount = [1, 2, 5, 10].reduce((best, c) => ((major / c) * pps >= 9 ? c : best), 1);
    const minor = major / minorCount;
    const tA = Math.max(0, this.x2t(left) - major), tB = Math.min(this.duration, this.x2t(left + W) + major);
    ctx.strokeStyle = css.getPropertyValue('--tl-tick').trim() || '#3a4150';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let t = Math.floor(tA / minor) * minor; t <= tB; t += minor) {
      const x = Math.round(this.t2x(t) - left) + 0.5;
      const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6;
      ctx.moveTo(x, isMajor ? 6 : 14); ctx.lineTo(x, RULER_H);
    }
    ctx.stroke();
    ctx.fillStyle = css.getPropertyValue('--tl-label').trim() || '#8b93a7';
    ctx.font = '10.5px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    const decimals = major < 1 ? (major < 0.1 ? 2 : 1) : 0;
    const longForm = this.duration >= 3600;
    for (let t = Math.floor(tA / major) * major; t <= tB; t += major) {
      const x = this.t2x(t) - left;
      ctx.fillText(formatTime(t, { decimals, forceHours: longForm }), x + 4, 4);
    }
  }

  renderClips() {
    const layer = this.clipsLayer;
    const existing = new Map([...layer.children].map(n => [n.dataset.id, n]));
    this.clips.forEach((c, i) => {
      let n = existing.get(c.id);
      if (!n) {
        n = document.createElement('div');
        n.className = 'tl-clip';
        n.dataset.id = c.id;
        n.innerHTML = '<div class="tl-h tl-h-l" data-edge="start"></div><span class="tl-clip-label"></span><div class="tl-h tl-h-r" data-edge="end"></div>';
        layer.append(n);
      }
      existing.delete(c.id);
      const x = this.t2x(c.start), w = Math.max(3, this.t2x(c.end) - x);
      n.style.left = `${x}px`;
      n.style.width = `${w}px`;
      n.style.setProperty('--c', c.color);
      n.classList.toggle('selected', c.id === this.selectedId);
      n.classList.toggle('excluded', c.include === false);
      n.classList.toggle('narrow', w < 46);
      const label = n.querySelector('.tl-clip-label');
      const text = w > 90 ? `${i + 1} · ${c.name}` : String(i + 1);
      if (label.textContent !== text) label.textContent = text;
    });
    for (const n of existing.values()) n.remove();
  }

  renderPending() {
    const el = this.pendingEl;
    if (this.pendingIn == null) { el.style.display = 'none'; return; }
    const a = Math.min(this.pendingIn, this.playhead), b = Math.max(this.pendingIn, this.playhead);
    el.style.display = 'block';
    el.style.left = `${this.t2x(a)}px`;
    el.style.width = `${Math.max(2, this.t2x(b) - this.t2x(a))}px`;
    el.classList.toggle('reversed', this.playhead < this.pendingIn);
    el.dataset.startSide = this.playhead < this.pendingIn ? 'right' : 'left';
  }

  placePlayhead() {
    this.playheadEl.style.transform = `translateX(${this.t2x(this.playhead)}px)`;
    if (this.pendingIn != null) this.renderPending();
  }

  onHover(e) {
    if (!this.duration || this._drag) return;
    const t = this.eventTime(e);
    const rect = this.content.getBoundingClientRect();
    this.hoverEl.style.transform = `translateX(${e.clientX - rect.left}px)`;
    this.hoverEl.firstElementChild.textContent = formatTime(t, { forceHours: this.duration >= 3600 });
    this.hoverEl.classList.add('show');
  }

  // ---- interaction ------------------------------------------------------
  snap(t, ignoreId) {
    const tol = SNAP_PX / this.pps;
    const points = [this.playhead];
    if (this.pendingIn != null) points.push(this.pendingIn);
    for (const c of this.clips) if (c.id !== ignoreId) points.push(c.start, c.end);
    let best = t, bestD = tol;
    for (const p of points) { const d = Math.abs(p - t); if (d < bestD) { best = p; bestD = d; } }
    return best;
  }

  onPointerDown(e) {
    if (!this.duration || e.button !== 0) return;
    const clipEl = e.target.closest('.tl-clip');
    const edge = e.target.dataset.edge;
    const t = this.eventTime(e);
    this.content.setPointerCapture(e.pointerId);
    this.hoverEl.classList.remove('show');

    this._lastPress = { id: clipEl?.dataset.id || null, at: performance.now() };
    if (clipEl) {
      const clip = this.clips.find(c => c.id === clipEl.dataset.id);
      if (!clip) return;
      this.h.onSelect(clip.id);
      this._drag = { kind: edge ? edge : 'move', id: clip.id, startT: t, orig: { start: clip.start, end: clip.end }, moved: false, x0: e.clientX };
    } else {
      this._drag = { kind: 'scrub' };
      this.h.onSeek(t, 'start');
    }

    const move = ev => this.onPointerMove(ev);
    const up = ev => {
      this.content.removeEventListener('pointermove', move);
      this.content.removeEventListener('pointerup', up);
      this.content.removeEventListener('pointercancel', up);
      const d = this._drag; this._drag = null;
      if (!d) return;
      if (d.kind === 'scrub') this.h.onSeek(this.eventTime(ev), 'end');
      else if (d.moved) this.h.onClipEdit(d.id, d.range, 'commit');
      else this.h.onSeek(this.eventTime(ev), 'click');
    };
    this.content.addEventListener('pointermove', move);
    this.content.addEventListener('pointerup', up);
    this.content.addEventListener('pointercancel', up);
  }

  onPointerMove(e) {
    const d = this._drag;
    if (!d) return;
    const t = this.eventTime(e);
    this.autoScroll(e);
    if (d.kind === 'scrub') { this.h.onSeek(t, 'drag'); return; }
    if (!d.moved && Math.abs(e.clientX - d.x0) < 3) return;
    d.moved = true;
    let { start, end } = d.orig;
    if (d.kind === 'start') {
      start = clamp(this.snap(t, d.id), 0, end - MIN_CLIP);
      this.h.onSeek(start, 'preview');
    } else if (d.kind === 'end') {
      end = clamp(this.snap(t, d.id), start + MIN_CLIP, this.duration);
      this.h.onSeek(end, 'preview');
    } else {
      const len = end - start;
      let ns = clamp(d.orig.start + (t - d.startT), 0, this.duration - len);
      const snappedS = this.snap(ns, d.id), snappedE = this.snap(ns + len, d.id);
      if (snappedS !== ns) ns = snappedS; else if (snappedE !== ns + len) ns = snappedE - len;
      start = clamp(ns, 0, this.duration - len); end = start + len;
    }
    d.range = { start, end };
    this.h.onClipEdit(d.id, d.range, 'preview');
  }

  autoScroll(e) {
    const rect = this.scroll.getBoundingClientRect();
    const edge = 30;
    if (e.clientX < rect.left + edge) this.scroll.scrollLeft -= 12;
    else if (e.clientX > rect.right - edge) this.scroll.scrollLeft += 12;
  }
}

function nearestImage(list, i) {
  for (let d = 1; d < list.length; d++) {
    if (list[i - d]) return list[i - d];
    if (list[i + d]) return list[i + d];
  }
  return null;
}
