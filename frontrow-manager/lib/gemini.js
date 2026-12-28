/* Gemini writing help: short pieces only (titles, summaries, messages to
 * clients, reply drafts, tidied notes). Whole update pages are written
 * outside the Manager from the composer's Copy prompt.
 *
 * "Paused" is a normal state, not an error. It means one of:
 *   - GEMINI_API_KEY is not set,
 *   - GEMINI_PAUSED=1 is set (a switch to turn it off without removing the
 *     key), or
 *   - Google answers in a way that means billing or quota.
 * A rejected key is reported separately, with Google's reason, so a super
 * admin can fix it (Settings → AI drafting → Test the key).
 */

import { opens } from './parts.js';
import { MODEL_LEVELS, modelLevel } from '../js/prompts.js';

export const DEFAULT_MODEL = modelLevel('standard').model;
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
// How long each level may take, and how much it may write (thinking
// included). Writing help is short; Premium thinks longer.
const LIMITS = {
  free: { timeoutMs: 30000, maxOutputTokens: 4096 },
  standard: { timeoutMs: 45000, maxOutputTokens: 8192 },
  premium: { timeoutMs: 90000, maxOutputTokens: 8192 }
};

/** The model each level uses: GEMINI_MODEL_<LEVEL> wins; GEMINI_MODEL (the
 *  old single setting) still sets Standard; otherwise the default in
 *  js/prompts.js. */
export function levelModels(env = process.env) {
  return MODEL_LEVELS.map((l) => ({
    id: l.id,
    label: l.label,
    model: String(env[`GEMINI_MODEL_${l.id.toUpperCase()}`] || (l.id === 'standard' && env.GEMINI_MODEL) || l.model).trim()
  }));
}

