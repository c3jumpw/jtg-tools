/* Runs the real Frontrow Manager (its page and its api/ routes) on this
 * computer against the test suite's fake database, filled with the invented
 * sample data in fixtures.js. Used to take the tour pictures.
 *
 *   node harness/server.js        then open the printed address
 *
 * Nothing here reaches Supabase, ClickUp, Resend or Gemini: the fake answers
 * every outside call. */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { fakeBackend, fakeClickUp, install } from '../../test/fake-postgrest.js';
import { seed, PEOPLE, ORG_IDS } from './fixtures.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const SQL = join(ROOT, 'sql/001_frontrow_foundation.sql');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const sha = (s) => createHash('sha256').update(s).digest('hex');

export async function start({ port = 0 } = {}) {
  const data = seed();
  data['core.sessions'] = data['core.sessions'].map(({ _raw, ...s }) => ({ ...s, token_hash: sha(_raw) }));
  // Resend (Keys & Domains): sample account A's key may list its domains; others are sending-only.
  const resend = async (init, href) => {
    if (!href.endsWith('/domains')) return new Response('{"id":"sample"}', { status: 200 });
    if (String(init.headers.Authorization) !== 'Bearer sample-resend-a') return new Response('{}', { status: 401 });
    return new Response(JSON.stringify({ data: ['mkcworkspace.com', 'befortune5.com', 'buildmystart-up.com'].map((name) => ({ name, status: 'verified' })) }), { status: 200 });
  };
  // ClickUp (Bring a space in): two invented spaces; one is already in Work.
  const clickup = fakeClickUp({ spaces: [{ id: '90000001', name: 'Studio Projects', folders: [] }, { id: '90000002', name: 'Events Team', folders: [] }] });
  const backend = fakeBackend({ sqlPath: SQL, seed: data, resend, clickup });
  install(backend, {
    PORTAL_ADMIN_EMAILS: PEOPLE.boss.email, CLICKUP_API_TOKEN: 'pk_sample', GEMINI_API_KEY: 'sample-key', RESEND_API_KEY: '', QUO_API_KEY: 'sample-quo',
    FRONTROW_URL: 'https://frontrow.mkcworkspace.com',
    // Invented, so Settings → MKC Core shows the office door as set up.
    OFFICE_CORE_KEY: 'sample-office-door-key-not-a-real-secret-0000',
    // Invented, so Admin Console → Keys and domains shows some set.
    RESEND_API_KEY_A: 'sample-resend-a', RESEND_API_KEY_C: 'sample-resend-c', SYSTEME_API_KEY_UNYWEBS: 'sample-systeme'
  });
  // The demo client, made the same way Settings makes it.
  const { setupDemo } = await import('../../lib/demo.js');
  const demo = await setupDemo(ORG_IDS.jtg, PEOPLE.boss.id);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const m = url.pathname.match(/^\/api\/([a-z-]+)$/);
      if (m) {
        const mod = await import(join(ROOT, 'api', `${m[1]}.js`)).catch(() => null);
        if (!mod) { res.writeHead(404); res.end('no route'); return; }
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const body = chunks.length ? Buffer.concat(chunks) : undefined;
        // Browsers won't keep __Host- (Secure) cookies on plain http, so the
        // harness renames them on the way in and out.
        const inHeaders = { ...req.headers };
        if (inHeaders.cookie) inHeaders.cookie = inHeaders.cookie.replace(/(^|;\s*)harness_/g, '$1__Host-');
        const r = await mod.default.fetch(new Request(url, { method: req.method, headers: inHeaders, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body }));
        const headers = {};
        r.headers.forEach((v, k) => { if (k !== 'set-cookie') headers[k] = v; });
        const cookies = r.headers.getSetCookie().map((c) => c.replace(/^__Host-/, 'harness_').replace(/; Secure/i, ''));
        if (cookies.length) headers['set-cookie'] = cookies;
        res.writeHead(r.status, headers);
        res.end(Buffer.from(await r.arrayBuffer()));
        return;
      }
      let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
      if (path.endsWith('/')) path += 'index.html';
      const file = join(ROOT, path);
      if (!file.startsWith(ROOT) || !(await stat(file).catch(() => null))?.isFile()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(await readFile(file));
    } catch (e) {
      console.error(e);
      res.writeHead(500); res.end('harness error');
    }
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  const url = `http://localhost:${server.address().port}`;
  return { url, backend, demo, close: () => new Promise((ok) => server.close(ok)) };
}

if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  const { url } = await start({ port: Number(process.env.PORT) || 4173 });
  console.log(`Frontrow Manager on sample data: ${url}  (set cookie harness_frontrow_mgr_sid=boss-token, manager-token, am-token or advisor-token)`);
}
