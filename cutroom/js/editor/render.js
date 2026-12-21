// Renders an Editor project to an MP4, frame by frame, in the browser.
// Video frames are decoded from the original files (not the preview), drawn
// with the shared compositor, and encoded with WebCodecs. All sound is mixed
// offline with volumes and fades, then encoded as AAC.
import {
  Output, Mp4OutputFormat, BufferTarget, StreamTarget, CanvasSource, AudioBufferSource, CanvasSink, AudioBufferSink,
  QUALITY_HIGH, QUALITY_MEDIUM, canEncodeVideo,
} from 'mediabunny';
import { compose } from './compose.js';
import { layout, mediaMap, duration, size, clipLen, fadeAt } from './model.js';
import { ensureAacEncoder } from '../codecs.js';

const RATE = 48000;
const even = n => Math.max(2, Math.round(n / 2) * 2);

/** Thrown when the browser offers no way to encode video (WebCodecs missing or refusing). */
export class NoEncoderError extends Error {
  constructor(message) { super(message); this.code = 'no-encoder'; }
}

/**
 * Finds a video encoder this browser will actually run at this size: H.264 first
 * (plays everywhere), then VP9, AV1, HEVC and VP8, each with the browser's default
 * choice, then software only, then hardware only.
 */
export async function pickVideoEncoder(width, height) {
  if (typeof VideoEncoder === 'undefined') return null;
  for (const codec of ['avc', 'vp9', 'av1', 'hevc', 'vp8']) {
    for (const hardwareAcceleration of [undefined, 'prefer-software', 'prefer-hardware']) {
      const opts = { width, height, ...(hardwareAcceleration ? { hardwareAcceleration } : {}) };
      if (await canEncodeVideo(codec, opts).catch(() => false)) return { codec, hardwareAcceleration };
    }
  }
  return null;
}

/** Why video can't be made here, in plain words. */
export function noEncoderReason() {
  if (!window.isSecureContext) return 'This page was opened without a secure (https) address, so the browser switches off making video. Open https://cutroom.mkcworkspace.com instead.';
  if (typeof VideoEncoder === 'undefined') return 'This browser’s video-making feature (WebCodecs) is missing or blocked. That usually means an old browser version, or a privacy or security extension that blocks it.';
  return 'This browser refused every video format CutRoom tried (H.264, VP9, AV1, HEVC, VP8). A privacy extension or a browser setting may be blocking it.';
}

