// Real-time preview: plays the project by driving the browser's own <video>
// and <audio> elements and drawing each frame with the shared compositor.
// Volume runs through Web Audio so clips can be boosted above 100%.
import { compose } from './compose.js';
import { layout, mediaMap, duration, entryAt, fadeAt, size, clipLen } from './model.js';
import { clamp } from '../util.js';

export class Preview extends EventTarget {
  constructor(canvas, lib, getProject) {
    super();
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.lib = lib;
    this.getProject = getProject;
    this.t = 0;
    this.playing = false;
    this.selectedId = null;
    this.boxes = [];
    this.gains = new Map();
    this.dirtyUntil = 0;
    this.audio = null;
    this.master = null;   // all preview sound → master → speakers
    this.capture = null;  // set while recording: { width, height, dest }
    this.box = null;
    const loop = () => { requestAnimationFrame(loop); this.tick(); };
    requestAnimationFrame(loop);
  }

  emit(type) { this.dispatchEvent(new Event(type)); }

  /** Fits the canvas inside a box (CSS px), keeping the project's shape. */
  fit(boxW, boxH) {
    const p = this.getProject();
    if (!p) return;
    this.box = [boxW, boxH];
    const { w, h } = size(p);
    const k = Math.min(boxW / w, boxH / h);
    const cssW = Math.max(40, Math.floor(w * k)), cssH = Math.max(40, Math.floor(h * k));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.style.width = `${cssW}px`;
    this.canvas.style.height = `${cssH}px`;
    if (!this.capture) {
      this.canvas.width = Math.min(w, Math.round(cssW * dpr));
      this.canvas.height = Math.min(h, Math.round(cssH * dpr));
    }
    this.invalidate();
  }

  get duration() {
    const p = this.getProject();
    return p ? duration(p) : 0;
  }

  invalidate(ms = 400) { this.dirtyUntil = Math.max(this.dirtyUntil, performance.now() + ms); }

  async play() {
    if (!this.getProject()) return;
    const d = this.duration;
    if (d <= 0) return;
    if (this.t >= d - 0.05) this.t = 0;
    if (!this.audio) {
      try { this.audio = new AudioContext(); } catch { this.audio = null; }
    }
    if (this.audio?.state === 'suspended') await this.audio.resume().catch(() => {});
    this.playing = true;
    this.t0 = this.t;
    this.clock0 = performance.now();
    this.emit('play');
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    for (const rt of this.lib.rt.values()) if (rt.el && !rt.el.paused) rt.el.pause();
    this.emit('pause');
    this.invalidate();
  }

  toggle() { if (this.playing) this.pause(); else this.play(); }

  seek(t) {
    this.t = clamp(t, 0, Math.max(0, this.duration));
    if (this.playing) { this.t0 = this.t; this.clock0 = performance.now(); }
    this.sync(true);
    this.invalidate(700);
    this.emit('time');
  }

  tick() {
    const p = this.getProject();
    if (!p) return;
    if (this.playing) {
      const d = this.duration;
      this.t = this.t0 + (performance.now() - this.clock0) / 1000;
      if (this.t >= d) {
        this.t = d;
        this.pause();
        this.emit('ended');
      }
      this.sync(false);
      this.draw();
      this.emit('time');
    } else if (performance.now() < this.dirtyUntil) {
      this.sync(false);
      this.draw();
    }
  }

  setGain(el, g) {
    g = clamp(g, 0, 2);
    if (this.audio) {
      let node = this.gains.get(el);
      if (!node) {
        try {
          const src = this.audio.createMediaElementSource(el);
          node = this.audio.createGain();
          src.connect(node).connect(this.output());
          if (this.capture) node.connect(this.capture.dest);
          this.gains.set(el, node);
        } catch { node = null; }
      }
      if (node) { node.gain.value = g; el.volume = 1; return; }
    }
    el.volume = Math.min(1, g);
  }

  output() {
    if (!this.master) {
      this.master = this.audio.createGain();
      this.master.connect(this.audio.destination);
    }
    return this.master;
  }

  /**
   * Starts recording mode: the canvas draws at full export size and all sound is
   * also sent to a stream (speakers are muted). Returns the MediaStream to record.
   */
  async startCapture(width, height, fps) {
    if (!this.audio) this.audio = new AudioContext();
    if (this.audio.state === 'suspended') await this.audio.resume().catch(() => {});
    const dest = this.audio.createMediaStreamDestination();
    this.capture = { width, height, dest, selectedId: this.selectedId };
    for (const node of this.gains.values()) node.connect(dest);
    this.output().gain.value = 0;
    this.selectedId = null;
    this.canvas.width = width;
    this.canvas.height = height;
    this.draw();
    const video = this.canvas.captureStream(fps);
    return new MediaStream([...video.getVideoTracks(), ...dest.stream.getAudioTracks()]);
  }

