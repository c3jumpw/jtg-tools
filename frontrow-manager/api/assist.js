import { json, clean, cleanBlock, readJson, originAllowed, rateLimited, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { requirePower, loadVisibleCompany } from '../lib/access.js';
import { audit } from '../lib/pipeline.js';
import { sanitizeHtml } from '../lib/sanitize.js';
import { geminiConfig, draftWithGemini, levelModels, testGeminiKey } from '../lib/gemini.js';
import { buildPrompt, formatById, PROMPT_VERSION, MODEL_LEVELS, VISUALS, DEPTHS, DEFAULT_OPTIONS, MAX_REQUESTS } from '../js/prompts.js';
import { orgsByIds } from '../lib/directory.js';

/* "Draft with Gemini" in the composer.
 *
 *   GET               availability and the model for each level
 *   GET ?action=test  super admins: does Google accept the key, and which
 *                     levels' models can it use (Settings → AI drafting)
 *   POST  { format, companyId, title, notes, level, visuals, depth, requests } -> { html }
 *         level: free | standard | premium (which Gemini model);
 *         visuals, depth and requests shape the page (js/prompts.js).
 *
 * The prompt is built by js/prompts.js, the same module the browser uses
 * for "Copy prompt", so the copied prompt and the Gemini draft never drift
 * apart. The result is sanitised before it leaves the server and is NOT
 * saved: it fills the composer, and the person reviews and saves it like
 * anything they pasted. While the subscription is paused this answers 503
 * { paused: true } and the composer points at Copy prompt instead. */

const MAX_NOTES = 20000;

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);

  if (request.method === 'GET') {
    // Settings → AI drafting → Test the key (super admins).
    if (new URL(request.url).searchParams.get('action') === 'test') {
      if (session.realRole !== 'super_admin' || session.previewing) return json(403, { error: 'Only super admins can test the Gemini key.' });
      const result = await testGeminiKey();
      await audit(session, 'assist.test_key', null, { ok: result.ok, status: result.status, reason: result.reason });
      return json(200, result);
    }
    const g = geminiConfig();
    return json(200, { available: g.available, model: g.model, reason: g.reason, levels: levelModels(), promptVersion: PROMPT_VERSION });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  requirePower(session, 'assist', 'Your role cannot draft client pages.');
  // Each draft costs money once the subscription is back; keep a person to a
  // sensible pace (20 an hour) so a stuck button can't run up a bill.
  if (rateLimited(`pm-assist:${session.personId || session.email}`, 20, 60 * 60 * 1000)) {
    return json(429, { error: 'That’s a lot of drafts in an hour. Wait a little, or copy the prompt instead.' });
  }

  const { body, error } = await readJson(request, 60000);
  if (error) return error;
  const format = formatById(body.format);
  if (!format) return json(400, { error: 'Choose update, task or guide.' });
  const notes = cleanBlock(body.notes, MAX_NOTES + 1);
  if (!notes.trim()) return json(400, { error: 'Add your notes first — Gemini only writes from what you give it.' });
  if (notes.length > MAX_NOTES) return json(400, { error: `Notes are limited to ${MAX_NOTES.toLocaleString('en-US')} characters.` });
  const company = await loadVisibleCompany(session, body.companyId);
  // Draft options (see js/prompts.js). Unknown values fall back to the defaults.
  const pick = (list, v, d) => (list.some((x) => x.id === v) ? v : d);
  const level = pick(MODEL_LEVELS, body.level, DEFAULT_OPTIONS.level);
  const visuals = pick(VISUALS, body.visuals, DEFAULT_OPTIONS.visuals);
  const depth = pick(DEPTHS, body.depth, DEFAULT_OPTIONS.depth);
  const requests = cleanBlock(body.requests, MAX_REQUESTS + 1);
  if (requests.length > MAX_REQUESTS) return json(400, { error: `Extra requests are limited to ${MAX_REQUESTS.toLocaleString('en-US')} characters.` });

  const date = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  const [org] = await orgsByIds([company.organization_id]);
  const prompt = buildPrompt(format.id, {
    company: {
      name: company.name,
      orgName: org ? org.name : '',
      accent: company.branding && company.branding.accent,
      orgAccent: org && org.branding && org.branding.accent
    },
    title: clean(body.title, 200),
    notes,
    sender: session.fullName && !session.fullName.includes('@') ? session.fullName : '',
    date,
    visuals,
    depth,
    requests
  });

  const result = await draftWithGemini(prompt, { level });
  if (!result.ok) {
    return json(result.paused ? 503 : 502, { error: result.message, paused: Boolean(result.paused), keyProblem: Boolean(result.keyProblem) });
  }
  const html = sanitizeHtml(result.html);
  await audit(session, 'assist.draft', company.id, {
    company_id: company.id, format: format.id, model: result.model, level, visuals, depth, prompt_version: PROMPT_VERSION,
    notes_chars: notes.length, requests_chars: requests.length, html_chars: html.length
  });
  return json(200, { html, model: result.model, level, format: format.id });
});
