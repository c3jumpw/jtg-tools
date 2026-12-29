/* MKC Core — Funnels (sql/061_core_systeme_back.sql): what the page shows, what
 * a super admin decides there, and the nightly check.
 *
 *   funnelsPage(session)          #/funnels: managers and super admins. Amounts
 *                                 and the decisions below only for super admins
 *   funnelAction(session, body)   super admins: name a funnel, answer "Which
 *                                 brand is this?", decide what was kept aside
 *   nightly()                     per connected account, with its own key: funnel
 *                                 names, who unsubscribed, sign-ups the door missed
 *
 * The nightly check only reads from Systeme.io. Nothing here contacts anyone. */

import { select, insert, patch, remove, rpc, json, clean, UUID_RE } from './core.js';
import { BRANDS, consentSlug, isBrand } from './forms-catalog.js';
import { allSystemeAccounts, brandsFor, systemeKey } from './systeme.js';
import { consentFor } from './brand-mail.js';
import { selectAll, selectIn } from './paging.js';
import { OURS, emailOf, funnelsOf, hooks, notThere, pageKey, people, signUp, work } from './systeme-hook.js';

const DB = { select, insert, patch, remove, rpc };
const DAY = 864e5;
const iso = (t) => new Date(t).toISOString();
const enc = encodeURIComponent;
const bad = (error, status = 400) => json(status, { error });
export const STATES = ['writing', 'building', 'testing', 'live', 'paused', 'dropped'];
/** A live funnel this quiet is worth a look. */
export const QUIET_DAYS = 14;
const SOON = 'This switches on once the database change (sql/061) is applied.';
const isSuper = (s) => Boolean(s && s.realRole === 'super_admin' && !s.previewing);
const requireManager = (s) => { if (!s || !['super_admin', 'manager'].includes(s.role)) throw bad('Funnels is for managers and super admins.', 403); };
const requireSuper = (s) => { if (!isSuper(s)) throw bad('That’s for super admins.', 403); };

/* ---------- the page ---------- */

/** What an order brought in: nothing once refunded, the rest when one of its items was. */
export function kept(sale) {
  if (sale.status === 'refunded' || sale.amount_minor == null) return 0;
  if (sale.status !== 'part refunded') return sale.amount_minor;
  const gone = Object.values(sale.items || {}).filter((i) => i.canceled).reduce((n, i) => n + (i.amount || 0), 0);
  return Math.max(sale.amount_minor - gone, 0);
}
const sums = (sales) => Object.entries(sales.reduce((o, s) => { const n = kept(s); if (n && s.currency) o[s.currency] = (o[s.currency] || 0) + n; return o; }, {})).map(([currency, minor]) => ({ currency, minor }));

