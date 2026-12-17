// Editor project model. Plain JSON so it can be saved, undone and redone.
//
// project = {
//   id, kind: 'edit', name, createdAt, updatedAt,
//   ratio: '16:9' | '9:16' | '1:1' | '4:5', background: '#000000',
//   media: [{ id, kind: 'video'|'image'|'audio', name, size, lastModified, type, duration, width, height, hasAudio, stored, handle? }],
//   video: [clip],   main track, played back to back (no gaps)
//   text:  [title],  placed freely in time
//   audio: [track],  music / voice-over, placed freely in time
// }
// clip  = { id, mediaId, in, out, dur, fit, volume, muted, fadeIn, fadeOut, adjust: { brightness, contrast, saturation } }
//         (`dur` is used for photos; videos use out - in)
// title = { id, start, dur, text, style, font, size, color, box, boxColor, align, x, y, fade }
// track = { id, mediaId, start, in, out, volume, fadeIn, fadeOut }
import { uid } from '../util.js';

export const RATIOS = {
  '16:9': { w: 1920, h: 1080, label: 'Landscape 16:9', hint: 'YouTube, websites' },
  '9:16': { w: 1080, h: 1920, label: 'Vertical 9:16', hint: 'Reels, TikTok, Shorts' },
  '1:1': { w: 1080, h: 1080, label: 'Square 1:1', hint: 'Feeds' },
  '4:5': { w: 1080, h: 1350, label: 'Portrait 4:5', hint: 'Instagram, Facebook feed' },
};

export const MIN_LEN = 0.2;
export const PHOTO_LEN = 4;

export const TEXT_STYLES = {
  title: { label: 'Title', text: 'Your title', font: 'sans', size: 0.11, color: '#ffffff', box: false, boxColor: '#000000', align: 'center', x: 0.5, y: 0.5, bold: true },
  caption: { label: 'Caption', text: 'Caption text', font: 'sans', size: 0.055, color: '#ffffff', box: true, boxColor: '#000000', align: 'center', x: 0.5, y: 0.85, bold: false },
  lower: { label: 'Lower third', text: 'Name Surname\nRole, Company', font: 'sans', size: 0.05, color: '#ffffff', box: true, boxColor: '#ff6b4a', align: 'left', x: 0.06, y: 0.8, bold: true },
  headline: { label: 'Headline', text: 'BIG HEADLINE', font: 'display', size: 0.09, color: '#14161c', box: true, boxColor: '#ffd84a', align: 'center', x: 0.5, y: 0.14, bold: true },
};

