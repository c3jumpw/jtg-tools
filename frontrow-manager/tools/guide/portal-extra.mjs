/* Scratch branch only: the client portal's Statement page, end to end, on the invented sample data. */
import http from 'node:http';
import { readFile, stat, mkdir } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { chromium } from 'playwright';
import { fakeBackend, install } from '../../../frontrow/test/fake-postgrest.js';
import { seed, CO, SALE } from '../harness/fixtures.js';
import { start } from '../harness/server.js';
const ROOT = new URL('../../../frontrow/', import.meta.url).pathname;
const OUT = new URL('../../guide/', import.meta.url).pathname;
const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.json': 'application/json' };
const CSP = JSON.parse(await readFile(join(ROOT, 'vercel.json'), 'utf8')).headers[0].headers[0].value;
const problems = [];
const ck = (ok, what) => { console.log(ok ? `✓ ${what}` : `✗ ${what}`); if (!ok) problems.push(what); };
const browser = await chromium.launch();

/* staff extras first (the manager harness installs its own fake) */
const m = await start();
const staff = async (name, as, hash, then, viewport = { width: 1280, height: 860 }) => {
  const ctx = await browser.newContext({ viewport, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US' });
  await ctx.addCookies([{ name: 'harness_frontrow_mgr_sid', value: `${as}-token`, url: m.url, httpOnly: true, sameSite: 'Lax' }]);
  await ctx.addInitScript(() => { try { localStorage.setItem('push.nudge', '1'); } catch { /* fine */ } });
  const page = await ctx.newPage(); const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  try { await page.goto(`${m.url}/${hash}`, { waitUntil: 'networkidle' }); await page.waitForTimeout(500); await then(page); await page.waitForTimeout(350); ck(!errs.length, `${name} ${errs.join()}`); } catch (e) { ck(false, `${name}: ${e.message.split('\n')[0]}`); }
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); ck(wide <= 1, `${name} no sideways scroll (${wide})`);
  await page.screenshot({ path: `${OUT}x-${name}.jpg`, type: 'jpeg', quality: 84 }); await ctx.close();
};
const st = `#/clients/${CO.logistics}/statement`;
const top = (sel) => (p) => p.evaluate((s) => { const e = document.querySelector(s); scrollTo(0, e.getBoundingClientRect().top + scrollY - 20); }, sel);
await staff('money', 'manager', st, async (p) => { await p.click('.pf-views a:has-text("Agreed Money")'); await p.waitForSelector('.stm-acts'); await top('.stm-card')(p); });
await staff('item', 'manager', st, async (p) => { await p.click('text=Add an Item'); await p.waitForSelector('.modal'); await p.fill('.modal input[type=text]', 'Arrival alerts'); await p.selectOption('.modal select', 'agreed'); });
await staff('add-flow', 'manager', st, async (p) => {
  await p.click('text=Paste a List'); await p.fill('.modal textarea', 'Dec 9 2026 | Website | Home banner | New photo\nDec 11 2026 | Website | Footer links'); await p.click('.modal button:has-text("Add Them")'); await p.waitForSelector('.stm-rows li:has-text("Home banner")');
  await p.locator('.stm-rows li:has-text("Home banner") input[type=checkbox]').check(); await p.click('button:has-text("Publish 1")'); await p.waitForSelector('button:has-text("Published (9)")'); await top('.stm-card')(p);
});
await staff('project', 'manager', st, async (p) => { await p.click('text=New Project'); await p.waitForSelector('.stm-types'); });
await staff('deal', 'manager', '#/pipeline/smpl-deal-7', async (p) => { await p.waitForSelector('[data-tour="deal-statement"]'); await p.evaluate(() => { const e = document.querySelector('[data-tour="deal-statement"]'); scrollTo(0, e.getBoundingClientRect().top + scrollY - 200); }); });
await staff('deal-start', 'manager', `#/pipeline/${SALE.deal}`, async (p) => { await p.waitForSelector('[data-tour="deal-statement"]'); await p.evaluate(() => { const e = document.querySelector('[data-tour="deal-statement"]'); scrollTo(0, e.getBoundingClientRect().top + scrollY - 200); }); });
await staff('phone', 'manager', st, async (p) => { await p.waitForSelector('.stm-rows li'); await top('.stm-card')(p); }, { width: 390, height: 844 });
await m.close();

/* the portal */
const data = seed();
delete data['core.sessions'];
const { hashPassword } = await import('../../../frontrow/lib/passwords.js');
const contact = '40000000-0000-4000-8000-000000000005';
data['frontrow.accounts'] = (data['frontrow.accounts'] || []).filter((a) => a.contact_id !== contact).concat([{ contact_id: contact, status: 'active', password_hash: await hashPassword('Sample-pass-2026'), failed_attempts: 0, locked_until: null, activated_at: '2026-11-01T00:00:00Z' }]);
data['frontrow.client_sessions'] = [];
const base = (n) => ({ company_id: CO.logistics, created_at: '2026-10-01T15:00:00Z', updated_at: '2026-12-05T15:00:00Z', published_at: '2026-12-05T15:00:00Z' });
const long = '71000000-0000-4000-8000-0000000000aa';
data['frontrow.statement_projects'].push({ id: long, deal_id: null, name: 'Client portal build', intro: null, deal_type: 'courtesy', started_on: '2026-12-01', closed_on: null, published_by: null, created_by: null, ...base() });
const secs = ['Planning', 'Booking', 'Client steps', 'Messages and follow-up', 'Office tools', 'December release, now live'];
for (let n = 0; n < 60; n++) data['frontrow.statement_items'].push({ id: `72000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`, project_id: long, section: secs[n % 6], title: ['Booking page', 'Reminder texts', 'Upload a document', 'Status page for each visitor with a longer name'][n % 4] + ` ${n + 1}`, detail: 'What it does for the office, in one plain sentence', done_on: `2026-12-${String(1 + Math.floor(n / 4)).padStart(2, '0')}`, billing: 'courtesy', amount_cents: null, status: 'published', sort: n, ...base() });
install(fakeBackend({ sqlPath: new URL('../../sql/001_frontrow_foundation.sql', import.meta.url).pathname, seed: data }), { SITE_URL: '', FRONTROW_URL: '' });
delete process.env.FRONTROW_URL; delete process.env.SITE_URL;
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  let api = (url.pathname.match(/^\/api\/([a-z-]+)$/) || [])[1];
  if (!api && /^\/[a-z0-9-]+$/.test(url.pathname)) { api = 'page'; url.searchParams.set('org', url.pathname.slice(1)); }
  if (api) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const h = { ...req.headers }; if (h.cookie) h.cookie = h.cookie.replace(/(^|;\s*)harness_/g, '$1__Host-');
    const r = await (await import(join(ROOT, 'api', `${api}.js`))).default.fetch(new Request(url, { method: req.method, headers: h, body: chunks.length ? Buffer.concat(chunks) : undefined }));
    const out = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') out[k] = v; });
    const ck2 = r.headers.getSetCookie().map((c) => c.replace(/^__Host-/, 'harness_').replace(/; Secure/i, '')); if (ck2.length) out['set-cookie'] = ck2;
    if (api === 'page') out['content-security-policy'] = CSP;
    res.writeHead(r.status, out); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  const f = join(ROOT, normalize(url.pathname));
  if (!(await stat(f).catch(() => null))?.isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(f)] || 'application/octet-stream' }); res.end(await readFile(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}`;
const id = '71000000-0000-4000-8000-000000000001';
for (const [name, viewport] of [['desk', { width: 1280, height: 860 }], ['phone', { width: 390, height: 844 }]]) {
  const ctx = await browser.newContext({ viewport, colorScheme: 'light', timezoneId: 'America/New_York', locale: 'en-US' });
  const page = await ctx.newPage(); page.on('pageerror', (e) => ck(false, `portal ${name}: ${e.message}`)); page.on('console', (e) => { if (e.type() === 'error') console.log('console', e.text()); });
  const snap = async (n, full = true) => { const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); ck(wide <= 1, `portal ${name} ${n} no sideways scroll (${wide})`); await page.screenshot({ path: `${OUT}x-portal-${n}-${name}.jpg`, type: 'jpeg', quality: 84, fullPage: full }); };
  try {
    await page.goto(`${site}/mco#/statement/${id}`, { waitUntil: 'networkidle' });
    await page.waitForSelector('input[type=email]'); await page.fill('input[type=email]', 'ops@northwind.example.com'); await page.fill('input[type=password]', 'Sample-pass-2026');
    await page.locator('form button[type=submit]').first().click();
    await page.waitForSelector('.sm-title', { timeout: 15000 });
    ck((await page.textContent('.sm-title')) === 'Tracking pages', `portal ${name}: the link opens its statement after signing in`);
    ck((await page.url()).includes(id), `portal ${name}: address kept`);
    await page.waitForTimeout(400); await snap('fixed');
    await page.goto(`${site}/mco#/statement`); await page.reload({ waitUntil: 'networkidle' }); await page.waitForSelector('.sm-list'); await snap('list');
    await page.goto(`${site}/mco#/statement/${long}`); await page.waitForSelector('.sm-title:has-text("Client portal build")'); await page.waitForTimeout(300); await snap('long');
    await page.click('.sm-seg button:has-text("By section")'); await page.waitForTimeout(200); await snap('sections', false);
    await page.goto(`${site}/mco#/statement/71000000-0000-4000-8000-00000000ffff`); await page.waitForSelector('.error'); ck(/isn’t available/.test(await page.textContent('.error')), `portal ${name}: a made-up link says it isn't available`);
  } catch (e) { ck(false, `portal ${name}: ${e.message.split('\n')[0]}`); await page.screenshot({ path: `${OUT}x-portal-fail-${name}.jpg`, type: 'jpeg' }); }
  await ctx.close();
}
server.close(); await browser.close();
const { writeFile } = await import('node:fs/promises');
await writeFile(`${OUT}x-report.txt`, problems.length ? problems.join('\n') : 'all good');