export async function funnelsPage(session, { db = DB, now = Date.now() } = {}) {
  requireManager(session);
  const boss = isSuper(session);
  let rows;
  try { rows = await selectAll(db, 'core', 'funnels', 'select=id,name,brand,workspace,systeme_funnel_id,systeme_name,sign_up_tag,page_address,pages,state,live_at,owner_person_id,work_item_id,created_at&order=created_at.asc,id.asc'); } catch (e) {
    if (notThere(e)) return { ready: false, funnels: [], brands: [], accounts: [] };
    throw e;
  }
  const [signs, sales, doors] = await Promise.all([
    selectAll(db, 'core', 'funnel_signups', 'select=id,brand,status,funnels&order=id.asc'),
    selectAll(db, 'core', 'funnel_sales', 'select=id,workspace,order_ref,product,amount_minor,currency,status,sold_at,items,funnel_id&order=id.asc'),
    hooks(db)
  ]);
  const owners = await selectIn(db, 'core', 'people', 'select=id,full_name', 'id', [...new Set(rows.map((r) => r.owner_person_id).filter(Boolean))]);
  const week = now - 7 * DAY;
  const by = new Map(rows.map((r) => [r.id, { week: 0, total: 0, last: 0, stopped: 0 }]));
  for (const s of signs) {
    if (s.status === 'suspect') continue;
    for (const [id, t] of Object.entries(s.funnels || {})) {
      const c = by.get(id);
      if (!c) continue;
      c.total++;
      if (s.status === 'unsubscribed') c.stopped++;
      if (Date.parse(t.first) >= week) c.week++;
      c.last = Math.max(c.last, Date.parse(t.latest) || 0);
    }
  }
  const out = rows.map((r) => {
    const c = by.get(r.id), mine = sales.filter((s) => s.funnel_id === r.id);
    const lastSale = mine.reduce((n, s) => Math.max(n, Date.parse(s.sold_at) || 0), 0);
    const quiet = Math.max(c.last, lastSale, Date.parse(r.live_at || r.created_at) || 0);
    const o = owners.find((p) => p.id === r.owner_person_id);
    return {
      id: r.id, name: r.name, brand: r.brand, brandName: BRANDS[r.brand] ? BRANDS[r.brand].name : null, account: (OURS[r.workspace] || { name: r.workspace }).name, state: r.state,
      week: c.week, total: c.total, stopped: c.stopped, last: c.last ? iso(c.last) : null, sales: mine.length, refunded: mine.filter((s) => s.status !== 'paid').length,
      check: r.state === 'live' && now - quiet > QUIET_DAYS * DAY, connected: doors.some((h) => h.workspace === r.workspace && !h.disconnected_at), owner: o ? o.full_name : null,
      ...(boss ? { amounts: sums(mine), set: { workspace: r.workspace, tag: r.sign_up_tag || '', page: r.page_address || '', pages: r.pages || [], funnelId: r.systeme_funnel_id || '', systemeName: r.systeme_name || '', ownerId: r.owner_person_id || '', workItemId: r.work_item_id || '' } } : {})
    };
  });
  const base = { ready: true, me: { boss }, funnels: out, brands: [...new Set(out.map((f) => f.brand).filter(Boolean))].map((key) => ({ key, name: BRANDS[key] ? BRANDS[key].name : key })) };
  if (!boss) return base;
  const [asks, aside, waiting, failed, suspects, again, team] = await Promise.all([
    questions(db),
    db.select('core', 'systeme_events', `select=reason&status=eq.aside&received_at=gte.${enc(iso(now - 30 * DAY))}&limit=1000`),
    db.select('core', 'systeme_events', 'select=id&status=eq.waiting&limit=1000'),
    db.select('core', 'systeme_events', 'select=id&status=eq.failed&limit=1000'),
    db.select('core', 'funnel_signups', 'select=id,email,brand,why,latest_at,funnel_id&status=eq.suspect&order=latest_at.desc&limit=100'),
    db.select('core', 'funnel_signups', 'select=id,email,brand,asked_again_at,funnel_id&asked_again_at=not.is.null&order=asked_again_at.asc&limit=100'),
    db.select('core', 'people', 'select=id,full_name,email&active=eq.true&order=full_name.asc')
  ]);
  const named = (s) => ({ id: s.id, email: s.email, brand: BRANDS[s.brand] ? BRANDS[s.brand].name : s.brand, funnel: (rows.find((r) => r.id === s.funnel_id) || {}).name || '' });
  return {
    ...base, states: STATES, allBrands: Object.entries(BRANDS).map(([key, b]) => ({ key, name: b.name, workspace: b.systeme || 'JTG' })),
    accounts: Object.entries(OURS).map(([id, a]) => { const h = doors.find((x) => x.workspace === id && !x.disconnected_at); return { id, name: a.name, on: Boolean(h), lastEventAt: h ? h.last_event_at : null, checkNote: h ? h.check_note : '', known: h ? h.funnels || [] : [] }; }),
    team: (team || []).filter((p) => p.email).map((p) => ({ id: p.id, name: p.full_name })),
    questions: asks, waiting: (waiting || []).length, failed: (failed || []).length,
    aside: Object.entries((aside || []).reduce((o, a) => { o[a.reason] = (o[a.reason] || 0) + 1; return o; }, {})).map(([reason, n]) => ({ reason, n })),
    suspects: (suspects || []).map((s) => ({ ...named(s), why: s.why, at: s.latest_at })), again: (again || []).map((s) => ({ ...named(s), at: s.asked_again_at })),
    // The main account sells UnyBase, which looks after its own customers: shown here, and nothing more.
    unybase: { sales: sales.filter((s) => s.workspace === 'MAIN').length, refunded: sales.filter((s) => s.workspace === 'MAIN' && s.status !== 'paid').length, amounts: sums(sales.filter((s) => s.workspace === 'MAIN')), last: sales.filter((s) => s.workspace === 'MAIN').map((s) => s.sold_at).filter(Boolean).sort().at(-1) || null },
    unlinked: sales.filter((s) => s.workspace !== 'MAIN' && !s.funnel_id).length
  };
}