export const FONTS = {
  sans: { label: 'Clean', css: 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif' },
  display: { label: 'Bold display', css: 'Impact, "Arial Black", "Helvetica Neue", Arial, sans-serif' },
  serif: { label: 'Classic serif', css: 'Georgia, "Times New Roman", serif' },
  mono: { label: 'Typewriter', css: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace' },
};

export function newProject(name = 'Untitled video') {
  const now = Date.now();
  return { id: uid('e_'), kind: 'edit', name, createdAt: now, updatedAt: now, ratio: '16:9', background: '#000000', media: [], video: [], text: [], audio: [] };
}

export function size(project) { return RATIOS[project.ratio] || RATIOS['16:9']; }

export const mediaMap = project => new Map(project.media.map(m => [m.id, m]));

export function clipLen(clip, media) {
  if (!media || media.kind === 'image') return Math.max(MIN_LEN, clip.dur || PHOTO_LEN);
  return Math.max(MIN_LEN, clip.out - clip.in);
}

/** Start/end of every clip on the main track. */
export function layout(project, mm = mediaMap(project)) {
  let t = 0;
  return project.video.map((clip, index) => {
    const len = clipLen(clip, mm.get(clip.mediaId));
    const entry = { clip, index, start: t, end: t + len, media: mm.get(clip.mediaId) };
    t += len;
    return entry;
  });
}

export function videoEnd(project, mm) {
  const l = layout(project, mm);
  return l.length ? l[l.length - 1].end : 0;
}

export function duration(project, mm = mediaMap(project)) {
  let d = videoEnd(project, mm);
  for (const t of project.text) d = Math.max(d, t.start + t.dur);
  for (const a of project.audio) d = Math.max(d, a.start + (a.out - a.in));
  return d;
}

export const entryAt = (lay, t) => lay.find(e => t >= e.start && t < e.end) || null;

export function newClip(media) {
  const base = { id: uid('v_'), mediaId: media.id, fit: 'fit', volume: 1, muted: false, fadeIn: 0, fadeOut: 0, adjust: { brightness: 0, contrast: 0, saturation: 0 } };
  if (media.kind === 'image') return { ...base, in: 0, out: 0, dur: PHOTO_LEN };
  return { ...base, in: 0, out: media.duration, dur: 0 };
}

export function newTitle(style, start, dur = 3) {
  const s = TEXT_STYLES[style] || TEXT_STYLES.title;
  return { id: uid('t_'), start, dur, style, text: s.text, font: s.font, size: s.size, color: s.color, box: s.box, boxColor: s.boxColor, align: s.align, x: s.x, y: s.y, bold: s.bold, fade: true };
}

export function newTrack(media, start) {
  return { id: uid('a_'), mediaId: media.id, start, in: 0, out: media.duration, volume: 1, fadeIn: 0, fadeOut: 0 };
}

/** Splits whatever is selected (or the main-track clip) at time t. Returns the new item's id, or null. */
export function splitAt(project, t, selectedId, mm = mediaMap(project)) {
  const lay = layout(project, mm);
  const text = project.text.find(x => x.id === selectedId);
  if (text) {
    if (t <= text.start + MIN_LEN || t >= text.start + text.dur - MIN_LEN) return null;
    const second = { ...text, id: uid('t_'), start: t, dur: text.start + text.dur - t };
    text.dur = t - text.start;
    project.text.push(second);
    return second.id;
  }
  const track = project.audio.find(x => x.id === selectedId);
  if (track) {
    const cut = track.in + (t - track.start);
    if (cut <= track.in + MIN_LEN || cut >= track.out - MIN_LEN) return null;
    const second = { ...track, id: uid('a_'), start: t, in: cut, fadeIn: 0 };
    track.out = cut;
    track.fadeOut = 0;
    project.audio.push(second);
    return second.id;
  }
  const e = (selectedId && lay.find(x => x.clip.id === selectedId && t > x.start && t < x.end)) || entryAt(lay, t);
  if (!e) return null;
  const local = t - e.start;
  if (local <= MIN_LEN || e.end - t <= MIN_LEN) return null;
  const c = e.clip;
  const second = { ...structuredClone(c), id: uid('v_'), fadeIn: 0 };
  if (e.media?.kind === 'image') {
    second.dur = c.dur - local;
    c.dur = local;
  } else {
    second.in = c.in + local;
    c.out = c.in + local;
  }
  c.fadeOut = 0;
  project.video.splice(e.index + 1, 0, second);
  return second.id;
}

export function findItem(project, id) {
  if (!id) return null;
  let item = project.video.find(x => x.id === id);
  if (item) return { kind: 'clip', item };
  item = project.text.find(x => x.id === id);
  if (item) return { kind: 'text', item };
  item = project.audio.find(x => x.id === id);
  if (item) return { kind: 'audio', item };
  return null;
}

export function removeItem(project, id) {
  for (const key of ['video', 'text', 'audio']) {
    const i = project[key].findIndex(x => x.id === id);
    if (i >= 0) { project[key].splice(i, 1); return true; }
  }
  return false;
}

export function duplicateItem(project, id, mm = mediaMap(project)) {
  const found = findItem(project, id);
  if (!found) return null;
  if (found.kind === 'clip') {
    const i = project.video.indexOf(found.item);
    const copy = { ...structuredClone(found.item), id: uid('v_') };
    project.video.splice(i + 1, 0, copy);
    return copy.id;
  }
  if (found.kind === 'text') {
    const copy = { ...found.item, id: uid('t_'), start: found.item.start + found.item.dur };
    project.text.push(copy);
    return copy.id;
  }
  const a = found.item;
  const copy = { ...a, id: uid('a_'), start: a.start + (a.out - a.in) };
  project.audio.push(copy);
  void mm;
  return copy.id;
}

/** Fade multiplier (0..1) for an item `local` seconds in, of length `len`. */
export function fadeAt(local, len, fadeIn, fadeOut) {
  let a = 1;
  if (fadeIn > 0 && local < fadeIn) a = Math.min(a, local / fadeIn);
  if (fadeOut > 0 && len - local < fadeOut) a = Math.min(a, (len - local) / fadeOut);
  return Math.max(0, Math.min(1, a));
}

/** The parts of a project that undo/redo restores. */
export const snapshot = p => JSON.stringify({ ratio: p.ratio, background: p.background, video: p.video, text: p.text, audio: p.audio });
export function restore(p, snap) {
  const s = JSON.parse(snap);
  Object.assign(p, s);
}
