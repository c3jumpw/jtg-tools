import { select, insert, patch, remove, clean } from './core.js';
import { decided } from './trash-put.js';

/* Keeping spam out of Leads (sql/044_core_trash.sql).
 *
 * MK, Dec 24, 2026: "there were some spam inquiries that made it to leads list".
 *
 * Two ways a lead is taken for spam:
 *   blocked   a person marked that address or number as spam before
 *             (core.blocked_senders);
 *   looks     it has the marks of one that a form robot sent. Kept to signs a
 *             real person's lead doesn't show:
 *               - a Gmail address chopped up with dots (a.bc.d.e.12@gmail.com),
 *                 the trick for signing one mailbox up many times;
 *               - a web address where the name goes;
 *               - a crowd: ten or more leads from the same form within a day,
 *                 with only a first name, and one that isn't in the address.
 *
 * What is caught goes to the Trash marked as spam, never away: Not Spam brings
 * it back and lets the address in again (lib/trash.js). A new lead is checked
 * as it arrives, from a site form (lib/crm-intake.js) or in the copy from
 * ClickUp (lib/mirror.js). Leads already in the list are only pointed out, for
 * a person to look at (spamSuspects).
 *
 * Pure where it can be; db is optional so tests can pass a fake. */

const DB = { select, insert, patch, remove };
export const CROWD = 10;
const DAY = 864e5;
const notReady = (e) => e && (e.status === 404 || /PGRST20[45]|42P01|42703|does not exist/.test(String(e.body || e.message || '')));

/** How an address is compared: lower case; a Gmail one without its dots and +tag. '' when it isn't one. */
export function emailKey(raw) {
  const m = /^([^\s@<>"]+)@([^\s@<>"]+\.[a-z]{2,})$/.exec(String(raw || '').trim().toLowerCase());
  if (!m) return '';
  if (!/^(gmail|googlemail)\.com$/.test(m[2])) return `${m[1]}@${m[2]}`;
  return `${m[1].split('+')[0].replace(/\./g, '')}@gmail.com`;
}
/** A number's last ten digits; '' when there aren't that many. */
export const phoneKeyOf = (raw) => { const d = String(raw || '').replace(/\D/g, ''); return d.length >= 10 && d.length <= 15 ? d.slice(-10) : ''; };

const EMAIL_IN = /[^\s@<>"():,;]+@[^\s@<>"():,;]+\.[a-z]{2,}/i;
const valueOf = (row, test) => (row.custom_fields || []).filter((f) => test.test(String(f.name || '')) && typeof f.value === 'string' && f.value.trim()).map((f) => f.value.trim());

/** What the check reads off a record: { name, emails, phones, last, form, at }. Some leads carry the address in their name. */
export function leadFacts(row) {
  const name = String(row.name || '').trim();
  const emails = [...valueOf(row, /email/i), ...((EMAIL_IN.exec(name) || []).slice(0, 1))];
  return {
    name, emails: [...new Set(emails.map((e) => e.toLowerCase()))], phones: valueOf(row, /phone/i),
    last: valueOf(row, /^last name$/i)[0] || '', first: valueOf(row, /^first name$/i)[0] || '',
    // "JTG · Updates sign-up (Dec 11, 2026)" → the form, without its date.
    form: (valueOf(row, /opt-?in action/i)[0] || '').replace(/\s*\([^)]*\)\s*$/, ''),
    at: Date.parse(row.clickup_created_at || row.created_at || '') || 0
  };
}

/** a.bc.d.e.12@gmail.com: five or more pieces, hardly any of them a word. */
export function choppedGmail(email) {
  const m = /^([^@]+)@(gmail|googlemail)\.com$/i.exec(String(email || '').trim());
  if (!m) return false;
  const bits = m[1].split('+')[0].split('.');
  return bits.length >= 5 && bits.join('').length / bits.length <= 3;
}

const letters = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
/** Only a first name, and the address doesn't have it. */
export function nameless(f) {
  if (f.last || f.phones.length || !f.emails.length) return false;
  const words = String(f.first || f.name).trim().split(/\s+/);
  if (words.length !== 1 || EMAIL_IN.test(f.name)) return false;
  const w = letters(words[0]);
  const box = letters(f.emails[0].split('@')[0]);
  return w.length >= 2 && !box.includes(w) && !(w.length > 3 && box.includes(w.slice(0, 4)));
}

/** Why one lead looks like spam, in plain words, or ''. crowd: how many came from the same form within a day of it. */
export function looksLikeSpam(f, crowd = 0) {
  if (/https?:\/\/|www\.[a-z0-9-]+\./i.test(f.name)) return 'A web address where the name goes';
  if (f.emails.some(choppedGmail)) return 'A Gmail address broken up with dots, as sign-up bots write them';
  if (crowd >= CROWD && nameless(f)) return `One of ${crowd} sign-ups from the same form that day, with a name that isn’t in its address`;
  return '';
}