  stopCapture() {
    const cap = this.capture;
    if (!cap) return;
    for (const node of this.gains.values()) { try { node.disconnect(cap.dest); } catch { /* not connected */ } }
    for (const t of cap.dest.stream.getTracks()) t.stop();
    this.capture = null;
    this.selectedId = cap.selectedId;
    if (this.master) this.master.gain.value = 1;
    if (this.box) this.fit(...this.box);
  }

  /** Puts every element where it should be for time t. */
  sync(force) {
    const p = this.getProject();
    const mm = mediaMap(p);
    const lay = layout(p, mm);
    const t = this.t;
    const playingEls = new Set();
    const keep = new Set();

    const drive = (el, expected, gain) => {
      keep.add(el);
      this.setGain(el, gain);
      const drift = Math.abs(el.currentTime - expected);
      if (this.playing) {
        playingEls.add(el);
        if (el.paused) {
          if (drift > 0.05) el.currentTime = expected;
          el.play().catch(() => {});
        } else if (drift > 0.3) {
          el.currentTime = expected;
        }
      } else if ((force || drift > 0.02) && !el.seeking && drift > 0.005) {
        el.currentTime = expected;
      }
    };

    const active = entryAt(lay, t);
    if (active?.media?.kind === 'video' && this.lib.has(active.media.id)) {
      const el = this.lib.element(active.media);
      const c = active.clip;
      const local = t - active.start;
      const len = active.end - active.start;
      const gain = (c.muted || !active.media.hasAudio) ? 0 : c.volume * fadeAt(local, len, c.fadeIn, c.fadeOut);
      if (el) drive(el, c.in + local, gain);
      // Get the next clip ready so the cut is smooth.
      const next = lay[active.index + 1];
      if (next && next.media?.kind === 'video' && next.media.id !== active.media.id && next.start - t < 1.5 && this.lib.has(next.media.id)) {
        const el2 = this.lib.element(next.media);
        if (el2 && el2.paused && Math.abs(el2.currentTime - next.clip.in) > 0.05 && !el2.seeking) el2.currentTime = next.clip.in;
        if (el2) keep.add(el2);
      }
    }

    for (const a of p.audio) {
      const len = a.out - a.in;
      if (t < a.start || t >= a.start + len) continue;
      const m = mm.get(a.mediaId);
      if (!m || !this.lib.has(m.id)) continue;
      const el = this.lib.element(m);
      if (!el) continue;
      const local = t - a.start;
      drive(el, a.in + local, a.volume * fadeAt(local, len, a.fadeIn, a.fadeOut));
    }

    for (const rt of this.lib.rt.values()) {
      if (rt.el && !rt.el.paused && !playingEls.has(rt.el)) rt.el.pause();
    }
    void keep;
  }

  /** Builds the frame description for time t. */
  frameAt(t) {
    const p = this.getProject();
    const mm = mediaMap(p);
    const lay = layout(p, mm);
    const e = entryAt(lay, t);
    let layer = null;
    if (e?.media && this.lib.has(e.media.id)) {
      const len = clipLen(e.clip, e.media);
      if (e.media.kind === 'image') {
        const img = this.lib.image(e.media);
        if (img) layer = { source: img, sw: img.width, sh: img.height, clip: e.clip, local: t - e.start, len };
      } else if (e.media.kind === 'video') {
        const el = this.lib.element(e.media);
        if (el && el.readyState >= 2) layer = { source: el, sw: el.videoWidth, sh: el.videoHeight, clip: e.clip, local: t - e.start, len };
      }
    }
    const titles = p.text
      .filter(x => t >= x.start && t < x.start + x.dur)
      .map(item => ({ item, local: t - item.start }));
    return { background: p.background, layer, titles, selectedId: this.selectedId, editing: !this.playing };
  }

  draw() {
    if (!this.getProject()) return;
    this.boxes = compose(this.ctx, this.canvas.width, this.canvas.height, this.frameAt(this.t));
  }

  /** Title under a point in canvas CSS pixels, or null. */
  titleAt(cssX, cssY) {
    const k = this.canvas.width / this.canvas.clientWidth;
    const x = cssX * k, y = cssY * k;
    for (let i = this.boxes.length - 1; i >= 0; i--) {
      const b = this.boxes[i];
      if (x >= b.x - 6 && x <= b.x + b.w + 6 && y >= b.y - 6 && y <= b.y + b.h + 6) return b;
    }
    return null;
  }

  dispose() {
    this.pause();
    try { this.audio?.close(); } catch { /* ignore */ }
    this.audio = null;
    this.gains.clear();
  }
}
