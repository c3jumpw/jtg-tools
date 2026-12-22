// Makes the Getting started tour's pictures: one per slide in GUIDE_STEPS
// (js/guide.js), taken from CutRoom running on invented sample media
// (../fixtures/), never real files.
//
//   node guide/make.js            all slides
//   node guide/make.js t-mark e-text   only these slides
//
// Writes ../../media/guide/d/<id>.jpg and ../../media/guide/manifest.json,
// which records the app it was made from so guide/check.js can tell when the
// pictures are out of date. The GitHub action "CutRoom tour and tests" runs
// this on every push to main and commits the pictures.
import fs from 'node:fs';
import path from 'node:path';
import { GUIDE_STEPS } from '../../js/guide.js';
import { startServer, launch, newPage, fixture, appHash, APP_DIR, sleep } from '../harness/index.js';

const OUT = path.join(APP_DIR, 'media', 'guide');
const only = process.argv.slice(2);
const W = 1280, H = 800;

// ── shared set-ups ─────────────────────────────────────────────────────
const CLIPS = [[6, 14, 'Welcome'], [31.5, 44, 'Live demo highlight'], [47, 58.5, 'Customer story']];
const hook = 'window.__cutroom';

async function openTrimmer(page, url, file = 'webinar.mp4', clips = CLIPS) {
  await page.goto(`${url}?nohelp`);
  await page.setInputFiles('#file-input', fixture(file));
  await page.waitForFunction(() => window.__cutroom?.S.info && !document.getElementById('editor').hidden, null, { timeout: 30000 });
  for (const [a, b, name] of clips) {
    await page.evaluate(([a, b, name]) => {
      const c = window.__cutroom;
      c.seek(a); c.markIn(); c.seek(b); c.markOut();
      const clip = c.S.project.clips.find(x => Math.abs(x.start - a) < 0.2);
      if (clip && name) { clip.name = name; c.changed(); }
    }, [a, b, name]);
  }
  await page.evaluate(() => { const c = window.__cutroom; c.select(c.S.project.clips[1]?.id ?? null, { seek: false }); c.seek(36.2); });
  await settle(page, 2500);
}

async function openEditor(page, url) {
  await openTrimmer(page, url);
  await page.click('#btn-send');
  await page.waitForFunction(() => document.getElementById('app').classList.contains('is-studio') && document.querySelectorAll('.et-clip').length >= 3, null, { timeout: 60000 });
  await page.setInputFiles('#ed-file', [fixture('photo.jpg'), fixture('music.mp3'), fixture('vertical.mp4')]);
  await page.waitForFunction(() => document.querySelectorAll('.ed-card').length >= 6, null, { timeout: 30000 });
  await page.evaluate(() => {
    const d = window.__cutroom.editor._debug;
    const byName = n => d.E.project.media.find(m => m.name === n)?.id;
    d.addManyToTimeline([byName('photo.jpg')], 'video', { index: 1 });
    d.addManyToTimeline([byName('music.mp3')], 'audio', { time: 0 });
    d.preview.seek(0.6);
    d.addText('headline');
  });
  await page.fill('#ed-inspector textarea', 'Out now: the new dashboard');
  await page.locator('#ed-inspector textarea').blur();
  await page.evaluate(() => { const d = window.__cutroom.editor._debug; d.preview.seek(13.2); d.addText('caption'); });
  await page.fill('#ed-inspector textarea', 'The new dashboard in five minutes');
  await page.locator('#ed-inspector textarea').blur();
  await page.evaluate(() => { const d = window.__cutroom.editor._debug; d.select(null); d.preview.seek(2.2); d.switchTab('media'); });
  await settle(page, 1500);
}

async function settle(page, ms = 400) {
  await page.evaluate(() => document.activeElement?.blur?.());
  await sleep(ms);
}

/** Closes menus, pop-ups and selections between slides. */
async function tidy(page) {
  await page.evaluate(() => {
    document.activeElement?.blur?.();
    document.getElementById('__ring')?.remove();
    document.querySelectorAll('.menu').forEach(m => { if (m.id) m.hidden = true; });
    document.querySelectorAll('.ed-ctx').forEach(m => m.remove());
    document.querySelectorAll('.toast').forEach(t => t.remove());
  });
  if (await page.locator('#modal:not([hidden])').count()) await page.keyboard.press('Escape');
  await page.mouse.move(2, H - 2);
}

