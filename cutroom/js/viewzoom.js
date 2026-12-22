// Zoom and pan for the Trimmer's preview. The picture always starts fitted to
// the preview (the whole frame visible). Zoom with the − / + buttons, Ctrl or ⌘
// + scroll, or a trackpad pinch; drag to look around when zoomed in.
import { icon } from './icons.js';
import { el, clamp } from './util.js';

const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8];

export class ViewZoom {
  /** @param viewer the preview box; @param getMedia () => the visible <video>/<canvas>, or null */
  constructor(viewer, getMedia) {
    this.viewer = viewer;
    this.getMedia = getMedia;
    this.s = 1;          // scale relative to "fit"
    this.tx = 0; this.ty = 0;
    this.mode = 'fit';   // 'fit' | 'fill' | 'custom'
    this.el = el('div', { class: 'vz', role: 'group', 'aria-label': 'Preview zoom' },
      el('button', { type: 'button', class: 'vz-btn', 'data-z': 'out', title: 'Zoom out (Ctrl/⌘ + scroll)', 'aria-label': 'Zoom out', html: icon('zoomout') }),
      el('button', { type: 'button', class: 'vz-label', 'data-z': 'fit', title: 'Fit the whole picture (F)' }, 'Fit'),
      el('button', { type: 'button', class: 'vz-btn', 'data-z': 'in', title: 'Zoom in (Ctrl/⌘ + scroll)', 'aria-label': 'Zoom in', html: icon('zoomin') }),
      el('button', { type: 'button', class: 'vz-fill', 'data-z': 'fill', title: 'Fill the preview (crops the edges)' }, 'Fill'));
    this.label = this.el.querySelector('.vz-label');
    this.fillBtn = this.el.querySelector('.vz-fill');
    viewer.append(this.el);

    this.el.addEventListener('click', e => {
      const b = e.target.closest('[data-z]');
      if (!b) return;
      b.blur();
      const z = b.dataset.z;
      if (z === 'fit') this.fit();
      else if (z === 'fill') (this.mode === 'fill' ? this.fit() : this.fill());
      else this.step(z === 'in' ? 1 : -1);
    });
    this.el.addEventListener('dblclick', e => e.stopPropagation());
    viewer.addEventListener('wheel', e => this.onWheel(e), { passive: false });
    viewer.addEventListener('pointerdown', e => this.onPointerDown(e));
    new ResizeObserver(() => this.apply()).observe(viewer);
    this.update();
  }

  // ---- geometry
  metrics() {
    const m = this.getMedia();
    if (!m) return null;
    const iw = m.tagName === 'VIDEO' ? m.videoWidth : m.width;
    const ih = m.tagName === 'VIDEO' ? m.videoHeight : m.height;
    const W = this.viewer.clientWidth, H = this.viewer.clientHeight;
    if (!iw || !ih || !W || !H) return null;
    const fit = Math.min(W / iw, H / ih);
    return { m, iw, ih, W, H, fit, fillScale: Math.max(W / iw, H / ih) / fit };
  }

  /** Keeps the picture covering the preview when it's bigger, centered when smaller. */
  clampPan(g) {
    const cw = g.iw * g.fit * this.s, ch = g.ih * g.fit * this.s;
    const mx = Math.max(0, (cw - g.W) / 2), my = Math.max(0, (ch - g.H) / 2);
    this.tx = clamp(this.tx, -mx, mx);
    this.ty = clamp(this.ty, -my, my);
    return { cw, ch, pannable: mx > 0.5 || my > 0.5 };
  }

  apply() {
    const g = this.metrics();
    for (const m of this.viewer.querySelectorAll(':scope > video, :scope > canvas')) {
      if (!g || m !== g.m) m.style.transform = '';
    }
    if (!g) { this.update(); return; }
    if (this.mode === 'fill') this.s = g.fillScale;
    if (this.mode === 'fit') { this.s = 1; this.tx = 0; this.ty = 0; }
    const { pannable } = this.clampPan(g);
    g.m.style.transform = this.s === 1 && !this.tx && !this.ty ? '' : `translate(${this.tx}px, ${this.ty}px) scale(${this.s})`;
    this.viewer.classList.toggle('vz-pannable', pannable);
    this.update(g);
  }