/** What waits for "Which brand is this?": one line per page, funnel or product, with how many events it holds. */
async function questions(db) {
  const rows = await selectAll(db, 'core', 'systeme_events', 'select=id,workspace,kind,place,place_name,received_at&status=eq.question&order=received_at.asc,id.asc');
  const out = new Map();
  for (const r of rows) {
    const k = `${r.workspace} ${r.place}`;
    if (!out.has(k)) out.set(k, { workspace: r.workspace, account: (OURS[r.workspace] || { name: r.workspace }).name, place: r.place, name: r.place_name || '', since: r.received_at, signUps: 0, sales: 0 });
    out.get(k)[r.kind === 'sale' ? 'sales' : 'signUps']++;
  }
  return [...out.values()];
}

/* ---------- what a super admin decides ---------- */

async function audit(db, session, action, id, detail) {
  try { await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action, entity: 'funnel', entity_id: String(id), detail }]); } catch (e) { console.error('audit failed', e && e.message); }
}

/** A funnel's details as they're kept, from what was typed. */
async function fields(b, was, db) {
  const name = clean(b.name, 120), workspace = was ? was.workspace : String(b.workspace || '');
  if (!name) throw bad('Name the funnel.');
  if (!OURS[workspace] || workspace === 'MAIN') throw bad('Choose the Systeme.io account it’s in.');
  const brand = b.brand ? String(b.brand) : null;
  if (brand && !isBrand(brand)) throw bad('Choose a brand.');
  if (was && was.brand && brand !== was.brand && (await db.select('core', 'funnel_signups', `select=id&brand=eq.${was.brand}&funnel_id=eq.${was.id}&limit=1`) || []).length) throw bad('People signed up under its brand already, so that stays. Make another funnel for the other brand.', 409);
  if (!STATES.includes(b.state)) throw bad('Choose a state.');
  const page = b.page ? pageKey(b.page) : '';
  if (b.page && !page) throw bad('That isn’t a page address. It looks like brand.com/join.');
  const funnelId = clean(String(b.funnelId || ''), 18);
  if (funnelId && !/^[0-9]+$/.test(funnelId)) throw bad('Systeme.io’s number for the funnel is digits only.');
  // The item's id, or its whole address as copied from Work.
  const owner = b.ownerId ? String(b.ownerId) : null, item = b.workItemId ? (/[0-9a-f]{8}-[0-9a-f-]{27}(?!.*[0-9a-f]{8}-[0-9a-f-]{27})/i.exec(String(b.workItemId)) || ['?'])[0] : null;
  if (owner && !(UUID_RE.test(owner) && (await db.select('core', 'people', `select=id&id=eq.${owner}&active=eq.true`) || []).length)) throw bad('Choose who owns it.');
  if (item && !(UUID_RE.test(item) && (await db.select('core', 'work_items', `select=id&id=eq.${item}`) || []).length)) throw bad('That Work item isn’t there any more.');
  const others = (await funnelsOf(workspace, db)).filter((x) => !was || x.id !== was.id);
  const tag = clean(b.tag, 120) || null;
  const taken = others.find((x) => (page && [x.page_address, ...(x.pages || [])].some((p) => p && pageKey(p) === page)) || (tag && x.sign_up_tag && x.sign_up_tag.toLowerCase() === tag.toLowerCase()) || (funnelId && x.systeme_funnel_id === funnelId));
  if (taken) throw bad(`${taken.name} has that page, tag or number already.`, 409);
  return { name, workspace, brand, state: b.state, sign_up_tag: tag, page_address: page || null, systeme_funnel_id: funnelId || null, owner_person_id: owner, work_item_id: item,
    ...(b.state === 'live' && !(was && was.state === 'live') ? { live_at: iso(Date.now()) } : {}) };
}

/** Works again on everything that waited for one answer. */
async function replay(workspace, place, db, as = null) {
  const rows = await selectAll(db, 'core', 'systeme_events', `select=id&status=eq.question&workspace=eq.${workspace}&place=eq.${enc(place)}&order=happened_at.asc,id.asc`);
  for (const r of rows) await work(r.id, { db, as });
  return rows.length;
}

