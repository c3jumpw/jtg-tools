/* Gemini drafting for portal pages.
 *
 * The subscription is paused at the time of writing, so "paused" is a normal,
 * expected state rather than an error. Three things mean paused:
 *   - GEMINI_API_KEY is not set,
 *   - GEMINI_PAUSED=1 is set (a switch to turn drafting off without removing
 *     the key), or
 *   - Google answers in a way that means billing or quota, not a bad request.
 * In every paused case the route answers 503 with { paused: true }, and the
 * composer points the user at the copy-prompt path, which needs no key.
 */

import { MODEL_LEVELS, modelLevel } from '../js/prompts.js';

export const DEFAULT_MODEL = modelLevel('standard').model;
const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';
// How long each level may take, and how much it may write. Premium thinks
// longer; api/assist.js has maxDuration 180 in vercel.json to allow for it.
const LIMITS = {
  free: { timeoutMs: 60000, maxOutputTokens: 16384 },
  standard: { timeoutMs: 110000, maxOutputTokens: 32768 },
  premium: { timeoutMs: 170000, maxOutputTokens: 32768 }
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

/** Pulls the HTML document out of a model reply that may include fences or a preamble. */
export function extractHtml(text) {
  let t = String(text || '').trim();
  const fence = t.match(/```(?:html)?[ \t]*\r?\n([\s\S]*?)```/i);
  if (fence) t = fence[1].trim();
  const start = t.search(/<!doctype html|<html[\s>]/i);
  if (start > 0) t = t.slice(start);
  const end = t.search(/<\/html>\s*/i);
  if (end >= 0) t = t.slice(0, end + '</html>'.length);
  return t.trim();
}

/**
 * @returns {Promise<{ok:true, html:string, model:string} | {ok:false, paused:boolean, message:string}>}
 */
export async function draftWithGemini(prompt, { env = process.env, fetchImpl = fetch, level = 'standard', timeoutMs, maxOutputTokens } = {}) {
  const cfg = geminiConfig(env, level);
  const lim = LIMITS[cfg.level] || LIMITS.standard;
  timeoutMs = timeoutMs || lim.timeoutMs;
  if (!cfg.available) {
    return { ok: false, paused: true, message: cfg.reason === 'switched_off'
      ? 'Gemini drafting is switched off for now.'
      : 'Gemini drafting is paused until the subscription is renewed.' };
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
        generationConfig: { temperature: 0.4, maxOutputTokens: maxOutputTokens || lim.maxOutputTokens }
      })
    });
  } catch (e) {
    clearTimeout(timer);
    const timedOut = e && e.name === 'AbortError';
    return { ok: false, paused: false, message: timedOut
      ? 'Gemini took too long to answer. Try again, or copy the prompt instead.'
      : 'Could not reach Gemini. Try again, or copy the prompt instead.' };
  }
  clearTimeout(timer);
  const bodyText = await res.text();
  if (!res.ok) {
    const kind = classifyFailure(res.status, bodyText);
    const reason = errorReason(bodyText);
    console.error('gemini failed', res.status, cfg.model, bodyText.slice(0, 300));
    if (kind === 'key') {
      return { ok: false, paused: false, keyProblem: true, message: `Google rejected the Gemini key (${res.status}${reason ? ` ${reason}` : ''}). A super admin can test it in Settings → AI drafting. Copy prompt still works.` };
    }
    if (kind === 'model') {
      return { ok: false, paused: false, message: `The ${cfg.level} model (${cfg.model}) isn’t available to this key. Try another level, or a super admin can check Settings → AI drafting.` };
    }
    return kind === 'paused'
      ? { ok: false, paused: true, message: 'Gemini is unavailable on the current subscription. Copy the prompt instead.' }
      : { ok: false, paused: false, message: `Gemini returned an error (${res.status}${reason ? ` ${reason}` : ''}). Try again, or copy the prompt instead.` };
  }
  let data;
  try { data = JSON.parse(bodyText); } catch { data = null; }
  const cand = data && data.candidates && data.candidates[0];
  const text = cand && cand.content && Array.isArray(cand.content.parts)
    ? cand.content.parts.map((p) => p.text || '').join('')
    : '';
  const html = extractHtml(text);
  if (!html || !/<html[\s>]|<!doctype html/i.test(html)) {
    const reason = cand && cand.finishReason ? ` (${cand.finishReason})` : '';
    return { ok: false, paused: false, message: `Gemini did not return a usable page${reason}. Try again or adjust the notes.` };
  }
  return { ok: true, html, model: cfg.model };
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
          ? 'Google doesn’t accept this key. Create a new key in Google AI Studio (API keys), make sure its API restriction is “Gemini API”, paste the whole key into GEMINI_API_KEY on the jtg-tools-frontrow-manager Vercel project, and redeploy.'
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
