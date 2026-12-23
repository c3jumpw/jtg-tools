/* What a notebook starts with, shared by the server (lib/notebooks.js) and the
 * page (js/notebook.js): the kinds of page and what each opens with, and the
 * starting pages for each kind of entry. A super admin can put their own
 * starting pages in place of these (core.notebook_templates).
 *
 * The starting pages follow MK's own ClickUp notebooks, without the parts Core
 * keeps by itself (the activity and Quo logs) and without [placeholders]: a
 * page nobody has written on yet says what goes there, and is left out of
 * search and exports. */

/** Each kind of page: its name, its icon, a line about it, and what a new one opens with. */
export const KINDS = {
  page: { label: 'Blank Page', icon: 'prompts', about: 'Anything', starter: '' },
  meeting: { label: 'Meeting', icon: 'accounts', about: 'Who, what was said, next steps', starter: '## Who Was There\n\n\n\n## What We Talked About\n\n\n\n## Decisions\n\n\n\n## Next Steps\n\n- [ ] ' },
  plan: { label: 'Plan', icon: 'map', about: 'Goal, scope, steps, dates', starter: '## Goal\n\n\n\n## What’s Included\n\n- \n\n## Steps\n\n- [ ] \n\n## Dates\n\n\n\n## Open Questions\n\n- ' },
  process: { label: 'Process', icon: 'numbers', about: 'How to do it, step by step', starter: '## When to Use This\n\n\n\n## Steps\n\n1. \n\n## Good to Know\n\n- ' },
  prompt: { label: 'Prompt', icon: 'spark', about: 'Copied with one tap, old versions kept', starter: '' },
  media: { label: 'Media & Copy', icon: 'picture', about: 'Pictures, files, captions, links', starter: '## Pictures and Files\n\n\n\n## Copy\n\n\n\n## Links\n\n- ' }
};
export const KIND_KEYS = Object.keys(KINDS);

export const STATES = { idea: 'Idea', doing: 'In Progress', done: 'Done' };

const words = (s) => String(s || '').replace(/[\s#>*_|`~\-–—:.]+|\[[ xX]?\]|\d+[.)]/g, '').toLowerCase();
/** Nobody has written on it: empty, or only the headings it opened with. */
export function isBlank(page) {
  if (String(page.transcript || '').trim() || page.has_transcript) return false;
  const w = words(page.body);
  return !w || w === words((KINDS[page.kind] || KINDS.page).starter);
}

/** A page's text for an export, without the starting headings nobody wrote under. */
export function filledIn(page) {
  const own = new Set((KINDS[page.kind] || KINDS.page).starter.split('\n').filter((l) => l.startsWith('## ')));
  if (!own.size) return page.body || '';
  const parts = [];
  let fenced = false;
  for (const l of String(page.body || '').split('\n')) {
    if (/^\s{0,3}```/.test(l)) fenced = !fenced;
    if ((!fenced && /^#{1,6}\s/.test(l)) || !parts.length) parts.push([l]); else parts[parts.length - 1].push(l);
  }
  return parts.filter(([head, ...rest]) => !own.has(head.trim()) || words(rest.join(' '))).map((p) => p.join('\n')).join('\n').trim();
}

/* The starting pages. adds: a section, and the kind of page + puts under it. */
const meetings = (name = 'Meetings') => ({ title: name, adds: 'meeting', hint: 'Meeting notes, kept as a reference for this record. Add one with +.' });
const files = (title, hint) => ({ title, kind: 'media', hint });

export const TEMPLATES = {
  leads: { one: 'Lead', pages: [
    { title: 'Background', hint: 'Who they are, how they found us, what they need.' },
    meetings(),
    files('Files', 'What they sent, and what we sent them.')
  ] },
  contacts: { one: 'Contact', pages: [
    { title: 'Background', hint: 'Who they are, how we work together, what matters to them.' },
    meetings('Meetings & Workshops'),
    files('Files', 'Documents, pictures and links to keep.')
  ] },
  pipeline: { one: 'Deal', pages: [
    { title: 'Scope', kind: 'plan', hint: 'What they want, what we’re offering, the numbers.' },
    meetings('Meetings & Workshops'),
    { title: 'Project Files', adds: 'page', hint: 'Drafts and deliverables. Mark each page Idea, In Progress or Done.' }
  ] },
  companies: { one: 'Account', pages: [
    { title: 'Overview', hint: 'Who they are, who to talk to, how they like to work.' },
    meetings('Meetings & Workshops'),
    { title: 'Project Files', adds: 'page', hint: 'Work by project. Mark each page Idea, In Progress or Done.' },
    files('Brand & Media', 'Logos, colors, photos, approved copy.')
  ] },
  'crm-tasks': { one: 'Task', pages: [
    { title: 'Notes', hint: 'Anything worth keeping about this task.' },
    files('Files', 'Documents, pictures and links to keep.')
  ] },
  item: { one: 'Project', pages: [
    { title: 'What This Project Is', kind: 'plan', hint: 'The goal, what’s included, the steps.' },
    { title: 'Working Notes', adds: 'page', hint: 'A page for each step or part of the work.' },
    meetings(),
    { title: 'Prompts', adds: 'prompt', hint: 'Prompts used for this work, with their older versions.' },
    files('Files', 'Documents, pictures, copy and links.')
  ] }
};

/** "Lead Notebook": what a notebook with no name of its own is called. */
export const notebookName = (type) => `${(TEMPLATES[type] || TEMPLATES.item).one} Notebook`;

/** Reads a saved template's pages, keeping only what a template may hold. Two levels at most. */
export function cleanTemplate(pages, depth = 0) {
  return (Array.isArray(pages) ? pages : []).slice(0, 40).map((p) => {
    const title = String((p && p.title) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (!title) return null;
    return {
      title,
      ...(KINDS[p.adds] ? { adds: p.adds } : {}),
      ...(KINDS[p.kind] && p.kind !== 'page' ? { kind: p.kind } : {}),
      ...(p.hint ? { hint: String(p.hint).slice(0, 300) } : {}),
      ...(p.body ? { body: String(p.body).slice(0, 20000) } : {}),
      ...(depth < 1 && Array.isArray(p.pages) && p.pages.length ? { pages: cleanTemplate(p.pages, depth + 1) } : {})
    };
  }).filter(Boolean);
}
