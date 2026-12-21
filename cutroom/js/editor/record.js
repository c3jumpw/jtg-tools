// Fallback export for browsers that can't encode video directly (WebCodecs
// missing or blocked): plays the project in the preview at full size and records
// it with the browser's MediaRecorder. Takes as long as the video itself.
import { Input, BlobSource, ALL_FORMATS, Output, BufferTarget, Mp4OutputFormat, WebMOutputFormat, Conversion } from 'mediabunny';
import { duration } from './model.js';
import { outputSize } from './render.js';

const TYPES = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1.640028,opus',
  'video/mp4;codecs=avc1,mp4a',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

/** The file type this browser can record, or null if recording isn't possible. */
export function recordType() {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
  if (typeof AudioContext === 'undefined') return null;
  return TYPES.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) || null;
}

const wait = ms => new Promise(r => setTimeout(r, ms));

/**
 * @param opts { preview, project, height, fps, signal, onProgress(fraction, label) }
 * @returns { blob, width, height, ext }
 */
export async function recordProject({ preview, project, height = 1080, fps = 30, signal, onProgress }) {
  const type = recordType();
  if (!type) throw new Error('This browser can’t record video either.');
  const total = duration(project);
  const { width: W, height: H } = outputSize(project, height);
  const mp4 = type.startsWith('video/mp4');
  preview.pause();

  const stream = await preview.startCapture(W, H, fps);
  const chunks = [];
  let rec;
  const onVisibility = () => {
    if (!rec || rec.state === 'inactive') return;
    if (document.hidden) { preview.pause(); if (rec.state === 'recording') rec.pause(); }
    else if (rec.state === 'paused') { rec.resume(); preview.play(); }
  };
  try {
    // Get the first frame and sound ready before the recorder starts.
    preview.seek(0);
    await wait(900);
    if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');

    const bits = H >= 1000 ? 10_000_000 : H >= 700 ? 6_000_000 : 3_000_000;
    rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bits, audioBitsPerSecond: 192_000 });
    rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
    const stopped = new Promise((resolve, reject) => {
      rec.onstop = resolve;
      rec.onerror = e => reject(e.error || new Error('Recording failed.'));
    });
    document.addEventListener('visibilitychange', onVisibility);

    const done = new Promise(resolve => {
      const onTime = () => {
        const f = Math.min(1, preview.t / total);
        const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
        onProgress?.(f * 0.97, document.hidden
          ? 'Paused: bring this tab back to the front to keep recording'
          : `Recording ${fmt(preview.t)} of ${fmt(total)} · keep this tab open in front`);
      };
      const onEnded = () => { preview.removeEventListener('time', onTime); preview.removeEventListener('ended', onEnded); resolve(); };
      preview.addEventListener('time', onTime);
      preview.addEventListener('ended', onEnded);
      signal?.addEventListener('abort', onEnded, { once: true });
    });

    rec.start(1000);
    await preview.play();
    await done;
    await wait(300);
    if (rec.state !== 'inactive') rec.stop();
    await stopped;
    if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
  } finally {
    document.removeEventListener('visibilitychange', onVisibility);
    if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { /* ignore */ } }
    preview.pause();
    preview.stopCapture();
  }

  let blob = new Blob(chunks, { type: mp4 ? 'video/mp4' : 'video/webm' });
  if (blob.size < 1000) throw new Error('The recording came out empty. Keep this tab in front while it records, then try again.');
  onProgress?.(0.98, 'Finishing…');
  blob = await tidy(blob, mp4).catch(() => blob);
  return { blob, width: W, height: H, ext: mp4 ? 'mp4' : 'webm' };
}

/**
 * Recorded files have no length written in them, so some players can't seek.
 * Copy them into a fresh file (no re-encoding) that has one.
 */
async function tidy(blob, mp4) {
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const tracks = await input.getTracks();
  const target = new BufferTarget();
  const output = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: 'in-memory' }) : new WebMOutputFormat(), target });
  const conv = await Conversion.init({ input, output, showWarnings: false, video: { forceTranscode: false }, audio: { forceTranscode: false } });
  if (!conv.isValid || conv.discardedTracks.length || conv.utilizedTracks.length !== tracks.length) return blob;
  await conv.execute();
  return target.buffer ? new Blob([target.buffer], { type: blob.type }) : blob;
}
