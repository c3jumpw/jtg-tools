import { json, readJson, originAllowed, route } from '../lib/core.js';
import { requireSession } from '../lib/auth.js';
import { listAgentFiles, startUpload, finishUpload, openVersion } from '../lib/agent-files.js';

/* The assistants' files (lib/agent-files.js). Managers and super admins.
 *
 *   GET                      every assistant with its files and versions
 *   GET ?open=<version id>   opens a version: a stored file or saved link (redirect), or its text
 *   POST { op: 'start', code, title, kind, client, note, name, type, size }   a one-time upload address
 *   POST { op: 'finish', code, title, kind, client, note, path }             records the stored file */

export default route(async (request) => {
  if (!originAllowed(request)) return json(403, { error: 'Not allowed.' });
  const session = await requireSession(request);
  const url = new URL(request.url);
  if (request.method === 'GET') {
    if (url.searchParams.has('open')) {
      const got = await openVersion(session, url.searchParams.get('open'));
      if (got.url) return new Response(null, { status: 302, headers: { Location: got.url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
      return new Response(got.body, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    }
    return json(200, await listAgentFiles(session));
  }
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const { body, error } = await readJson(request, 4000);
  if (error) return error;
  if (body.op === 'start') return json(200, await startUpload(session, body));
  if (body.op === 'finish') return json(200, await finishUpload(session, body));
  return json(400, { error: 'Unknown request.' });
});
