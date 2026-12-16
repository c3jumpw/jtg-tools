// CutRoom AI: asks Google Gemini to suggest clips.
//
// Runs as a Vercel function so the Gemini key never reaches the browser.
// Settings (Vercel → Project → Settings → Environment Variables):
//   GEMINI_API_KEY          required. Google AI Studio key.
//   CUTROOM_AI_PASSCODE     required. The passcode people type to use AI features.
//   GEMINI_MODEL            optional. Model to try first (falls back to known models).
//   CUTROOM_ALLOWED_ORIGINS optional. Comma-separated sites allowed to call this.
//
// The browser sends either a compressed audio extract (base64, up to ~3.5 MB)
// or a public YouTube link, plus a short brief. The reply is a list of clips
// with start/end in seconds.
import { createHash, timingSafeEqual } from 'node:crypto';

const DEFAULT_ORIGINS = [
  'https://cutroom.mkcworkspace.com',
  'https://jtg-tools.mkcworkspace.com',
  'https://c3jumpw.github.io',
];
const MODELS = [process.env.GEMINI_MODEL, 'gemini-3.7-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-2.5-flash']
  .filter(Boolean)
  .filter((m, i, a) => a.indexOf(m) === i);
const API = 'https://generativelanguage.googleapis.com/v1beta/models';
let workingModel = null; // remembered per running instance, so a missing model isn't retried every time

// ---- wrong-passcode lockout (per running instance; see README) -----------
const failures = new Map(); // ip -> { count, until }
const LOCK_AFTER = 5;

function lockedFor(ip) {
  const f = failures.get(ip);
  if (!f || !f.until) return 0;
  const left = f.until - Date.now();
  return left > 0 ? left : 0;
}

function recordFailure(ip) {
  const f = failures.get(ip) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= LOCK_AFTER) {
    // 15 min, then 30, 60, ... capped at 24 h
    const minutes = Math.min(24 * 60, 15 * 2 ** (f.count - LOCK_AFTER));
    f.until = Date.now() + minutes * 60_000;
  }
  failures.set(ip, f);
  if (failures.size > 5000) failures.delete(failures.keys().next().value);
}

const digest = s => createHash('sha256').update(String(s ?? '')).digest();
function passcodeOk(given) {
  const expected = process.env.CUTROOM_AI_PASSCODE;
  if (!expected) return false;
  return timingSafeEqual(digest(given), digest(expected));
}

