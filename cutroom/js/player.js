// One player API over two engines:
//  - 'video': the browser's own <video> element (fast, with sound).
//  - 'frames': for files the browser can't play (many MKVs, some codecs), frames
//    are decoded with WebCodecs and drawn on a canvas. Silent, but you can
//    scrub, step and play through to find your cut points.
//  - 'youtube': YouTube's own embedded player, for marking clips on a public
//    video (planning only; nothing is downloaded).
import { CanvasSink } from 'mediabunny';
import { clamp } from './util.js';
import { createYouTubePlayer } from './youtube.js';

export class Player extends EventTarget {
  constructor(videoEl, canvasEl) {
    super();
    this.video = videoEl;
    this.canvas = canvasEl;
    this.mode = 'none';
    this.duration = 0;
    this._t = 0;
    this._rate = 1;
    this._playing = false;
    this._url = null;
    this._pendingSeek = null;
    for (const ev of ['play', 'pause', 'ended', 'seeked', 'loadedmetadata']) {
      videoEl.addEventListener(ev, () => { if (this.mode === 'video') this.emit(ev); });
    }
    videoEl.addEventListener('seeked', () => {
      if (this._pendingSeek != null) { const t = this._pendingSeek; this._pendingSeek = null; this._seekTarget = t; this.video.currentTime = t; }
      else this._seekTarget = null;
    });
  }

  emit(type) { this.dispatchEvent(new Event(type)); }

  /** Picks the engine. Returns { mode, reason }. */
  async load(media) {
    this.unload();
    this.media = media;
    const info = media.info;
    this.duration = info.duration;
    const v = this.video;
    if (media.url) {
      v.crossOrigin = 'anonymous';
      v.src = media.url;
    } else {
      v.removeAttribute('crossorigin');
      this._url = URL.createObjectURL(media.file);
      v.src = this._url;
    }
    const ok = await new Promise(resolve => {
      const done = r => { clearTimeout(timer); v.removeEventListener('loadeddata', onOk); v.removeEventListener('error', onErr); resolve(r); };
      const onOk = () => done(!(info.hasVideo && v.videoWidth === 0));
      const onErr = () => done(false);
      const timer = setTimeout(() => done(v.readyState >= 1 && !(info.hasVideo && v.videoWidth === 0)), 12000);
      v.addEventListener('loadeddata', onOk);
      v.addEventListener('error', onErr);
    });
    if (ok) {
      this.mode = 'video';
      return { mode: 'video' };
    }
    v.removeAttribute('src'); v.load();
    if (info.hasVideo && info.canDecodeVideo) {
      this.mode = 'frames';
      const h = Math.min(720, info.height || 720);
      this.sink = new CanvasSink(media.videoTrack, { height: h, fit: 'contain', poolSize: 3 });
      this.canvas.width = Math.round(h * ((info.width || 16) / (info.height || 9)));
      this.canvas.height = h;
      this.ctx = this.canvas.getContext('2d');
      await this.drawAt(0);
      return { mode: 'frames' };
    }
    this.mode = 'none';
    return { mode: 'none' };
  }

  /** A clock with no picture, for marking times on a video that plays elsewhere. */
  loadClock(duration) {
    this.unload();
    this.duration = duration;
    this.mode = 'none';
  }

  /** YouTube planning mode. Resolves with { duration, title }. */
  async loadYouTube(id, host) {
    this.unload();
    this.ytHost = host;
    const { player, duration, title } = await createYouTubePlayer(host, id, {
      onState: s => {
        if (this.mode !== 'youtube') return;
        if (s === 1) this.emit('play');
        else if (s === 2) this.emit('pause');
        else if (s === 0) { this.emit('ended'); this.emit('pause'); }
      },
    });
    this.yt = player;
    this.mode = 'youtube';
    this.duration = duration;
    this.yt.setPlaybackRate?.(this._rate > 2 ? 2 : this._rate);
    return { duration, title };
  }

  unload() {
    if (this.yt) { try { this.yt.destroy(); } catch { /* already gone */ } this.yt = null; }
    if (this.ytHost) { this.ytHost.replaceChildren(); this.ytHost = null; }
    this.stopFrames();
    if (this._url) { URL.revokeObjectURL(this._url); this._url = null; }
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
    this.sink = null;
    this.mode = 'none';
    this._t = 0;
    this._pendingSeek = null;
    this._seekTarget = null;
  }

  get currentTime() {
    if (this.mode === 'youtube') {
      if (this._ytTarget != null && performance.now() - this._ytTargetAt < 600) return this._ytTarget;
      return this.yt?.getCurrentTime?.() || 0;
    }
    if (this.mode === 'video') {
      // While a seek is still in flight, report where we're heading so quick
      // repeated nudges (holding an arrow key) add up correctly.
      if (this._pendingSeek != null) return this._pendingSeek;
      if (this._seekTarget != null && this.video.seeking) return this._seekTarget;
      return this.video.currentTime;
    }
    if (this._playing) return clamp(this._playT0 + ((performance.now() - this._playClock0) / 1000) * this._rate, 0, this.duration);
    return this._t;
  }

