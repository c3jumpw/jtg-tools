/* Checks the Frontrow Manager tour (js/guide.js). Fails (exit 1) when:
 *   - a step is malformed (id, deck, min, since, route);
 *   - a step has no picture in frontrow-manager/guide/ (run guide/make.js);
 *   - something in the app has no step: a menu item, a client tab, an
 *     Admin Console section, or a pop-up (What's new, the tour, the preview bar).
 *
 *   node guide/check.js */
import { readFileSync, existsSync } from 'node:fs';
import { GUIDE_STEPS, GUIDE_DECKS } from '../../js/guide.js';

const ROOT = new URL('../../', import.meta.url).pathname;
const app = readFileSync(`${ROOT}js/app.js`, 'utf8');
const sales = readFileSync(`${ROOT}js/sales.js`, 'utf8');
const inbox = readFileSync(`${ROOT}js/inbox.js`, 'utf8');
const mywork = readFileSync(`${ROOT}js/mywork.js`, 'utf8');
const people = readFileSync(`${ROOT}js/people.js`, 'utf8');
const events = readFileSync(`${ROOT}js/events.js`, 'utf8');
const myCalendars = readFileSync(`${ROOT}js/my-calendars.js`, 'utf8');
const setup = readFileSync(`${ROOT}js/setup.js`, 'utf8');
const notebook = readFileSync(`${ROOT}js/notebook.js`, 'utf8');
const trash = readFileSync(`${ROOT}js/trash.js`, 'utf8');
const funnels = readFileSync(`${ROOT}js/funnels.js`, 'utf8');
const work = readFileSync(`${ROOT}js/work.js`, 'utf8') + ['work-dashboard', 'work-big', 'work-timeline'].map((f) => readFileSync(`${ROOT}js/${f}.js`, 'utf8')).join('');
const statements = readFileSync(`${ROOT}js/statements.js`, 'utf8');
const clientChats = readFileSync(`${ROOT}js/client-chats.js`, 'utf8');
const chat = readFileSync(`${ROOT}js/chat.js`, 'utf8');
const problems = [];

const ids = new Set();
for (const s of GUIDE_STEPS) {
  const at = `step ${s.id || '(no id)'}`;
  if (!/^[a-z0-9-]+$/.test(s.id || '')) problems.push(`${at}: needs an id of lower-case letters, digits and dashes.`);
  if (ids.has(s.id)) problems.push(`${at}: id is used twice.`);
  ids.add(s.id);
  if (!GUIDE_DECKS.some((d) => d.id === s.deck)) problems.push(`${at}: unknown deck "${s.deck}".`);
  if (![1, 2, 3, 4].includes(s.min)) problems.push(`${at}: min must be 1 (everyone) to 4 (super admins).`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.since || '')) problems.push(`${at}: since must be YYYY-MM-DD (the day it went live).`);
  if (!/^#\//.test(s.route || '')) problems.push(`${at}: route must start with #/.`);
  if (!s.title || !s.body) problems.push(`${at}: needs a title and a body.`);
  if (!existsSync(`${ROOT}guide/${s.id}.jpg`)) problems.push(`${at}: no picture (frontrow-manager/guide/${s.id}.jpg). Run: cd frontrow-manager/tools && node guide/make.js`);
}