/** Draws CutRoom's accent ring around what the slide is about and dims the rest. */
async function ring(page, target) {
  if (!target) return true;
  return page.evaluate(t => {
    // eslint-disable-next-line no-new-func
    const el = t.startsWith('js:') ? new Function(`return (${t.slice(3)})`)() : document.querySelector(t);
    if (!el || !el.getClientRects().length) return false;
    const r0 = el.getBoundingClientRect();
    if (r0.bottom > innerHeight || r0.top < 0) el.scrollIntoView({ block: r0.height < innerHeight * 0.8 ? 'center' : 'start' });
    const r = el.getBoundingClientRect();
    const pad = 6;
    const x = Math.max(3, r.left - pad), y = Math.max(3, r.top - pad);
    const w = Math.min(innerWidth - x - 3, r.width + pad * 2), h = Math.min(innerHeight - y - 3, r.height + pad * 2);
    const box = document.createElement('div');
    box.id = '__ring';
    Object.assign(box.style, { position: 'fixed', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, border: '3px solid #ff6b4a', borderRadius: '12px', boxShadow: '0 0 0 9999px rgba(5,6,9,.38)', zIndex: 2147483646, pointerEvents: 'none' });
    document.body.append(box);
    return true;
  }, target);
}

// ── per-slide set-up ───────────────────────────────────────────────────
// `page` names the shared page a slide is taken from; `setup` gets it ready;
// `target` is a CSS selector (or "js:<expression>") to ring; none = whole screen.
const STEPS = {
  // Getting started
  welcome: { page: 'trimmer', setup: async () => {}, target: '.mode-switch' },
  open: { page: 'fresh', setup: async () => {}, target: '.hero' },
  recent: { page: 'recent', setup: async () => {}, target: '#recent' },
  help: { page: 'trimmer', setup: async p => { await p.click('#btn-help'); await sleep(200); }, target: '#help-menu' },
  // Trimmer
  't-mark': { page: 'trimmer', setup: async p => { await p.evaluate(() => { const c = window.__cutroom; c.seek(63.4); c.markIn(); }); await sleep(500); }, after: async p => { await p.keyboard.press('Escape'); }, target: '.transport' },
  't-clips': { page: 'trimmer', setup: async p => { await p.evaluate(() => { document.getElementById('clip-list').scrollTop = 0; }); await sleep(200); }, target: '#clip-list' },
  't-timeline': { page: 'trimmer', setup: async p => { await p.evaluate(() => { const c = window.__cutroom; c.select(c.S.project.clips[1].id, { seek: false }); }); await p.keyboard.press('z'); await sleep(900); }, after: async p => { await p.keyboard.press('z'); await sleep(300); }, target: '.timeline-wrap' },
  't-preview-zoom': { page: 'vertical', setup: async p => { await p.hover('#viewer'); await p.click('.vz [data-z=in]'); await p.click('.vz [data-z=in]'); await p.mouse.move(640, 300); await sleep(400); }, target: '#viewer' },
  't-export': { page: 'trimmer', setup: async p => { await p.click('#export .seg [data-mode=encode]'); await p.selectOption('#opt-frame', '9:16'); await sleep(300); }, after: async p => { await p.selectOption('#opt-frame', 'original'); await p.click('#export .seg [data-mode=fast]'); }, target: '#export' },
  't-batch': { page: 'trimmer', setup: async p => { await p.click('#btn-export'); await p.waitForSelector('#btn-zip:not([hidden])', { timeout: 60000 }); await sleep(600); }, target: '#export' },
  't-project': { page: 'trimmer', setup: async p => { await p.click('#btn-project-menu'); await sleep(200); }, target: '#project-menu' },
  't-ai': { page: 'trimmer', setup: async p => { await p.click('#btn-ai'); await p.waitForSelector('#modal:not([hidden])'); await sleep(300); }, target: '.modal' },
  't-youtube': { page: 'youtube', setup: async () => {}, target: '#plan' },
  't-send': { page: 'trimmer', setup: async () => {}, target: '#btn-send' },
  // Editor
  'e-overview': { page: 'editor', setup: async () => {} },
  'e-add': { page: 'editor', setup: async p => { await p.evaluate(() => { const d = window.__cutroom.editor._debug; const ids = d.E.project.media.filter(m => /photo|vertical/.test(m.name)).map(m => m.id); d.selectMedia(ids[0]); d.selectMedia(ids[1], { toggle: true }); }); await sleep(300); }, after: async p => { await p.evaluate(() => { const d = window.__cutroom.editor._debug; d.E.libSel = new Set(); d.renderAll(); }); }, target: '.ed-lib' },
  'e-timeline': { page: 'editor', setup: async p => { await p.evaluate(() => { const d = window.__cutroom.editor._debug; d.select(d.E.project.video[2].id); d.preview.seek(9.5); }); await sleep(400); }, target: '.ed-tl-wrap' },
  'e-multi': { page: 'editor', setup: async p => {
    await p.evaluate(() => { const d = window.__cutroom.editor._debug; d.selectMany([d.E.project.video[0].id, d.E.project.video[2].id, d.E.project.text[1].id]); });
    const box = await p.locator('.et-clip.selected >> nth=1').boundingBox();
    await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
    await sleep(300);
  }, after: async p => { await p.keyboard.press('Escape'); await p.evaluate(() => window.__cutroom.editor._debug.select(null)); }, target: '.ed-ctx' },
  'e-clip': { page: 'editor', setup: async p => { await p.evaluate(() => { const d = window.__cutroom.editor._debug; d.select(d.E.project.video[0].id); d.preview.seek(2.2); }); await sleep(400); }, target: '#ed-inspector' },
  'e-text': { page: 'editor', setup: async p => { await p.evaluate(() => { const d = window.__cutroom.editor._debug; d.switchTab('text'); d.select(d.E.project.text[0].id); d.preview.seek(1.4); }); await sleep(500); }, after: async p => { await p.evaluate(() => window.__cutroom.editor._debug.switchTab('media')); }, target: '#ed-inspector' },
  'e-music': { page: 'editor', setup: async p => { await p.evaluate(() => { const d = window.__cutroom.editor._debug; d.select(d.E.project.audio[0].id); }); await sleep(300); }, target: '#ed-inspector' },
  'e-shape': { page: 'editor', setup: async p => { await p.selectOption('#ed-ratio', '9:16'); await p.evaluate(() => { const d = window.__cutroom.editor._debug; d.select(null); d.preview.seek(13.6); }); await sleep(700); }, after: async p => { await p.keyboard.press('Control+z'); await sleep(300); }, target: 'js:document.getElementById("ed-ratio").closest("label")' },
  'e-export': { page: 'editor', setup: async p => { await p.click('#ed-export'); await p.waitForSelector('#modal:not([hidden])'); await sleep(300); }, target: '.modal' },
  'e-projects': { page: 'editor', setup: async p => { await p.click('#ed-menu-btn'); await sleep(200); }, target: '#ed-menu' },
};