export async function funnelAction(session, b, { db = DB, now = Date.now() } = {}) {
  requireSuper(session);
  const one = async (table, id, cols) => { const [r] = UUID_RE.test(String(id || '')) ? await db.select('core', table, `select=${cols}&id=eq.${id}`) || [] : []; if (!r) throw bad('It isn’t there any more. Refresh the page.', 404); return r; };
  try {
    if (b.op === 'save') {
      const was = b.id ? await one('funnels', b.id, 'id,name,brand,workspace,state') : null;
      const next = await fields(b, was, db);
      const [row] = was ? await db.patch('core', 'funnels', `id=eq.${was.id}`, { ...next, updated_at: iso(now) }) : await db.insert('core', 'funnels', [{ ...next, pages: [], created_by: session.personId || null }]);
      await audit(db, session, was ? 'funnel.change' : 'funnel.add', row.id, { name: row.name, brand: row.brand, state: row.state });
      const n = await replay(row.workspace, `funnel:${row.id}`, db) + (row.page_address ? await replay(row.workspace, `page:${row.page_address}`, db) : 0) + (row.systeme_funnel_id ? await replay(row.workspace, `sale:${row.systeme_funnel_id}`, db) : 0);
      return { id: row.id, worked: n };
    }
    if (b.op === 'answer') return answer(session, b, { db, now });
    if (b.op === 'aside') {
      if (!OURS[b.workspace]) throw bad('Choose what to set aside.');
      const rows = await db.patch('core', 'systeme_events', `status=eq.question&workspace=eq.${b.workspace}&place=eq.${enc(clean(b.place, 340))}`, { status: 'aside', reason: 'A super admin said not to count it.', done_at: iso(now) }) || [];
      await audit(db, session, 'funnel.not_counted', b.workspace, { events: rows.length });
      return { set: rows.length };
    }
    if (b.op === 'real') {
      const s = await one('funnel_signups', b.id, 'id,email,brand,via,status,first_at,funnel_id,version');
      if (s.status !== 'suspect') return { done: true };
      const slug = consentSlug(s.brand), said = await consentFor(s.email, slug, db);
      const [ok] = await db.patch('core', 'funnel_signups', `id=eq.${s.id}&version=eq.${s.version}`, { status: said.state === 'no' ? 'unsubscribed' : 'active', why: '', nameless: false, version: s.version + 1, updated_at: iso(now) }) || [];
      if (!ok) throw bad('It changed just now. Try again.', 409);
      if (s.via === 'opt-in' && said.state === 'none') await yes(db, s, slug, `Signed up on ${await nameOf(s.funnel_id, db)}, ${day(s.first_at)}; checked by ${session.fullName || session.email}`, session, now);
      await audit(db, session, 'funnel.real_person', s.id, { brand: s.brand });
      return { done: true };
    }
    if (b.op === 'again') {
      const s = await one('funnel_signups', b.id, 'id,email,brand,asked_again_at,funnel_id,version');
      if (!s.asked_again_at) return { done: true };
      const slug = consentSlug(s.brand);
      if (b.yes === true) {
        // A no to all of MKC's email is wider than one brand's sign-up form can lift.
        if ((await db.select('core', 'email_consents', `select=id&email=eq.${enc(s.email)}&brand=eq.all&state=eq.no`) || []).length) throw bad('They said no to all of MKC’s email, not just this brand. A sign-up to one brand doesn’t change that.', 409);
        await yes(db, s, slug, `Said no, then signed up again on ${await nameOf(s.funnel_id, db)}, ${day(s.asked_again_at)}; ${session.fullName || session.email} said yes`, session, now);
      }
      await db.patch('core', 'funnel_signups', `id=eq.${s.id}`, { asked_again_at: null, ...(b.yes === true ? { status: 'active' } : {}), version: s.version + 1, updated_at: iso(now) });
      await audit(db, session, b.yes === true ? 'funnel.yes_again' : 'funnel.no_stays', s.id, { brand: s.brand });
      return { done: true };
    }
    if (b.op === 'retry') {
      const rows = await db.select('core', 'systeme_events', 'select=id&status=eq.failed&order=received_at.asc&limit=200') || [];
      let ok = 0;
      for (const r of rows) if (await work(r.id, { db, now }) !== 'failed') ok++;
      return { worked: ok, left: rows.length - ok };
    }
  } catch (e) { if (notThere(e)) throw bad(SOON, 409); throw e; }
  throw bad('Unknown action.');
}