  set currentTime(t) {
    t = clamp(t, 0, this.duration);
    if (this.mode === 'youtube') {
      this._ytTarget = t; this._ytTargetAt = performance.now();
      this.yt?.seekTo(t, true);
      this.emit('seeked');
      return;
    }
    if (this.mode === 'video') {
      if (this.video.seeking) this._pendingSeek = t;
      else { this._seekTarget = t; this.video.currentTime = t; }
      return;
    }
    this._t = t;
    if (this._playing) { this.stopFrames(); this.play(); return; }
    if (this.mode === 'frames') this.requestDraw(t);
    this.emit('seeked');
  }

  get paused() {
    if (this.mode === 'youtube') { const s = this.yt?.getPlayerState?.(); return !(s === 1 || s === 3); }
    return this.mode === 'video' ? this.video.paused : !this._playing;
  }

  get playbackRate() { return this._rate; }
  set playbackRate(r) {
    this._rate = r;
    this.video.playbackRate = r;
    if (this.mode === 'youtube') { this.yt?.setPlaybackRate?.(Math.min(2, r)); return; }
    if (this._playing) { const t = this.currentTime; this.stopFrames(); this._t = t; this.play(); }
  }

  set muted(m) {
    this.video.muted = m;
    if (this.mode === 'youtube') { if (m) this.yt?.mute(); else this.yt?.unMute(); }
  }
  get muted() { return this.mode === 'youtube' ? !!this.yt?.isMuted?.() : this.video.muted; }
  set volume(v) {
    this.video.volume = v;
    if (this.mode === 'youtube') this.yt?.setVolume?.(Math.round(v * 100));
  }
  get volume() { return this.video.volume; }

  play() {
    if (this.mode === 'youtube') { this.yt?.playVideo(); return Promise.resolve(); }
    if (this.mode === 'video') return this.video.play().catch(() => {});
    if (this._playing) return Promise.resolve();
    if (this._t >= this.duration - 0.01) this._t = 0;
    this._playing = true;
    this._playT0 = this._t;
    this._playClock0 = performance.now();
    this.emit('play');
    if (this.mode === 'frames') this.runFrames(++this._runId || (this._runId = 1));
    else this.runClock();
    return Promise.resolve();
  }

  pause() {
    if (this.mode === 'youtube') { this.yt?.pauseVideo(); return; }
    if (this.mode === 'video') { this.video.pause(); return; }
    if (!this._playing) return;
    this._t = this.currentTime;
    this.stopFrames();
    this.emit('pause');
  }

  stopFrames() {
    this._playing = false;
    this._runId = (this._runId || 0) + 1;
  }

  async runFrames(id) {
    const t0 = this._playT0;
    try {
      for await (const w of this.sink.canvases(t0)) {
        if (id !== this._runId) return;
        const due = this._playClock0 + ((w.timestamp - t0) / this._rate) * 1000;
        const wait = due - performance.now();
        if (wait > 0) await new Promise(r => setTimeout(r, wait));
        if (id !== this._runId) return;
        this.paint(w.canvas);
      }
    } catch (err) {
      console.warn(err);
    }
    if (id === this._runId) { this._t = this.duration; this.stopFrames(); this.emit('ended'); this.emit('pause'); }
  }

  runClock() {
    const tick = () => {
      if (!this._playing) return;
      if (this.currentTime >= this.duration) { this._t = this.duration; this.stopFrames(); this.emit('ended'); this.emit('pause'); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  requestDraw(t) {
    this._wantT = t;
    if (this._drawing) return;
    this._drawing = true;
    (async () => {
      while (this._wantT != null) {
        const target = this._wantT; this._wantT = null;
        await this.drawAt(target);
      }
      this._drawing = false;
    })();
  }

  async drawAt(t) {
    if (!this.sink) return;
    try {
      const w = await this.sink.getCanvas(Math.max(t, 0)) || await this.sink.getCanvas(0.001);
      if (w) this.paint(w.canvas);
    } catch (err) { console.warn(err); }
  }

  paint(src) {
    const c = this.canvas, ctx = this.ctx;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(src, 0, 0, c.width, c.height);
  }

  /** The current picture as a JPEG blob (used for clip thumbnails). */
  async snapshot(maxH = 90) {
    const src = this.mode === 'video' ? this.video : this.mode === 'frames' ? this.canvas : null;
    if (!src) return null;
    const w0 = this.mode === 'video' ? this.video.videoWidth : this.canvas.width;
    const h0 = this.mode === 'video' ? this.video.videoHeight : this.canvas.height;
    if (!w0 || !h0) return null;
    const h = Math.min(maxH, h0), w = Math.round(h * (w0 / h0));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(src, 0, 0, w, h);
    return new Promise(r => c.toBlob(b => r(b), 'image/jpeg', 0.75));
  }
}
