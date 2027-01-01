import { titleCase } from '../js/text.js';
import { parseLog } from './mirror.js';

/* What a change to a Sales record says in its activity (MK, Jan 1: "I want to
 * see what it changed from and to, without long, messy notes").
 *
 * One save is one line, and the line says what matters:
 *
 *   Opportunity $500 → $750 · Next action Jan 4 → Jan 8
 *   Opportunity $500 → $750 · Contact info updated (3 fields)
 *   Contact info updated (phone, email)
 *
 * Amounts, statuses, the close date and the next action date are spelled out,
 * old to new, three at most; the rest is grouped by kind. The line goes to
 * ClickUp as "[LOG] … — who | when". Every field's old and new value is kept
 * with the save in core.audit_log, and shown when the line is opened
 * (lib/sales.js): only there, so a phone number or an email never leaves Core.
 *
 * Internal: client update drafts and message drafts leave these lines out
 * (isEditLine; lib/activity.js, lib/messages.js). */

const MAX_SPELLED = 3;
const MAX_PARTS = 4;
const LONG = 120;
const MONEY = ['currency', 'number'];
const CHOICE = ['drop_down', 'labels', 'short_text', 'status'];
/** Always old to new, in this order: [the field's name, its types, what the line calls it]. */
const SPELLED = [
  [/^opportunity( amount)?$/i, MONEY, () => 'Opportunity'],
  [/^deposit( amount)?$/i, MONEY, () => 'Deposit'],
  [/^(remaining )?balance( due)?$/i, MONEY, () => 'Remaining balance'],
  [/^(expected |estimated )?clos(e|ed|ing) date$/i, ['date'], () => 'Close date'],
  [/^next action date$/i, ['date'], () => 'Next action'],
  [/^((deal|invoice|account) )?status( label)?$/i, CHOICE, (n) => { const s = n.replace(/ label$/i, '').toLowerCase(); return s[0].toUpperCase() + s.slice(1); }]
];
const CONTACT = /^(first name|last name|known as|title|location|website|.*\b(address|city|state|zip|social)\b.*)$/i;
const STEPS = /^((next|last) action( link)?|deal action)$/i;

const NY_YEAR = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric' });
const noon = (day) => new Date(`${day}T12:00:00Z`);
const longDay = (day) => noon(day).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' });
const shortDay = (day) => noon(day).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });
/** Safe inside "[LOG] what — who | when" and between this line's own dots. */
const inLine = (s) => { const t = String(s).replace(/\s+/g, ' ').replace(/\|/g, '/').replace(/ — /g, ' - ').replace(/ · /g, ', ').replace(/→/g, '>').trim(); return t.length > 48 ? `${t.slice(0, 47).trimEnd()}…` : t; };

