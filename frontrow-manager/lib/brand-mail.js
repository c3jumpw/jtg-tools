import { createHash, randomBytes } from 'node:crypto';
import { select, insert, patch, remove, json, clean, esc, UUID_RE } from './core.js';
import { resendKeyFor, domainOf } from './senders.js';
import { sendEmail } from './mail.js';

/* Email from each brand's own address (sql/039_core_brand_email.sql).
 *
 *   brands(db)                       every brand sender
 *   brandForRecord / brandForCompany which one a client sees: the branch's, the organization's, else the default
 *   senderReady(brand)               whether a Resend account can send from its domain, and which
 *   sendAsBrand(message, brand)      the one way out: picks the account, adds what marketing needs, sends
 *   consentFor / recordConsent       marketing needs a recorded yes; a no always wins
 *   unsubscribe(token)               the link in every marketing email
 *   brandReport / saveBrand / deleteBrand   Admin Console → Keys & Domains
 *
 * A brand whose domain can't send yet refuses: it never goes out quietly
 * from another brand's address. Personal email (one person writing to one
 * person) needs no consent; marketing does, with an unsubscribe link and the
 * brand's mailing address, as US law asks. */

const DB = { select, insert, patch, remove };
const bad = (error, status = 400) => json(status, { error });
const EMAIL = /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const hashOf = (t) => createHash('sha256').update(t).digest('hex');
const COLS = 'slug,name,organization_id,branch_id,from_name,from_email,reply_to,mailing_address,is_default,active';

export async function brands(db = DB) {
  try { return await db.select('core', 'brand_senders', `select=${COLS}&order=name.asc`) || []; } catch (e) { console.error('brand senders not read', e && e.message); return []; }
}
const live = (rows) => rows.filter((b) => b.active);
const pick = (rows, orgId, branchId) => live(rows).find((b) => branchId && b.branch_id === branchId)
  || live(rows).find((b) => orgId && !b.branch_id && b.organization_id === orgId)
  || live(rows).find((b) => b.is_default) || null;

export const brandForCompany = (company, rows) => pick(rows, company && company.organization_id, company && company.branch_id);

/** From a CRM record's Sub-Branch and Branch fields, as shown: "F5" is Fortune 5 Agency, "JTG" is Jump Tech Group. */
export async function brandForRecord(field, rows, db = DB) {
  const sub = field(/^subbranch/), org = field(/^branch$/).split(',').map((s) => s.trim()).filter(Boolean);
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const branches = sub ? await db.select('frontrow', 'branches', 'select=id,organization_id,name,clickup_value') || [] : [];
  const branch = branches.find((b) => same(b.clickup_value, sub) || same(b.name, sub));
  if (branch) return pick(rows, branch.organization_id, branch.id);
  // Two organizations on one record: no telling which, so the default.
  const orgs = org.length === 1 ? await db.select('frontrow', 'organizations', 'select=id,name,slug,clickup_label') || [] : [];
  const o = orgs.find((x) => [x.clickup_label, x.name, x.slug].some((v) => same(v, org[0])));
  return pick(rows, o && o.id, null);
}

export async function senderReady(brand, env = process.env, fetchImpl = fetch, db = DB) {
  const r = await resendKeyFor(brand.from_email, env, fetchImpl, db);
  return r.ok ? { ok: true, key: r.key, account: r.account, confirmed: r.how === 'resend' } : { ok: false, why: r.error };
}

/* ---------- consent ---------- */

/** { state: 'yes' | 'no' | 'none', how, at } for one address and brand. */
export async function consentFor(email, slug, db = DB) {
  const rows = await db.select('core', 'email_consents', `select=brand,state,how,recorded_at&email=eq.${encodeURIComponent(String(email).toLowerCase())}&brand=in.(all,${slug})`) || [];
  const hit = rows.find((r) => r.state === 'no') || rows.find((r) => r.state === 'yes');
  return hit ? { state: hit.state, how: hit.how, at: hit.recorded_at } : { state: 'none', how: '', at: null };
}