/** "Which brand is this?": the page or product goes to a funnel that's there, or a new one, and what waited is worked on. */
async function answer(session, b, { db }) {
  const workspace = String(b.workspace || ''), place = clean(b.place, 340);
  if (!OURS[workspace] || workspace === 'MAIN' || !/^(page|sale|funnel):/.test(place)) throw bad('Choose what you’re answering.');
  const kind = place.slice(0, place.indexOf(':')), what = place.slice(kind.length + 1);
  const list = await funnelsOf(workspace, db);
  let f;
  if (kind === 'funnel') {
    f = list.find((x) => x.id === what);
    if (!f) throw bad('That funnel isn’t there any more.', 404);
    if (!isBrand(b.brand)) throw bad('Choose a brand.');
    [f] = await db.patch('core', 'funnels', `id=eq.${f.id}`, { brand: b.brand });
  } else if (b.funnelId) {
    f = list.find((x) => x.id === b.funnelId);
    if (!f) throw bad('Choose a funnel in the same account.');
    if (!isBrand(f.brand)) throw bad(`Give ${f.name} a brand first.`);
    if (kind === 'sale') {
      if (f.systeme_funnel_id && f.systeme_funnel_id !== what) throw bad(`${f.name} is another funnel in Systeme.io. Make a new one for this.`, 409);
      await db.patch('core', 'funnels', `id=eq.${f.id}`, { systeme_funnel_id: what });
    } else if (what) await db.patch('core', 'funnels', `id=eq.${f.id}`, f.page_address ? { pages: [...new Set([...(f.pages || []), what])].slice(0, 60) } : { page_address: what });
  } else {
    if (!isBrand(b.brand)) throw bad('Choose a brand.');
    const next = await fields({ name: b.name, workspace, brand: b.brand, state: 'live', page: kind === 'page' ? what : '', funnelId: kind === 'sale' ? what : '' }, null, db);
    [f] = await db.insert('core', 'funnels', [{ ...next, pages: [], created_by: session.personId || null }]);
  }
  await audit(db, session, 'funnel.answer', f.id, { place, brand: f.brand });
  return { id: f.id, worked: await replay(workspace, place, db, f.id) };
}

const day = (t) => new Date(t).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' });
const nameOf = async (id, db) => ((id && (await db.select('core', 'funnels', `select=name&id=eq.${id}`) || [])[0]) || { name: 'a funnel' }).name;
const yes = (db, s, slug, how, session, now) => db.insert('core', 'email_consents', [{ email: s.email, brand: slug, state: 'yes', how: clean(how, 200), recorded_by: session.personId || null, recorded_at: iso(now) }], { onConflict: 'email,brand' });

/* ---------- the nightly check ---------- */

class Busy extends Error {}
/** Reads from Systeme.io, and only reads. When it says to wait it waits as long as asked, or stops if there isn't the time. */
function reader(key, { fetchImpl, wait, deadline }) {
  const get = async (path) => {
    for (let n = 0; n < 5; n++) {
      if (Date.now() > deadline) throw new Busy('It ran out of time and goes on tomorrow.');
      const res = await fetchImpl(`https://api.systeme.io/api${path}`, { method: 'GET', headers: { 'X-API-Key': key, Accept: 'application/json' } });
      if (res.status === 429) {
        const ms = Math.max(Number(res.headers.get('retry-after')) || 10, 1) * 1000;
        if (Date.now() + ms > deadline) throw new Busy('Systeme.io asked it to wait longer than it could.');
        await wait(ms);
        continue;
      }
      const text = await res.text();
      if (!res.ok) throw Object.assign(new Error(`Systeme.io answered ${res.status}`), { status: res.status, said: text.slice(0, 300) });
      return text ? JSON.parse(text) : null;
    }
    throw new Busy('Systeme.io kept asking it to wait.');
  };
  /** Every item of a list, a page at a time. The largest page an account allows differs. */
  const all = async (path, max = 200) => {
    const out = [];
    let after = '', size = 100;
    for (let page = 0; page < max; page++) {
      let d;
      for (;;) {
        try { d = await get(`${path}${path.includes('?') ? '&' : '?'}limit=${size}${after ? `&startingAfter=${after}` : ''}`); break; } catch (e) {
          if (e.status === 422 && /limit/i.test(e.said || '') && size > 10) { size = size === 100 ? 50 : size === 50 ? 20 : 10; continue; }
          throw e;
        }
      }
      const items = Array.isArray(d) ? d : (d && d.items) || [];
      out.push(...items);
      if (!(d && d.hasMore) || !items.length) return out;
      const next = String(items.at(-1).id);
      if (next === after) return out;
      after = next;
    }
    return out;
  };
  return { all };
}

