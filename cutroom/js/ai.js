// AI clip suggestions (Google Gemini via the CutRoom AI function).
// The passcode and Gemini key are checked server-side; nothing secret lives here.
import { Output, Conversion, BufferTarget, Mp3OutputFormat, canEncodeAudio } from 'mediabunny';

const STORE_KEY = 'cutroom.ai.passcode';
const CHUNK_SECONDS = 10 * 60;   // ~2.4 MB of 32 kbps MP3 per request
const OVERLAP = 20;              // so a moment on a boundary isn't cut in half
const PARALLEL = 3;

export function endpoint() {
  if (window.CUTROOM_AI_ENDPOINT) return window.CUTROOM_AI_ENDPOINT;
  const h = location.hostname;
  if (h === 'cutroom.mkcworkspace.com' || h.endsWith('.vercel.app')) return '/api/ai';
  return 'https://cutroom.mkcworkspace.com/api/ai';
}

export function savedPasscode() {
  try { return sessionStorage.getItem(STORE_KEY) || localStorage.getItem(STORE_KEY) || ''; } catch { return ''; }
}
export function savePasscode(code, remember) {
  try {
    sessionStorage.setItem(STORE_KEY, code);
    if (remember) localStorage.setItem(STORE_KEY, code); else localStorage.removeItem(STORE_KEY);
  } catch { /* storage blocked */ }
}
export function forgetPasscode() {
  try { sessionStorage.removeItem(STORE_KEY); localStorage.removeItem(STORE_KEY); } catch { /* ignore */ }
}

async function post(body, signal) {
  let r;
  try {
    r = await fetch(endpoint(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new Error('Couldn’t reach the CutRoom AI service. Check your internet connection and try again.');
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw Object.assign(new Error(data.error || `The AI request failed (${r.status}).`), {
      status: r.status, wrongPasscode: !!data.wrongPasscode, locked: !!data.locked,
    });
  }
  return data;
}

export const checkPasscode = (passcode, signal) => post({ action: 'check', passcode }, signal);

let mp3Ready = null;
function ensureMp3Encoder() {
  mp3Ready ??= (async () => {
    if (await canEncodeAudio('mp3').catch(() => false)) return;
    const m = await import('../vendor/mediabunny-mp3-encoder.min.js');
    m.registerMp3Encoder();
  })().catch(err => { mp3Ready = null; throw err; });
  return mp3Ready;
}

/** Small mono MP3 of [start, end) of the chosen audio track. */
async function extractAudio(media, audioTrackId, start, end, signal) {
  await ensureMp3Encoder();
  const output = new Output({ format: new Mp3OutputFormat(), target: new BufferTarget() });
  const conversion = await Conversion.init({
    input: media.input,
    output,
    trim: { start, end },
    tracks: 'all',
    video: { discard: true },
    audio: t => (t.id === audioTrackId
      ? { codec: 'mp3', numberOfChannels: 1, sampleRate: 16000, bitrate: 32000, forceTranscode: true }
      : { discard: true }),
    showWarnings: false,
  });
  if (!conversion.isValid) throw new Error('This browser can’t read this file’s sound, so Gemini has nothing to listen to.');
  const abort = () => conversion.cancel();
  signal?.addEventListener('abort', abort, { once: true });
  try { await conversion.execute(); } finally { signal?.removeEventListener('abort', abort); }
  return output.target.buffer;
}

function toBase64(buffer) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(new Blob([buffer]));
  });
}

/** Keeps the strongest suggestions, drops near-duplicates from overlapping parts. */
export function mergeSuggestions(lists, count) {
  const picked = [];
  const overlaps = (a, b) => {
    const inter = Math.min(a.end, b.end) - Math.max(a.start, b.start);
    return inter > 0.5 * Math.min(a.end - a.start, b.end - b.start);
  };
  const longest = Math.max(0, ...lists.map(l => l.length));
  for (let rank = 0; rank < longest && picked.length < count; rank++) {
    for (const list of lists) {
      const c = list[rank];
      if (!c || picked.some(p => overlaps(p, c))) continue;
      picked.push({ ...c, rank: picked.length + 1 });
      if (picked.length >= count) break;
    }
  }
  return picked.sort((a, b) => a.start - b.start);
}

/**
 * Suggest clips for a local or linked file by letting Gemini listen to it.
 * onProgress({ phase, done, total }) is called as parts are prepared and analyzed.
 */
export async function suggestFromMedia({ media, audioTrackId, passcode, brief, count, minLen, maxLen, signal, onProgress }) {
  const duration = media.info.duration;
  const parts = [];
  for (let t = 0; t < duration - 1; t += CHUNK_SECONDS) {
    parts.push({ start: Math.max(0, t - (t ? OVERLAP : 0)), end: Math.min(duration, t + CHUNK_SECONDS) });
  }
  const perPart = Math.min(15, Math.max(3, Math.ceil((count / parts.length) * 1.6)));
  const results = new Array(parts.length);
  let prepared = 0, analyzed = 0;
  const report = () => onProgress?.({ prepared, analyzed, total: parts.length });
  report();

  const inFlight = new Set();
  let firstError = null;
  for (let i = 0; i < parts.length; i++) {
    if (signal?.aborted || firstError) break;
    const p = parts[i];
    const buf = await extractAudio(media, audioTrackId, p.start, p.end, signal);
    const data = await toBase64(buf);
    prepared++; report();
    const req = post({
      action: 'suggest', passcode, brief, count: perPart, minLen, maxLen,
      source: { type: 'audio', mime: 'audio/mp3', data, offset: p.start, part: i + 1, parts: parts.length, duration: p.end - p.start },
    }, signal).then(res => {
      results[i] = (res.clips || [])
        .filter(c => c.start < duration - 0.5)
        .map(c => ({ ...c, end: Math.min(c.end, duration) }));
      analyzed++; report();
    }).catch(err => { firstError ??= err; });
    inFlight.add(req);
    req.finally(() => inFlight.delete(req));
    if (inFlight.size >= PARALLEL) await Promise.race(inFlight);
  }
  await Promise.all(inFlight);
  if (signal?.aborted) throw new DOMException('Canceled', 'AbortError');
  if (firstError) throw firstError;
  return mergeSuggestions(results.filter(Boolean), count);
}

/** Suggest clips for a public YouTube video; Gemini watches it directly. */
export async function suggestFromYouTube({ url, passcode, brief, count, minLen, maxLen, duration, signal }) {
  const res = await post({ action: 'suggest', passcode, brief, count, minLen, maxLen, source: { type: 'youtube', url } }, signal);
  return (res.clips || [])
    .filter(c => !duration || c.start < duration)
    .map((c, i) => ({ ...c, end: duration ? Math.min(c.end, duration) : c.end, rank: i + 1 }))
    .sort((a, b) => a.start - b.start);
}