export async function recordConsent(session, b, db = DB) {
  const email = clean(b.email, 200).toLowerCase();
  const brand = clean(b.brand, 24) || 'all';
  const how = clean(b.how, 200);
  if (!EMAIL.test(email)) throw bad('That isn’t an email address.');
  if (brand !== 'all' && !(await brands(db)).some((x) => x.slug === brand)) throw bad('Choose a brand.');
  if (b.state !== 'no' && how.length < 4) throw bad('Say how they agreed, like “Ticked the box on the brand quiz, Dec 3”.');
  const was = await consentFor(email, brand === 'all' ? 'all' : brand, db);
  if (b.state !== 'no' && was.state === 'no' && b.askedAgain !== true) throw bad('They said no before. Change it only if they asked to hear from you again.', 409);
  await db.insert('core', 'email_consents', [{ email, brand, state: b.state === 'no' ? 'no' : 'yes', how: how || 'Asked to stop', recorded_by: session ? session.personId || null : null, recorded_at: new Date().toISOString() }], { onConflict: 'email,brand' });
  // A yes for one brand lifts a no for that brand only, never one for all of them.
  return consentFor(email, brand, db);
}

/* ---------- sending ---------- */

const siteUrl = (env) => (env.SITE_URL || 'https://core.mkcworkspace.com').replace(/\/$/, '');

/** The email as it goes: the words, and for marketing why they get it, the way out and the mailing address. */
export function wrap(brand, m, { unsubUrl = '' } = {}) {
  const foot = m.purpose === 'marketing' ? { why: `You’re getting this because you agreed to hear from ${brand.name}.`, address: `${brand.name}, ${brand.mailing_address}` } : null;
  return {
    text: foot ? `${m.body}\n\n--\n${foot.why}\nStop these emails: ${unsubUrl}\n${foot.address}` : m.body,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#1F2937">${esc(m.body).replace(/\n/g, '<br>')}</div>${foot
      ? `<div style="margin-top:28px;padding-top:14px;border-top:1px solid #E5E7EB;font-family:Arial,sans-serif;font-size:12px;line-height:1.6;color:#6B7280">${esc(foot.why)} <a href="${esc(unsubUrl)}" style="color:#374151">Stop these emails</a><br>${esc(foot.address)}</div>` : ''}`
  };
}

/**
 * Sends one stored message as its brand. Replies go to the brand's inbox, or while it has none
 * (its sender's mailbox isn't set up) to whoever sent or approved it: never to an address nobody reads.
 * Returns { error } or { id } (Resend's own number for it).
 */
export async function sendAsBrand(m, { db = DB, env = process.env, fetchImpl = fetch } = {}) {
  const brand = (await brands(db)).find((b) => b.slug === m.brand && b.active);
  if (!brand) return { error: 'That brand’s sender is no longer set up.' };
  const ready = await senderReady(brand, env, fetchImpl, db);
  if (!ready.ok) return { error: `${brand.name} can’t send yet: ${ready.why}` };
  let headers, unsubUrl = '';
  if (m.purpose === 'marketing') {
    const said = await consentFor(m.to_addr, brand.slug, db);
    if (said.state !== 'yes') return { error: said.state === 'no' ? `${m.to_addr} asked not to get marketing email.` : `There’s no recorded yes to marketing email from ${m.to_addr}.` };
    if (!brand.mailing_address) return { error: `Add a mailing address for ${brand.name} first (Admin Console → Keys & Domains): marketing email has to carry one.` };
    const token = randomBytes(24).toString('base64url');
    await db.patch('core', 'messages', `id=eq.${m.id}`, { unsub_hash: hashOf(token) });
    unsubUrl = `${siteUrl(env)}/api/unsubscribe?t=${token}`;
    headers = { 'List-Unsubscribe': `<${unsubUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' };
  }
  const out = {};
  const error = await sendEmail({
    to: m.to_addr, subject: m.subject, ...wrap(brand, m, { unsubUrl }), key: `message-${m.id}`, headers, out,
    from: `${brand.from_name.replace(/[<>"@]/g, '')} <${brand.from_email}>`, replyTo: brand.reply_to || m.reply_to || undefined, apiKey: ready.key
  }, env, fetchImpl);
  return error ? { error } : { id: out.id || null };
}