/** One account's check. Each part stands alone: one that can't be done is said, and the others go on. */
export async function checkAccount(id, { db = DB, env = process.env, fetchImpl = fetch, wait = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now(), deadline = Date.now() + 200_000, since = null } = {}) {
  const key = systemeKey(id, env, OURS);
  if (!key) return { note: `Not checked: ${OURS[id].vars[0]} isn’t set.` };
  const { all } = reader(key, { fetchImpl, wait, deadline });
  const out = { names: null, unsubscribed: 0, found: 0, said: [] };
  const part = async (what, fn) => { try { await fn(); } catch (e) { if (!(e instanceof Busy) && !e.status) throw e; out.said.push(`${what}: ${e instanceof Busy ? e.message : `${e.message}.`}`); if (e instanceof Busy) throw e; } };
  const list = await funnelsOf(id, db);
  try {
    await part('Funnel names not read', async () => {
      const got = (await all('/funnels', 20)).filter((f) => f && f.id != null).map((f) => ({ id: String(f.id).slice(0, 18), name: clean(String(f.name || ''), 200) }));
      out.names = got.slice(0, 300);
      for (const f of list) { const hit = got.find((g) => g.id === f.systeme_funnel_id); if (hit && hit.name) await db.patch('core', 'funnels', `id=eq.${f.id}`, { systeme_name: hit.name }); }
    });
    // The main account is only looked at.
    if (id !== 'MAIN') {
      await part('Unsubscribed contacts not read', async () => { out.unsubscribed = await stopThose(id, (await all('/contacts?unsubscribed=true')).filter((c) => c && c.unsubscribed === true), { db, now }); });
      await part('Missed sign-ups not looked for', async () => { out.found = await missed(id, list, all, { db, since }); });
    }
  } catch (e) { if (!(e instanceof Busy)) throw e; }
  out.note = [out.unsubscribed ? `${out.unsubscribed} newly unsubscribed.` : '', out.found ? `${out.found} missed sign-up${out.found === 1 ? '' : 's'} added.` : '', ...out.said].filter(Boolean).join(' ') || 'All in step.';
  return out;
}

/** Whoever unsubscribed in Systeme.io said no to every brand that writes from that account. Returns how many people that's new for. */
async function stopThose(id, contacts, { db, now }) {
  const emails = [...new Set(contacts.map((c) => emailOf(c.email)).filter(Boolean))];
  if (!emails.length) return 0;
  const brands = brandsFor(id, await allSystemeAccounts(db)).map((b) => b.key), slugs = brands.map(consentSlug);
  const quoted = emails.map((e) => enc(`"${e}"`));
  const have = await selectIn(db, 'core', 'email_consents', `select=id,email,brand,state&brand=in.(${slugs.join(',')})`, 'email', quoted, { size: 60, order: 'id.asc' });
  const said = new Map(have.map((r) => [`${r.email} ${r.brand}`, r]));
  const row = (email, brand) => ({ email, brand, state: 'no', how: clean(`Unsubscribed in Systeme.io (${OURS[id].name}), seen ${day(now)}`, 200), recorded_by: null, recorded_at: iso(now) });
  const fresh = emails.flatMap((e) => slugs.filter((s) => (said.get(`${e} ${s}`) || {}).state !== 'no').map((s) => row(e, s)));
  // Over a yes as well: a no always wins.
  for (let i = 0; i < fresh.length; i += 200) await db.insert('core', 'email_consents', fresh.slice(i, i + 200), { onConflict: 'email,brand' });
  const active = await selectIn(db, 'core', 'funnel_signups', `select=id,version&status=eq.active&brand=in.(${brands.join(',')})`, 'email', quoted, { size: 60, order: 'id.asc' });
  for (const s of active) await db.patch('core', 'funnel_signups', `id=eq.${s.id}&status=eq.active`, { status: 'unsubscribed', version: s.version + 1, updated_at: iso(now) });
  return new Set(fresh.map((r) => r.email)).size;
}

