/* Runs the real Frontrow Manager (its page and its api/ routes) on this
 * computer against the test suite's fake database, filled with the invented
 * sample data in fixtures.js. Used to take the tour pictures.
 *
 *   node harness/server.js        then open the printed address
 *
 * Nothing here reaches Supabase, ClickUp, Resend or Gemini: the fake answers
 * every outside call. */
import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { extname, join, normalize } from 'node:path';
import { Resolver } from 'node:dns';
import { fakeBackend, fakeClickUp, install } from '../../test/fake-postgrest.js';
import { fakeChat } from '../../test/fake-chat.js';
import { fakeGoogle } from '../../test/fake-google.js';
import { seed, PEOPLE, ORG_IDS, WK, googleSample, sampleChats } from './fixtures.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const SQL = join(ROOT, 'sql/001_frontrow_foundation.sql');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.webmanifest': 'application/manifest+json' };
// The page's security policy, as Vercel sends it, so what it blocks is blocked here too.
const CSP = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8')).headers.flatMap((h) => h.headers).find((h) => h.key === 'Content-Security-Policy').value;
const sha = (s) => createHash('sha256').update(s).digest('hex');

export async function start({ port = 0 } = {}) {
  const data = seed();
  data['core.sessions'] = data['core.sessions'].map(({ _raw, ...s }) => ({ ...s, token_hash: sha(_raw) }));
  // Resend (Keys & Domains, Set Up): sample account A's key may list and add domains; others are sending-only.
  const domains = ['mkcworkspace.com', 'befortune5.com', 'buildmystart-up.com'].map((name, n) => ({ id: `s${n}`, name, status: 'verified' }));
  // The domains' own DNS (Set Up): kept at GoDaddy, with only the send records in so far.
  Object.assign(Resolver.prototype, {
    resolveNs(name, cb) { name.split('.').length === 2 ? cb(null, ['ns01.domaincontrol.com', 'ns02.domaincontrol.com']) : cb(new Error('ENODATA')); },
    resolveTxt(name, cb) { name.startsWith('send.') ? cb(null, [['v=spf1 include:amazonses.com ~all']]) : cb(new Error('ENODATA')); },
    resolveMx(name, cb) { name.startsWith('send.') ? cb(null, [{ exchange: 'feedback-smtp.us-east-1.amazonses.com', priority: 10 }]) : cb(new Error('ENODATA')); },
    resolveCname(name, cb) { cb(new Error('ENODATA')); }
  });
  const resend = async (init, href) => {
    if (!href.includes('/domains')) return new Response('{"id":"sample"}', { status: 200 });
    if (String(init.headers.Authorization) !== 'Bearer sample-resend-a') return new Response('{"name":"restricted_api_key","message":"This API key is restricted to only send emails"}', { status: 401 });
    const path = href.replace('https://api.resend.com/domains', '');
    if (!path && init.method === 'POST') { const { name } = JSON.parse(init.body); domains.push({ id: `s${domains.length}`, name, status: 'not_started' }); return Response.json(domains.at(-1)); }
    if (!path) return Response.json({ data: domains });
    const d = domains.find((x) => path.startsWith(`/${x.id}`));
    if (path.endsWith('/verify')) { d.status = 'pending'; return Response.json({ id: d.id }); }
    return Response.json({ ...d, records: [
      { record: 'SPF', name: 'send', type: 'MX', value: 'feedback-smtp.us-east-1.amazonses.com', priority: 10, status: 'not_started' },
      { record: 'SPF', name: 'send', type: 'TXT', value: '"v=spf1 include:amazonses.com ~all"', status: 'not_started' },
      { record: 'DKIM', name: 'resend._domainkey', type: 'TXT', value: 'p=SAMPLEMIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC7sampleKeyForThePictures', status: 'not_started' }
    ] });
  };
  // ClickUp (Bring a space in): two invented spaces; one is already in Work.
  const clickup = fakeClickUp({ spaces: [{ id: '90000001', name: 'Studio Projects', folders: [] }, { id: '90000002', name: 'Events Team', folders: [] }] });
  // Answers (sql/037), as the database gives them.
  const STATE = { answer: 'answered', approve: 'approved', deny: 'denied', skip: 'skipped', resolve: 'resolved' };
  const rpc = {
    // sql/060: what counts as a big project.
    'core.big_test': () => ({ weeks: 3, tasks: 5, quiet_days: 21, words: ['It has gone on for 3 weeks or more, and something moved in the last 3 weeks.', '5 or more open tasks belong to it, and they belong together: a list of odd jobs doesn’t count.', 'It serves a goal you can say in one sentence.', 'If someone, or other work, waits for it, it comes first.'] }),
    // Team Chat (sql/051), kept in memory.
    ...fakeChat(),
    'core.hub_mk': () => PEOPLE.boss.id,
    'core.ask_answer': (a, db) => {
      let q = db['core.work_comments'].find((c) => c.id === a.p_id);
      if (!q) {
        const i = db['core.work_items'].find((x) => x.id === a.p_id);
        q = { id: crypto.randomUUID(), item_id: i.id, author_name: 'DESIGN (AI assistant)', body: i.title, headline: i.title, kind: 'question', bot: 'design', bullets: [], state: 'open', created_at: i.created_at };
        db['core.work_comments'].push(q); i.tags = i.tags.filter((t) => t !== 'waiting-on-mk');
      }
      if (q.state !== 'open') return { ok: false, already: true, id: q.id, state: q.state };
      Object.assign(q, { state: STATE[a.p_action], answer: a.p_answer || 'Approved', answered_by: a.p_name, answered_at: new Date().toISOString(), answer_source: a.p_source, acted_at: null });
      return { ok: true, id: q.id, state: q.state, answer: q.answer };
    },
    // sql/040: the answer and the person's own task, on the same list.
    'core.ask_take': (a, db) => {
      const due = a.p_due ? ` by ${new Date(`${a.p_due}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })}` : '';
      const r = rpc['core.ask_answer']({ ...a, p_action: 'answer', p_answer: `I’ll do this myself${due}.${a.p_prep ? ' Please get it ready for me.' : ''}${a.p_note ? `\n${a.p_note}` : ''}` }, db);
      if (!r.ok) return r;
      const q = db['core.work_comments'].find((c) => c.id === r.id), it = db['core.work_items'].find((i) => i.id === q.item_id);
      const task = { ...it, id: crypto.randomUUID(), parent_id: it.parent_id || it.id, title: a.p_title || q.headline, body: `Taken on from a question: ${q.headline}`, status: 'to do', status_type: 'open', closed: false, due_at: a.p_due ? `${a.p_due}T12:00:00Z` : null, due_has_time: false, tags: [], fields: {}, created_at: new Date().toISOString() };
      db['core.work_items'].push(task);
      db['core.work_assignees'].push({ item_id: task.id, person_id: a.p_person });
      q.taken_item_id = task.id;
      return { ...r, task: task.id, due: a.p_due, prep: a.p_prep };
    },
    // sql/042: Bea's own space, and the key Google gave her (in the vault).
    'core.calendar_home': () => WK.studio,
    'core.google_key': () => 'refresh-1',
    'core.google_key_save': () => null,
    'core.google_key_drop': (a, db) => { Object.assign(db['core.google_accounts'].find((x) => x.id === a.p_account), { revoked_at: new Date().toISOString(), started_at: null }); db['core.calendars'] = []; return null; },
    'core.ask_reopen': (a, db) => { Object.assign(db['core.work_comments'].find((c) => c.id === a.p_id), { state: 'open', answer: null, answered_by: null, answered_at: null }); return { ok: true }; }
  };
  // Bea's Google Calendar: a fake one with invented events.
  const { events, ...sample } = googleSample(), google = fakeGoogle(sample);
  for (const [cal, e] of events) google.put(cal, e);
  data['core.google_accounts'] = [{ id: '62000000-0000-4000-8000-000000000001', person_id: PEOPLE.boss.id, email: sample.email, secret_name: 'sample', scopes: '', connected_at: new Date(Date.now() - 6 * 864e5).toISOString(), started_at: new Date(Date.now() - 6 * 864e5).toISOString(), syncing_until: null, last_sync_at: null, last_counts: null, last_error: null, revoked_at: null }];
  // The office's go-live asks (sql/055): one invented request, answered in memory.
  rpc['core.office_gate_key'] = () => 'sample-gate-key';
  const gates = [{ id: 1, bot: 'dev', name: 'Juno', title: 'Builder', action: 'Put the new booking page live', target: 'studio.example.com', detail: 'Why: visitors have to call to book today.\nWho sees a change: visitors can pick a time and get a confirmation by email. The old page stays reachable for a week.\nKnow before a yes: bookings made by phone still have to be added by hand.\nTested: ten made-up bookings on a phone and a computer.', proof: 'https://preview.example.com/', risk: 'high', note: '', created_at: new Date(Date.now() - 5 * 36e5).toISOString(), expires_at: new Date(Date.now() + 2 * 864e5).toISOString() }];
  const chats = sampleChats();
  // Systeme.io (Set Up, Connect): takes the webhook and lists nothing.
  rpc['core.systeme_hook_open'] = ({ p_workspace: w, p_how }, db) => {
    const rows = db['core.systeme_hooks'], next = { workspace: w, webhook_id: null, door: 'sample', how: p_how, signed: false, connected_at: new Date().toISOString(), connected_by: null, disconnected_at: null, last_event_at: null, checked_at: null, check_note: '', funnels: [] };
    rows.splice(rows.findIndex((h) => h.workspace === w) < 0 ? rows.length : rows.findIndex((h) => h.workspace === w), 1, next);
    return { knock: '0'.repeat(64), secret: 'sample'.padEnd(64, '0') };
  };
  rpc['core.systeme_hook_close'] = ({ p_workspace: w }, db) => { Object.assign(db['core.systeme_hooks'].find((h) => h.workspace === w), { disconnected_at: new Date().toISOString(), door: null, webhook_id: null }); return null; };
  const other = async (href, init = {}) => {
    if (String(href).startsWith('https://api.systeme.io/')) return init.method === 'POST' ? Response.json({ id: 901 }) : init.method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({ items: [], hasMore: false });
    const fn = (String(href).match(/^https:\/\/gnhrdsndmjswkmcmoamr\.supabase\.co\/rest\/v1\/rpc\/(\w+)$/) || [])[1];
    if (!fn) return google.handle(href, init);
    if (fn === 'office_core_gates') return Response.json(gates);
    const a = JSON.parse(init.body);
    // The office's chat library (lib/client-chats.js), kept in memory.
    if (fn === 'office_core_client_chats') return Response.json(chats.filter((c) => a.p_refs.includes(c.client)));
    if (fn === 'office_core_client_chat_add') {
      const have = chats.find((c) => c.link === a.p_link);
      if (have && have.client !== a.p_client && !a.p_move) return Response.json({ ok: false, why: 'taken', client_name: have.client_name });
      if (have) Object.assign(have, { client: a.p_client, client_name: a.p_client_name });
      else if (!a.p_title) return Response.json({ ok: false, why: 'title' });
      else chats.unshift({ id: chats.length + 1, source: a.p_source, title: a.p_title, link: a.p_link, summary: a.p_summary, status: 'active', client: a.p_client, client_name: a.p_client_name, at: new Date().toISOString() });
      return Response.json({ ok: true, id: (have || chats[0]).id, title: (have || chats[0]).title, new: !have });
    }
    if (fn === 'office_core_client_chat_remove') { const i = chats.findIndex((c) => c.id === a.p_id && c.client === a.p_client); if (i >= 0) chats.splice(i, 1); return Response.json({ ok: i >= 0 }); }
    if (a.p_decision === 'approved' && !a.p_sure) return Response.json({ ok: false, why: 'sure' });
    gates.length = 0;
    return Response.json({ ok: true, id: a.p_gate, bot: 'dev', state: a.p_decision });
  };
  const backend = fakeBackend({ sqlPath: SQL, seed: data, resend, clickup, rpc, other });
  // Storage for pictures in descriptions: links come back as this server's own addresses (below).
  const kept = new Map();
  const rest = backend.fetch;
  backend.fetch = async (href, init = {}) => {
    const at = String(href);
    const base = 'https://fake.supabase.test/storage/v1/object/';
    if (!at.startsWith(base)) return rest(href, init);
    const path = decodeURIComponent(at.slice(base.length).split('?')[0]);
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {};
    const m = path.match(/^sign\/(work-files|notebook-files)$/);
    if (m) return Response.json(body.paths.map((p) => ({ path: p, signedURL: `/object/sign/${m[1]}/${p}?token=t` })));
    if (/^upload\/sign\/(work|notebook)-files\//.test(path)) return Response.json({ url: `/object/${path}?token=u` });
    if (path === 'list/work-files' || path === 'list/notebook-files') return Response.json([...kept].filter(([p]) => p === `${body.prefix}/${body.search}`).map(([p, f]) => ({ name: p.split('/').pop(), metadata: { size: f.bytes.length, mimetype: f.type } })));
    return new Response('{}', { status: 404 });
  };
  const LOCAL = /https:\/\/fake\.supabase\.test\/storage\/v1\/object\/(?:upload\/)?sign\/(?:work|notebook)-files\//g;
  install(backend, {
    PORTAL_ADMIN_EMAILS: PEOPLE.boss.email, CLICKUP_API_TOKEN: 'pk_sample', SYSTEME_API_KEY_JTG: 'sample', SYSTEME_API_KEY_MAMBAYCO: 'sample', GEMINI_API_KEY: 'sample-key', RESEND_API_KEY: '', QUO_API_KEY: 'sample-quo',
    FRONTROW_URL: 'https://frontrow.mkcworkspace.com',
    // Invented, so Settings → MKC Core shows the office door as set up.
    OFFICE_CORE_KEY: 'sample-office-door-key-not-a-real-secret-0000',
    // Invented, so Admin Console → Keys and domains shows some set.
    RESEND_API_KEY_A: 'sample-resend-a', RESEND_API_KEY_C: 'sample-resend-c', SYSTEME_API_KEY_UNYWEBS: 'sample-systeme',
    GOOGLE_CLIENT_ID: 'sample-google-id', GOOGLE_CLIENT_SECRET: 'test-google-secret'
  });
  // Her calendars come in the way they do for real: read from Google, then one pass of the sync.
  const { calendarAction } = await import('../../lib/calendars.js');
  const bea = { personId: PEOPLE.boss.id, role: 'super_admin', realRole: 'super_admin', previewing: false };
  await calendarAction(bea, { op: 'reread' });
  await calendarAction(bea, { op: 'sync' });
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
        const out = Buffer.from(await r.arrayBuffer());
        res.end(['work', 'notebooks'].includes(m[1]) ? out.toString('utf8').replace(LOCAL, '/harness-files/') : out);
        return;
      }
      if (url.pathname.startsWith('/harness-files/')) {
        const path = decodeURIComponent(url.pathname.slice('/harness-files/'.length));
        if (req.method === 'PUT') {
          const chunks = [];
          for await (const c of req) chunks.push(c);
          kept.set(path, { bytes: Buffer.concat(chunks), type: req.headers['content-type'] });
          res.writeHead(200); res.end('{}'); return;
        }
        // One uploaded here, or a sample whose name ends the path.
        const sample = path.replace(/^.*\/[0-9a-f-]{36}-/, '');
        const f = kept.get(path) || { type: sample.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg', bytes: await readFile(join(ROOT, 'tools/harness/samples', normalize(sample).replace(/^(\.\.[/\\])+/, ''))).catch(() => null) };
        if (!f.bytes) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': f.type }); res.end(f.bytes); return;
      }
      // vercel.json's redirect for the short links.
      const short = url.pathname.match(/^\/t\/([^/]+)$/);
      if (short) { res.writeHead(307, { Location: `/#/t/${short[1]}` }); res.end(); return; }
      let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
      if (path.endsWith('/')) path += 'index.html';
      const file = join(ROOT, path);
      if (!file.startsWith(ROOT) || !(await stat(file).catch(() => null))?.isFile()) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store', ...(file.endsWith('.html') ? { 'Content-Security-Policy': CSP } : {}) });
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
