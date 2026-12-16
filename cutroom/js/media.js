// Reading media: probing, thumbnails, waveform. Files are read lazily from
// disk (BlobSource), so multi-gigabyte files never get loaded into memory.
import {
  Input, BlobSource, ALL_FORMATS, CanvasSink, AudioSampleSink, EncodedPacketSink,
  MP4, QTFF, WEBM, MATROSKA, MP3, WAVE, OGG, FLAC, ADTS, MPEG_TS,
  Mp4OutputFormat, MovOutputFormat, WebMOutputFormat, MkvOutputFormat, Mp3OutputFormat,
  WavOutputFormat, OggOutputFormat, FlacOutputFormat, AdtsOutputFormat,
} from 'mediabunny';
import { DOLBY, ensureDolby } from './codecs.js';

export const ACCEPT = 'video/*,audio/*,.mp4,.m4v,.mov,.webm,.mkv,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.ts,.mts';

export class MediaFile {
  constructor(file) {
    this.file = file;
    this.input = new Input({ source: new BlobSource(file, { maxCacheSize: 32 * 1024 * 1024 }), formats: ALL_FORMATS });
    this.info = null;
  }

  async probe() {
    const input = this.input;
    if (!(await input.canRead())) throw new Error('This file type isn’t supported. Try MP4, MOV, MKV, WebM, MP3, WAV or M4A.');
    const format = await input.getFormat();
    const video = await input.getPrimaryVideoTrack();
    const audio = await input.getPrimaryAudioTrack();
    if (!video && !audio) throw new Error('No video or audio was found in this file.');

    let duration = await input.getDurationFromMetadata().catch(() => null);
    if (!Number.isFinite(duration) || duration <= 0) duration = await input.computeDuration();

    // Movies often carry several audio tracks (languages, commentary).
    const audioTracks = [];
    for (const t of await input.getAudioTracks()) {
      const codec = await t.getCodec();
      audioTracks.push({
        id: t.id,
        codec,
        language: await t.getLanguageCode().catch(() => 'und'),
        name: await t.getName().catch(() => null),
        channels: await t.getNumberOfChannels().catch(() => 0),
        track: t,
      });
    }
    if (audioTracks.some(t => DOLBY.has(t.codec))) await ensureDolby();

    const info = {
      formatName: format.name,
      format,
      hasVideo: !!video,
      hasAudio: !!audio,
      duration,
      videoCodec: video ? await video.getCodec() : null,
      audioCodec: audio ? await audio.getCodec() : null,
      primaryVideoId: video?.id ?? null,
      primaryAudioId: audio?.id ?? null,
      audioTracks,
      width: video ? await video.getDisplayWidth() : 0,
      height: video ? await video.getDisplayHeight() : 0,
      fps: 30,
      canDecodeVideo: false,
      canDecodeAudio: false,
    };
    if (video) {
      try {
        const stats = await video.computePacketStats(120);
        if (Number.isFinite(stats.averagePacketRate) && stats.averagePacketRate > 1 && stats.averagePacketRate < 240) {
          info.fps = stats.averagePacketRate;
        }
        info.videoBitrate = stats.averageBitrate;
      } catch { /* keep default */ }
      info.canDecodeVideo = await video.canDecode().catch(() => false);
    }
    if (audio) info.canDecodeAudio = await audio.canDecode().catch(() => false);
    for (const t of audioTracks) t.canDecode = await t.track.canDecode().catch(() => false);
    this.videoTrack = video;
    this.audioTrack = audio;
    this.info = info;
    return info;
  }