/** People who carry a funnel's own tag, or came from one of its pages, and aren't here yet. They count; no yes is recorded for them, as no opt-in was seen. */
async function missed(id, list, all, { db, since }) {
  const mine = list.filter((f) => isBrand(f.brand));
  if (!mine.length) return 0;
  const tags = mine.some((f) => f.sign_up_tag) ? await all('/tags', 20) : [];
  const got = [];
  for (const f of mine) {
    const tag = f.sign_up_tag && tags.find((t) => String((t && t.name) || '').trim().toLowerCase() === f.sign_up_tag.toLowerCase());
    if (tag && /^[0-9]+$/.test(String(tag.id))) for (const c of await all(`/contacts?tags=${tag.id}`)) got.push([f, c]);
  }
  const pages = new Map(mine.flatMap((f) => [f.page_address, ...(f.pages || [])].map(pageKey).filter(Boolean).map((p) => [p, f])));
  if (pages.size) for (const c of await all(`/contacts${since ? `?registeredAfter=${enc(iso(Date.parse(since) - 2 * DAY))}` : ''}`)) { const f = pages.get(pageKey(c && c.sourceURL)); if (f) got.push([f, c]); }
  if (!got.length) return 0;
  const known = await people(db);
  const here = new Set((await selectAll(db, 'core', 'funnel_signups', `select=id,email,brand,funnels&brand=in.(${[...new Set(mine.map((f) => f.brand))].join(',')})&order=id.asc`)).flatMap((s) => Object.keys(s.funnels || {}).map((fid) => `${s.email} ${fid}`)));
  let n = 0;
  for (const [f, c] of got) {
    const email = emailOf(c && c.email), k = `${email} ${f.id}`;
    if (!email || here.has(k)) continue;
    here.add(k);
    const v = (slug) => clean(String((((c.fields || []).find((x) => x && x.slug === slug)) || {}).value || ''), 200);
    await signUp({ f: { email, first: v('first_name'), last: v('surname'), phone: v('phone_number') }, at: Date.parse(c.registeredAt || '') || Date.now(), funnel: f, via: 'check', person: known.get(email) || null }, { db });
    n++;
  }
  return n;
}

/** Whether it's night in New York, when the check may use the accounts' shared allowance of calls. */
export const isNight = (now = Date.now()) => { const h = Number(new Date(now).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' })); return h >= 2 && h < 6; };

/** The nightly check for every connected account that's due. One run at a time holds an account. */
export async function nightly({ db = DB, env = process.env, fetchImpl = fetch, wait, now = Date.now(), deadline = Date.now() + 230_000 } = {}) {
  const out = {};
  for (const h of (await hooks(db)).filter((x) => !x.disconnected_at && OURS[x.workspace])) {
    const cut = now - 20 * 36e5;
    if (h.checked_at && Date.parse(h.checked_at) > cut) continue;
    // Taken only as it was read, so two runs never check one account together.
    const mine = await db.patch('core', 'systeme_hooks', `workspace=eq.${h.workspace}&disconnected_at=is.null&checked_at=${h.checked_at ? `eq.${enc(h.checked_at)}` : 'is.null'}`, { checked_at: iso(now) }) || [];
    if (!mine.length) continue;
    try {
      const r = await checkAccount(h.workspace, { db, env, fetchImpl, ...(wait ? { wait } : {}), now, deadline, since: h.checked_at });
      await db.patch('core', 'systeme_hooks', `workspace=eq.${h.workspace}`, { check_note: clean(r.note, 600), ...(r.names ? { funnels: r.names } : {}) });
      out[h.workspace] = r.note;
    } catch (e) {
      console.error('systeme check failed', h.workspace, e && e.message);
      // Again in an hour, while it's still night.
      await db.patch('core', 'systeme_hooks', `workspace=eq.${h.workspace}`, { checked_at: iso(now - 19 * 36e5), check_note: 'The last check didn’t finish. It tries again by itself.' });
      out[h.workspace] = 'failed';
    }
  }
  return out;
}