/** A short technical report for support: what this browser can and can't do. */
export async function browserReport() {
  const yes = v => (v ? 'yes' : 'NO');
  const lines = [
    `Browser: ${navigator.userAgent}`,
    `Page: ${location.origin}${location.pathname} · secure: ${yes(window.isSecureContext)}`,
    `WebCodecs: VideoEncoder ${yes(typeof VideoEncoder !== 'undefined')}, VideoDecoder ${yes(typeof VideoDecoder !== 'undefined')}, AudioEncoder ${yes(typeof AudioEncoder !== 'undefined')}, AudioDecoder ${yes(typeof AudioDecoder !== 'undefined')}`,
  ];
  if (typeof VideoEncoder !== 'undefined') {
    const tests = [['avc1.42001f', 'H.264'], ['avc1.640028', 'H.264 High'], ['vp09.00.31.08', 'VP9'], ['vp8', 'VP8'], ['av01.0.08M.08', 'AV1']];
    const out = [];
    for (const [codec, label] of tests) {
      for (const hw of ['no-preference', 'prefer-software']) {
        try {
          const r = await VideoEncoder.isConfigSupported({ codec, width: 1280, height: 720, bitrate: 4_000_000, framerate: 30, hardwareAcceleration: hw });
          out.push(`${label}/${hw === 'no-preference' ? 'any' : 'sw'}: ${r.supported ? 'ok' : 'no'}`);
        } catch (err) { out.push(`${label}/${hw}: error ${err.name}`); }
      }
    }
    lines.push(`Encoders (720p): ${out.join(', ')}`);
  }
  if (typeof MediaRecorder !== 'undefined') {
    const types = ['video/mp4;codecs=avc1,mp4a', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus'];
    lines.push(`Recorder: ${types.map(t => `${t.split(';')[0].slice(6)}(${t.split('=')[1]}) ${MediaRecorder.isTypeSupported(t) ? 'ok' : 'no'}`).join(', ')}`);
  } else lines.push('Recorder: NO');
  lines.push(`CutRoom ${document.getElementById('app-version')?.textContent || ''} · ${new Date().toISOString()}`);
  return lines.join('\n');
}

export function outputSize(project, height) {
  const s = size(project);
  const short = Math.min(s.w, s.h);
  const k = Math.min(1, height / short);
  return { width: even(s.w * k), height: even(s.h * k) };
}

/** Mixes every sound in the project into one stereo AudioBuffer (or null if silent). */
async function mixAudio(project, lib, total, signal) {
  const mm = mediaMap(project);
  const jobs = [];
  for (const e of layout(project, mm)) {
    if (e.media?.kind !== 'video' || !e.media.hasAudio || e.clip.muted || e.clip.volume <= 0) continue;
    jobs.push({ media: e.media, srcIn: e.clip.in, srcOut: e.clip.out, at: e.start, volume: e.clip.volume, fadeIn: e.clip.fadeIn, fadeOut: e.clip.fadeOut });
  }
  for (const a of project.audio) {
    const m = mm.get(a.mediaId);
    if (!m?.hasAudio || a.volume <= 0) continue;
    jobs.push({ media: m, srcIn: a.in, srcOut: a.out, at: a.start, volume: a.volume, fadeIn: a.fadeIn, fadeOut: a.fadeOut });
  }
  if (!jobs.length) return null;
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil(total * RATE)), RATE);
  let placed = 0;
  for (const j of jobs) {
    if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
    const input = lib.input(j.media);
    const track = input && await input.getPrimaryAudioTrack();
    if (!track || !(await track.canDecode())) continue;
    const len = j.srcOut - j.srcIn;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const g = gain.gain;
    g.setValueAtTime(j.fadeIn > 0 ? 0 : j.volume, j.at);
    if (j.fadeIn > 0) g.linearRampToValueAtTime(j.volume, j.at + Math.min(j.fadeIn, len));
    if (j.fadeOut > 0) {
      g.setValueAtTime(j.volume, Math.max(j.at, j.at + len - j.fadeOut));
      g.linearRampToValueAtTime(0, j.at + len);
    }
    const sink = new AudioBufferSink(track);
    for await (const { buffer, timestamp } of sink.buffers(j.srcIn, j.srcOut)) {
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(gain);
      const when = j.at + (timestamp - j.srcIn);
      if (when < j.at) node.start(j.at, j.at - when);
      else node.start(when);
      node.stop(j.at + len);
      placed++;
    }
  }
  if (!placed) return null;
  return ctx.startRendering();
}

function sliceBuffer(buf, from, to) {
  const n = Math.max(1, to - from);
  const out = new AudioBuffer({ length: n, numberOfChannels: buf.numberOfChannels, sampleRate: buf.sampleRate });
  for (let c = 0; c < buf.numberOfChannels; c++) out.copyToChannel(buf.getChannelData(c).subarray(from, to), c);
  return out;
}

/**
 * @param opts { project, lib, height, fps, writable?, signal, onProgress(fraction, label) }
 * @returns { blob? } (no blob when written to `writable`)
 */