  /**
   * Yields { index, time, url } thumbnails across the whole file.
   * Uses WebCodecs decoding when possible, else falls back to seeking a <video>.
   */
  async *thumbnails(count, { height = 72, signal } = {}) {
    const { duration } = this.info;
    const times = Array.from({ length: count }, (_, i) => Math.min(duration - 0.05, (i + 0.5) * (duration / count)));
    if (this.info.canDecodeVideo) {
      try {
        // Snap each slot to its nearest earlier key frame, so each thumbnail
        // decodes a single frame even in very long files.
        const packets = new EncodedPacketSink(this.videoTrack);
        const keyTimes = [];
        for (const t of times) {
          const kp = await packets.getKeyPacket(t, { metadataOnly: true }).catch(() => null);
          keyTimes.push(kp ? kp.timestamp : t);
        }
        const sink = new CanvasSink(this.videoTrack, { height, fit: 'contain', poolSize: 2 });
        let i = 0;
        const unique = [...new Set(keyTimes)].sort((a, b) => a - b);
        for await (const wrapped of sink.canvasesAtTimestamps(unique)) {
          if (signal?.aborted) return;
          const key = unique[i++];
          const url = wrapped ? await canvasToUrl(wrapped.canvas) : null;
          // Every slot that uses this key frame gets the same picture.
          for (let s = 0; s < keyTimes.length; s++) {
            if (keyTimes[s] === key) yield { index: s, time: times[s], url };
          }
        }
        return;
      } catch (err) {
        console.warn('Thumbnail decode failed, falling back to <video> seeking', err);
      }
    }
    yield* this.thumbnailsViaVideoElement(times, height, signal);
  }

  async *thumbnailsViaVideoElement(times, height, signal) {
    const url = URL.createObjectURL(this.file);
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.src = url;
    try {
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('cannot play')); });
      const w = Math.round(height * (v.videoWidth / v.videoHeight || 16 / 9));
      const c = document.createElement('canvas');
      c.width = w; c.height = height;
      const ctx = c.getContext('2d');
      for (let i = 0; i < times.length; i++) {
        if (signal?.aborted) return;
        await new Promise(res => { v.onseeked = res; v.currentTime = times[i]; setTimeout(res, 1500); });
        ctx.drawImage(v, 0, 0, w, height);
        yield { index: i, time: times[i], url: await canvasToUrl(c) };
      }
    } catch {
      /* no thumbnails available */
    } finally {
      v.removeAttribute('src'); v.load();
      URL.revokeObjectURL(url);
    }
  }

  /** Coarse peak levels (0..1) for a waveform, in `buckets` slices. Calls onPartial as it goes. */
  async waveform(buckets, { signal, onPartial } = {}) {
    if (!this.audioTrack || !this.info.canDecodeAudio) return null;
    const { duration } = this.info;
    const peaks = new Float32Array(buckets);
    const sink = new AudioSampleSink(this.audioTrack);
    let scratch = new Float32Array(0);
    let lastReport = performance.now();
    for await (const sample of sink.samples()) {
      if (signal?.aborted) { sample.close(); return null; }
      const frames = sample.numberOfFrames;
      if (scratch.length < frames) scratch = new Float32Array(frames);
      sample.copyTo(scratch, { planeIndex: 0, format: 'f32-planar' });
      const t0 = sample.timestamp, rate = sample.sampleRate;
      const step = Math.max(1, Math.floor(frames / 64));
      for (let f = 0; f < frames; f += step) {
        const b = Math.min(buckets - 1, Math.floor(((t0 + f / rate) / duration) * buckets));
        if (b < 0) continue;
        const v = Math.abs(scratch[f]);
        if (v > peaks[b]) peaks[b] = v;
      }
      sample.close();
      if (onPartial && performance.now() - lastReport > 250) { lastReport = performance.now(); onPartial(peaks); }
    }
    let max = 0;
    for (const p of peaks) max = Math.max(max, p);
    if (max > 0) for (let i = 0; i < peaks.length; i++) peaks[i] = Math.min(1, peaks[i] / max);
    return peaks;
  }

  /** A small still at time t (for clip cards). Calls are queued by the caller. */
  async posterAt(t, height = 64) {
    if (!this.info?.canDecodeVideo) return null;
    this._posterSink ??= new CanvasSink(this.videoTrack, { height, fit: 'contain' });
    try {
      const w = await this._posterSink.getCanvas(Math.max(0, t + 0.001));
      return w ? await canvasToUrl(w.canvas) : null;
    } catch { return null; }
  }

  dispose() {
    try { this.input.dispose(); } catch { /* ignore */ }
  }
}

