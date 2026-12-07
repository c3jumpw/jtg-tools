import { timingSafeEqual } from 'node:crypto';
import { json, route } from '../lib/core.js';
import { runDaily } from '../lib/daily.js';

/* The daily job: update reminders for the team, weekly summaries for
 * clients who chose them, and monthly report drafts (lib/daily.js).
 *
 *   GET with Authorization: Bearer $CRON_SECRET   (Vercel cron, vercel.json)
 *
 * Nobody else can run it. */

export default route(async (request) => {
  const auth = Buffer.from(request.headers.get('authorization') || '');
  const cron = process.env.CRON_SECRET;
  const expected = Buffer.from(`Bearer ${cron || ''}`);
  if (request.method !== 'GET' || !cron || auth.length !== expected.length || !timingSafeEqual(auth, expected)) {
    return json(401, { error: 'Not allowed.' });
  }
  return json(200, await runDaily());
});
