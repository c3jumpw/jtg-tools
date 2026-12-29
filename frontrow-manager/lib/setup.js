import { promises as nodeDns, Resolver } from 'node:dns';
import { select, insert, patch, remove, rpc, json, clean, esc } from './core.js';
import { accounts, configuredKeys, saveSender, clearSenderCache, DOMAIN_RE } from './senders.js';
import { brands } from './brand-mail.js';
import { BRANDS } from './forms-catalog.js';
import { allSystemeAccounts, brandsFor, systemeKey } from './systeme.js';
import { OURS, hookRows, openDoor, shutDoor } from './systeme-hook.js';
import { sendEmail } from './mail.js';
import { googleReady, callbackOf, siteOf } from './google.js';

/* MKC Core — Set Up (MK, Dec 23, 2026: "a wizard / set up menu for new MKC
 * domains and resend accounts, Systeme IO accounts, etc.").
 *
 * Admin Console → Set Up walks a super admin through adding:
 *   a domain            added to a Resend account from here, its DNS records to
 *                       copy, a check that sees each record in the domain's own
 *                       DNS, the brand's sender, and a test email
 *   a Resend account    the next letter, the key's name in Vercel, and a check
 *   a Systeme.io sub-account   the same, and which brands go to it; and for MKC's
 *                       own accounts, Connect, so what happens there comes back
 *                       (lib/systeme-hook.js)
 *   Google Calendar    MKC's own app at Google, once, so people can connect theirs
 *
 * Nothing here remembers a step: what is done is read each time from Resend,
 * the domain's DNS and Vercel's settings (set or not). Close the page and it
 * picks up where things stand. A key is never typed, shown or returned. The one
 * exception is Systeme.io connected by hand: the address and the secret made
 * for it are shown that once, to paste there. */

const DB = { select, insert, patch, remove, rpc };
const API = 'https://api.resend.com';
/** What Resend's free plan holds (resend.com/pricing, Dec 23, 2026). A paid account holds more; Resend decides. */
export const FREE_DOMAINS = 3;
const bad = (error, status = 400) => json(status, { error });
const requireSuper = (s) => { if (!s || s.realRole !== 'super_admin' || s.previewing) throw json(403, { error: 'Set Up is for super admins.' }); };

/* ---------- Resend ---------- */

