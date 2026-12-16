// Turning marked clips into files, entirely in the browser.
//
// Fast mode copies the original video data (no quality loss, seconds per clip,
// frame-exact start in MP4). Movie audio that won't play on the web (Dolby,
// PCM, FLAC) is converted to stereo AAC by default; the picture is untouched.
// Re-encode mode makes a fresh MP4 and can resize or reframe (9:16, 1:1, 4:5).
import {
  Output, Conversion, BufferTarget, StreamTarget, QUALITY_HIGH, ConversionCanceledError,
} from 'mediabunny';
import { downloadZip } from '../vendor/client-zip.js';
import { pickCopyFormat, pickEncodeFormat } from './media.js';
import { ensureAacEncoder, WEB_FRIENDLY_AUDIO, UNDECODABLE_AUDIO, audioLabel } from './codecs.js';
import { safeName } from './util.js';

export const DEFAULT_SETTINGS = {
  mode: 'fast',        // 'fast' | 'encode'
  audio: 'auto',       // fast mode: 'auto' | 'original' | 'aac'
  audioTrackId: null,  // null = the file's main audio track
  frame: 'original',   // encode mode: 'original' | '9:16' | '1:1' | '4:5'
  cropPosition: 0.5,   // 0 left · 0.5 center · 1 right
  size: 0,             // encode mode: short side in px, 0 = original
};

export function chosenAudio(info, settings) {
  if (!info.hasAudio) return null;
  const id = settings.audioTrackId ?? info.primaryAudioId;
  return info.audioTracks.find(t => t.id === id) || info.audioTracks.find(t => t.id === info.primaryAudioId) || null;
}

/** Decides what the export will do with the audio, and why. */
export function audioPlan(info, settings) {
  const a = chosenAudio(info, settings);
  if (!a) return { track: null, convert: false, note: null };
  if (settings.mode === 'encode') {
    return { track: a, convert: a.canDecode, note: a.canDecode ? null : `${audioLabel(a.codec)} audio can't be converted in a browser, so it will be left out.` };
  }
  const notWebFriendly = info.hasVideo && !WEB_FRIENDLY_AUDIO.has(a.codec);
  let convert = settings.audio === 'aac' || (settings.audio === 'auto' && notWebFriendly);
  let note = null;
  if (convert && (UNDECODABLE_AUDIO.has(a.codec) || !a.canDecode)) {
    convert = false;
    note = `${audioLabel(a.codec)} audio is kept as-is (it can't be converted in a browser). Some apps won't play its sound.`;
  }
  return { track: a, convert, notWebFriendly, note };
}

/** What the export will produce, before running it. */
export function plan(info, settings) {
  const reencode = settings.mode === 'encode';
  const ap = audioPlan(info, settings);
  const desc = reencode
    ? pickEncodeFormat(info, true)
    : pickCopyFormat(info, ap.track ? (ap.convert ? 'aac' : ap.track.codec) : null);
  return { ...desc, reencode, audio: ap };
}

/** Rough output size in bytes, used to decide between memory and saving straight to disk. */
export function estimateSize(media, info, clip, settings) {
  const dur = Math.max(0, clip.end - clip.start);
  if (settings.mode !== 'encode') {
    if (media.size) return media.size * (dur / Math.max(0.001, info.duration));
    return info.videoBitrate ? ((info.videoBitrate + 192_000) / 8) * dur : null;
  }
  const t = info.hasVideo ? videoTransform(info, settings) : null;
  const videoBps = t ? t.width * t.height * Math.min(info.fps, 60) * 0.11 : 0;
  return ((videoBps + 192_000) / 8) * dur;
}

const even = n => Math.max(2, Math.round(n / 2) * 2);