/** The unsubscribe link: whose, and from which brand. With stop, it is done. */
export async function unsubscribe(token, stop, db = DB) {
  if (!/^[A-Za-z0-9_-]{32}$/.test(String(token || ''))) return null;
  const [m] = await db.select('core', 'messages', `select=id,to_addr,brand&unsub_hash=eq.${hashOf(token)}`) || [];
  if (!m) return null;
  const brand = (await brands(db)).find((b) => b.slug === m.brand);
  if (stop) await recordConsent(null, { email: m.to_addr, brand: m.brand, state: 'no', how: 'Used the unsubscribe link' }, db);
  return { brand: brand ? brand.name : 'us', email: m.to_addr };
}

/* ---------- Admin Console ---------- */

export async function brandReport(env = process.env, db = DB, fetchImpl = fetch) {
  const rows = await brands(db);
  const [orgs, branches] = await Promise.all([db.select('frontrow', 'organizations', 'select=id,name&active=eq.true&order=name.asc'), db.select('frontrow', 'branches', 'select=id,name,organization_id&active=eq.true&order=name.asc')]);
  return {
    rows: await Promise.all(rows.map(async (b) => {
      const r = await senderReady(b, env, fetchImpl, db);
      return { ...b, ready: r.ok, account: r.account || null, confirmed: Boolean(r.confirmed), why: r.why || '' };
    })),
    orgs: orgs || [], branches: branches || []
  };
}

export async function saveBrand(session, b, db = DB) {
  const rows = await brands(db);
  const name = clean(b.name, 80);
  if (!name) throw bad('Name the brand.');
  const slug = String(b.slug || '') || name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24);
  if (!/^[a-z0-9-]{2,24}$/.test(slug)) throw bad('Use a longer name for the brand.');
  if (!b.slug && rows.some((r) => r.slug === slug)) throw bad('That brand is already listed.');
  const from_email = clean(b.fromEmail, 200).toLowerCase(), reply_to = clean(b.replyTo, 200).toLowerCase();
  if (!EMAIL.test(from_email)) throw bad('Sends from: type an address like pia@befortune5.com.');
  if (reply_to && !EMAIL.test(reply_to)) throw bad('Replies go to: type an email address, or leave it empty.');
  const organization_id = UUID_RE.test(String(b.organizationId || '')) ? b.organizationId : null;
  const branch_id = UUID_RE.test(String(b.branchId || '')) ? b.branchId : null;
  const twin = rows.find((r) => r.slug !== slug && (branch_id ? r.branch_id === branch_id : organization_id && !r.branch_id && r.organization_id === organization_id));
  if (twin) throw bad(`${twin.name} already sends for that ${branch_id ? 'branch' : 'organization'}.`);
  const row = { slug, name, organization_id, branch_id, from_name: clean(b.fromName, 80).replace(/[<>"@]/g, '') || name, from_email, reply_to: reply_to || null, mailing_address: clean(b.mailingAddress, 200), active: b.active !== false, is_default: Boolean(b.isDefault), updated_at: new Date().toISOString(), updated_by: session.personId || null };
  if (row.is_default) await db.patch('core', 'brand_senders', `is_default=eq.true&slug=neq.${slug}`, { is_default: false });
  await db.insert('core', 'brand_senders', [row], { onConflict: 'slug' });
  await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action: 'brand_sender.save', entity: 'brand_sender', entity_id: slug, detail: { domain: domainOf(from_email) } }]);
  return { done: true };
}

export async function deleteBrand(session, slug, db = DB) {
  if (!/^[a-z0-9-]{2,24}$/.test(String(slug || ''))) throw bad('Choose a brand.');
  await db.remove('core', 'brand_senders', `slug=eq.${slug}`);
  await db.insert('core', 'audit_log', [{ actor_person_id: session.personId || null, tool: 'core', action: 'brand_sender.delete', entity: 'brand_sender', entity_id: slug, detail: {} }]);
  return { done: true };
}
