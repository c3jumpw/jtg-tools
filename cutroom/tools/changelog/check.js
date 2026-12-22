// Checks CutRoom's change log (cutroom/changelog.json). Fails (exit 1) when:
//   - an entry is malformed: missing id, title or summary, unknown type or
//     audience, a date that isn't YYYY-MM-DD, a repeated id, or out of order
//     (the file stays oldest first);
//   - an entry points at a tour slide that doesn't exist;
//   - VERSION in js/app.js has no entry (bump it together with an entry);
//   - CutRoom changed after the newest entry: the last commit touching the app
//     (index.html, js/, css/, api/) is newer than the newest entry. Add an
//     entry (see CLAUDE.md), or put "[no changelog]" in the commit message for
//     a change nobody would notice (a comment, an internal rename).
//
//   node changelog/check.js
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { GUIDE_STEPS } from '../../js/guide.js';
import { APP_DIR } from '../harness/index.js';

const FILE = path.join(APP_DIR, 'changelog.json');
const TYPES = ['new', 'improved', 'fixed', 'security', 'baseline'];
const AUDIENCES = ['everyone', 'ai'];
const problems = [];

let data;
try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch (e) { console.error(`changelog.json is not valid JSON: ${e.message}`); process.exit(1); }
const entries = data.entries || [];
if (!entries.length) problems.push('changelog.json has no entries.');

const slides = new Set(GUIDE_STEPS.map(s => s.id));
const ids = new Set();
let prev = '';
for (const [i, e] of entries.entries()) {
  const at = `entry ${i + 1}${e.id ? ` (${e.id})` : ''}`;
  if (!e.id || !/^[a-z0-9-]+$/.test(e.id)) problems.push(`${at}: needs an id of lower-case letters, digits and dashes.`);
  else if (ids.has(e.id)) problems.push(`${at}: id is used twice.`);
  ids.add(e.id);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '') || Number.isNaN(Date.parse(e.date))) problems.push(`${at}: date must be YYYY-MM-DD.`);
  else { if (e.date < prev) problems.push(`${at}: dated ${e.date}, before the entry above it (${prev}); keep the file oldest first.`); prev = e.date; }
  if (!/^\d+\.\d+\.\d+$/.test(e.version || '')) problems.push(`${at}: version must look like 1.4.0.`);
  if (!TYPES.includes(e.type)) problems.push(`${at}: type must be one of ${TYPES.join(', ')}.`);
  if (!AUDIENCES.includes(e.audience)) problems.push(`${at}: audience must be one of ${AUDIENCES.join(', ')}.`);
  if (typeof e.announce !== 'boolean') problems.push(`${at}: announce must be true or false.`);
  if (!e.title || !e.summary) problems.push(`${at}: needs a title and a summary.`);
  if (e.details && !Array.isArray(e.details)) problems.push(`${at}: details must be a list.`);
  for (const s of e.slides || []) if (!slides.has(s)) problems.push(`${at}: slide "${s}" isn't in GUIDE_STEPS (js/guide.js).`);
}

// The running version must have an entry.
const appJs = fs.readFileSync(path.join(APP_DIR, 'js', 'app.js'), 'utf8');
const version = /const VERSION = '([^']+)'/.exec(appJs)?.[1];
if (!version) problems.push('Couldn’t find VERSION in js/app.js.');
else if (!entries.some(e => e.version === version)) problems.push(`js/app.js says VERSION ${version}, but no change-log entry has that version. Add one.`);

// Has CutRoom changed since the newest entry?
const newest = entries.reduce((m, e) => (e.date > m ? e.date : m), '');
try {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: APP_DIR, encoding: 'utf8' }).trim();
  const rel = p => path.relative(root, path.join(APP_DIR, p)).split(path.sep).join('/');
  const out = execFileSync('git', ['log', '-1', '--format=%cs%x09%h%x09%s', '--', rel('index.html'), rel('js'), rel('css'), rel('api')], { cwd: root, encoding: 'utf8' }).trim();
  if (out) {
    const [when, sha, subject] = out.split('\t');
    // A day's grace: commits are stamped in UTC, entries in local dates.
    const grace = new Date(Date.parse(newest) + 864e5).toISOString().slice(0, 10);
    if (when > grace && !/\[no changelog\]/i.test(subject)) problems.push(`CutRoom changed on ${when} (${sha} "${subject}") but the newest change-log entry is from ${newest}. Add an entry to cutroom/changelog.json.`);
  }
} catch {
  console.warn('(git history not available; skipped the "changed since the newest entry" check)');
}

if (problems.length) { console.error(`Change-log check failed (${problems.length}):\n- ${problems.join('\n- ')}`); process.exit(1); }
console.log(`Change-log check passed: ${entries.length} entries, newest ${newest}, version ${version}.`);