const plainName = (name) => String(name).replace(/[^\p{L}\p{N}\s/&'’().-]/gu, '').replace(/\s*\([^)]*\)/g, '').replace(/^primary contact\s+/i, '').replace(/\s+/g, ' ').trim();
const wordsOf = (name) => plainName(name).split(' ').map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ') || 'a field';

/**
 * one: what the record is ('deal', 'lead'…). list: [{ name, type, from, to }], a field's name and type and its
 * value before and after as the page shows them ('' for none), a date as its day (YYYY-MM-DD). `long` marks
 * text that's never repeated.
 * Returns { what, changes }: the line, and every field for core.audit_log.
 */
export function describeEdit(one, list, now = new Date()) {
  const year = NY_YEAR.format(now);
  const all = list.map((c) => ({ ...c, from: String(c.from ?? ''), to: String(c.to ?? '') }))
    .map((c) => ({ ...c, long: Boolean(c.long) || (c.type === 'text' && (c.from.length > LONG || c.to.length > LONG || /\n/.test(c.from + c.to))) }))
    .filter((c) => c.long || c.from !== c.to);
  const spelled = [], groups = new Map();
  let details = false;
  for (const c of all) {
    const at = SPELLED.findIndex(([test, types]) => types.includes(c.type) && test.test(plainName(c.name)));
    if (at >= 0 && !c.long) { spelled.push({ ...c, at, label: SPELLED[at][2](plainName(c.name)) }); continue; }
    if (c.name === 'Details' && c.type === 'details') { details = true; continue; }
    const kind = ['email', 'phone'].includes(c.type) || CONTACT.test(plainName(c.name)) ? 'Contact info' : STEPS.test(plainName(c.name)) ? 'Next steps' : /^contact$/i.test(one) ? 'Profile' : `${/task/i.test(one) ? 'Task' : one[0].toUpperCase() + one.slice(1)} info`;
    groups.set(kind, [...(groups.get(kind) || []), wordsOf(c.name)]);
  }
  spelled.sort((a, b) => a.at - b.at);

  const day = (d, years) => (years ? longDay(d) : shortDay(d));
  const parts = spelled.slice(0, MAX_SPELLED).map((c) => {
    // The line carries its own date, so a year is said only when it isn't this one.
    const years = c.type === 'date' && [c.from, c.to].some((d) => d && d.slice(0, 4) !== year);
    const say = (v) => (c.type === 'date' ? day(v, years) : inLine(v));
    return `${c.label} ${c.from ? say(c.from) : 'not set'} → ${c.to ? say(c.to) : 'cleared'}`;
  });
  const rest = [...groups].map(([kind, names]) => ({
    n: names.length,
    text: `${kind} updated (${!spelled.length && names.length <= 3 ? names.join(', ') : `${names.length} field${names.length === 1 ? '' : 's'}`})`
  }));
  if (details) rest.push({ n: 1, text: 'Details edited' });
  const room = Math.max(1, MAX_PARTS - parts.length);
  const shown = rest.slice(0, room);
  const more = Math.max(0, spelled.length - MAX_SPELLED) + rest.slice(room).reduce((n, g) => n + g.n, 0);
  const what = [...parts, ...shown.map((g) => g.text), more ? `+${more} more` : null].filter(Boolean).join(' · ');
  const clip = (s) => (s.length > 300 ? `${s.slice(0, 299)}…` : s);
  // Opened, the list runs in the line's order: what's spelled out first, long text last.
  const place = (c) => { const i = spelled.findIndex((x) => x.name === c.name); return i >= 0 ? i : c.long ? 1e6 : 1e3; };
  return { what, changes: [...all].sort((a, b) => place(a) - place(b)).map((c) => (c.long ? { field: c.name, long: true } : { field: c.name, type: c.type, from: clip(c.from), to: clip(c.to) })) };
}

/** A status as the page shows it. */
export const statusWords = (s) => titleCase(String(s || ''));

const PART = /^((Opportunity|Deposit|Remaining balance|Close date|Next action|((Deal|Invoice|Account) )?[Ss]tatus) .+ → .+|(Contact info|Next steps|Profile|(Lead|Deal|Account|Task) info) updated \([^()]+\)|Details edited|\+\d+ more)$/;
/** Whether an activity line is one of these (or the old "Profile updated"), so it stays out of anything drafted for a client. */
export function isEditLine(body) {
  const log = parseLog(body);
  return Boolean(log) && (log.what === 'Profile updated' || log.what.split(' · ').every((p) => PART.test(p)));
}

const firstLine = (s) => String(s || '').split('\n')[0].replace(/\s+/g, ' ').trim();
/**
 * Joins the saved values to their lines. A line's id changes when ClickUp takes
 * it, so it's found by its words, which carry who and the minute; two alike go
 * to the nearest in time. comments: { body, posted_at }; saved: core.audit_log
 * rows { at, detail: { line, changes } }. Returns Map(comment → changes to show).
 */
export function changesFor(comments, saved) {
  const left = (saved || []).filter((s) => s.detail && s.detail.line && Array.isArray(s.detail.changes));
  const out = new Map();
  for (const c of comments) {
    const line = firstLine(c.body);
    const near = left.filter((s) => firstLine(s.detail.line) === line).sort((a, b) => Math.abs(Date.parse(a.at) - Date.parse(c.posted_at)) - Math.abs(Date.parse(b.at) - Date.parse(c.posted_at)))[0];
    if (!near) continue;
    left.splice(left.indexOf(near), 1);
    const say = (x, v) => (x.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? longDay(v) : v);
    out.set(c, near.detail.changes.map((x) => (x.long ? { field: x.field, long: true } : { field: x.field, from: say(x, x.from) || 'not set', to: say(x, x.to) || 'cleared' })));
  }
  return out;
}