/** One call. { ok, status, body }; body.name says what Resend objects to. */
async function resend(key, method, path, body, fetchImpl) {
  try {
    const res = await fetchImpl(API + path, { method, headers: { Authorization: `Bearer ${key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    return { ok: res.ok, status: res.status, body: data };
  } catch (e) { return { ok: false, status: 0, body: { message: `Resend can’t be reached (${e.message}).` } }; }
}

/** What an account's key can do: full (lists domains), sending (only sends), wrong, down, or none. */
async function lookIn(k, fetchImpl) {
  if (!k) return { key: 'none', domains: [] };
  const r = await resend(k.key, 'GET', '/domains', null, fetchImpl);
  if (r.ok) return { key: 'full', domains: ((r.body && r.body.data) || []).filter((d) => d && d.name).map((d) => ({ id: d.id, name: String(d.name).toLowerCase(), status: d.status || 'verified' })) };
  const said = `${(r.body && r.body.name) || ''} ${(r.body && r.body.message) || ''}`;
  if (/restricted/i.test(said)) return { key: 'sending', domains: [] };
  if (r.status === 0 || r.status >= 500 || r.status === 429) return { key: 'down', domains: [] };
  return { key: /invalid/i.test(said) ? 'wrong' : 'sending', domains: [] };
}

/** Every Resend account, listed or with a key, with its domains as Resend has them now. */
async function resendAccounts(env, db, fetchImpl) {
  const list = await accounts(db), keys = configuredKeys(env);
  const letters = [...new Set([...Object.keys(list), ...keys.map((k) => k.account)])].sort();
  return Promise.all(letters.map(async (letter) => {
    const k = keys.find((x) => x.account === letter), a = list[letter] || { label: '', domains: [], notes: '' };
    const seen = await lookIn(k, fetchImpl);
    const domains = seen.key === 'full' ? seen.domains : a.domains.map((name) => ({ id: null, name, status: 'listed' }));
    return { letter, label: a.label, notes: a.notes, variable: `RESEND_API_KEY_${letter}`, key: seen.key, domains, used: domains.length, listed: Boolean(list[letter]), missing: seen.key === 'full' ? a.domains.filter((d) => !seen.domains.some((x) => x.name === d)) : [] };
  }));
}

const nextLetter = (rows) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').find((l) => !rows.some((a) => a.letter === l)) || null;

/* ---------- DNS ---------- */

// Who keeps the DNS, by its name servers. The page that lists its domains: js/setup.js.
const HOSTS = [[/domaincontrol\.com$/, 'GoDaddy'], [/cloudflare\.com$/, 'Cloudflare'], [/vercel-dns\.com$/, 'Vercel'], [/registrar-servers\.com$/, 'Namecheap'],
  [/(squarespacedns|googledomains)\.com$/, 'Squarespace'], [/awsdns-/, 'Amazon Route 53'], [/dns-parking\.com$/, 'Hostinger'], [/wixdns\.net$/, 'Wix']];
const flat = (s) => String(s || '').replace(/["\s]/g, '').replace(/\.$/, '').toLowerCase();

export function defaultDns() {
  // The domain's records as the world sees them now, not what this server remembers.
  const r = new Resolver({ timeout: 2500, tries: 2 });
  try { r.setServers(['1.1.1.1', '8.8.8.8']); } catch { return nodeDns; }
  const ask = (fn) => (name) => new Promise((ok, no) => r[fn](name, (e, v) => (e ? no(e) : ok(v))));
  return { resolveNs: ask('resolveNs'), resolveTxt: ask('resolveTxt'), resolveMx: ask('resolveMx'), resolveCname: ask('resolveCname') };
}
const lookup = async (fn, name) => { try { return await fn(name) || []; } catch { return []; } };

/** Where a domain's DNS is kept: { zone, host, servers }, or null when nothing answers for it. */
async function dnsHome(domain, dns) {
  const parts = domain.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const zone = parts.slice(i).join('.');
    const ns = await lookup(dns.resolveNs, zone);
    if (!ns.length) continue;
    const known = HOSTS.find(([re]) => ns.some((n) => re.test(String(n).toLowerCase().replace(/\.$/, ''))));
    return { zone, host: known ? known[1] : null, servers: known ? [] : ns.slice(0, 2) };
  }
  return null;
}

/** A record's name as a DNS page wants it (without the domain), and in full. Resend leaves the domain off. */
export function recordName(name, domain, zone) {
  const n = String(name || '').toLowerCase().replace(/\.$/, '');
  const sub = domain === zone ? '' : domain.slice(0, -(zone.length + 1));
  let full = n === '@' || !n ? domain : n === zone || n.endsWith(`.${zone}`) ? n : sub && !(n === sub || n.endsWith(`.${sub}`)) ? `${n}.${sub}.${zone}` : `${n}.${zone}`;
  return { full, short: full === zone ? '@' : full.slice(0, -(zone.length + 1)) };
}

async function seenInDns(r, dns) {
  const want = flat(r.value);
  if (r.type === 'TXT') return (await lookup(dns.resolveTxt, r.full)).some((v) => flat([].concat(v).join('')) === want);
  if (r.type === 'MX') return (await lookup(dns.resolveMx, r.full)).some((v) => flat(v.exchange) === want);
  if (r.type === 'CNAME') return (await lookup(dns.resolveCname, r.full)).some((v) => flat(v) === want);
  return false;
}

/* ---------- a domain ---------- */

const domainFrom = (v) => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/?#].*$/, '').replace(/^.*@/, '').replace(/\.$/, '');

/** One domain as it stands: in Resend, in its DNS, and who sends from it. */
export async function domainState(session, name, { env = process.env, db = DB, fetchImpl = fetch, dns = defaultDns(), rows } = {}) {
  requireSuper(session);
  const domain = domainFrom(name);
  if (!DOMAIN_RE.test(domain)) throw bad('Type the domain like befortune5.com.');
  const [all, home, senders] = await Promise.all([rows || resendAccounts(env, db, fetchImpl), dnsHome(domain, dns), brands(db)]);
  const at = all.find((a) => a.domains.some((d) => d.name === domain)) || null;
  const out = {
    domain, account: at ? { letter: at.letter, label: at.label, key: at.key } : null, status: at ? at.domains.find((d) => d.name === domain).status : 'none',
    dns: home, records: [], senders: senders.filter((b) => b.from_email.endsWith(`@${domain}`)).map((b) => ({ slug: b.slug, name: b.name, from: `${b.from_name} <${b.from_email}>`, email: b.from_email }))
  };
  const id = at && at.domains.find((d) => d.name === domain).id;
  if (id) {
    out.resendId = id;
    const key = configuredKeys(env).find((k) => k.account === at.letter).key;
    const r = await resend(key, 'GET', `/domains/${id}`, null, fetchImpl);
    if (r.ok && r.body) {
      out.status = r.body.status || out.status;
      const zone = home ? home.zone : domain;
      out.records = (r.body.records || []).map((x) => ({ for: x.record || '', type: x.type, ...recordName(x.name, domain, zone), value: String(x.value || '').replace(/^"|"$/g, ''), priority: x.priority ?? null, resend: x.status || '' }));
      const dmarc = { for: 'DMARC', type: 'TXT', ...recordName('_dmarc', domain, zone), value: 'v=DMARC1; p=none;', priority: null, resend: '', optional: true };
      out.records.push(dmarc);
      await Promise.all(out.records.map(async (x) => { x.seen = x === dmarc ? (await lookup(dns.resolveTxt, x.full)).some((v) => /^v=dmarc1/i.test([].concat(v).join(''))) : await seenInDns(x, dns); }));
    }
  }
  return out;
}

/** Adds a domain to a Resend account, and to that account's list here. */
async function addDomain(session, b, o) {
  const { env, db, fetchImpl } = o;
  const domain = domainFrom(b.domain);
  if (!DOMAIN_RE.test(domain)) throw bad('Type the domain like befortune5.com.');
  const rows = await resendAccounts(env, db, fetchImpl);
  const there = rows.find((a) => a.domains.some((d) => d.name === domain));
  if (there) return domainState(session, domain, { ...o, rows });
  if (!(await dnsHome(domain, o.dns || defaultDns()))) throw bad(`Nothing answers for ${domain}. Check the spelling, or buy the domain first.`);
  const a = rows.find((x) => x.letter === String(b.letter || '').toUpperCase());
  if (!a) throw bad('Choose a Resend account.');
  if (a.key !== 'full') throw bad(a.key === 'none' ? `${a.variable} isn’t set on MKC Core yet.` : a.key === 'down' ? 'Resend isn’t answering. Try again in a minute.' : `Account ${a.letter}’s key can’t add domains. Make a Full access key there, or add the domain in Resend and come back.`, 409);
  const key = configuredKeys(env).find((k) => k.account === a.letter).key;
  const r = await resend(key, 'POST', '/domains', { name: domain, region: 'us-east-1' }, fetchImpl);
  if (!r.ok) throw bad(`Resend said no: ${clean((r.body && r.body.message) || `error ${r.status}`, 200)}${a.used >= FREE_DOMAINS ? ` Its free plan holds ${FREE_DOMAINS} domains, and account ${a.letter} has ${a.used}.` : ''}`, 409);
  clearSenderCache();
  const list = (await accounts(db))[a.letter] || { label: '', domains: [], notes: '' };
  if (!list.domains.includes(domain)) await saveSender(session, { letter: a.letter, label: list.label, notes: list.notes, domains: [...list.domains, domain] }, db);
  await audit(db, session, 'setup.domain', domain, { account: a.letter });
  return domainState(session, domain, o);
}

/** Asks Resend to look at the domain's DNS again, then says how things stand. */
async function checkDomain(session, b, o) {
  const now = await domainState(session, b.domain, o);
  const a = now.account && configuredKeys(o.env).find((k) => k.account === now.account.letter);
  if (a && now.status !== 'verified') {
    const [d] = (await lookIn(a, o.fetchImpl)).domains.filter((x) => x.name === now.domain);
    if (d) { await resend(a.key, 'POST', `/domains/${d.id}/verify`, null, o.fetchImpl); clearSenderCache(); return domainState(session, now.domain, o); }
  }
  return now;
}

/** A test from the brand's sender to the person's own sign-in email. */
async function testEmail(session, b, { env, db, fetchImpl }) {
  const s = (await brands(db)).find((x) => x.slug === b.slug && x.active);
  if (!s) throw bad('Save the sender first.');
  const domain = s.from_email.split('@')[1];
  const rows = await resendAccounts(env, db, fetchImpl);
  const a = rows.find((x) => x.domains.some((d) => d.name === domain && ['verified', 'listed'].includes(d.status)) && x.key !== 'none');
  if (!a) throw bad(`${domain} can’t send yet.`, 409);
  const text = `This is a test from ${s.name}’s sender on MKC Core.\n\nClients see it come from ${s.from_name} <${s.from_email}>. Check that it isn’t in spam.`;
  const error = await sendEmail({
    to: session.email, subject: `Test from ${s.name}`, text, html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55">${esc(text).replace(/\n/g, '<br>')}</div>`,
    from: `${s.from_name.replace(/[<>"@]/g, '')} <${s.from_email}>`, replyTo: s.reply_to || session.email, apiKey: configuredKeys(env).find((k) => k.account === a.letter).key
  }, env, fetchImpl);
  if (error) throw bad(`It didn’t go. ${error}`, 502);
  return { sent: session.email };
}

/* ---------- Systeme.io ---------- */

const brandKey = (v) => { const k = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); return BRANDS[k] ? k : null; };

async function systemeRows(env, db) {
  const all = await allSystemeAccounts(db);
  return Object.entries(all).map(([id, a]) => ({ id, name: a.name, notes: a.notes || '', custom: Boolean(a.custom), variable: a.vars.find((v) => String(env[v] || '').trim()) || a.vars[0], set: Boolean(systemeKey(id, env, all)), brands: brandsFor(id, all) }));
}

async function saveSysteme(session, b, { env, db }) {
  const name = clean(b.name, 80);
  if (!name) throw bad('Name the sub-account, as Systeme.io shows it.');
  const id = String(b.id || '') || name.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 20);
  if (!/^[A-Z]{2,20}$/.test(id)) throw bad('Use a name with at least two letters.');
  // MAIN too: contacts must never be sent with the main account's key.
  if (OURS[id]) throw bad(`${OURS[id].name} is there already.`, 409);
  const rows = await allSystemeAccounts(db);
  if (!b.id && rows[id]) throw bad(`${rows[id].name} is there already.`, 409);
  const list = [...new Set((Array.isArray(b.brands) ? b.brands : []).map(brandKey).filter(Boolean))];
  const owner = Object.entries(rows).find(([k, a]) => k !== id && a.custom && (a.brands || []).some((x) => list.includes(x)));
  if (owner) throw bad(`A brand goes to one sub-account, and one of those goes to ${owner[1].name}.`);
  try { await db.insert('core', 'systeme_accounts', [{ id, name, brands: list, notes: clean(b.notes, 500), updated_at: new Date().toISOString(), updated_by: session.personId || null }], { onConflict: 'id' }); }
  catch (e) { if (e && (e.status === 404 || /PGRST205|42P01/.test(String(e.body || e.message || '')))) throw bad('This switches on once the database change (sql/041) is applied.', 409); throw e; }
  await audit(db, session, 'setup.systeme', id, { brands: list });
  return { id, rows: await systemeRows(env, db) };
}