  update(g = this.metrics()) {
    this.el.hidden = !g;
    this.viewer.classList.toggle('vz-zoomed', !!g && this.mode !== 'fit');
    if (!g) return;
    this.label.textContent = this.mode === 'fit' ? 'Fit' : `${Math.round(g.fit * this.s * 100)}%`;
    this.label.title = this.mode === 'fit'
      ? `Whole picture shown at ${Math.round(g.fit * 100)}% of its real size. Click + or pinch to zoom in.`
      : 'Back to the whole picture (F)';
    this.fillBtn.classList.toggle('on', this.mode === 'fill');
  }

  // ---- actions
  fit() { this.mode = 'fit'; this.apply(); }
  fill() { this.mode = 'fill'; this.tx = 0; this.ty = 0; this.apply(); }
  /** Call when new media opens. */
  reset() { this.mode = 'fit'; this.s = 1; this.tx = 0; this.ty = 0; this.apply(); }

  step(dir) {
    const g = this.metrics();
    if (!g) return;
    const cur = this.s * g.fit;   // real-size scale, so steps land on 50%, 100%, 200%…
    // Steps land on familiar sizes (50%, 100%, 200%…) and always pass through "fit".
    const stops = [...STEPS, g.fit].sort((a, b) => a - b);
    const next = dir > 0 ? stops.find(v => v > cur + 0.005) : [...stops].reverse().find(v => v < cur - 0.005);
    this.zoomTo((next ?? (dir > 0 ? cur * 1.25 : cur / 1.25)) / g.fit);
  }

  /** Zooms to scale s (relative to fit), keeping the point (px, py) from the preview's center still. */
  zoomTo(s, px = 0, py = 0) {
    const g = this.metrics();
    if (!g) return;
    s = clamp(s, 0.5, Math.max(8 / g.fit, 2));   // from half the fitted size up to 8× real pixels
    if (Math.abs(s - 1) < 0.005) { this.fit(); return; }
    const ux = (px - this.tx) / this.s, uy = (py - this.ty) / this.s;
    this.s = s;
    this.tx = px - ux * s;
    this.ty = py - uy * s;
    this.mode = Math.abs(s - g.fillScale) < 0.005 ? 'fill' : 'custom';
    this.apply();
  }

  onWheel(e) {
    if (!(e.ctrlKey || e.metaKey) || !this.metrics()) return;
    e.preventDefault();
    const r = this.viewer.getBoundingClientRect();
    const px = e.clientX - r.left - r.width / 2, py = e.clientY - r.top - r.height / 2;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.zoomTo(this.s * Math.exp(-dy * 0.0025), px, py);
  }

  onPointerDown(e) {
    if (e.button !== 0 || !this.viewer.classList.contains('vz-pannable')) return;
    const g = this.metrics();
    if (!g || e.target !== g.m) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, tx0 = this.tx, ty0 = this.ty;
    this.viewer.setPointerCapture(e.pointerId);
    this.viewer.classList.add('vz-panning');
    const move = ev => {
      this.tx = tx0 + ev.clientX - x0;
      this.ty = ty0 + ev.clientY - y0;
      if (this.mode === 'fill') this.mode = 'custom';
      this.apply();
    };
    const up = () => {
      this.viewer.removeEventListener('pointermove', move);
      this.viewer.removeEventListener('pointerup', up);
      this.viewer.removeEventListener('pointercancel', up);
      this.viewer.classList.remove('vz-panning');
    };
    this.viewer.addEventListener('pointermove', move);
    this.viewer.addEventListener('pointerup', up);
    this.viewer.addEventListener('pointercancel', up);
  }
}
