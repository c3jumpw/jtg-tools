/* Makes the assistants' notes quick to read (MK, Dec 22: "it has to look more
 * user friendly than this", "not digestible on mobile certainly"). Plain
 * functions on text, so they can be tested. They only cut lines and pick out
 * what is asked; the words stay the writer's own, and the full note is always
 * one tap away, because the details are the log. */

const ABBR = /(?:^|[\s(“"])(?:[A-Z]|vs|v|Mr|Mrs|Ms|Dr|St|Ep|No|Nos|Inc|Co|Corp|Ltd|Jr|Sr|approx|est|incl|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Mon|Tue|Wed|Thu|Fri|Sat|Sun|e\.g|i\.e|a\.m|p\.m)\.$/;

/** Text into sentences: at . ! ? before a space and a new start, never after a short form like "vs.". */
export function sentences(text) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  const out = [];
  let from = 0;
  for (let i = 0; i < s.length - 1; i += 1) {
    if (!/[.!?]/.test(s[i])) continue;
    let end = i + 1;
    while (end < s.length && /["”’)\]]/.test(s[end])) end += 1;
    if (s[end] !== ' ' || !/[A-Z0-9"“‘([]/.test(s[end + 1] || '')) continue;
    if (s[i] === '.' && ABBR.test(s.slice(Math.max(0, i - 10), i + 1))) continue;
    out.push(s.slice(from, end).trim());
    from = end + 1;
    i = end;
  }
  if (from < s.length) out.push(s.slice(from).trim());
  return out.filter(Boolean);
}

/** "a, b, and c" into its parts; commas inside quotes or brackets don't count. */
export function parts(text) {
  const s = String(text || '').trim().replace(/[.;]$/, '');
  const out = [];
  let deep = 0;
  let quoted = false;
  let cur = '';
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (c === '(' || c === '[') deep += 1;
    else if (c === ')' || c === ']') deep = Math.max(0, deep - 1);
    else if (c === '"') quoted = !quoted;
    else if (c === '“') quoted = true;
    else if (c === '”') quoted = false;
    if (((c === ',' && /\s/.test(s[i + 1] || '')) || (c === ';')) && !deep && !quoted) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((p) => p.trim().replace(/^(?:and|or)\s+/i, '')).filter(Boolean);
}

const upper = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const STRUCTURED = /^\s{0,3}(?:#{1,6}\s|[-*+•]\s|\d{1,3}[.)]\s|>|\||```|---+\s*$)|\*\*[^*]+\*\*|!\[/m;
const WAIT_RE = /^(?:still )?waiting on (?:MK|you)(?: for)?\s*:?\s+(.+)$/i;

/** Whether text is one of the plain blocks written before there was a format. */
export const isWall = (text) => { const s = String(text || ''); return s.length > 180 && !STRUCTURED.test(s); };

/** A plain block as short lines, with what it waits on as its own list. The same words, in the same order. */
export function tidy(text) {
  if (!isWall(text)) return String(text || '');
  const out = [];
  for (const line of String(text).split(/\n+/)) {
    for (const s of sentences(line)) {
      const w = WAIT_RE.exec(s);
      const list = w ? parts(w[1]) : [];
      if (w && list.length > 1) {
        out.push('', `**${upper(s.slice(0, s.length - w[1].length).trim().replace(/:$/, ''))}**`, ...list.map((p) => `- ${upper(p)}`), '');
      } else if (/^Carried over from ClickUp/i.test(s)) out.push('', `*${s}*`);
      else out.push(`- ${s}`);
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const CHASE_RE = /^[A-Za-z]{2,12} chase(?: \d+)?\b\s*(?:\([^)\n]{0,60}\)|,[^\n]{0,60}?)?:\s+/i;
const DATE_RE = /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,? )?(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}(?:,? \d{4})?(?:,? \d{1,2}:\d{2}(?: ?[ap]\.?m\.?)?)?(?: ET)?:\s+/i;
const NEXT_RE = /^(?:the |so the )?next(?: step)?(?: for (?:MK|you))?(?: is(?: for (?:MK|you))? to|:)\s+(.+)$/i;
const BOILER = /^(?:nothing (?:else )?(?:was|has been) (?:sent|changed)(?: or (?:sent|changed))?|no change)\.?$/i;

/**
 * One note, ready to show: { chase, lead, next, more }.
 *   chase  a reminder that something still waits
 *   lead   its first sentence
 *   next   the next step it names, if it names one
 *   more   whether the full note says more than that
 */
export function readNote(body) {
  const text = String(body || '').trim();
  const chase = CHASE_RE.test(text);
  const bare = text.replace(CHASE_RE, '').replace(DATE_RE, '');
  const first = bare.split('\n').map((l) => l.trim()).filter((l) => l && !/^(?:[-=*_]{3,}|```.*)$/.test(l));
  let lines;
  if (STRUCTURED.test(bare)) {
    // Written with formatting: its first line says it, the rest opens with a tap.
    lines = first.slice(0, 1).map((l) => l.replace(/^(?:#{1,6}|[-*+•]|\d{1,3}[.)]|>)\s+/, ''));
  } else lines = first.flatMap(sentences);
  let next = null;
  const rest = [];
  for (const l of lines) {
    const m = NEXT_RE.exec(l);
    if (m && !next) next = upper(m[1].replace(/\.$/, ''));
    else if (!BOILER.test(l)) rest.push(l);
  }
  const lead = upper(rest[0] || (next ? '' : first[0] || text));
  const shown = [lead, next].filter(Boolean).join(' ').length;
  return { chase, lead, next, more: rest.length > 1 || first.length > 1 && STRUCTURED.test(bare) || bare.length > shown + 40 };
}

/** What an older item marked as waiting needs, from its newest note that says so. */
export function needOf(notes) {
  for (const n of notes || []) { const r = readNote(n.body); if (r.next) return r.next; }
  for (const n of notes || []) {
    for (const s of sentences(n.body)) { const m = WAIT_RE.exec(s); if (m) return upper(m[1].replace(/\.$/, '')); }
  }
  return null;
}

/**
 * The log, newest first, with a writer's repeated reminders folded behind the
 * newest one: [{ note, earlier: [notes] }]. Nothing is left out.
 */
export function foldLog(comments, writerOf) {
  const out = [];
  const heads = new Map();
  for (const c of comments) {
    const chase = !c.headline && CHASE_RE.test(String(c.body || '').trim());
    const key = chase ? writerOf(c) : null;
    if (key && heads.has(key)) heads.get(key).earlier.push(c);
    else { const e = { note: c, chase, earlier: [] }; out.push(e); if (key) heads.set(key, e); }
  }
  return out;
}

/** A question without its filing code: "DECISION 2 of 3 · Rosa: …" is "Rosa: …"; a long one splits into the ask and why. */
export function readAsk(question) {
  const s = String(question || '').trim()
    .replace(/^(?:DECISION|COACH|ASK|ITEM)\s*\d+(?:\s*of\s*\d+)?\s*[·:.-]\s*/i, '')
    .replace(/^[A-Z]{1,2}\d{1,3}\s*\([^)]{1,30}\)\s*:\s*/, '')
    .replace(/^[A-Z][A-Z0-9]{1,11}\s·\s/, '');
  const list = sentences(s);
  if (s.length <= 110 || list.length < 2) return { ask: upper(s), why: [] };
  return { ask: upper(list[0]), why: list.slice(1) };
}

/** A title without the assistant's code in front: "CREATIVE · Spring flyer" is "Spring flyer". */
export const plainTitle = (title) => String(title || '').replace(/^[A-Z][A-Z0-9_]{1,11}\s·\s(?=\S)/, '');

const DAY = 864e5;
const dayIn = (d) => new Intl.DateTimeFormat('en-CA').format(d);
/** "Just now", "3:30 PM", "Yesterday, 3:30 PM", "Fri, Dec 18". */
export function whenText(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  if (now - d < 60e3 && now - d > -60e3) return 'Just now';
  if (dayIn(d) === dayIn(now)) return time;
  if (dayIn(d) === dayIn(new Date(now - DAY))) return `Yesterday, ${time}`;
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
/** How long something has waited: "today", "1 day", "6 days". */
export function waited(iso, now = Date.now()) {
  const n = Math.floor((now - Date.parse(iso)) / DAY);
  return n < 1 ? 'today' : n === 1 ? '1 day' : `${n} days`;
}
/** A deadline against today: { text: "4 days late", late: true }, or null without one. */
export function dueText(iso, now = new Date()) {
  if (!iso) return null;
  const d = new Date(iso);
  const days = Math.round((Date.parse(dayIn(d)) - Date.parse(dayIn(now))) / DAY);
  if (days < 0) return { text: `${-days} day${days === -1 ? '' : 's'} late`, late: true };
  if (days === 0) return { text: 'Due today', late: d < now, soon: true };
  if (days === 1) return { text: 'Due tomorrow', soon: true };
  return { text: `Due ${d.toLocaleDateString('en-US', { weekday: days < 7 ? 'long' : undefined, ...(days < 7 ? {} : { month: 'short', day: 'numeric' }) })}` };
}