/** How many of these came from the same form within a day of f. */
const crowdOf = (f, all) => (f.form ? all.filter((o) => o.form === f.form && Math.abs(o.at - f.at) <= DAY / 2).length : 0);

/** The blocked sender a lead comes from, or null. */
export async function blockedBy(emails, phones, db = DB) {
  const e = [...new Set(emails.map(emailKey).filter(Boolean))];
  const p = [...new Set(phones.map(phoneKeyOf).filter(Boolean))];
  if (!e.length && !p.length) return null;
  try {
    const rows = await db.select('core', 'blocked_senders', `select=id,kind,value,shown,hits&value=in.(${[...e, ...p].map((v) => encodeURIComponent(`"${v}"`)).join(',')})`) || [];
    return rows.find((r) => (r.kind === 'email' ? e : p).includes(r.value)) || null;
  } catch (err) { if (notReady(err)) return null; throw err; }
}

export async function countHit(row, db = DB) {
  try { await db.patch('core', 'blocked_senders', `id=eq.${row.id}`, { hits: (row.hits || 0) + 1, last_hit_at: new Date().toISOString() }); } catch (e) { console.error('spam hit failed', e && e.message); }
}

/** Remembers a spam lead's addresses and numbers, so nothing else from them gets in. Returns how many are new. */
export async function blockSender(row, session, db = DB) {
  const f = leadFacts(row);
  const want = [...f.emails.map((e) => ({ kind: 'email', value: emailKey(e), shown: clean(e, 200) })), ...f.phones.map((p) => ({ kind: 'phone', value: phoneKeyOf(p), shown: clean(p, 200) }))].filter((x) => x.value);
  let n = 0;
  for (const w of want) {
    const [have] = await db.select('core', 'blocked_senders', `select=id&kind=eq.${w.kind}&value=eq.${encodeURIComponent(w.value)}`) || [];
    if (have) continue;
    await db.insert('core', 'blocked_senders', [{ ...w, blocked_by: session.personId || null, blocked_at: new Date().toISOString(), hits: 0 }]);
    n++;
  }
  return n;
}

/** Lets a lead's addresses and numbers in again. */
export async function letIn(row, db = DB) {
  const f = leadFacts(row);
  const keys = [...f.emails.map(emailKey), ...f.phones.map(phoneKeyOf)].filter(Boolean);
  if (keys.length) await db.remove('core', 'blocked_senders', `value=in.(${keys.map((v) => encodeURIComponent(`"${v}"`)).join(',')})`);
}

/**
 * Whether a lead that is arriving is spam: { why, blocked } or null. facts as
 * leadFacts gives them. Never throws: a lead is let in when the check can't run.
 */
export async function screenLead(facts, listId, db = DB) {
  try {
    const b = await blockedBy(facts.emails, facts.phones, db);
    if (b) { await countHit(b, db); return { why: `From ${b.shown || b.value}, marked as spam before`, blocked: true }; }
    let crowd = 0;
    if (facts.form && nameless(facts)) {
      const since = new Date((facts.at || Date.now()) - DAY).toISOString();
      const rows = await db.select('core', 'tasks', `select=name,custom_fields,clickup_created_at&list_id=eq.${listId}&clickup_created_at=gte.${encodeURIComponent(since)}&limit=1000`) || [];
      const at = facts.at || Date.now();
      crowd = rows.map(leadFacts).filter((o) => o.form === facts.form && at - o.at <= DAY && o.at <= at).length + 1;
    }
    const why = looksLikeSpam(facts, crowd);
    return why ? { why, blocked: false } : null;
  } catch (e) { console.error('spam check failed', e && e.message); return null; }
}

/** Leads in the list that look like spam, newest first: [{ row, why }]. A person decides. */
export async function spamSuspects(listId, db = DB) {
  const rows = await db.select('core', 'tasks', `select=id,clickup_id,name,status,closed,custom_fields,clickup_created_at&list_id=eq.${listId}&gone=eq.false&archived=eq.false&order=clickup_created_at.desc&limit=5000`) || [];
  const facts = rows.map(leadFacts);
  const known = new Set();
  for (let i = 0; i < rows.length; i += 200) for (const x of await decided(rows.slice(i, i + 200).map((r) => r.id), db)) known.add(x);
  const blocked = new Set();
  try {
    for (const b of await db.select('core', 'blocked_senders', 'select=kind,value&limit=10000') || []) blocked.add(`${b.kind}:${b.value}`);
  } catch (e) { if (!notReady(e)) throw e; }
  const out = [];
  rows.forEach((row, i) => {
    if (known.has(row.id)) return; // someone has looked at it already
    const f = facts[i];
    const from = f.emails.some((e) => blocked.has(`email:${emailKey(e)}`)) || f.phones.some((p) => blocked.has(`phone:${phoneKeyOf(p)}`));
    const why = from ? 'From an address marked as spam before' : looksLikeSpam(f, crowdOf(f, facts));
    if (why) out.push({ row, why });
  });
  return out;
}
