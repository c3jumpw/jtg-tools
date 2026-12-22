// Help: the tour on a first visit, What's new once for a returning visitor and
// only for entries that apply (AI entries need the passcode), the Help menu,
// and the Change log's search, filters, order and downloads.
import fs from 'node:fs';
import { startServer, launch, newPage, assert, sleep } from '../harness/index.js';

const LOG = JSON.parse(fs.readFileSync(new URL('../../changelog.json', import.meta.url), 'utf8'));
const results = [];
const ok = (name, cond, extra = '') => { results.push([name, !!cond]); if (!cond) console.error(`  ✗ ${name} ${extra}`); };

(async () => {
  const server = await startServer();
  const browser = await launch();

  // 1. First visit: the tour opens by itself; What's new does not.
  {
    const { ctx, page, errors } = await newPage(browser);
    await page.goto(server.url);
    await page.waitForSelector('.help-tour', { timeout: 8000 });
    ok('first visit opens the tour', await page.isVisible('.tour-title'));
    ok('tour starts at slide 1', /^1 of /.test(await page.innerText('.tour-count')));
    await page.keyboard.press('ArrowRight');
    ok('arrow keys move through slides', /^2 of /.test(await page.innerText('.tour-count')));
    await page.click('.tour-nav [data-step="e-multi"]');
    ok('chapters jump to a slide', (await page.innerText('.tour-title')) === 'Work on several items at once');
    ok('slide picture loads', await page.waitForFunction(() => { const i = document.querySelector('.tour-img'); return i.complete && i.naturalWidth > 0; }, null, { timeout: 5000 }).then(() => true, () => false));
    await page.click('.tour-foot .btn.ghost'); // Show me
    await sleep(800);
    ok('Show me opens the right screen', await page.evaluate(() => document.getElementById('app').classList.contains('is-studio')));
    const seen = await page.evaluate(() => JSON.parse(localStorage.getItem('cutroom.seen') || 'null'));
    ok('closing the tour marks every change as seen', seen && seen.ids.length === LOG.entries.length);
    await page.reload();
    await sleep(1500);
    ok('nothing pops up on the next visit', !(await page.$('.help-overlay')));
    ok('no page errors', !errors.length, errors.join('; '));
    await ctx.close();
  }

  // 2. Returning visitor from before the change log: What's new with announced, applicable entries, once.
  {
    const { ctx, page } = await newPage(browser);
    await page.goto(`${server.url}?nohelp`);
    await page.evaluate(() => localStorage.setItem('cutroom.wave', '1'));
    await page.goto(server.url);
    await page.waitForSelector('.help-whatsnew', { timeout: 8000 });
    const titles = await page.$$eval('.wn-card h3', hs => hs.map(h => h.textContent));
    const expected = LOG.entries.filter(e => e.announce && e.audience === 'everyone').map(e => e.title);
    ok('What’s new lists the announced changes for everyone', titles.length === expected.length && expected.every(t => titles.includes(t)), JSON.stringify(titles));
    ok('newest first', titles[0] === expected[expected.length - 1]);
    await page.click('.wn-foot .btn.primary');
    await page.reload();
    await sleep(1500);
    ok('What’s new shows only once', !(await page.$('.help-overlay')));

    // AI-only entries need the passcode in this browser.
    await page.route('**/changelog.json', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entries: [
      { id: 'test-ai', date: '2099-01-01', version: '9.9.9', type: 'new', audience: 'ai', announce: true, title: 'AI only', summary: 's' },
      { id: 'test-all', date: '2099-01-01', version: '9.9.9', type: 'improved', audience: 'everyone', announce: true, title: 'For everyone', summary: 's' },
      { id: 'test-quiet', date: '2099-01-01', version: '9.9.9', type: 'fixed', audience: 'everyone', announce: false, title: 'Not announced', summary: 's' },
    ] }) }));
    await page.reload();
    await page.waitForSelector('.help-whatsnew', { timeout: 8000 });
    let t = await page.$$eval('.wn-card h3', hs => hs.map(h => h.textContent));
    ok('without the passcode, AI-only changes are hidden', t.length === 1 && t[0] === 'For everyone', JSON.stringify(t));
    await page.evaluate(() => { localStorage.setItem('cutroom.seen', JSON.stringify({ ids: [], at: '2000-01-01' })); localStorage.setItem('cutroom.ai.passcode', 'test'); });
    await page.reload();
    await page.waitForSelector('.help-whatsnew', { timeout: 8000 });
    t = await page.$$eval('.wn-card h3', hs => hs.map(h => h.textContent));
    ok('with the passcode, AI-only changes show too', t.length === 2 && t.includes('AI only'), JSON.stringify(t));
    await ctx.close();
  }

  // 3. Help menu and Change log.
  {
    const { ctx, page, errors } = await newPage(browser);
    await page.goto(`${server.url}?nohelp`);
    await page.click('#btn-help');
    const items = await page.$$eval('#help-menu [data-action]', b => b.map(x => x.dataset.action));
    ok('Help menu has tour, What’s new, Change log, shortcuts', ['guide', 'whats-new', 'changelog', 'shortcuts'].every(a => items.includes(a)));
    await page.click('#help-menu [data-action="changelog"]');
    await page.waitForSelector('.help-changelog');
    const count = () => page.innerText('.log > .muted');
    ok('Change log lists every entry', (await count()).startsWith(`${LOG.entries.length} of ${LOG.entries.length}`));
    const first = await page.innerText('.log-group h2');
    const newestVersion = LOG.entries[LOG.entries.length - 1].version;
    ok('newest first by default', first.includes(newestVersion));
    await page.selectOption('.log-tools select', 'oldest');
    ok('oldest first on request', (await page.innerText('.log-group h2')).includes(LOG.entries[0].version));
    await page.fill('.log-tools input', 'YouTube');
    const yt = LOG.entries.filter(e => [e.title, e.summary, ...(e.details || []), e.version, e.date].join(' ').toLowerCase().includes('youtube')).length;
    ok('search filters', (await count()).startsWith(`${yt} of`));
    await page.fill('.log-tools input', '');
    await page.click('.log-types [data-type="fixed"]');
    ok('type filter', (await count()).startsWith(`${LOG.entries.filter(e => e.type === 'fixed').length} of`));
    const dl = page.waitForEvent('download');
    await page.click('[data-dl="csv"]');
    const file = await (await dl).path();
    const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
    ok('CSV download has every entry', lines.length === LOG.entries.length + 1);
    await page.keyboard.press('Escape');
    ok('Esc closes', !(await page.$('.help-overlay')));
    await page.keyboard.press('?');
    ok('? still opens shortcuts', await page.isVisible('#modal:not([hidden])'));
    ok('no page errors', !errors.length, errors.join('; '));
    await ctx.close();
  }

  await browser.close();
  await server.close();
  const failed = results.filter(([, p]) => !p);
  console.log(`Help tests: ${results.length - failed.length}/${results.length} passed.`);
  assert(!failed.length, `${failed.length} help test(s) failed`);
})().catch(e => { console.error(e.message || e); process.exit(1); });
