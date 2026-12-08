// Move to Contacts: a lead leaves Leads only with a type; not-a-fit leads stay; the Frontrow button knows who is already there.
const { chromium } = require('playwright');
const assert = require('assert');
const { newPage, FX } = require('../harness/mock');
const FILE = process.argv[2] || require('../harness/mock').APP;
const L = { leads: '901710477809', pipe: '901710326878', contacts: '901710477009', accounts: '901710481777', tasks: '901714539764' };
const listStatuses = {
  [L.leads]: ['pre-engagement', 'manual outreach cue', 'initial contact made', 'nurturing', 'attention needed', 'churned/disqualified', 'ready for pipeline', 'ready for export'],
  [L.pipe]: ['opportunity', 'closed / won', 'closed / lost', 'archived'],
  [L.contacts]: ['listed', 'burnt', 'archived'],
  [L.accounts]: ['listed', 'burnt', 'complete'],
  [L.tasks]: ['to do', 'in progress', 'for review', 'completed/approved'],
};
const leads = FX.lists[L.leads].filter(t => !t.parent);
const [a, b, c, d] = leads;
a.status = { ...a.status, id: 'st-src-1' };
const contact = FX.lists[L.contacts][0];
const comments = { [contact.id]: [{ id: 'c1', comment_text: 'Frontrow: setup link emailed to someone@example.test by Dana (JTG portal).', date: String(Date.now()), user: { username: 'Frontrow' } }] };
const SUPPORTER = 'e37a3fe4-ddce-4108-85c0-32e81c9c8387', CLIENT = '947afcc8-d8e9-4706-a2eb-f71dc1ba9c4c';

