// The CRM backend map (mkc-crm/system-map.js) stays in step with the code:
// every Vercel function in api/ and every outside address the page and the
// functions call must be on it. Also checks the map draws cleanly.
// Usage: node test/system-map.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const { MAP, UPDATE_PROMPT, renderMapPage, route } = require(path.join(ROOT, 'mkc-crm', 'system-map.js'));
const node = (id) => MAP.nodes.find((n) => n.id === id);

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)).map((f) => path.join(e.name, f)) : [e.name]);
}

test('every Vercel function in api/ is on the map', () => {
  const fns = walk(path.join(ROOT, 'api')).filter((f) => f.endsWith('.ts') && !f.split(path.sep).some((p) => p.startsWith('_')))
    .map((f) => f.replace(/\.ts$/, '').split(path.sep).join('/')).sort();
  assert.deepEqual([...node('vercel').routes].sort(), fns, 'update the vercel node’s routes in mkc-crm/system-map.js');
});

test('every outside address the CRM calls is on the map', () => {
  const files = [path.join(ROOT, 'mkc-crm', 'index.html'), ...walk(path.join(ROOT, 'api')).filter((f) => f.endsWith('.ts')).map((f) => path.join(ROOT, 'api', f))];
  const hosts = new Set();
  for (const f of files) for (const m of fs.readFileSync(f, 'utf8').matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)) hosts.add(m[1]);
  const mapped = new Set(MAP.nodes.flatMap((n) => n.hosts || []));
  const missing = [...hosts].filter((h) => !mapped.has(h) && !/(^|\.)example\.(com|org|net)$/.test(h) && h !== 'www.w3.org');
  assert.deepEqual(missing, [], 'add these to a node’s hosts in mkc-crm/system-map.js');
});

test('the map draws: arrows join real boxes, boxes don’t overlap, no secrets or scripts', () => {
  for (const l of MAP.links) route(MAP, l);
  for (const a of MAP.nodes) for (const b of MAP.nodes) {
    if (a === b) continue;
    assert.ok(!(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h), `${a.id} overlaps ${b.id}`);
  }
  const html = renderMapPage();
  assert.match(html, /^<!doctype html>/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html + UPDATE_PROMPT, /\b(pk_[A-Za-z0-9]{10,}|re_[A-Za-z0-9]{10,}|AIza[0-9A-Za-z_-]{20,}|sk_[A-Za-z0-9]{10,})/, 'no key-shaped strings');
  assert.match(UPDATE_PROMPT, /mkc-crm\/system-map\.js/);
});