export async function renderProject({ project, lib, height = 1080, fps = 30, writable = null, signal, onProgress }) {
  const total = duration(project);
  if (total <= 0) throw new Error('There’s nothing on the timeline yet.');
  const { width: W, height: H } = outputSize(project, height);
  const mm = mediaMap(project);
  const lay = layout(project, mm);
  const frames = Math.max(1, Math.ceil(total * fps));

  onProgress?.(0, 'Checking this browser…');
  const enc = await pickVideoEncoder(W, H);
  if (!enc) throw new NoEncoderError(noEncoderReason());

  onProgress?.(0, 'Mixing sound…');
  const mix = await mixAudio(project, lib, total, signal);

  const canvas = new OffscreenCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const target = writable ? new StreamTarget(writable, { chunked: true }) : new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat(writable ? {} : { fastStart: 'in-memory' }), target });
  const video = new CanvasSource(canvas, {
    codec: enc.codec, bitrate: height >= 1000 ? QUALITY_HIGH : QUALITY_MEDIUM, keyFrameInterval: 2,
    ...(enc.hardwareAcceleration ? { hardwareAcceleration: enc.hardwareAcceleration } : {}),
  });
  output.addVideoTrack(video, { frameRate: fps });
  let audio = null;
  if (mix) {
    await ensureAacEncoder();
    audio = new AudioBufferSource({ codec: 'aac', bitrate: QUALITY_HIGH });
    output.addAudioTrack(audio);
  }
  await output.start();

  // Pre-load photos.
  const images = new Map();
  for (const e of lay) if (e.media?.kind === 'image') images.set(e.media.id, await lib.imageAsync(e.media));

  let audioSent = 0;
  const sendAudioUpTo = async t => {
    if (!audio || !mix) return;
    const upto = Math.min(mix.length, Math.ceil(t * RATE));
    if (upto - audioSent < RATE && upto < mix.length) return;
    if (upto > audioSent) { await audio.add(sliceBuffer(mix, audioSent, upto)); audioSent = upto; }
  };

  let k = 0;
  const label = () => `Rendering ${Math.round((k / frames) * 100)}%`;
  const drawFrame = async (layer, T) => {
    const titles = project.text.filter(x => T >= x.start && T < x.start + x.dur).map(item => ({ item, local: T - item.start }));
    compose(ctx, W, H, { background: project.background, layer, titles });
    await video.add(T, 1 / fps);
    await sendAudioUpTo(T + 1);
    k++;
    if (k % 6 === 0) onProgress?.(k / frames, label());
    if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
  };

  for (const e of lay) {
    const first = Math.max(k, Math.ceil(e.start * fps - 1e-6));
    const last = Math.min(frames, Math.ceil(e.end * fps - 1e-6));
    if (last <= first) continue;
    const len = clipLen(e.clip, e.media);
    if (e.media?.kind === 'video' && lib.input(e.media)) {
      const track = await lib.input(e.media).getPrimaryVideoTrack();
      if (track && await track.canDecode()) {
        const times = [];
        for (let f = first; f < last; f++) times.push(Math.min(e.clip.out - 0.001, e.clip.in + (f / fps - e.start)));
        const sink = new CanvasSink(track, { poolSize: 2 });
        let i = 0;
        for await (const w of sink.canvasesAtTimestamps(times)) {
          const T = (first + i) / fps;
          const layer = w ? { source: w.canvas, sw: w.canvas.width, sh: w.canvas.height, clip: e.clip, local: T - e.start, len } : null;
          await drawFrame(layer, T);
          i++;
        }
        continue;
      }
    }
    const img = e.media?.kind === 'image' ? images.get(e.media.id) : null;
    for (let f = first; f < last; f++) {
      const T = f / fps;
      const layer = img ? { source: img, sw: img.width, sh: img.height, clip: e.clip, local: T - e.start, len } : null;
      await drawFrame(layer, T);
    }
  }
  // Titles or music running past the last clip.
  while (k < frames) await drawFrame(null, k / fps);

  onProgress?.(1, 'Finishing…');
  video.close();
  if (audio) { await sendAudioUpTo(total + 1); if (audioSent < mix.length) await audio.add(sliceBuffer(mix, audioSent, mix.length)); audio.close(); }
  await output.finalize();
  if (writable) return {};
  return { blob: new Blob([target.buffer], { type: 'video/mp4' }), width: W, height: H };
}

export { fadeAt };