// ---- helpers ---------------------------------------------------------------
function allowedOrigins() {
  const extra = (process.env.CUTROOM_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  return new Set([...DEFAULT_ORIGINS, ...extra]);
}

function cors(req, res) {
  const origin = req.headers.origin;
  if (origin && (allowedOrigins().has(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
  }
}

const send = (res, status, body) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

/** "1:02:03.5", "02:03", "83.4" or a number -> seconds */
export function toSeconds(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(':');
  if (parts.length > 3 || parts.some(p => p === '' || isNaN(Number(p)))) return null;
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0);
}

const YT_RE = /^https:\/\/(www\.|m\.)?(youtube\.com\/(watch\?v=|shorts\/|live\/)|youtu\.be\/)[\w-]{6,}/i;

export function buildPrompt({ kind, brief, count, minLen, maxLen, part, parts, partDuration }) {
  const what = kind === 'youtube' ? 'video' : 'recording';
  const lines = [
    `You help a marketing team find the best moments in a ${what} to cut into short clips.`,
    `Goal: ${brief || 'the strongest, most engaging moments for social media'}.`,
    `Find up to ${count} moments. Each must be between ${minLen} and ${maxLen} seconds long.`,
    'Start and end each moment at a natural boundary: complete sentences or a complete beat of action, never mid-word.',
    'Each moment should make sense on its own, without the rest of the video.',
  ];
  if (kind === 'audio' && parts > 1) {
    lines.push(`This audio is part ${part} of ${parts} of a longer recording and lasts about ${Math.round(partDuration / 60)} minutes. Give times relative to the start of this part.`);
  }
  lines.push(
    'Times must be in MM:SS or H:MM:SS format.',
    'Reply with JSON only, in this shape:',
    '{"clips":[{"start":"MM:SS","end":"MM:SS","title":"short punchy title, at most 8 words","why":"one sentence on why it works","quote":"the key line spoken, if any"}]}',
    'Order the clips from strongest to weakest. If nothing fits, reply {"clips":[]}.',
  );
  return lines.join('\n');
}

export function parseClips(text, { offset = 0, limit = Infinity, minLen = 1, maxLen = 3600 } = {}) {
  let t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const i = t.indexOf('{');
  const j = t.lastIndexOf('}');
  if (i < 0 || j < i) return [];
  let data;
  try { data = JSON.parse(t.slice(i, j + 1)); } catch { return []; }
  const list = Array.isArray(data) ? data : Array.isArray(data.clips) ? data.clips : [];
  const out = [];
  for (const c of list) {
    const s = toSeconds(c.start), e = toSeconds(c.end);
    if (s == null || e == null || e <= s) continue;
    const len = e - s;
    if (len < Math.max(0.5, minLen * 0.5) || len > maxLen * 2) continue;
    out.push({
      start: Math.round((s + offset) * 100) / 100,
      end: Math.round((e + offset) * 100) / 100,
      title: String(c.title || '').slice(0, 120),
      why: String(c.why || '').slice(0, 400),
      quote: String(c.quote || '').slice(0, 400),
    });
    if (out.length >= limit) break;
  }
  return out;
}

async function callGemini(parts, { mediaResolutionLow }) {
  let lastErr = null;
  const order = workingModel ? [workingModel, ...MODELS.filter(m => m !== workingModel)] : MODELS;
  for (const model of order) {
    const generationConfig = { responseMimeType: 'application/json', temperature: 0.4 };
    if (mediaResolutionLow) generationConfig.mediaResolution = 'MEDIA_RESOLUTION_LOW';
    const r = await fetch(`${API}/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig }),
    });
    const body = await r.json().catch(() => ({}));
    if (r.ok) {
      const text = (body.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('');
      workingModel = model;
      return { text, model, finish: body.candidates?.[0]?.finishReason };
    }
    const msg = body?.error?.message || `HTTP ${r.status}`;
    lastErr = Object.assign(new Error(msg), { status: r.status });
    // Unknown or retired model: try the next one.
    if (r.status === 404 || /not found|not supported|is not available/i.test(msg)) continue;
    // Older models may not know the media resolution setting.
    if (r.status === 400 && mediaResolutionLow && /media_?resolution/i.test(msg)) {
      return callGemini(parts, { mediaResolutionLow: false });
    }
    throw lastErr;
  }
  throw lastErr || new Error('No Gemini model available');
}

function friendly(err, kind) {
  const m = err.message || '';
  if (err.status === 429) return 'Gemini is busy or this key reached its limit. Wait a minute and try again.';
  if (err.status === 403 || /API key/i.test(m)) return 'The Gemini key was refused. Check GEMINI_API_KEY in the Vercel project settings.';
  if (kind === 'youtube' && /private|unlisted|unavailable|not accessible|could not be processed/i.test(m)) {
    return 'Gemini couldn’t open that YouTube video. It has to be public (not private or unlisted).';
  }
  if (/too long|exceeds|token/i.test(m)) return 'That video is too long for one pass. Try a shorter video.';
  return `Gemini couldn’t finish: ${m.slice(0, 200)}`;
}

// ---- handler ---------------------------------------------------------------
export default async function handler(req, res) {
  cors(req, res);
  if (req.method === 'OPTIONS') { res.statusCode = 204; return res.end(); }
  if (req.method !== 'POST') return send(res, 405, { error: 'Use POST.' });

  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim() || 'unknown';
  const wait = lockedFor(ip);
  if (wait) return send(res, 429, { error: `Too many wrong passcodes. Try again in ${Math.ceil(wait / 60000)} minutes.`, locked: true });

  if (!process.env.GEMINI_API_KEY || !process.env.CUTROOM_AI_PASSCODE) {
    return send(res, 503, { error: 'AI isn’t set up yet: GEMINI_API_KEY or CUTROOM_AI_PASSCODE is missing in the Vercel project settings.' });
  }

  let body;
  try { body = await readBody(req); } catch { return send(res, 400, { error: 'Bad request.' }); }

  if (!passcodeOk(body.passcode)) {
    recordFailure(ip);
    await sleep(900);
    return send(res, 401, { error: 'That passcode isn’t right.', wrongPasscode: true });
  }
  failures.delete(ip);

  if (body.action === 'check') return send(res, 200, { ok: true });
  if (body.action !== 'suggest') return send(res, 400, { error: 'Unknown action.' });

  const src = body.source || {};
  const brief = String(body.brief || '').slice(0, 600);
  const count = Math.min(30, Math.max(1, Number(body.count) || 8));
  const minLen = Math.min(600, Math.max(3, Number(body.minLen) || 15));
  const maxLen = Math.min(1800, Math.max(minLen + 1, Number(body.maxLen) || 60));
  let mediaPart, kind;

  if (src.type === 'youtube') {
    if (!YT_RE.test(String(src.url || ''))) return send(res, 400, { error: 'That doesn’t look like a YouTube video link.' });
    kind = 'youtube';
    mediaPart = { fileData: { fileUri: String(src.url) } };
  } else if (src.type === 'audio') {
    const data = String(src.data || '');
    if (!data || data.length > 4_300_000) return send(res, 413, { error: 'Audio part too large.' });
    const mime = /^audio\/(mp3|mpeg|aac|wav|ogg|flac)$/.test(src.mime) ? src.mime : 'audio/mp3';
    kind = 'audio';
    mediaPart = { inlineData: { mimeType: mime, data } };
  } else {
    return send(res, 400, { error: 'Nothing to analyze.' });
  }

  const prompt = buildPrompt({
    kind, brief, count, minLen, maxLen,
    part: Number(src.part) || 1, parts: Number(src.parts) || 1, partDuration: Number(src.duration) || 0,
  });

  try {
    const { text, model, finish } = await callGemini([mediaPart, { text: prompt }], { mediaResolutionLow: kind === 'youtube' });
    const clips = parseClips(text, { offset: Number(src.offset) || 0, limit: count, minLen, maxLen });
    return send(res, 200, { clips, model, truncated: finish === 'MAX_TOKENS' });
  } catch (err) {
    console.error('gemini', err.status, err.message);
    return send(res, 502, { error: friendly(err, kind) });
  }
}
