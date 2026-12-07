import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { audit } from '../lib/pipeline.js';
import { getSettings, saveSettings, SETTING_DEFAULTS } from '../lib/settings.js';

/* Team-wide settings (super admins): Settings → Notifications and AI drafting.
 *
 *   GET            { settings, defaults }
 *   PATCH { … }    save some of them (see lib/settings.js for the keys) */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (session.realRole !== 'super_admin' || session.previewing) return json(403, { error: 'Only super admins can change team settings.' });
  if (request.method === 'GET') return json(200, { settings: await getSettings(), defaults: SETTING_DEFAULTS });
  if (request.method !== 'PATCH') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 2000);
  if (error) return error;
  await saveSettings(body || {}, session.personId);
  await audit(session, 'settings.change', null, { keys: Object.keys(body || {}), ...body });
  return json(200, { settings: await getSettings() });
});