// Everything the app shows that a person could meet for the first time.
const covered = new Set(GUIDE_STEPS.flatMap((s) => s.covers || []));
const between = (start, end) => { const i = app.indexOf(start); return i < 0 ? '' : app.slice(i, app.indexOf(end, i)); };
const need = [
  ...[...between('function navItems()', '].filter(Boolean)').matchAll(/\{ id: '([a-z-]+)', label:/g)].map((m) => `nav:${m[1]}`),
  ...[...between('async function viewClient(', '].filter(Boolean)').matchAll(/\{ id: '([a-z-]+)', label:/g)].map((m) => `tab:${m[1]}`),
  ...[...between('async function viewAdmin(', '];').matchAll(/\{ id: '([a-z-]+)', label:/g)].map((m) => `settings:${m[1]}`),
  ...(app.includes('function viewComposer(') ? ['view:compose'] : []),
  ...(app.includes('function openNews(') ? ['whats-new'] : []),
  ...(app.includes('function openTour(') ? ['tour'] : []),
  ...(app.includes("class: 'preview-bar'") ? ['preview-bar'] : []),
  ...(app.includes("class: 'admin-link'") ? ['admin-link'] : []),
  ...(app.includes('function clientPanel(') ? ['client-panel'] : []),
  ...(app.includes("action=sendback") ? ['review'] : []),
  ...(app.includes("Note for the email") ? ['publish-dialog'] : []),
  ...(app.includes("href: '#/profile'") ? ['my-profile'] : []),
  ...(readFileSync(`${ROOT}js/mkc-id.js`, 'utf8').includes("'data-tour': 'mkc-id'") ? ['mkc-id'] : []),
  ...(sales.includes("'data-tour': 'sales-message'") ? ['sales-message'] : []),
  ...(sales.includes("'data-tour': 'deal-message'") ? ['deal-message'] : []),
  ...(app.includes("'data-tour': 'status-messages'") ? ['status-messages'] : []),
  ...(app.includes("'data-tour': 'message-templates'") ? ['message-templates'] : []),
  ...(app.includes("'data-tour': 'capture'") ? ['capture'] : []),
  ...(sales.includes("'data-tour': 'sales-summarize'") ? ['sales-summarize'] : []),
  ...(inbox.includes("'data-tour': 'inbox-lines'") ? ['inbox-lines'] : []),
  ...(mywork.includes("'data-tour': 'mywork-sales'") ? ['mywork-sales'] : []),
  ...(sales.includes("'data-tour': 'sales-link'") ? ['sales-link'] : []),
  ...(sales.includes("'data-tour': 'sales-conversations'") ? ['sales-conversations'] : []),
  ...(clientChats.includes("'data-tour': 'client-chats-add'") ? ['client-chats-add'] : []),
  ...(app.includes("'data-tour': 'core-cutover'") ? ['core-cutover'] : []),
  ...(app.includes("'data-tour': 'core-import'") ? ['core-import'] : []),
  ...(app.includes("'data-tour': 'keys-brands'") ? ['keys-brands', 'ask-email', 'ask-gate'] : []),
  ...(app.includes("'data-tour': 'team-requests'") ? ['team-requests'] : []),
  ...['mywork-events', 'mywork-new-event', 'mywork-schedule'].filter((n) => events.includes(`'data-tour': '${n}'`)),
  ...['settings-calendars', 'settings-routes'].filter((n) => myCalendars.includes(`'data-tour': '${n}'`)),
  ...['notebook-start', 'notebook-add', 'notebook-page', 'notebook-more', 'notebook-export', 'notebook-versions', 'notebook-copy', 'notebook-page-more', 'notebook-old'].filter((n) => notebook.includes(`'${n}'`)),
  ...['trash', 'leads-spam'].filter((n) => trash.includes(`'data-tour': '${n}'`)),
  ...['sales-spam', 'sales-delete'].filter((n) => sales.includes(`tour: '${n}'`)),
  ...(work.includes("tour: 'work-delete'") ? ['work-delete'] : []),
  ...(work.includes("'data-tour': 'work-fold-all'") ? ['work-fold-all'] : []),
  ...['work-dashboard', 'work-dashboard-on', 'work-dashboard-edit', 'work-milestones', 'work-timeline', 'work-progress', 'work-big', 'work-big-nav', 'work-big-add', 'work-big-suggested'].filter((n) => work.includes(`'${n}'`)),
  ...['core-leave-crm', 'portal-activate', 'portal-unlinked'].filter((n) => app.includes(`'data-tour': '${n}'`)),
  ...(setup.includes("'data-tour': 'setup-google'") ? ['setup-google'] : []),
  ...(setup.includes("'data-tour': 'setup-systeme-connect'") ? ['setup-systeme-connect'] : []),
  ...['funnels', 'funnels-questions'].filter((n) => funnels.includes(`'data-tour': '${n}'`)),
  ...(statements.includes("'data-tour': 'client-statement'") ? ['client-statement'] : []),
  ...(statements.includes("'data-tour': 'deal-statement'") ? ['deal-statement'] : []),
  ...(chat.includes("'data-tour': 'team-chat'") ? ['team-chat', 'team-chat-access'] : []),
  ...(people.includes("['settings', 'Settings']") ? ['my-settings', 'profile-notifications', 'themes'] : [])
];
if (need.length < 10) problems.push(`Only found ${need.length} things to cover in js/app.js; has the menu code moved? Update tools/guide/check.js.`);
for (const n of need) if (!covered.has(n)) problems.push(`${n} has no tour step. Add one to GUIDE_STEPS in js/guide.js (with covers: ['${n}']) and its picture in tools/guide/make.js.`);

if (problems.length) { console.error(`Tour check failed (${problems.length}):\n- ${problems.join('\n- ')}`); process.exit(1); }
console.log(`Tour check passed: ${GUIDE_STEPS.length} steps cover ${need.length} screens, tabs and pop-ups.`);
