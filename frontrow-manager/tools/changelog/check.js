/* Checks Frontrow's change log (frontrow-manager/changelog.json). Fails
 * (exit 1) when:
 *   - an entry is malformed: missing title or summary, unknown type,
 *     audience or app, a date that isn't YYYY-MM-DD, a repeated id, or out
 *     of date order (the file is oldest first);
 *   - an entry points at a tour step that doesn't exist;
 *   - Frontrow changed after the newest entry: the last commit touching
 *     frontrow/ or frontrow-manager/ (not counting tests, tools, the tour
 *     pictures, docs or this file) is newer than the newest entry. Add an
 *     entry (see the root CLAUDE.md), or put "[no changelog]" in the commit
 *     message for a change nobody would notice.
 *
 *   node changelog/check.js */
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { GUIDE_STEPS } from '../../js/guide.js';

const REPO = new URL('../../../', import.meta.url).pathname;
const TYPES = ['new', 'improved', 'fixed', 'security'];
const AUDIENCES = ['everyone', 'admin', 'super'];
const APPS = ['manager', 'portal', 'both'];
const problems = [];

let data;
try { data = JSON.parse(readFileSync(`${REPO}frontrow-manager/changelog.json`, 'utf8')); } catch (e) { console.error(`changelog.json is not valid JSON: ${e.message}`); process.exit(1); }
const entries = data.entries || [];
if (!entries.length) problems.push('changelog.json has no entries.');
const steps = new Set(GUIDE_STEPS.map((s) => s.id));
const ids = new Set();
let prev = '';
entries.forEach((e, i) => {
  const at = `entry ${i + 1}${e.id ? ` (${e.id})` : ''}`;
  if (!/^[a-z0-9-]+$/.test(e.id || '')) problems.push(`${at}: needs an id of lower-case letters, digits and dashes.`);
  else if (ids.has(e.id)) problems.push(`${at}: id is used twice.`);
  ids.add(e.id);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '') || Number.isNaN(Date.parse(e.date))) problems.push(`${at}: date must be YYYY-MM-DD.`);
  else { if (e.date < prev) problems.push(`${at}: dated ${e.date}, before the entry above it (${prev}); keep the file oldest first.`); prev = e.date; }
  if (!TYPES.includes(e.type)) problems.push(`${at}: type must be one of ${TYPES.join(', ')}.`);
  if (!AUDIENCES.includes(e.audience)) problems.push(`${at}: audience must be one of ${AUDIENCES.join(', ')}.`);
  if (e.app && !APPS.includes(e.app)) problems.push(`${at}: app must be one of ${APPS.join(', ')}.`);
  if (typeof e.announce !== 'boolean') problems.push(`${at}: announce must be true or false.`);
  if (!e.title || !e.summary) problems.push(`${at}: needs a title and a summary.`);
  if (e.details && !Array.isArray(e.details)) problems.push(`${at}: details must be a list.`);
  for (const s of e.slides || []) if (!steps.has(s)) problems.push(`${at}: slide "${s}" isn't in GUIDE_STEPS (js/guide.js).`);
});

const newest = entries.reduce((m, e) => (e.date > m ? e.date : m), '');
try {
  const out = execFileSync('git', ['log', '-1', '--format=%cs%x09%h%x09%s', '--', 'frontrow', 'frontrow-manager',
    ':(exclude)frontrow-manager/guide', ':(exclude)frontrow-manager/tools', ':(exclude)frontrow-manager/test', ':(exclude)frontrow/test',
    ':(exclude)frontrow-manager/changelog.json', ':(exclude)*.md'], { cwd: REPO, encoding: 'utf8' }).trim();
  if (out) {
    const [when, sha, subject] = out.split('\t');
    // A day's grace: commits are stamped in UTC, entries in local dates.
    const grace = new Date(Date.parse(newest) + 864e5).toISOString().slice(0, 10);
    if (when > grace && !/\[no changelog\]/i.test(subject)) problems.push(`Frontrow changed on ${when} (${sha} "${subject}") but the newest change-log entry is from ${newest}. Add an entry to frontrow-manager/changelog.json.`);
  }
} catch {
  console.warn('(git history not available; skipped the "changed since the newest entry" check)');
}

if (problems.length) { console.error(`Change-log check failed (${problems.length}):\n- ${problems.join('\n- ')}`); process.exit(1); }
console.log(`Change-log check passed: ${entries.length} entries, newest ${newest}.`);