async function canvasToUrl(canvas) {
  if (canvas.convertToBlob) {
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.7 });
    return URL.createObjectURL(blob);
  }
  return new Promise(res => canvas.toBlob(b => res(b ? URL.createObjectURL(b) : null), 'image/jpeg', 0.7));
}

/**
 * For "Fast" export: the output container that can hold the original streams
 * untouched, so nothing is re-encoded.
 */
export function pickCopyFormat(info, audioCodec = info.audioCodec) {
  const f = info.format;
  const codecs = [info.videoCodec, audioCodec].filter(Boolean);
  let candidates;
  if (f === MP4 || f === QTFF || f === MPEG_TS) {
    candidates = info.hasVideo ? [Mp4OutputFormat, MovOutputFormat, MkvOutputFormat] : [Mp4OutputFormat, MkvOutputFormat];
    if (f === QTFF && info.videoCodec === 'prores') candidates = [MovOutputFormat];
  } else if (f === WEBM) candidates = [WebMOutputFormat, Mp4OutputFormat, MkvOutputFormat];
  else if (f === MATROSKA) candidates = info.hasVideo ? [Mp4OutputFormat, MkvOutputFormat] : [MkvOutputFormat];
  else if (f === MP3) candidates = [Mp3OutputFormat];
  else if (f === WAVE) candidates = [WavOutputFormat];
  else if (f === OGG) candidates = [OggOutputFormat];
  else if (f === FLAC) candidates = [FlacOutputFormat];
  else if (f === ADTS) candidates = [AdtsOutputFormat];
  else candidates = info.hasVideo ? [Mp4OutputFormat, MkvOutputFormat] : [Mp4OutputFormat, WavOutputFormat];

  for (const C of candidates) {
    const fmt = new C();
    const ok = codecs.every(c => fmt.getSupportedCodecs().includes(c));
    if (ok) return describe(fmt, info);
  }
  return describe(new candidates[0](), info);
}

/** For "Re-encode" export: MP4 for video, M4A for audio-only. */
export function pickEncodeFormat(info) {
  return describe(new Mp4OutputFormat(), info);
}

function describe(format, info) {
  let ext = format.fileExtension;
  if (ext === '.mp4' && !info.hasVideo) ext = '.m4a';
  return { format, ext, mime: ext === '.m4a' ? 'audio/mp4' : format.mimeType };
}

export function describeMedia(info) {
  const bits = [];
  if (info.hasVideo) bits.push(`${info.width}×${info.height}`, `${Math.round(info.fps * 100) / 100} fps`, (info.videoCodec || '?').toUpperCase());
  if (info.hasAudio) {
    const a = info.audioTracks.find(t => t.id === info.primaryAudioId);
    bits.push(`${(info.audioCodec || 'audio').toUpperCase().replace('PCM-', 'PCM ')}${a?.channels > 2 ? ` ${a.channels === 6 ? '5.1' : a.channels === 8 ? '7.1' : a.channels + 'ch'}` : ''}`);
    if (info.audioTracks.length > 1) bits.push(`${info.audioTracks.length} audio tracks`);
  }
  return bits.join(' · ');
}

export function audioTrackLabel(t, i) {
  const lang = t.language && t.language !== 'und' ? (languageName(t.language) || t.language.toUpperCase()) : `Track ${i + 1}`;
  const ch = t.channels === 6 ? '5.1' : t.channels === 8 ? '7.1' : t.channels === 2 ? 'stereo' : t.channels === 1 ? 'mono' : '';
  return [lang, t.name, (t.codec || '').toUpperCase(), ch].filter(Boolean).join(' · ');
}

function languageName(code) {
  try {
    const map = { eng: 'en', spa: 'es', fra: 'fr', fre: 'fr', deu: 'de', ger: 'de', ita: 'it', por: 'pt', jpn: 'ja', kor: 'ko', zho: 'zh', chi: 'zh', rus: 'ru', ara: 'ar', hin: 'hi', nld: 'nl', dut: 'nl', swe: 'sv', pol: 'pl', tur: 'tr' };
    return new Intl.DisplayNames([navigator.language || 'en'], { type: 'language' }).of(map[code] || code);
  } catch { return null; }
}
