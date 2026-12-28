import { json, clean, cleanBlock, readJson, originAllowed, rateLimited, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { requirePower, loadVisibleCompany } from '../lib/access.js';
import { audit } from '../lib/pipeline.js';
import { geminiConfig, askFor, levelModels, testGeminiKey } from '../lib/gemini.js';
import { getSettings } from '../lib/settings.js';
import { TASKS } from '../lib/writing.js';
import { PROMPT_VERSION } from '../js/prompts.js';
import { orgsByIds } from '../lib/directory.js';

/* Gemini writing help. Short pieces only: whole update pages are written
 * outside the Manager from the composer's Copy prompt.
 *
 *   GET               is it on, which level and model it uses
 *   GET ?action=test  super admins: does Google accept the key, and which
 *                     levels' models can it use (Settings → AI drafting)
 *   POST { task, companyId, ... } -> { text } or { options } for titles
 *        task: title | summary | message | reply | notes (lib/writing.js)
 *
 * The level (which Gemini model) is a team setting chosen by super admins.
 * Nothing Gemini writes is used until a person accepts it. */

const MAX = { notes: 20000, activity: 20000, thread: 10000, summary: 1000 };

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);

  if (request.method === 'GET') {
    if (new URL(request.url).searchParams.get('action') === 'test') {
      if (session.realRole !== 'super_admin' || session.previewing) return json(403, { error: 'Only super admins can test the Gemini key.' });
      const result = await testGeminiKey();
      await audit(session, 'assist.test_key', null, { ok: result.ok, status: result.status, reason: result.reason });
      return json(200, result);
    }
    const settings = await getSettings();
    const g = geminiConfig(process.env, settings.ai_level);
    return json(200, { available: g.available, level: g.level, model: g.model, reason: g.reason, levels: levelModels(), promptVersion: PROMPT_VERSION });
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  requirePower(session, 'assist', 'Your role cannot use writing help.');
  if (rateLimited(`pm-assist:${session.personId || session.email}`, 60, 60 * 60 * 1000)) {
    return json(429, { error: 'That’s a lot of writing help in an hour. Wait a little and try again.' });
  }
  const { body, error } = await readJson(request, 80000);
  if (error) return error;
  const task = TASKS[body.task];
  if (!task) return json(400, { error: 'Unknown writing task.' });
  const company = await loadVisibleCompany(session, body.companyId);
  const [org] = await orgsByIds([company.organization_id]);

  const ctx = {
    orgName: org ? org.name : '',
    companyName: company.name,
    type: ['update', 'task', 'guide', 'report', 'meeting'].includes(body.type) ? body.type : 'update',
    title: clean(body.title, 200),
    summary: clean(body.summary, MAX.summary),
    notes: cleanBlock(body.notes, MAX.notes),
    activity: cleanBlock(body.activity, MAX.activity),
    thread: cleanBlock(body.thread, MAX.thread),
    sender: session.fullName && !session.fullName.includes('@') ? session.fullName : ''
  };
  const needs = { title: ['notes', 'title'], summary: ['notes', 'title'], message: ['title'], reply: ['thread'], notes: ['activity'] }[body.task];
  if (!needs.some((k) => ctx[k].trim())) {
    return json(400, { error: body.task === 'notes' ? 'There’s no activity to tidy.' : body.task === 'reply' ? 'There’s no client message to answer.' : 'Add some notes first: Gemini only writes from what you give it.' });
  }

  const settings = await getSettings();
  const result = await askFor(session, task.build(ctx), { level: settings.ai_level });
  if (!result.ok) {
    return json(result.paused ? 503 : 502, { error: result.message, paused: Boolean(result.paused), keyProblem: Boolean(result.keyProblem) });
  }
  const parsed = task.parse(result.text);
  await audit(session, 'assist.write', company.id, { company_id: company.id, task: body.task, model: result.model, level: settings.ai_level });
  return json(200, Array.isArray(parsed) ? { options: parsed, model: result.model } : { text: parsed, model: result.model });
});