(async () => {
  const browser = await chromium.launch();
  const { page, errors } = await newPage(browser, { mobile: false, opts: { listStatuses, comments } });
  await page.goto('file://' + FILE);
  await page.waitForFunction(() => /Synced/.test(document.getElementById('sync-label').textContent));
  const calls = async () => page.evaluate(() => window.__calls.map(x => ({ key: x.key, b: x.b })));
  const reset = () => page.evaluate(() => { window.__calls.length = 0; });
  const shown = sel => page.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; }, sel);

  // The button is on leads only; the Frontrow button says View once Frontrow has left a note.
  await page.evaluate(id => openProfile(id, 'contacts'), contact.id); await page.waitForTimeout(400);
  assert.strictEqual(await shown('#pf-move-btn'), false, 'no move button on a contact');
  assert.strictEqual(await page.textContent('#pf-frontrow-lbl'), 'View in Frontrow');
  await page.evaluate(id => openProfile(id, 'contacts'), FX.lists[L.contacts][1].id); await page.waitForTimeout(400);
  assert.strictEqual(await page.textContent('#pf-frontrow-lbl'), 'Add to Frontrow');

  // One lead: nothing moves until a type is picked.
  await page.evaluate(id => openProfile(id, 'leads'), a.id); await page.waitForTimeout(400);
  assert.strictEqual(await shown('#pf-move-btn'), true);
  await page.click('#pf-move-btn'); await page.waitForTimeout(200);
  await page.evaluate(() => document.querySelectorAll('.move-type-cb').forEach(x => { x.checked = false; }) || moveOutcomeChanged());
  assert.strictEqual(await page.isDisabled('#move-submit-btn'), true, 'a type is required');
  await page.click('.move-type-cb[value="Supporter"]');
  assert.strictEqual(await shown('#move-deal-row'), false, 'no deal offer for a supporter');
  await reset();
  await page.click('#move-submit-btn');
  await page.waitForFunction(() => document.getElementById('move-modal').style.display === 'none');
  await page.waitForTimeout(600);
  let cs = await calls();
  const mv = cs.find(x => new RegExp(` PUT /workspaces/[^/]+/tasks/${a.id}/home_list/${L.contacts}$`).test(x.key));
  assert.ok(mv, 'moved with ClickUp’s move call');
  assert.strictEqual(mv.b.move_custom_fields, true);
  assert.deepStrictEqual(mv.b.status_mappings, [{ source_status: 'st-src-1', destination_status: `st-${L.contacts}-0` }]);
  const lab = cs.find(x => x.key.includes(`/task/${a.id}/field/1d69cb4f-928e-4dcb-bf6e-1519519140b4`));
  assert.deepStrictEqual(lab.b.value, [SUPPORTER]);
  assert.ok(cs.some(x => x.key.endsWith(`POST /task/${a.id}/comment`) && /^\[LOG\] Moved from Leads to Contacts as Supporter — /.test(x.b.comment_text)));
  const where = await page.evaluate(id => ({ lead: S.entries.leads.some(t => t.id === id), contact: S.entries.contacts.some(t => t.id === id), open: S.currentEntry && S.currentEntry.type }), a.id);
  assert.deepStrictEqual(where, { lead: false, contact: true, open: 'contacts' });

  // Not a fit: stays a lead, as Churned/Disqualified.
  await page.evaluate(id => openProfile(id, 'leads'), b.id); await page.waitForTimeout(400);
  await page.click('#pf-move-btn'); await page.waitForTimeout(200);
  await page.click('input[name="move-outcome"][value="junk"]');
  assert.strictEqual(await page.textContent('#move-submit-btn'), 'Mark as not a fit');
  await reset();
  await page.click('#move-submit-btn');
  await page.waitForFunction(() => document.getElementById('move-modal').style.display === 'none');
  cs = await calls();
  assert.strictEqual(cs.find(x => x.key.endsWith(`PUT /task/${b.id}`)).b.status, 'CHURNED/DISQUALIFIED');
  assert.ok(!cs.some(x => /home_list/.test(x.key)), 'junk is not moved');

  // Several at once: one type for all; a lead with no way to reach them is skipped.
  await page.waitForTimeout(900); // the list reload after the last step
  await page.evaluate(() => closeProfile && closeProfile());
  await page.evaluate(({ c, d }) => {
    switchView('leads');
    S.entries.leads.find(t => t.id === d).custom_fields = [];
    ensureSelectedRowsSet('leads').add(c); ensureSelectedRowsSet('leads').add(d);
    openMoveModal(true);
  }, { c: c.id, d: d.id });
  await page.waitForTimeout(200);
  await page.click('.move-type-cb[value="Client"]');
  assert.strictEqual(await page.textContent('#move-submit-btn'), 'Move 1 to Contacts');
  assert.match(await page.textContent('#move-blocked'), /1 of these can’t be moved yet/);
  await reset();
  await page.click('#move-submit-btn');
  await page.waitForFunction(() => document.getElementById('move-modal').style.display === 'none');
  cs = await calls();
  assert.deepStrictEqual(cs.filter(x => /home_list/.test(x.key)).map(x => x.key.match(/tasks\/([^/]+)\//)[1]), [c.id]);
  assert.deepStrictEqual(cs.find(x => x.key.includes(`/task/${c.id}/field/`)).b.value, [CLIENT]);

  // A Worker that can't do the v3 move: ClickUp's own Ready for Export automation moves it instead.
  {
    const ctx2 = await newPage(browser, { mobile: false, opts: { listStatuses, exportAutomation: true, listFields: { [L.leads]: [{ id: 'rfe-box', name: 'u☑️ Ready For Export', type: 'checkbox' }] } } });
    const p2 = ctx2.page;
    await p2.goto('file://' + FILE);
    await p2.waitForFunction(() => /Synced/.test(document.getElementById('sync-label').textContent));
    await p2.evaluate(() => { const f = window.authFetch; window.authFetch = (p, m, x) => (x && x.api === 'v3' ? Promise.reject(new Error('Route not found')) : f(p, m, x)); });
    const f = leads[5];
    await p2.evaluate(id => openProfile(id, 'leads'), f.id); await p2.waitForTimeout(400);
    await p2.click('#pf-move-btn'); await p2.waitForTimeout(200);
    await p2.evaluate(() => { const x = document.querySelector('.move-type-cb[value="Supporter"]'); if (!x.checked) x.click(); });
    await p2.click('#move-submit-btn');
    await p2.waitForFunction(() => document.getElementById('move-modal').style.display === 'none', null, { timeout: 15000 });
    await p2.waitForTimeout(600);
    const c2 = await p2.evaluate(() => window.__calls.map(x => ({ key: x.key, b: x.b })));
    assert.ok(c2.some(x => x.key.endsWith(`POST /task/${f.id}/field/rfe-box`) && x.b.value === true), 'ticks Ready For Export');
    assert.strictEqual(c2.find(x => x.key.endsWith(`PUT /task/${f.id}`)).b.status, 'READY FOR EXPORT');
    assert.ok(c2.some(x => x.key.endsWith(`POST /task/${f.id}/comment`) && /Moved from Leads to Contacts as Supporter/.test(x.b.comment_text)));
    assert.strictEqual(await p2.evaluate(id => S.entries.contacts.some(t => t.id === id), f.id), true);
    assert.deepStrictEqual(ctx2.errors, []);
    await p2.close();
  }

  // Neither way works: nothing else changes, and the reason is shown.
  await page.evaluate(() => { const f = window.authFetch; window.authFetch = (p, m, x) => (x && x.api === 'v3' ? Promise.reject(new Error('Route not found')) : f(p, m, x)); });
  const e = leads[4];
  await page.evaluate(id => openProfile(id, 'leads'), e.id); await page.waitForTimeout(400);
  await page.click('#pf-move-btn'); await page.waitForTimeout(200);
  await page.evaluate(() => { const x = document.querySelector('.move-type-cb[value="Supporter"]'); if (!x.checked) x.click(); });
  await reset();
  await page.click('#move-submit-btn');
  await page.waitForFunction(() => /Couldn’t move: Route not found/.test(document.getElementById('move-status').textContent));
  cs = await calls();
  assert.ok(!cs.some(x => /\/field\/|\/comment$/.test(x.key) && x.key.includes(' POST ')), 'no type or note is written when the move fails');

  assert.deepStrictEqual(errors, [], 'page errors: ' + errors.join('; '));
  await browser.close();
  console.log('move.test.js: ok');
})().catch(err => { console.error(err); process.exit(1); });
