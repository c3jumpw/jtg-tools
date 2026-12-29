/* Throwaway branch: pictures and checks of the menu folds. Never merge. */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
const HERE = new URL('../../', import.meta.url).pathname; const OUT = `${HERE}guide/`;
mkdirSync('/tmp/before', { recursive: true });
execSync('git archive origin/main frontrow-manager frontrow | tar x -C /tmp/before', { cwd: `${HERE}..` });
const log = []; const ok = (name, v) => { log.push(`${v ? 'ok  ' : 'FAIL'} ${name}`); console.log(log.at(-1)); };
async function boot(root) {
  const { start } = await import(`${root}/tools/harness/server.js`); const { WK } = await import(`${root}/tools/harness/fixtures.js`);
  const app = await start(); const db = app.backend.db; const id = (n) => `99000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const tpl = db['core.work_projects'].find((p) => p.id === WK.saTasks); const it = db['core.work_items'][0]; const fid = id(900);
  db['core.work_folders'].push({ id: fid, space_id: WK.sa, name: 'Digital Team', sort: 0, archived: false, created_by: null });
  let n = 1, k = 1;
  const add = (name, open, folder, sort) => { const p = { ...tpl, id: id(n++), name, sort, folder_id: folder || null }; db['core.work_projects'].push(p);
    for (let i = 0; i < open; i++) db['core.work_items'].push({ ...it, id: id(10000 + k++), project_id: p.id, parent_id: null, title: 'Sample', status: 'to do', closed: false, archived: false, due_at: null, tags: [] }); return p; };
  for (const [a, b] of [['Requests', 5], ['Daily Notes', 0], ['Reports', 14], ['Staff · Nova (PLAN)', 9], ['Staff · Milo (WEB)', 6]]) add(a, b, fid, 10);
  add('Process & Systems', 16, null, 2); add('Systems Workflow', 24, null, 3);
  const staff = ['VIDEO', 'DEV', 'CALLS', 'REPORTS', 'BULBS', 'AUDIT', 'OFFERS', 'COPY', 'SOCIAL', 'HIRING', 'FUNNEL', 'PEOPLE', 'MONEY', 'MEDIA', 'LEADS', 'HABITS', 'INBOX', 'DAY'].map((s, i) => add(`Staff · ${s}`, [9, 11, 1, 3, 2, 2, 3, 8, 2, 3, 10, 0, 0, 1, 0, 0, 0, 0][i], null, 120));
  return { app, staff, fid, WK, move: () => staff.forEach((s) => { db['core.work_projects'].find((x) => x.id === s.id).folder_id = fid; }) };
}
const PHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const errs = [];
async function open(b, app, hash, opt = {}) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 }, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US', ...opt });
  await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: `${opt.as || 'boss'}-token`, url: app.url, httpOnly: true, sameSite: 'Lax' }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('push.nudge', '1'); } catch { /* fine */ } });
  const page = await ctx.newPage(); page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(`${app.url}/${hash}`, { waitUntil: 'networkidle' }); await page.waitForSelector('.wk-nav'); await page.waitForTimeout(300); return page;
}
const b = await chromium.launch();
const shot = (p, name) => p.screenshot({ path: `${OUT}zz-${name}.jpg`, type: 'jpeg', quality: 88 });
const seen = (p) => p.locator('.wk-nav a:visible, .wk-nav .wk-nav-folder-name:visible').evaluateAll((l) => l.map((e) => (e.querySelector('.wk-nav-name, .wk-nav-space-text') || e).textContent.trim()));
try {
  const old = await boot('/tmp/before/frontrow-manager');
  let p = await open(b, old.app, '#/work/t/upcoming'); await shot(p, 'before-wide');
  p = await open(b, old.app, '#/work', PHONE); await p.click('.wk-nav-title'); await p.waitForTimeout(150); await shot(p, 'before-phone');
  await p.screenshot({ path: `${OUT}zz-before-phone-full.jpg`, type: 'jpeg', quality: 70, fullPage: true });
  await old.app.close();

  const now = await boot(HERE.replace(/\/$/, '')); const { app, staff } = now;
  p = await open(b, app, '#/work/t/upcoming'); await shot(p, 'after-release-wide');
  await p.locator('[data-tour="work-big-nav"]').click(); await p.waitForTimeout(500); ok('Big Projects opens from the menu, folds beside it', p.url().endsWith('#/work/big') && await p.locator('.wk-nav-chev').count() > 1); await shot(p, 'after-big'); await p.goto(`${app.url}/#/work/t/upcoming`); await p.waitForTimeout(500);
  const space = p.locator('.wk-nav-chev').first(); const folder = p.locator('.wk-nav-folder-name', { hasText: 'Digital Team' });
  ok('spaces start open, folders folded', await space.getAttribute('aria-expanded') === 'true' && await folder.getAttribute('aria-expanded') === 'false');
  ok('A to Z among equals', (await seen(p)).filter((t) => t.startsWith('Staff')).slice(0, 2).join() === 'Staff · AUDIT,Staff · BULBS');
  await space.focus(); await p.keyboard.press('Enter');
  ok('Enter folds a space, focus stays', await space.getAttribute('aria-expanded') === 'false' && await space.evaluate((e) => e === document.activeElement));
  ok('its lists are gone, its count shows', !(await seen(p)).includes('Staff · AUDIT') && Number(await p.locator('.wk-nav-space').first().locator('.wk-nav-total').innerText()) > 100);
  await shot(p, 'after-space-folded');
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForSelector('.wk-nav-chev');
  ok('remembered after a reload', await p.locator('.wk-nav-chev').first().getAttribute('aria-expanded') === 'false');
  await p.goto(`${app.url}/#/work/p/${staff[7].id}`); await p.waitForTimeout(500);
  let s = await seen(p); ok('the list you are on shows in a folded space, alone', s.includes('Staff · COPY') && !s.includes('Staff · AUDIT') && !s.includes('Digital Team'));
  await p.locator('.wk-nav-chev').first().click(); await p.goto(`${app.url}/#/work/p/${staff[0].id}`); await p.waitForTimeout(500);
  ok('a list far down is scrolled into view', await p.evaluate(() => { const r = document.querySelector('.wk-here').getBoundingClientRect(), n = document.querySelector('.wk-nav').getBoundingClientRect(); return r.top >= n.top && r.bottom <= n.bottom; }));
  now.move(); await p.goto(`${app.url}/#/work/p/${staff[7].id}`); await p.waitForTimeout(500);
  s = await seen(p); ok('and in a folded folder', s.includes('Digital Team') && s.includes('Staff · COPY') && !s.includes('Staff · AUDIT'));
  await shot(p, 'after-inside-folder');
  await p.goto(`${app.url}/#/work/t/upcoming`); await p.waitForTimeout(500); await shot(p, 'after-wide');
  await p.getByRole('button', { name: 'Fold All' }).click(); s = await seen(p);
  ok('Fold All leaves one line a space', await p.locator('.wk-nav-space.is-folded').count() === await p.locator('.wk-nav-space').count() && !s.some((t) => t.startsWith('Staff')));
  await shot(p, 'after-fold-all');
  await p.getByRole('button', { name: 'Open All' }).click(); s = await seen(p);
  ok('Open All opens spaces and folders', s.includes('Staff · AUDIT') && await p.locator('.wk-nav [aria-expanded=false]').count() === 0);
  await p.reload({ waitUntil: 'networkidle' }); await p.waitForSelector('.wk-nav-chev'); ok('Open All is remembered', (await seen(p)).includes('Staff · AUDIT'));
  await p.evaluate(() => localStorage.setItem('work.folds', '{bad')); await p.reload({ waitUntil: 'networkidle' }); ok('a broken memory falls back to normal', await p.locator('.wk-nav-space').count() > 1);
  await p.evaluate(() => localStorage.setItem('work.navw', '180')); await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(200); await shot(p, 'after-narrow');
  ok('nothing spills at the narrowest width', await p.evaluate(() => { const n = document.querySelector('.wk-nav'); return n.scrollWidth <= n.clientWidth; }));
  const clash = () => p.evaluate(() => [...document.querySelectorAll('.wk-nav-space-name')].some((a) => { const r = document.createRange(); r.selectNodeContents(a.querySelector('.wk-nav-space-text')); const t = r.getBoundingClientRect(); const g = a.querySelector('.badge, .pill, :scope > span:not(.wk-dot):not(.wk-nav-space-text):not(.wk-nav-total)'); if (!g) return false; const q = g.getBoundingClientRect(); return t.right > q.left && q.right > t.left && t.bottom > q.top && q.bottom > t.top; }));
  ok('no name runs under its badge, narrow', !(await clash())); await p.evaluate(() => localStorage.removeItem('work.navw')); await p.getByRole('button', { name: 'Fold All' }).click(); await p.reload({ waitUntil: 'networkidle' }); ok('nor at the normal width', !(await clash())); await shot(p, 'after-fold-all');
  p = await open(b, app, '#/work', PHONE); await p.click('.wk-nav-title'); await p.waitForTimeout(150); await shot(p, 'after-phone');
  const sizes = await p.locator('.wk-nav-chev, .wk-nav-folder-name, .wk-nav-all button').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().height)); ok('44px targets on a phone', sizes.every((h) => h >= 44));
  ok('no sideways scroll on a phone', await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await p.locator('.wk-nav-chev').first().tap(); ok('a tap folds on a phone', await p.locator('.wk-nav-chev').first().getAttribute('aria-expanded') === 'false'); await shot(p, 'after-phone-folded');
  p = await open(b, app, '#/work/t/upcoming', { colorScheme: 'dark' }); await p.evaluate(() => { document.documentElement.dataset.theme = 'midnight'; }); await p.waitForTimeout(200); await shot(p, 'after-dark');
  p = await open(b, app, '#/work', { as: 'am' }); ok('an account manager sees the menu', await p.locator('.wk-nav-chev').count() >= 1); await shot(p, 'after-am');
  ok('no page errors', !errs.length); if (errs.length) log.push(...errs);
  await app.close();
} catch (e) { ok(`stopped: ${e.message}`, false); }
writeFileSync(`${OUT}zz-checks.txt`, log.join('\n') + '\n');
await b.close(); process.exit(0);
