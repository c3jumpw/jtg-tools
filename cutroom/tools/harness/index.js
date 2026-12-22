// Shared set-up for CutRoom's browser tests and tour pictures: serves the app
// from this folder's parent over a local web server (ES modules and video need
// http, not file://) and starts Chrome. Sample media is invented (fixtures/).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
export const APP_DIR = path.resolve(here, '..', '..');
export const FIXTURES = path.resolve(here, '..', 'fixtures');
export const fixture = name => path.join(FIXTURES, name);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm',
};

/** Serves cutroom/ at http://127.0.0.1:<port>/ (with byte ranges, for video). */
export function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) { res.writeHead(404); res.end(); return; }
    let file = path.join(APP_DIR, decodeURIComponent(url.pathname));
    if (!file.startsWith(APP_DIR)) { res.writeHead(403); res.end(); return; }
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.writeHead(404); res.end('not found'); return; }
    const size = fs.statSync(file).size;
    const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (range) {
      const start = range[1] ? Number(range[1]) : size - Number(range[2]);
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
      fs.createReadStream(file, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    resolve({ url: `http://127.0.0.1:${port}/`, close: () => new Promise(r => server.close(r)) });
  }));
}

/**
 * Starts Chrome. Google Chrome (not Playwright's own Chromium) is needed to play
 * H.264 video. Set CHROME_PATH to use a particular one; on GitHub the workflow
 * installs it with `npx playwright install chrome`.
 */
export function launch() {
  const args = ['--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--font-render-hinting=none'];
  if (process.env.CHROME_PATH) return chromium.launch({ executablePath: process.env.CHROME_PATH, args });
  return chromium.launch({ channel: 'chrome', args }).catch(() => chromium.launch({ args }));
}

/** A fresh browser tab (own storage) with page errors collected in `errors`. */
export async function newPage(browser, { width = 1280, height = 800, scale = 1 } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|favicon/.test(m.text())) errors.push(m.text()); });
  return { ctx, page, errors };
}

/** The files that make up the app; their hash tells when tour pictures are out of date. */
export function appFiles() {
  const out = [];
  const walk = dir => {
    for (const name of fs.readdirSync(dir)) {
      const p = path.join(dir, name);
      const rel = path.relative(APP_DIR, p).split(path.sep).join('/');
      if (fs.statSync(p).isDirectory()) { if (['js', 'css'].includes(rel) || rel.startsWith('js/') || rel.startsWith('css/')) walk(p); }
      else if (/\.(js|css)$/.test(name)) out.push(rel);
    }
  };
  walk(APP_DIR);
  return ['index.html', ...out.sort()];
}
export function appHash() {
  const h = crypto.createHash('sha256');
  for (const rel of appFiles()) { h.update(rel); h.update(fs.readFileSync(path.join(APP_DIR, rel))); }
  return h.digest('hex');
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export function assert(cond, msg) { if (!cond) throw new Error(msg); }