/** Asks Systeme.io whether a sub-account's key works, by reading one tag. */
async function checkSysteme(b, { env, db, fetchImpl }) {
  const all = await allSystemeAccounts(db);
  const a = all[String(b.id || '')];
  if (!a) throw bad('Choose a sub-account.');
  const key = systemeKey(b.id, env, all);
  if (!key) return { ok: false, why: `${a.vars[0]} isn’t set on MKC Core yet. After you save it in Vercel, redeploy.` };
  try {
    const res = await fetchImpl('https://api.systeme.io/api/tags?limit=10', { headers: { 'X-API-Key': key, Accept: 'application/json' } });
    if (res.ok) return { ok: true };
    return { ok: false, why: [401, 403].includes(res.status) ? 'Systeme.io doesn’t accept that key. Make a new one inside this sub-account, not the main account.' : `Systeme.io answered ${res.status}. Try again in a minute.` };
  } catch { return { ok: false, why: 'Systeme.io isn’t answering. Try again in a minute.' }; }
}

/* ---------- the page ---------- */

async function audit(db, session, action, id, detail) {
  try { await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action, entity: 'setup', entity_id: id, detail }]); } catch (e) { console.error('audit failed', e && e.message); }
}

export async function setupHome(session, { env = process.env, db = DB, fetchImpl = fetch } = {}) {
  requireSuper(session);
  const [rows, systeme, back, senders, orgs, branches] = await Promise.all([resendAccounts(env, db, fetchImpl), systemeRows(env, db), hookRows(env, db), brands(db),
    db.select('frontrow', 'organizations', 'select=id,name&active=eq.true&order=name.asc'), db.select('frontrow', 'branches', 'select=id,name,organization_id&active=eq.true&order=name.asc')]);
  const letter = nextLetter(rows);
  const domains = rows.flatMap((a) => a.domains.map((d) => ({ name: d.name, status: d.status, account: a.letter, senders: senders.filter((b) => b.from_email.endsWith(`@${d.name}`)).map((b) => b.name) }))).sort((x, y) => x.name.localeCompare(y.name));
  return {
    free: FREE_DOMAINS, accounts: rows.map(({ domains: ds, ...a }) => ({ ...a, domains: ds.map((d) => d.name) })), domains,
    next: letter ? { letter, variable: `RESEND_API_KEY_${letter}` } : null, systeme, back, brands: Object.entries(BRANDS).map(([key, b]) => ({ key, name: b.name })),
    orgs: orgs || [], branches: branches || [],
    // Google Calendar (lib/google.js): whether its two settings are in Vercel, and what to paste into Google.
    google: { ready: googleReady(env), callback: callbackOf(env), site: siteOf(env) }
  };
}

