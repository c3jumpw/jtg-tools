import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { audit } from '../lib/pipeline.js';
import { getSettings, saveSettings, SETTING_DEFAULTS } from '../lib/settings.js';
import { planWorkReminders } from '../lib/work-reminders.js';

/* Team-wide settings (super admins): Settings → Notifications and AI drafting.
 *
 *   GET                     { settings, defaults }
 *   GET ?view=work-preview  who would get the morning Work email today and
 *                           what it would say; nothing is sent
 *   PATCH { … }             save some of them (see lib/settings.js for the keys) */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  if (session.realRole !== 'super_admin' || session.previewing) return json(403, { error: 'Only super admins can change team settings.' });
  if (request.method === 'GET' && new URL(request.url).searchParams.get('view') === 'work-preview') {
    const [settings, plan] = await Promise.all([getSettings(), planWorkReminders({ preview: true })]);
    return json(200, {
      on: Boolean(settings.work_reminders),
      today: plan.today,
      // The daily job runs at 12:41 UTC: 7:41 AM in New York in winter, 8:41 AM in summer.
      sends: 'about 7:41 AM New York time (8:41 AM in summer)',
      emails: plan.emails.map(({ person, overdue, dueToday, subject, intro, lines }) => ({ name: person.name, email: person.email, overdue, dueToday, subject, intro, lines })),
      unassigned: plan.unassigned,
      skipped: plan.skipped
    });
  }
  if (request.method === 'GET') return json(200, { settings: await getSettings(), defaults: SETTING_DEFAULTS });
  if (request.method !== 'PATCH') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 2000);
  if (error) return error;
  await saveSettings(body || {}, session.personId);
  await audit(session, 'settings.change', null, { keys: Object.keys(body || {}), ...body });
  return json(200, { settings: await getSettings() });
});
