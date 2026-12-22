/* Formatted descriptions (js/richtext.js) and the pictures in them
 * (lib/work-files.js, api/attach.js, sql/034). All data is invented. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fakeBackend, install } from './fake-postgrest.js';
import { parse, inline, render, linkTarget, shortLabel, setCheck, fileIds, edit, nextLine, plainText } from '../js/richtext.js';

const FID = 'f1000000-0000-4000-8000-000000000001';
// A stand-in for the page's h(): enough to read back what would be drawn.
const h = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids: [].concat(kids == null ? [] : kids).filter((k) => k != null && k !== false), appendChild(k) { this.kids.push(k); }, replaceChildren(...k) { this.kids = k; } });
const html = (n) => (typeof n === 'string' ? n : `<${n.tag}${n.attrs.class ? `.${n.attrs.class}` : ''}${n.attrs.href ? ` ${n.attrs.href}` : ''}${n.attrs.src ? ` ${n.attrs.src}` : ''}>${n.kids.map(html).join('')}</${n.tag}>`);
const draw = (text, ctx) => render(h, parse(text), ctx).map(html).join('');
const types = (text) => parse(text).map((b) => b.t);

test('text: headings, bold, lists, separators, quotes, code and tables', () => {
  assert.equal(draw('# Plan'), '<h3.rt-h rt-h1>Plan</h3>');
  assert.equal(draw('## Plan ##'), '<h3.rt-h rt-h2>Plan</h3>');
  assert.equal(draw('#hashtag stays'), '<p>#hashtag stays</p>');
  assert.equal(draw('**Due** Friday, *not* later, ~~maybe~~ `x*y`'), '<p><strong>Due</strong> Friday, <em>not</em> later, <s>maybe</s> <code>x*y</code></p>');
  assert.equal(draw('one\ntwo'), '<p>one<br></br>two</p>');
  assert.equal(draw('- a\n- b\n  - c\n- d'), '<ul><li>a</li><li>b<ul><li>c</li></ul></li><li>d</li></ul>');
  assert.equal(draw('1. a\n2. b\n\n3. c'), '<ol><li>a</li><li>b</li><li>c</li></ol>');
  assert.equal(parse('3. third')[0].start, 3);
  assert.deepEqual(types('above\n---\nbelow'), ['p', 'hr', 'p'], 'text over --- is text and a separator, not a heading');
  assert.equal(draw('> said **so**'), '<blockquote><p>said <strong>so</strong></p></blockquote>');
  assert.equal(draw('```json\n{"a": "**b**"}\n```'), '<pre><code>{"a": "**b**"}</code></pre>');
  const t = parse('| Asset | Link |\n|---|---|\n| Poster | https://www.canva.com/d/abc |\n| Flyer |')[0];
  assert.equal(t.rows.length, 2);
  assert.equal(t.rows[1].length, 2, 'a short row is filled out');
  assert.match(draw('| A | B |\n|---|---|\n| x | https://www.canva.com/d/abc |'), /<td><a\.rt-link https:\/\/www\.canva\.com\/d\/abc>Canva design<\/a><\/td>/);
});

test('text: words that only look like formatting stay as they are', () => {
  for (const s of ['2 * 3 * 4', 'snake_case_name', 'a ** b', '**never closed', 'price: $5*', 'x_y_z and 1_000', '[not a link]', '[x](javascript:alert(1))'.replace('javascript:alert(1)', 'nothing here'), 'a | b']) {
    assert.equal(draw(s), `<p>${s}</p>`, s);
  }
  assert.equal(draw('\\*as typed\\*'), '<p>*as typed*</p>');
  assert.equal(draw('**bold *and italic***'), '<p><strong>bold <em>and italic</em></strong></p>');
  assert.equal(draw('***both***'), '<p><strong><em>both</em></strong></p>');
});

test('links: short labels, sentence punctuation, and nothing that could run', () => {
  assert.equal(draw('Brief: https://www.canva.com/d/blV48o.'), '<p>Brief: <a.rt-link https://www.canva.com/d/blV48o>Canva design</a>.</p>');
  assert.equal(draw('(see https://example.com/a_(b))'), '<p>(see <a.rt-link https://example.com/a_(b)>example.com › a_(b)</a>)</p>');
  assert.equal(draw('[Poster **v2**](https://example.com/p)'), '<p><a.rt-link https://example.com/p>Poster <strong>v2</strong></a></p>');
  assert.equal(draw('[https://app.clickup.com/t/abc](https://app.clickup.com/t/abc)'), '<p><a.rt-link https://app.clickup.com/t/abc>ClickUp task</a></p>');
  assert.equal(draw('[Open it](https://core.mkcworkspace.com/#/work/i/1)'), '<p><a.rt-link #/work/i/1>Open it</a></p>', 'a Core link opens in this page');
  assert.equal(shortLabel('https://github.com/sample/site/pull/12'), 'GitHub site #12');
  assert.equal(shortLabel('https://docs.google.com/spreadsheets/d/1/edit'), 'Google Sheet');
  assert.equal(shortLabel('https://www.example.com/holiday-sale.html'), 'example.com › holiday-sale');
  assert.equal(shortLabel('https://example.com/p/1234567890'), 'example.com');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', '//evil.example', 'blob:x', 'file:not-an-id']) assert.equal(linkTarget(bad), null, bad);
  const evil = draw('<script>alert(1)</script> <img src=x onerror=alert(1)> [x](javascript:alert) ![y](javascript:alert)');
  assert.ok(!/<(script|img|a)[. >]/.test(evil.replace(/<script>alert\(1\)<\/script>|<img src=x onerror=alert\(1\)>/g, '')), 'HTML is shown as text, never made');
});

test('pictures: stored, from the web, side by side, and missing', () => {
  const files = { [FID]: { url: 'https://files.example/a.png', type: 'image/png', name: 'a.png' } };
  assert.match(draw(`![Poster front](file:${FID})`, { files }), /^<div\.rt-one><figure\.rt-pic><button\.rt-zoom><img https:\/\/files\.example\/a\.png><\/img><\/button><figcaption>Poster front<\/figcaption><\/figure><\/div>$/);
  assert.equal(parse(`![a](file:${FID})\n![b](https://example.com/b.png)`)[0].pics.length, 2);
  assert.match(draw(`![Gone](file:${FID})`, { files: {} }), /Gone \(picture not available\)/);
  assert.match(draw(`[Proof](file:${FID})`, { files: { [FID]: { url: 'https://files.example/p.pdf', type: 'application/pdf', name: 'p.pdf' } } }), /<a\.rt-link https:\/\/files\.example\/p\.pdf>Proof<\/a>/);
  assert.deepEqual(fileIds(`![a](file:${FID}) and [b](file:${FID.toUpperCase()}) file:${FID}`), [FID]);
  const seen = [];
  const nodes = render(h, parse(`![One](https://example.com/1.png)\n\ntext\n\n![Two](https://example.com/2.png)`), { onPicture: (s, all) => seen.push([s.caption, all.length]) });
  nodes[2].kids[0].kids[0].attrs.onclick();
  assert.deepEqual(seen, [['Two', 2]], 'tapping one knows the others, for next and back');
});

test('checklists: ticking one changes only its line', () => {
  const text = 'Steps\n\n- [ ] Film the walk\n  - [x] Book Sam\n- [ ] Edit';
  const ticks = [];
  const nodes = render(h, parse(text), { onCheck: (line, on) => ticks.push([line, on]) });
  const list = nodes[1];
  list.kids[1].kids[0].kids[0].attrs.onchange({ target: { checked: true } });
  assert.deepEqual(ticks, [[4, true]]);
  assert.equal(setCheck(text, 4, true), 'Steps\n\n- [ ] Film the walk\n  - [x] Book Sam\n- [x] Edit');
  assert.equal(setCheck(text, 3, false), 'Steps\n\n- [ ] Film the walk\n  - [ ] Book Sam\n- [ ] Edit');
  assert.equal(setCheck(text, 0, true), text);
});

test('the toolbar: bold and lists go on and off, and Enter carries a list on', () => {
  const apply = (t, a, b, k) => { const r = edit(t, a, b, k); return t.slice(0, r.from) + r.put + t.slice(r.to); };
  assert.equal(apply('make it loud', 8, 12, 'bold'), 'make it **loud**');
  assert.equal(apply('make it **loud**', 10, 14, 'bold'), 'make it loud');
  assert.equal(apply('one\ntwo', 0, 7, 'bullets'), '- one\n- two');
  assert.equal(apply('- one\n- two', 0, 11, 'bullets'), 'one\ntwo');
  assert.equal(apply('- one\n- two', 0, 11, 'numbers'), '1. one\n2. two');
  assert.equal(apply('- one', 2, 2, 'checks'), '- [ ] one');
  assert.equal(apply('Plan', 0, 0, 'heading'), '## Plan');
  assert.equal(apply('see it', 0, 6, 'link'), '[see it](https://)');
  const enter = (t) => { const r = nextLine(t, t.length); return r ? t.slice(0, r.from) + r.put + t.slice(r.to) : null; };
  assert.equal(enter('- one'), '- one\n- ');
  assert.equal(enter('9. nine'), '9. nine\n10. ');
  assert.equal(enter('- [x] done'), '- [x] done\n- [ ] ');
  assert.equal(enter('- one\n- '), '- one\n', 'Enter on an empty bullet ends the list');
  assert.equal(enter('plain'), null);
  assert.equal(plainText(`## Plan\n\n- **Film** it\n![x](file:${FID})\n[Brief](https://example.com)`), 'Plan Film it Brief');
});

test('long or hostile text is still read quickly', () => {
  for (const s of ['*'.repeat(20000), '**a '.repeat(5000), '['.repeat(20000), `# ${' '.repeat(19990)}x`, '`a'.repeat(10000), '> '.repeat(10000), `|${'-|'.repeat(9000)}`, '- - - x'.repeat(2500), '![a](b'.repeat(3000), 'https://a.b/)'.repeat(1500), `${'  '.repeat(30)}- x\n`.repeat(300)]) {
    const t0 = Date.now();
    parse(s); inline(s);
    assert.ok(Date.now() - t0 < 1500, `${s.slice(0, 8)}… took ${Date.now() - t0} ms`);
  }
});

/* ---------- the files ---------- */

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const id = (n, k) => `${k}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const SP = { open: id(1, 'a'), locked: id(2, 'a') };
const IT = { open: id(1, 'c'), locked: id(2, 'c'), copy: id(3, 'c') };
const ann = { personId: id(1, 'd'), email: 'ann@mkc.test', role: 'manager', fullName: 'Ann' };
const CODE = 'ab'.repeat(32);

async function setup() {
  const project = (n, space) => ({ id: id(n, 'b'), space_id: space, name: 'List', kind: 'tasks', statuses: [], fields: [], archived: false, sort: 0 });
  const item = (iid, n, body = '') => ({ id: iid, project_id: id(n, 'b'), title: 'Poster', body, archived: false, closed: false, status: 'to do', status_type: 'open', sort: 0 });
  const file = (fid, item_id, extra = {}) => ({ id: fid, item_id, name: 'Front', type: 'image/png', size_bytes: 12, path: `items/${item_id}/${fid}-front.png`, uploaded_at: '2026-12-22T00:00:00Z', created_at: '2026-12-22T00:00:00Z', code_hash: null, code_expires: null, ...extra });
  const backend = fakeBackend({
    sqlPath: new URL('../sql/001_frontrow_foundation.sql', import.meta.url).pathname,
    seed: {
      'core.work_spaces': [{ id: SP.open, slug: 'jtg', name: 'JTG', private: false, members_only: false, archived: false }, { id: SP.locked, slug: 'locked', name: 'Locked', private: true, members_only: true, archived: false }],
      'core.work_projects': [project(1, SP.open), project(2, SP.locked)],
      'core.work_items': [item(IT.open, 1), item(IT.locked, 2), item(IT.copy, 1)],
      'core.work_files': [
        file(id(1, 'e'), IT.open), file(id(2, 'e'), IT.locked), file(id(3, 'e'), IT.open, { uploaded_at: null }),
        file(id(4, 'e'), IT.open, { type: null, path: null, uploaded_at: null, size_bytes: null, recorded_by: 'creative', code_hash: createHash('sha256').update(CODE).digest('hex'), code_expires: '2026-12-22T12:30:00Z' })
      ]
    }
  });
  install(backend);
  const stored = new Map();
  const storage = async (path, init = {}) => {
    const p = decodeURIComponent(path);
    if (p === '/object/sign/work-files') return Response.json(JSON.parse(init.body).paths.map((x) => ({ path: x, signedURL: `/object/sign/work-files/${x}?token=t` })));
    if (p.startsWith('/object/upload/sign/work-files/')) return Response.json({ url: `${p}?token=u` });
    if (p === '/object/list/work-files') { const b = JSON.parse(init.body); return Response.json([...stored].filter(([k]) => k === `${b.prefix}/${b.search}`).map(([k, f]) => ({ name: k.split('/').pop(), metadata: { size: f.size, mimetype: f.type } }))); }
    if (p === '/object/work-files' && init.method === 'DELETE') { for (const k of JSON.parse(init.body).prefixes) stored.delete(k); return Response.json([]); }
    if (p.startsWith('/object/work-files/') && init.method === 'POST') { stored.set(p.slice('/object/work-files/'.length), { size: init.body.length, type: init.headers['Content-Type'] }); return Response.json({ Key: p }); }
    return new Response('{}', { status: 404 });
  };
  const lib = await import('../lib/work-files.js');
  return { backend, storage, stored, lib, deps: { storage } };
}
const says = async (p, status, re) => { const e = await p.then(() => null, (x) => x); assert.ok(e instanceof Response, 'it was refused'); assert.equal(e.status, status); assert.match((await e.json()).error, re); };

test('files: only the ones the person may see get a link, also in a copied description', async () => {
  const { lib, deps } = await setup();
  const text = [1, 2, 3].map((n) => `![x](file:${id(n, 'e')})`).join('\n');
  const out = await lib.filesFor(ann, { id: IT.copy }, [text, null], deps);
  assert.deepEqual(Object.keys(out), [id(1, 'e')], 'not the locked space’s, not one that never arrived');
  assert.match(out[id(1, 'e')].url, /^https:\/\/fake\.supabase\.test\/storage\/v1\/object\/sign\/work-files\/items\//);
  assert.deepEqual(await lib.filesFor(ann, { id: IT.open }, ['no pictures here'], deps), {});
});

test('files: the team’s upload is checked before and after', async () => {
  const { lib, deps, stored, backend } = await setup();
  const s = await lib.startFile(ann, { id: IT.open, name: 'Front Page (1).PNG', type: 'image/png', size: 100 }, deps);
  const row = backend.db['core.work_files'].find((f) => f.id === s.file);
  assert.equal(row.path, `items/${IT.open}/${s.file}-front-page-1.png`);
  await says(lib.finishFile(ann, { id: IT.open, file: s.file }, deps), 400, /didn’t arrive/);
  stored.set(row.path, { size: 100, type: 'image/png' });
  const done = await lib.finishFile(ann, { id: IT.open, file: s.file }, deps);
  assert.equal(done.file.id, s.file);
  assert.ok(row.uploaded_at);
  await says(lib.startFile(ann, { id: IT.open, name: 'a.svg', type: 'image/svg+xml', size: 5 }, deps), 400, /picture/);
  await says(lib.startFile(ann, { id: IT.open, name: 'a.png', type: 'image/png', size: 26 * 1024 * 1024 }, deps), 400, /25 MB/);
  await says(lib.startFile(ann, { id: IT.locked, name: 'a.png', type: 'image/png', size: 5 }, deps), 404, /not found/i);
  // Said to be a picture, stored as something else.
  const t = await lib.startFile(ann, { id: IT.open, name: 'b.png', type: 'image/png', size: 5 }, deps);
  const p = backend.db['core.work_files'].find((f) => f.id === t.file).path;
  stored.set(p, { size: 5, type: 'text/html' });
  await says(lib.finishFile(ann, { id: IT.open, file: t.file }, deps), 400, /isn’t the type/);
  assert.ok(!stored.has(p) && !backend.db['core.work_files'].some((f) => f.id === t.file));
});

test('files: an assistant’s code works once, in time, for a real picture', async () => {
  const { lib, deps, stored, backend } = await setup();
  const at = (t) => ({ ...deps, now: () => new Date(t) });
  await says(lib.receive('nope', PNG, at('2026-12-22T12:00:00Z')), 401, /one-time code/);
  await says(lib.receive('cd'.repeat(32), PNG, at('2026-12-22T12:00:00Z')), 401, /used already or has run out/);
  await says(lib.receive(CODE, PNG, at('2026-12-22T12:31:00Z')), 401, /run out/);
  await says(lib.receive(CODE, Buffer.from('<svg onload=alert(1)>'), at('2026-12-22T12:00:00Z')), 415, /PNG/);
  await says(lib.receive(CODE, Buffer.concat([PNG, Buffer.alloc(lib.ATTACH_BYTES)]), at('2026-12-22T12:00:00Z')), 413, /4 MB/);
  const out = await lib.receive(CODE, PNG, at('2026-12-22T12:00:00Z'));
  assert.equal(out.markdown, `![Front](file:${id(4, 'e')})`);
  const row = backend.db['core.work_files'].find((f) => f.id === id(4, 'e'));
  assert.equal(row.type, 'image/png');
  assert.equal(row.code_hash, null);
  assert.ok(row.uploaded_at && stored.has(row.path));
  await says(lib.receive(CODE, PNG, at('2026-12-22T12:00:00Z')), 401, /used already/);
});

test('files: a failed store gives the code back', async () => {
  const { lib, storage, backend } = await setup();
  const down = async (p, i) => (p.startsWith('/object/work-files/') ? new Response('{}', { status: 500 }) : storage(p, i));
  const now = () => new Date('2026-12-22T12:00:00Z');
  await says(lib.receive(CODE, PNG, { storage: down, now }), 502, /Send it again/);
  assert.ok(backend.db['core.work_files'].find((f) => f.id === id(4, 'e')).code_hash);
  assert.ok((await lib.receive(CODE, PNG, { storage, now })).done);
});

test('POST /api/attach answers without a sign-in, and only to a code', async () => {
  await setup();
  const { default: api } = await import('../api/attach.js');
  const r = await api.fetch(new Request('https://core.test/api/attach', { method: 'POST', body: PNG }));
  assert.equal(r.status, 401);
  assert.equal((await api.fetch(new Request('https://core.test/api/attach'))).status, 405);
});
