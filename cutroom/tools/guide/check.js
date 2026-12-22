// Checks that the Getting started tour still matches CutRoom. Fails (exit 1) when:
//   - a button, menu item, tab or pop-up has no slide that covers it (so a new
//     feature can't ship without one): add a slide to GUIDE_STEPS in
//     js/guide.js, or its name to an existing slide's `covers`;
//   - a slide is missing its title, text, chapter (deck) or `since` date, or
//     has no set-up in guide/make.js or no picture;
//   - the pictures were made from an older version of the app: run
//     `node guide/make.js` (the GitHub action does this on every push).
//
//   node guide/check.js
import fs from 'node:fs';
import path from 'node:path';
import { GUIDE_STEPS, GUIDE_DECKS } from '../../js/guide.js';
import { startServer, launch, newPage, fixture, appHash, APP_DIR, sleep } from '../harness/index.js';

const MEDIA = path.join(APP_DIR, 'media', 'guide');
const MAKE = fs.readFileSync(new URL('./make.js', import.meta.url), 'utf8');

// Things the app has that the page scan below can't find, named as slides list them.
const ALSO_REQUIRED = ['recent', 'clips', 'whats-new', 'multi-select', 'clip-settings', 'text-settings', 'music-settings'];
// Found by the scan but deliberately without a slide of their own.
const EXEMPT = {
  '#project-input': 'hidden file picker behind Project → Open project file',
  '#modal': 'the shared pop-up frame',
};

(async () => {
  const problems = [];
  const server = await startServer();
  const browser = await launch();
  const { page, errors } = await newPage(browser);
  await page.goto(`${server.url}?nohelp`);
  const scan = () => page.evaluate(() => {
    const out = new Set();
    const add = (sel, fn) => document.querySelectorAll(sel).forEach(n => { const v = fn(n); if (v) out.add(v); });
    add('.mode-switch [data-mode]', n => `mode:${n.dataset.mode}`);
    add('#project-menu [data-action]', n => `menu:${n.dataset.action}`);
    add('#help-menu [data-action]', n => `help:${n.dataset.action}`);
    add('#ed-menu [data-action]', n => `ed-menu:${n.dataset.action}`);
    add('.ed-tab[data-tab]', n => `ed-tab:${n.dataset.tab}`);
    add('#ed-libbar [data-lib]', n => `lib:${n.dataset.lib}`);
    add('.vz [data-z]', n => `zoom:${n.dataset.z}`);
    add('#export .seg [data-mode]', () => 'export:mode');
    add('header button[id], header input[id], #welcome button[id], #welcome input[id], #welcome form[id], #editor button[id], #editor input[id], #editor select[id], #editor form[id], #studio button[id], #studio input[id], #studio select[id]', n => `#${n.id}`);
    return [...out];
  });
  const found = new Set(await scan());
  // Open a video and the Editor so their controls exist.
  await page.setInputFiles('#file-input', fixture('webinar.mp4'));
  await page.waitForFunction(() => window.__cutroom?.S.info, null, { timeout: 30000 });
  for (const f of await scan()) found.add(f);
  await page.evaluate(() => window.__cutroom.setMode('edit'));
  await page.waitForSelector('#ed-canvas', { timeout: 30000 });
  await sleep(500);
  for (const f of await scan()) found.add(f);
  await browser.close();
  await server.close();

  const features = new Set([...ALSO_REQUIRED, ...found]);
  const covered = new Set(GUIDE_STEPS.flatMap(s => s.covers || []));
  for (const f of [...features].sort()) {
    if (!covered.has(f) && !EXEMPT[f]) problems.push(`No slide covers "${f}". Add a slide to GUIDE_STEPS in js/guide.js (or add it to a slide's covers) and its set-up in guide/make.js.`);
  }
  for (const f of covered) if (!features.has(f)) problems.push(`A slide covers "${f}", which CutRoom no longer has. Remove it from that slide's covers.`);

  const ids = new Set();
  const decks = new Set(GUIDE_DECKS.map(d => d.id));
  for (const s of GUIDE_STEPS) {
    if (ids.has(s.id)) problems.push(`Slide id "${s.id}" is used twice.`);
    ids.add(s.id);
    if (!decks.has(s.deck)) problems.push(`${s.id}: unknown deck "${s.deck}".`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s.since || '')) problems.push(`${s.id}: "since" must be the date the slide was added or changed (YYYY-MM-DD).`);
    if (!s.title || !s.body) problems.push(`${s.id}: needs a title and text.`);
    if (!new RegExp(`['"]?${s.id.replace(/-/g, '\\-')}['"]?\\s*:\\s*\\{\\s*page:`).test(MAKE)) problems.push(`${s.id}: no set-up in guide/make.js.`);
    const pic = path.join(MEDIA, 'd', `${s.id}.jpg`);
    if (!fs.existsSync(pic) || fs.statSync(pic).size < 5000) problems.push(`${s.id}: missing picture (media/guide/d/${s.id}.jpg). Run: node guide/make.js ${s.id}`);
  }
  for (const f of fs.existsSync(path.join(MEDIA, 'd')) ? fs.readdirSync(path.join(MEDIA, 'd')) : []) {
    if (!ids.has(f.replace(/\.jpg$/, ''))) problems.push(`media/guide/d/${f} belongs to no slide; delete it.`);
  }
  let manifest = null;
  try { manifest = JSON.parse(fs.readFileSync(path.join(MEDIA, 'manifest.json'), 'utf8')); } catch { /* missing */ }
  if (!manifest) problems.push('media/guide/manifest.json is missing. Run: node guide/make.js');
  else if (manifest.appHash !== appHash()) problems.push('The tour pictures were made from an older version of CutRoom. Run: node guide/make.js (the GitHub action does this on every push to main).');
  if (errors.length) problems.push(`Page errors while checking: ${errors.join('; ')}`);

  if (problems.length) { console.error(`Tour check failed (${problems.length}):\n- ${problems.join('\n- ')}`); process.exit(1); }
  console.log(`Tour check passed: ${GUIDE_STEPS.length} slides cover ${features.size} features; pictures match the app.`);
})().catch(e => { console.error(e); process.exit(1); });