export function geminiConfig(env = process.env, level = 'standard') {
  // Trim, and drop quotes pasted around the value: both make Google reject a good key.
  const key = String(env.GEMINI_API_KEY || '').trim().replace(/^(['"])(.*)\1$/, '$2');
  const forcedOff = /^(1|true|yes|on)$/i.test(String(env.GEMINI_PAUSED || '').trim());
  const lv = levelModels(env).find((l) => l.id === level) || levelModels(env).find((l) => l.id === 'standard');
  return {
    key,
    model: lv.model,
    level: lv.id,
    available: Boolean(key) && !forcedOff,
    reason: !key ? 'no_key' : forcedOff ? 'switched_off' : null
  };
}

/** Google's reason code from an error body (e.g. API_KEY_INVALID). */
export function errorReason(bodyText) {
  try {
    const e = JSON.parse(bodyText).error || {};
    const info = (e.details || []).find((d) => d && d.reason);
    return (info && info.reason) || e.status || '';
  } catch { return ''; }
}

/** Distinguishes "the key is wrong", "the subscription is paused" and "something broke". */
export function classifyFailure(status, bodyText) {
  const body = String(bodyText || '');
  if (status === 401 || /API_KEY_INVALID|ACCESS_TOKEN_TYPE_UNSUPPORTED|API key not valid|API_KEY_SERVICE_BLOCKED/i.test(body)) return 'key';
  if (status === 404 && /models\/|is not found|NOT_FOUND/i.test(body)) return 'model';
  if (status === 429) return 'paused';
  if (/RESOURCE_EXHAUSTED|quota|billing|BILLING_DISABLED|SERVICE_DISABLED|has not been used|is disabled|suspended/i.test(body)) return 'paused';
  if (status === 403 && /PERMISSION_DENIED|API_KEY|api key/i.test(body)) return 'paused';
  if (status === 400 && /API key not valid|API_KEY_INVALID|expired/i.test(body)) return 'paused';
  return 'error';
}

/**
 * Asks Gemini for someone, if the Gemini switch is on for them (lib/parts.js).
 * Every use of Gemini in MKC Core goes through here (test/parts.test.js
 * checks), and with the switch off nothing is sent to Google at all.
 */
export async function askFor(session, prompt, opts = {}) {
  if (!opens(session, 'gemini')) return { ok: false, paused: true, off: true, message: 'Gemini isn’t switched on for you. A super admin can switch it on in Team.' };
  return askGemini(prompt, opts);
}

/**
 * Asks Gemini for a short piece of writing (a title, a summary, a message to
 * a client, a reply draft, tidied notes). Full pages are never generated
 * here: the composer's Copy prompt is for those.
 * @returns {Promise<{ok:true, text:string, model:string} | {ok:false, paused:boolean, keyProblem?:boolean, message:string}>}
 */
export async function askGemini(prompt, { env = process.env, fetchImpl = fetch, level = 'standard', timeoutMs, maxOutputTokens } = {}) {
  const cfg = geminiConfig(env, level);
  const lim = LIMITS[cfg.level] || LIMITS.standard;
  timeoutMs = timeoutMs || lim.timeoutMs;
  if (!cfg.available) {
    return { ok: false, paused: true, message: cfg.reason === 'switched_off'
      ? 'Gemini writing help is switched off for now.'
      : 'Gemini writing help isn’t set up (no GEMINI_API_KEY).' };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${ENDPOINT}/${encodeURIComponent(cfg.model)}:generateContent`, {
      method: 'POST',
      signal: ctrl.signal,
      // Key in a header rather than the URL, so it never lands in request logs.
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.5, maxOutputTokens: maxOutputTokens || lim.maxOutputTokens }
      })
    });
  } catch (e) {
    clearTimeout(timer);
    const timedOut = e && e.name === 'AbortError';
    return { ok: false, paused: false, message: timedOut ? 'Gemini took too long to answer. Try again.' : 'Could not reach Gemini. Try again.' };
  }
  clearTimeout(timer);
  const bodyText = await res.text();
  if (!res.ok) {
    const kind = classifyFailure(res.status, bodyText);
    const reason = errorReason(bodyText);
    console.error('gemini failed', res.status, cfg.model, bodyText.slice(0, 300));
    if (kind === 'key') {
      return { ok: false, paused: false, keyProblem: true, message: `Google rejected the Gemini key (${res.status}${reason ? ` ${reason}` : ''}). A super admin can test it in Settings → AI drafting.` };
    }
    if (kind === 'model') {
      return { ok: false, paused: false, message: `The ${cfg.level} model (${cfg.model}) isn’t available to this key. A super admin can choose another level in Settings → AI drafting.` };
    }
    return kind === 'paused'
      ? { ok: false, paused: true, message: 'Gemini is unavailable on the current Google plan or billing. A super admin can check Settings → AI drafting.' }
      : { ok: false, paused: false, message: `Gemini returned an error (${res.status}${reason ? ` ${reason}` : ''}). Try again.` };
  }
  let data;
  try { data = JSON.parse(bodyText); } catch { data = null; }
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && Array.isArray(cand.content.parts)
    ? cand.content.parts.map((p) => p.text || '').join('').trim()
    : '';
  if (!text) {
    const why = cand && cand.finishReason ? ` (${cand.finishReason})` : '';
    return { ok: false, paused: false, message: `Gemini didn’t write anything${why}. Try again.` };
  }
  return { ok: true, text, model: cfg.model };
}

/** Settings → AI drafting → Test the key. Lists the models the key can use
 *  (a free call) and says, for each level, whether its model is there. The
 *  key itself never leaves the server. */
export async function testGeminiKey({ env = process.env, fetchImpl = fetch } = {}) {
  const cfg = geminiConfig(env);
  const levels = levelModels(env);
  if (!cfg.key) return { ok: false, status: null, reason: 'NO_KEY', message: 'GEMINI_API_KEY isn’t set on this Vercel project.', levels };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const names = [];
    let page = '';
    for (let i = 0; i < 5; i++) {
      const res = await fetchImpl(`${ENDPOINT}?pageSize=1000${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`, {
        headers: { 'x-goog-api-key': cfg.key }, signal: ctrl.signal
      });
      const text = await res.text();
      if (!res.ok) {
        const reason = errorReason(text);
        const hint = res.status === 401 || /API_KEY|ACCESS_TOKEN_TYPE/.test(reason)
          ? 'Google doesn’t accept this key. Create a new key in Google AI Studio (API keys), make sure its API restriction is “Gemini API”, paste the whole key into GEMINI_API_KEY on the mkc-core Vercel project, and redeploy.'
          : 'Google answered with an error. Check the key’s project has the Gemini API turned on.';
        return { ok: false, status: res.status, reason, message: hint, levels };
      }
      const data = JSON.parse(text || '{}');
      for (const m of data.models || []) names.push(String(m.name || '').replace(/^models\//, ''));
      page = data.nextPageToken || '';
      if (!page) break;
    }
    return {
      ok: true, status: 200, reason: '', message: `The key works: Google lists ${names.length} models for it.`,
      levels: levels.map((l) => ({ ...l, available: names.includes(l.model) }))
    };
  } catch (e) {
    return { ok: false, status: null, reason: e && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', message: 'Couldn’t reach Google. Try again in a minute.', levels };
  } finally {
    clearTimeout(timer);
  }
}