/** Crop + resize settings for re-encoding. */
export function videoTransform(info, settings) {
  const W = info.width, H = info.height;
  let crop = null, cw = W, ch = H;
  const ratio = { '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 }[settings.frame] || null;
  if (ratio && W && H) {
    if (W / H > ratio) { cw = even(H * ratio); ch = H; } else { cw = W; ch = even(W / ratio); }
    const pos = settings.cropPosition ?? 0.5;
    crop = { left: Math.round((W - cw) * pos), top: Math.round((H - ch) / 2), width: cw, height: ch };
  }
  const target = Number(settings.size) || 0; // short side in px
  let width = cw, height = ch;
  const shortSide = Math.min(cw, ch);
  if (target && shortSide > target) {
    const k = target / shortSide;
    width = cw * k; height = ch * k;
  }
  return { crop, width: even(width), height: even(height) };
}

export function clipFileName(clip, index, ext, used) {
  const num = String(index + 1).padStart(2, '0');
  const name = `${num} ${safeName(clip.name, 'clip')}`;
  let candidate = name + ext, k = 2;
  while (used?.has(candidate.toLowerCase())) candidate = `${name} ${k++}${ext}`;
  used?.add(candidate.toLowerCase());
  return candidate;
}

/**
 * Exports one clip. With `writable` (a FileSystemWritableFileStream) the clip streams
 * straight to disk, which is how multi-gigabyte movie clips are handled; otherwise
 * it's built in memory and returned as a Blob.
 */
export async function exportClip({ media, clip, settings, writable, onProgress, signal }) {
  const info = media.info;
  const p = plan(info, settings);
  if (p.reencode || p.audio.convert) await ensureAacEncoder();

  const format = new p.format.constructor();
  const target = writable ? new StreamTarget(writable, { chunked: true }) : new BufferTarget();
  const output = new Output({ format, target });

  let videoOpts = {};
  let audioOpts = {};
  if (p.reencode && info.hasVideo) {
    const t = videoTransform(info, settings);
    videoOpts = { quality: QUALITY_HIGH, width: t.width, height: t.height, fit: 'fill', forceTranscode: true };
    if (t.crop) videoOpts.crop = t.crop;
  }
  if (p.audio.track && (p.reencode || p.audio.convert)) {
    audioOpts = { codec: 'aac', quality: QUALITY_HIGH, forceTranscode: true };
    if (p.audio.track.channels > 2) audioOpts.numberOfChannels = 2;
  }
  const audioId = p.audio.track?.id;

  const conversion = await Conversion.init({
    input: media.input,
    output,
    trim: { start: clip.start, end: clip.end },
    tracks: 'all',
    // Fast mode never re-encodes the picture. MP4 keeps a frame-exact start via
    // an edit list; formats without one start on the nearest key frame.
    copy: p.reencode ? false : { shiftTolerance: Infinity },
    video: track => (track.id === info.primaryVideoId ? videoOpts : { discard: true }),
    audio: track => (track.id === audioId ? audioOpts : { discard: true }),
    showWarnings: false,
  });

  const lost = conversion.discardedTracks.filter(d => d.reason !== 'discarded_by_user' && d.track.type !== 'subtitle');
  if (!conversion.isValid) {
    const reasons = lost.map(d => `${d.track.type}: ${d.reason.replace(/_/g, ' ')}`).join(', ');
    throw new Error(`This browser can't export this file${reasons ? ` (${reasons})` : ''}. Try Chrome or Edge${p.reencode ? ', or use Fast mode' : ''}.`);
  }
  conversion.onProgress = prog => onProgress?.(Math.min(1, Math.max(0, prog)));
  const abort = () => conversion.cancel();
  if (signal?.aborted) await conversion.cancel();
  signal?.addEventListener('abort', abort, { once: true });
  try {
    await conversion.execute();
  } finally {
    signal?.removeEventListener('abort', abort);
  }

  const warning = lost.length
    ? `Left out the ${[...new Set(lost.map(d => d.track.type))].join(' and ')} (this browser can't handle it).`
    : p.audio.note;
  if (writable) return { ext: p.ext, mime: p.mime, warning };
  const blob = new Blob([target.buffer], { type: p.mime });
  return { blob, ext: p.ext, mime: p.mime, warning };
}

export const isCanceled = err =>
  err instanceof ConversionCanceledError || err?.name === 'ConversionCanceledError' || err?.name === 'AbortError';

/** Builds a .zip (stored, not compressed: video doesn't shrink) from finished clips. */
export async function zipClips(items, zipName) {
  const files = items.map(it => ({ name: it.fileName, input: it.blob, lastModified: new Date() }));
  const blob = await downloadZip(files).blob();
  return new File([blob], zipName, { type: 'application/zip' });
}
