import { json, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { MAP, UPDATE_PROMPT, renderMapPage } from './_system-map.js';

/* Settings → System map: the Frontrow backend map (super admins only).
 *
 *   GET                 { html, prompt, checked } for the Settings page
 *   GET ?download=1     the map as a self-contained HTML file */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed.' });
  const session = await requireSession(request);
  if (session.realRole !== 'super_admin' || session.previewing) {
    return json(403, { error: 'Only super admins can see the system map.' });
  }
  const html = renderMapPage(MAP);
  if (new URL(request.url).searchParams.get('download')) {
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Disposition': `attachment; filename="frontrow-backend-map-${MAP.checked}.html"`,
        'Cache-Control': 'no-store'
      }
    });
  }
  return json(200, { html, prompt: UPDATE_PROMPT, checked: MAP.checked });
});
