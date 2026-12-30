import { json, route } from '../lib/core.js';
import { accept, work } from '../lib/systeme-hook.js';

/* Systeme.io → MKC Core (lib/systeme-hook.js): sign-ups, sales and
 * cancellations from MKC's own accounts.
 *
 *   POST ?w=<account>&k=<random part>
 *
 * 401 for a wrong address, a wrong signature or an account that isn't
 * connected; 413 over 256 KB; 200 once it is kept; 500 when it couldn't be, so
 * Systeme.io sends it again. The work on it happens after the answer. */

/** Lets the work go on after the answer, where the platform can; else it's waited for. */
function later(promise) {
  try {
    const c = globalThis[Symbol.for('@vercel/request-context')];
    const now = c && c.get && c.get();
    if (now && typeof now.waitUntil === 'function') { now.waitUntil(promise); return true; }
  } catch { /* waited for instead */ }
  return false;
}

export default route(async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const r = await accept(request);
  if (r.id) { const done = work(r.id); if (!later(done)) await done; }
  return json(r.status, r.body);
});
