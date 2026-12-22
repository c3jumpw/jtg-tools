// Editor multi-select: library and timeline selection, box select, group
// moves, shared settings, bulk delete with undo, cut/copy/paste, right-click
// menu, removing several files, backups.
import { startServer, launch, newPage, fixture, assert, sleep } from '../harness/index.js';

const results = [];
const ok = (name, cond, extra = '') => { results.push([name, !!cond]); if (!cond) console.error(`  ✗ ${name} ${extra}`); };

(async () => {
  const server = await startServer();
  const browser = await launch();
  const { page, errors } = await newPage(browser, { width: 1440, height: 900 });
  await page.goto(`${server.url}?nohelp#editor`);
  await page.waitForSelector('#ed-canvas');
  await page.setInputFiles('#ed-file', ['webinar.mp4', 'photo.jpg', 'vertical.mp4', 'music.mp3'].map(fixture));
  await page.waitForFunction(() => document.querySelectorAll('.ed-card').length === 4, null, { timeout: 60000 });
  await sleep(600);
  const P = () => page.evaluate(() => { const p = window.__cutroom.editor._debug.E.project; return { v: p.video.length, t: p.text.length, a: p.audio.length, sel: [...window.__cutroom.editor._debug.E.sel].length }; });
  ok('files added at once land on the timeline', (await P()).v === 3 && (await P()).a === 1);

  // Library: Ctrl/⌘-click and Shift-click select several files.
  const card = i => page.locator('.ed-card').nth(i);
  await card(0).click({ position: { x: 20, y: 60 } });
  await card(1).click({ position: { x: 20, y: 60 }, modifiers: ['Control'] });
  ok('Ctrl-click selects two files', (await page.$$('.ed-card.selected')).length === 2 && (await page.innerText('#ed-libbar b')) === '2 selected');
  await card(3).click({ position: { x: 20, y: 60 }, modifiers: ['Shift'] });
  ok('Shift-click selects a run', (await page.$$('.ed-card.selected')).length === 4);
  await page.click('#ed-libbar [data-lib="clear"]');
  ok('Clear empties the file selection', !(await page.$$('.ed-card.selected')).length);

  // Timeline: Ctrl-click, shared settings, delete + undo.
  const item = i => page.locator('.et-item').nth(i);
  await item(0).click(); await item(1).click({ modifiers: ['Control'] });
  ok('Ctrl-click selects two timeline items', (await P()).sel === 2 && /2 items selected/.test(await page.innerText('#ed-inspector h3')));
  await page.click('#ed-inspector .ed-seg button:has-text("Fill")');
  ok('shared settings apply to every selected clip', await page.evaluate(() => window.__cutroom.editor._debug.E.project.video.slice(0, 2).every(c => c.fit === 'fill')));
  await page.keyboard.press('Delete');
  ok('Delete removes every selected item', (await P()).v === 1);
  await page.keyboard.press('Control+z');
  ok('Undo brings them back', (await P()).v === 3);

  // Box select on empty timeline space.
  const vt = await page.locator('.et-track[data-track="video"]').boundingBox();
  await page.mouse.move(vt.x + vt.width - 4, vt.y + 5); await page.mouse.down();
  await page.mouse.move(vt.x + 30, vt.y + vt.height - 4, { steps: 8 }); await page.mouse.up();
  ok('dragging a box selects what it touches', (await P()).sel === 3);

  // Select all, copy, paste at the start, then cut.
  await page.keyboard.press('Control+a');
  ok('Ctrl+A selects everything', (await P()).sel === 4);
  await page.keyboard.press('Control+c'); await page.keyboard.press('Home'); await page.keyboard.press('Control+v');
  ok('Paste adds copies at the playhead', (await P()).v === 6 && (await P()).a === 2);
  await page.keyboard.press('Control+x');
  ok('Cut removes the pasted copies', (await P()).v === 3 && (await P()).a === 1);

  // Two texts move together.
  await page.keyboard.press('Escape'); await page.keyboard.press('Home'); await page.keyboard.press('t');
  await page.evaluate(() => document.activeElement.blur());
  await page.evaluate(() => { const d = window.__cutroom.editor._debug; d.preview.seek(20); d.addText('caption'); });
  await page.evaluate(() => document.activeElement.blur());
  const starts = () => page.evaluate(() => window.__cutroom.editor._debug.E.project.text.map(t => t.start));
  const before = await starts();
  await page.locator('.et-text').nth(0).click(); await page.locator('.et-text').nth(1).click({ modifiers: ['Control'] });
  const tb = await page.locator('.et-text').nth(0).boundingBox();
  await page.mouse.move(tb.x + tb.width / 2, tb.y + 8); await page.mouse.down();
  await page.mouse.move(tb.x + tb.width / 2 + 100, tb.y + 8, { steps: 8 }); await page.mouse.up();
  const after = await starts();
  const d0 = after[0] - before[0], d1 = after[1] - before[1];
  ok('selected texts move together', d0 > 0.5 && Math.abs(d0 - d1) < 0.01, JSON.stringify({ before, after }));

  // Right-click menu.
  await page.locator('.et-text').nth(0).click({ button: 'right' });
  ok('right-click opens the menu with bulk actions', /Delete 2 items/.test(await page.innerText('.ed-ctx')));
  await page.keyboard.press('Escape');
  ok('Esc closes the menu', !(await page.$('.ed-ctx')));

  // Several library files dragged onto the timeline at once.
  const dropped = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.ed-card')];
    cards[1].click(); cards[2].dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    const dt = new DataTransfer();
    cards[1].dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const track = document.querySelector('.et-track[data-track="video"]');
    const r = track.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: r.left + 20, clientY: r.top + 10 };
    const n0 = window.__cutroom.editor._debug.E.project.video.length;
    track.dispatchEvent(new DragEvent('dragover', o)); track.dispatchEvent(new DragEvent('drop', o));
    return [dt.getData('application/x-cutroom-media').split(',').length, window.__cutroom.editor._debug.E.project.video.length - n0];
  });
  ok('dragging several files adds them all', dropped[0] === 2 && dropped[1] === 2, JSON.stringify(dropped));

  // Removing several files asks once.
  await card(0).click({ position: { x: 20, y: 60 } }); await card(1).click({ position: { x: 20, y: 60 }, modifiers: ['Control'] });
  await page.keyboard.press('Delete');
  await page.waitForSelector('#modal:not([hidden])');
  ok('removing several files asks once', /Remove 2 files/.test(await page.innerText('#modal-title')));
  await page.click('#modal .btn.primary');
  await sleep(300);
  ok('both files are gone', (await page.$$('.ed-card')).length === 2);

  ok('no page errors', !errors.length, errors.join('; '));
  await browser.close();
  await server.close();
  const failed = results.filter(([, p]) => !p);
  console.log(`Editor tests: ${results.length - failed.length}/${results.length} passed.`);
  assert(!failed.length, `${failed.length} editor test(s) failed`);
})().catch(e => { console.error(e.message || e); process.exit(1); });
