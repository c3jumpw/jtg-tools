/* A small fake of Google's sign-in and Calendar API, as lib/google.js and
 * lib/calendar-sync.js use them: calendars, single events, edits by id,
 * deleting (an event stays, cancelled), moving between calendars. Invented
 * data only. */

export const EVENTS_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
export const LIST_SCOPE = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly';

export function fakeGoogle({ email = 'boss@mkc.test', calendars = [], scope = `openid email ${EVENTS_SCOPE} ${LIST_SCOPE}`, refresh = 'refresh-1' } = {}) {
  const store = new Map(calendars.map((c) => [c.id, new Map()]));
  const calls = [];
  let tick = Date.parse('2026-12-01T00:00:00Z'), n = 0;
  const state = { alive: true, down: false, refuse: null };
  const send = (status, body) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const no = (status, reason, message = reason) => send(status, { error: { code: status, message, errors: [{ reason }] } });
  const stamp = (e) => { e.updated = new Date(tick += 1000).toISOString(); return e; };
  const at = (x) => Date.parse(x.dateTime || `${x.date}T05:00:00Z`);

  /** Puts an event in a calendar, as someone in Google would. */
  function put(cal, e) {
    const id = e.id || `g${++n}`;
    const full = stamp({ id, status: 'confirmed', iCalUID: e.iCalUID || `${id}@google.com`, htmlLink: `https://www.google.com/calendar/event?eid=${id}`, organizer: { email: cal, self: true }, eventType: 'default', ...e });
    store.get(cal).set(id, full);
    return full;
  }
  const edit = (cal, id, f) => stamp(Object.assign(store.get(cal).get(id), f));
  const all = (cal) => [...store.get(cal).values()];
  const on = (cal) => all(cal).filter((e) => e.status !== 'cancelled');

  async function handle(href, init = {}) {
    const u = new URL(href), method = init.method || 'GET';
    if (u.hostname === 'oauth2.googleapis.com') {
      const f = new URLSearchParams(init.body || '');
      calls.push(['token', f.get('grant_type') || 'revoke']);
      if (u.pathname === '/revoke') { state.alive = false; return send(200, {}); }
      if (f.get('client_secret') !== 'test-google-secret') return send(401, { error: 'invalid_client' });
      if (f.get('grant_type') === 'authorization_code') {
        if (f.get('code') !== 'good-code' || !f.get('code_verifier')) return send(400, { error: 'invalid_grant' });
        const idt = `x.${Buffer.from(JSON.stringify({ email, email_verified: true })).toString('base64url')}.y`;
        return send(200, { access_token: 'access-1', refresh_token: refresh, id_token: idt, scope, expires_in: 3599 });
      }
      return state.alive && f.get('refresh_token') === refresh ? send(200, { access_token: 'access-1', expires_in: 3599 }) : send(400, { error: 'invalid_grant' });
    }
    if (u.hostname !== 'www.googleapis.com' || !u.pathname.startsWith('/calendar/v3')) return undefined;
    if ((init.headers || {}).Authorization !== 'Bearer access-1') return no(401, 'authError');
    if (state.down) return no(503, 'backendError');
    const path = u.pathname.slice('/calendar/v3'.length), body = init.body ? JSON.parse(init.body) : null;
    calls.push([method, decodeURIComponent(path), body, Object.fromEntries(u.searchParams)]);
    if (path === '/users/me/calendarList') return send(200, { items: calendars.map((c) => ({ id: c.id, summary: c.name, backgroundColor: c.color || '#4986e7', accessRole: c.role || 'owner', ...(c.primary ? { primary: true } : {}) })) });
    const m = path.match(/^\/calendars\/([^/]+)\/events(?:\/([^/]+))?(\/move)?$/);
    if (!m) return no(404, 'notFound');
    const cal = decodeURIComponent(m[1]), id = m[2] && decodeURIComponent(m[2]), events = store.get(cal);
    if (!events) return no(404, 'notFound');
    const role = (calendars.find((c) => c.id === cal) || {}).role || 'owner';
    if (method !== 'GET' && !['owner', 'writer'].includes(role)) return no(403, 'requiredAccessLevel');
    if (state.refuse && state.refuse(method, cal, id, body)) return no(400, 'invalid', 'Invalid value');
    if (method === 'GET' && !id) {
      const from = Date.parse(u.searchParams.get('timeMin')), to = Date.parse(u.searchParams.get('timeMax'));
      // One a page at first, so following pages is exercised.
      const list = [...events.values()].filter((e) => !e.start || (at(e.end) > from && at(e.start) < to)), off = Number(u.searchParams.get('pageToken') || 0), size = 3;
      return send(200, { items: list.slice(off, off + size), ...(off + size < list.length ? { nextPageToken: String(off + size) } : {}) });
    }
    if (method === 'POST' && !id) {
      if (!body.start || !body.end || body.start.date === null) return no(400, 'required');
      if (body.id && !/^[a-v0-9]{5,1024}$/.test(body.id)) return no(400, 'invalid');
      if (body.id && events.has(body.id)) return no(409, 'duplicate');
      const e = put(cal, body);
      if (e.conferenceData && e.conferenceData.createRequest && u.searchParams.get('conferenceDataVersion') === '1') { e.hangoutLink = 'https://meet.google.com/abc-defg-hij'; e.conferenceData = { entryPoints: [{ entryPointType: 'video', uri: e.hangoutLink }] }; }
      return send(200, e);
    }
    const e = events.get(id);
    if (!e) return no(404, 'notFound');
    if (method === 'GET') return send(200, e);
    if (method === 'POST' && m[3]) { const to = store.get(u.searchParams.get('destination')); events.delete(id); to.set(id, stamp(e)); return send(200, e); }
    if (method === 'DELETE') { if (e.status === 'cancelled') return no(410, 'deleted'); stamp(Object.assign(e, { status: 'cancelled' })); return new Response(null, { status: 204 }); }
    if (method === 'PATCH') {
      for (const [k, v] of Object.entries(body)) e[k] = ['start', 'end'].includes(k) ? Object.fromEntries(Object.entries({ ...e[k], ...v }).filter(([, x]) => x !== null)) : v;
      if (e.start.date && e.start.dateTime) return no(400, 'invalid');
      return send(200, stamp(e));
    }
    return no(405, 'method');
  }
  /** What was changed in Google through its API since the last look. */
  const writes = () => { const w = calls.filter((c) => ['POST', 'PATCH', 'DELETE'].includes(c[0])); calls.length = 0; return w; };
  return { handle, put, edit, all, on, writes, calls, state, get: (cal, id) => store.get(cal).get(id), drop: (cal, id) => store.get(cal).delete(id) };
}