// A YouTube player that refuses to play outside YouTube, so the off-site
// planning screen can be shown without the network.
const FAKE_YOUTUBE = `window.YT = { Player: class {
  constructor(el, o) { this.o = o; const f = document.createElement('div'); el.replaceWith(f); this.f = f; setTimeout(() => o.events.onReady({ target: this }), 30); }
  getDuration() { return 0; } getCurrentTime() { return 0; } seekTo() {} playVideo() { setTimeout(() => this.o.events.onError({ data: 150 }), 20); }
  pauseVideo() {} getPlayerState() { return -1; } getVideoData() { return { title: '' }; } mute() {} unMute() {} isMuted() { return false; }
  setVolume() {} setPlaybackRate() {} destroy() { this.f.remove(); } } };`;

const PAGES = {
  async fresh(page, url) { await page.goto(`${url}?nohelp`); await settle(page, 600); },
  async trimmer(page, url) { await openTrimmer(page, url); },
  async recent(page, url) { await openTrimmer(page, url); await sleep(800); await page.goto(`${url}?nohelp`); await page.waitForSelector('#recent:not([hidden]) .recent-item'); await settle(page, 600); },
  async vertical(page, url) { await openTrimmer(page, url, 'vertical.mp4', [[2, 7.5, 'Behind the scenes']]); },
  async youtube(page, url, ctx) {
    await ctx.addInitScript(FAKE_YOUTUBE);
    await page.goto(`${url}?nohelp`);
    await page.fill('#link-input', 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
    await page.press('#link-input', 'Enter');
    await page.waitForSelector('.modal .text-input', { timeout: 15000 });
    await page.fill('.modal .text-input', '1:02:15');
    await page.click('.modal .btn.primary');
    await page.waitForSelector('#yt-offsite:not([hidden])');
    for (const [a, b] of [['2:05', '2:41'], ['14:10', '15:02']]) {
      await page.fill('#yt-off-input', a); await page.click('#yt-off-in');
      await page.fill('#yt-off-input', b); await page.click('#yt-off-out');
    }
    await page.fill('#yt-off-input', 'https://youtu.be/aaaaaaaaaaa?t=1834');
    await settle(page, 600);
  },
  async editor(page, url) { await openEditor(page, url); },
};

(async () => {
  const server = await startServer();
  const browser = await launch();
  fs.mkdirSync(path.join(OUT, 'd'), { recursive: true });
  const old = (() => { try { return JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')); } catch { return null; } })();
  // No timestamp: the manifest only changes when the app or a picture does.
  const manifest = { app: 'cutroom (index.html, js/, css/)', appHash: appHash(), slides: only.length && old ? { ...(old.slides || {}) } : {} };
  const problems = [];
  const want = GUIDE_STEPS.filter(s => !only.length || only.includes(s.id));
  const byPage = new Map();
  for (const s of want) {
    const def = STEPS[s.id];
    if (!def) { problems.push(`${s.id}: no set-up in guide/make.js`); continue; }
    if (!byPage.has(def.page)) byPage.set(def.page, []);
    byPage.get(def.page).push(s);
  }
  for (const [name, steps] of byPage) {
    const { ctx, page, errors } = await newPage(browser, { width: W, height: H });
    try {
      await PAGES[name](page, server.url, ctx);
    } catch (e) {
      problems.push(`page "${name}": set-up failed: ${e.message.split('\n')[0]}`);
      await ctx.close();
      continue;
    }
    for (const s of steps) {
      const def = STEPS[s.id];
      errors.length = 0;
      await tidy(page);
      try { await def.setup(page); } catch (e) { problems.push(`${s.id}: set-up failed: ${e.message.split('\n')[0]}`); continue; }
      const ringed = await ring(page, def.target).catch(() => false);
      if (def.target && !ringed) problems.push(`${s.id}: nothing to highlight for ${def.target}`);
      await sleep(120);
      const file = path.join(OUT, 'd', `${s.id}.jpg`);
      await page.screenshot({ path: file, type: 'jpeg', quality: 80 });
      if (errors.length) problems.push(`${s.id}: page errors: ${errors.join('; ')}`);
      manifest.slides[s.id] = true;
      process.stdout.write(`${s.id} `);
      await tidy(page);
      if (def.after) await def.after(page).catch(e => problems.push(`${s.id}: tidy-up failed: ${e.message.split('\n')[0]}`));
    }
    await ctx.close();
  }
  await browser.close();
  await server.close();
  // Pictures for slides that no longer exist.
  const ids = new Set(GUIDE_STEPS.map(s => s.id));
  for (const f of fs.readdirSync(path.join(OUT, 'd'))) if (!ids.has(f.replace(/\.jpg$/, ''))) { fs.unlinkSync(path.join(OUT, 'd', f)); delete manifest.slides[f.replace(/\.jpg$/, '')]; }
  manifest.slides = Object.fromEntries(Object.keys(manifest.slides).sort().map(k => [k, true]));
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`);
  console.log(`\n${problems.length ? `Problems:\n- ${problems.join('\n- ')}` : 'All slides made.'}`);
  if (problems.length) process.exit(1);
})().catch(e => { console.error(e); process.exit(1); });