export async function setupAction(session, b, { env = process.env, db = DB, fetchImpl = fetch, dns } = {}) {
  requireSuper(session);
  const o = { env, db, fetchImpl, dns: dns || defaultDns() };
  if (b.op === 'domain') return domainState(session, b.domain, o);
  if (b.op === 'domain-add') return addDomain(session, b, o);
  if (b.op === 'domain-check') return checkDomain(session, b, o);
  if (b.op === 'domain-test') return testEmail(session, b, o);
  if (b.op === 'account-save') {
    const list = (await accounts(db))[String(b.letter || '').toUpperCase()];
    await saveSender(session, { letter: b.letter, label: b.label, notes: b.notes, domains: list ? list.domains : [] }, db);
    return setupHome(session, o);
  }
  if (b.op === 'systeme-save') return saveSysteme(session, b, o);
  if (b.op === 'systeme-check') return checkSysteme(b, o);
  if (b.op === 'systeme-delete') { await db.remove('core', 'systeme_accounts', `id=eq.${/^[A-Z]{2,20}$/.test(b.id) ? b.id : 'none'}`); await audit(db, session, 'setup.systeme_remove', b.id, {}); return setupHome(session, o); }
  if (b.op === 'systeme-connect') { const r = await openDoor(session, String(b.id || ''), { byHand: b.byHand === true, ...o }); return { ...r, back: await hookRows(env, db) }; }
  if (b.op === 'systeme-disconnect') { const r = await shutDoor(session, String(b.id || ''), o); return { ...r, back: await hookRows(env, db) }; }
  throw bad('Unknown action.');
}
