// Editor media: importing videos, photos and music, reading their details,
// making thumbnails, and handing out playable elements / decoders.
import { Input, BlobSource, ALL_FORMATS, CanvasSink } from 'mediabunny';
import { ensureDolby, DOLBY } from '../codecs.js';
import { uid } from '../util.js';

export const IMPORT_ACCEPT = 'video/*,audio/*,image/*,.mp4,.m4v,.mov,.webm,.mkv,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.png,.jpg,.jpeg,.webp,.gif';

export function kindOf(file) {
  const t = file.type || '';
  const n = (file.name || '').toLowerCase();
  if (t.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(n)) return 'image';
  if (t.startsWith('audio/') || /\.(mp3|wav|m4a|aac|ogg|opus|flac)$/.test(n)) return 'audio';
  if (t.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|ts|mts)$/.test(n)) return 'video';
  return null;
}

export class Library {
  constructor() {
    this.rt = new Map(); // mediaId -> { file, url, el, img, poster, input, unplayable }
  }

  has(id) { return this.rt.has(id) && !!this.rt.get(id).file; }
  file(id) { return this.rt.get(id)?.file || null; }

  /** Reads a file and returns a media record (not yet added to a project). */
  async probe(file) {
    const kind = kindOf(file);
    if (!kind) throw new Error(`${file.name} isn’t a video, photo or audio file.`);
    const meta = {
      id: uid('m_'), kind, name: file.name, size: file.size, lastModified: file.lastModified || 0, type: file.type,
      duration: 0, width: 0, height: 0, hasAudio: false, hasVideo: kind === 'video', stored: false,
    };
    const rt = { file };
    if (kind === 'image') {
      const img = await createImageBitmap(file).catch(() => null);
      if (!img) throw new Error(`${file.name} couldn’t be read as a picture.`);
      meta.width = img.width; meta.height = img.height;
      rt.img = img;
    } else {
      const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
      if (!(await input.canRead().catch(() => false))) throw new Error(`${file.name} isn’t a format the Editor can read. Try MP4, MOV, WebM, MP3, WAV or M4A.`);
      const v = kind === 'video' ? await input.getPrimaryVideoTrack() : null;
      const a = await input.getPrimaryAudioTrack();
      if (kind === 'video' && !v) { meta.kind = 'audio'; meta.hasVideo = false; }
      let d = await input.getDurationFromMetadata().catch(() => null);
      if (!Number.isFinite(d) || d <= 0) d = await input.computeDuration();
      meta.duration = d;
      if (v) { meta.width = await v.getDisplayWidth(); meta.height = await v.getDisplayHeight(); }
      if (a) {
        const codec = await a.getCodec();
        if (DOLBY.has(codec)) await ensureDolby();
        meta.hasAudio = true;
        meta.audioCodec = codec;
      }
      rt.input = input;
    }
    this.rt.set(meta.id, rt);
    return meta;
  }

  /** Connects an existing media record to its file (on reopen / relink). */
  attach(media, file) {
    this.release(media.id);
    const rt = { file };
    this.rt.set(media.id, rt);
    if (media.kind === 'image') rt.imgPromise = createImageBitmap(file).then(img => { rt.img = img; return img; }).catch(() => null);
    else rt.input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
    if (media.audioCodec && DOLBY.has(media.audioCodec)) ensureDolby();
    return rt;
  }

  release(id) {
    const rt = this.rt.get(id);
    if (!rt) return;
    if (rt.el) { rt.el.pause(); rt.el.removeAttribute('src'); rt.el.load(); }
    if (rt.url) URL.revokeObjectURL(rt.url);
    if (rt.poster) URL.revokeObjectURL(rt.poster);
    try { rt.input?.dispose(); } catch { /* ignore */ }
    this.rt.delete(id);
  }

  releaseAll() { for (const id of [...this.rt.keys()]) this.release(id); }

  /** A playing element for previews (video for videos, audio for music). */
  element(media) {
    const rt = this.rt.get(media.id);
    if (!rt?.file) return null;
    if (!rt.el) {
      rt.url ??= URL.createObjectURL(rt.file);
      const el = document.createElement(media.kind === 'audio' ? 'audio' : 'video');
      el.preload = 'auto';
      el.playsInline = true;
      el.src = rt.url;
      el.addEventListener('error', () => { rt.unplayable = true; });
      rt.el = el;
    }
    return rt.el;
  }

  image(media) {
    const rt = this.rt.get(media.id);
    if (!rt) return null;
    if (!rt.img && !rt.imgPromise && rt.file) rt.imgPromise = createImageBitmap(rt.file).then(i => { rt.img = i; return i; }).catch(() => null);
    return rt.img || null;
  }

  async imageAsync(media) {
    const rt = this.rt.get(media.id);
    if (!rt) return null;
    if (rt.img) return rt.img;
    this.image(media);
    return rt.imgPromise;
  }

  input(media) { return this.rt.get(media.id)?.input || null; }
  unplayable(media) { return !!this.rt.get(media.id)?.unplayable; }

  /** Thumbnail URL (cached). */
  async poster(media) {
    const rt = this.rt.get(media.id);
    if (!rt?.file) return null;
    if (rt.poster) return rt.poster;
    try {
      if (media.kind === 'image') {
        const img = await this.imageAsync(media);
        rt.poster = await bitmapToUrl(img, 160);
      } else if (media.kind === 'video') {
        const track = await rt.input.getPrimaryVideoTrack();
        if (track && await track.canDecode()) {
          const sink = new CanvasSink(track, { height: 120, fit: 'contain' });
          const w = await sink.getCanvas(Math.min(1, media.duration * 0.1)) || await sink.getCanvas(0);
          if (w) rt.poster = await canvasToUrl(w.canvas);
        }
      }
    } catch (err) { console.warn('poster', err); }
    return rt.poster || null;
  }
}

async function canvasToUrl(canvas) {
  const blob = canvas.convertToBlob
    ? await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.75 })
    : await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.75));
  return blob ? URL.createObjectURL(blob) : null;
}

async function bitmapToUrl(img, h) {
  if (!img) return null;
  const c = document.createElement('canvas');
  c.height = h; c.width = Math.max(1, Math.round(h * (img.width / img.height)));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return canvasToUrl(c);
}
