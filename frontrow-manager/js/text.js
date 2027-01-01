/* Title Case for menus and options (MK, Dec 15: "capitalize each word").
 *
 * "pre-engagement" → "Pre-Engagement", "churned/disqualified" →
 * "Churned/Disqualified", "ready for export" → "Ready for Export". Only the
 * label changes: values and saved data keep their own case. Short joining
 * words (for, of, and, to…) stay lower case unless first or last. A word that
 * already has a capital (CRM, ClickUp, iPhone) or holds an @, a dot or a colon
 * (an email, a site, a time) is left as written. */

const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'in', 'nor', 'of', 'on', 'or', 'per', 'the', 'to', 'vs', 'via', 'with']);

export function titleCase(text) {
  const parts = String(text ?? '').split(/(\s+)/);
  const words = parts.map((p, n) => (p.trim() ? n : -1)).filter((n) => n >= 0);
  const first = words[0];
  const last = words[words.length - 1];
  return parts.map((w, n) => {
    if (!w.trim() || /[A-Z@.:]/.test(w)) return w;
    // A word after a colon starts a phrase ("Sort: As Added").
    const prev = words[words.indexOf(n) - 1];
    if (n !== first && n !== last && SMALL.has(w) && !(prev !== undefined && /:$/.test(parts[prev]))) return w;
    return w.replace(/(^|[-/(“"'])([a-zà-ÿ])/g, (m, before, c) => before + c.toUpperCase());
  }).join('');
}

/** A note without the CRM's tag in front and its name and time at the end: “#call [2027-01-01] … — Ana | 01/01/2027 | 9:00 AM”. */
export const plainNote = (text) => String(text || '').replace(/^#[\w-]+\s*(\[\d{4}-\d{2}-\d{2}\]\s*)?/, '').replace(/\s*—\s*[^—|\n]+\|\s*\d{1,2}\/\d{1,2}\/\d{4}\s*\|\s*\d{1,2}:\d{2}\s*[AP]M[ \t]*$/im, '').trim() || String(text || '');
