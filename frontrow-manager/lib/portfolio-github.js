import { select, insert, patch, json, clean } from './core.js';
import { selectAll } from './paging.js';
import { BUCKET, STORAGE, nyDay } from './portfolio-view.js';
import { visualOf, finishVisualTask } from './portfolio-visual.js';

/* Frontrow Manager — portfolio pieces from GitHub, and each account's own repository.
 *
 * A GitHub folder (frontrow.portfolio_sources) brings its new files in as
 * drafts, each once (lib/portfolio.js shows and publishes them):
 *   - a picture, PDF, video or email (HTML) is a piece;
 *   - the pictures an email shows go inside it (by link or relative path);
 *     a flyer or video it links to stays a piece, with the email's preview
 *     picture as its cover;
 *   - a folder inside a month folder (2027/01/spring-menu/) is one project,
 *     its pictures inside it;
 *   - "intro.mp4" with "intro-poster.jpg": the poster is the video's cover;
 *   - the same bytes in two places are one piece;
 *   - a picture named "…-visual-<8 characters of a piece's id>" is the visual
 *     that piece asked for (lib/portfolio-visual.js): it goes onto the piece.
 * Public repositories are linked through jsDelivr. Private ones are copied
 * into the private bucket "portfolio", a few at a time, and shown through
 * signed links.
 *
 * MK, Dec 22, 2026: every account gets a private repository in c3jumpw for
 * its work and media (storage, filing, backups, the team's visuals), set up
 * for current and new accounts, even one that also brings a repository of its
 * own (AmChar's mkamchar/amchar-media). With GITHUB_REPOS_TOKEN set, the daily
 * job creates one for each active account without one, and managers can
 * create one from the account's Portfolio tab. Core only ever writes to a repository
 * it has just created (its README); everything else is read.
 */

const DB = { select, insert, patch };
const bad = (msg, status = 400) => json(status, { error: msg });
const GH = 'https://api.github.com';
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'application/pdf': 'pdf', 'video/mp4': 'mp4', 'text/html': 'html' };
export const MEDIA = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', pdf: 'application/pdf', mp4: 'video/mp4', html: 'text/html', htm: 'text/html' };
const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
const cdn = (repo, sha, path) => `https://cdn.jsdelivr.net/gh/${repo}@${sha}/${encodePath(path)}`;
const extOf = (path) => (String(path).split('.').pop() || '').toLowerCase();
const nameOf = (path) => String(path).split('/').pop();
const typeOf = (path) => MEDIA[extOf(path)];
const isPicture = (path) => IMAGE_TYPES.includes(typeOf(path));

/** The token for GitHub: the one that can create repositories, else the read-only one. */
export const githubToken = (env = process.env) => String(env.GITHUB_REPOS_TOKEN || env.GITHUB_TOKEN || '').trim() || null;
export const canCreateRepos = (env = process.env) => Boolean(String(env.GITHUB_REPOS_TOKEN || '').trim());
const headers = (token, accept = 'application/vnd.github+json') => ({ Accept: accept, 'User-Agent': 'mkc-core-portfolio', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) });

/* ---------- guessing what a piece is ---------- */

/** A kind from a title (and the list it came from): what reads as a deliverable, else a task done. */
export function guessKind(text, { fallback = 'duty', ext = '' } = {}) {
  const t = ` ${String(text || '').toLowerCase().replace(/[-_]+/g, ' ')} `;
  if (ext === 'html' || ext === 'htm') return 'email';
  if (ext === 'mp4' || ext === 'mov') return 'video';
  const has = (re) => re.test(t);
  if (has(/\b(strategy|strategies|positioning|go to market|gtm)\b/)) return 'strategy';
  if (has(/\b(plan|roadmap|calendar|playbook|blueprint|proposal)\b/)) return 'plan';
  if (has(/\b(research|audit|analysis|competitor|survey|benchmark)\b/)) return 'research';
  if (has(/\b(email|newsletter|e ?blast)\b/)) return 'email';
  if (has(/\b(post|story|social|instagram|facebook|tiktok|linkedin|caption)\b/)) return 'social';
  if (has(/\b(campaign|launch|promo|promotion|specials?|deals?)\b/) && !ext) return 'campaign';
  if (has(/\b(copy|copywriting|blog|article|script|press release)\b/)) return 'copy';
  if (has(/\b(flyer|card|hanger|poster|brochure|banner|signage|menu|print)\b/)) return 'print';
  if (has(/\b(website|site|landing|web ?page|homepage)\b/)) return 'web';
  if (has(/\b(video|reel|animation|intro)\b/)) return 'video';
  if (has(/\b(setup|set up|automation|automate|integration|integrate|crm|workflow|configure|onboarding flow|zap)\b/)) return 'setup';
  if (has(/\b(training|train|walkthrough|tutorial|sop)\b/)) return 'training';
  if (has(/\b(report|recap|results|metrics)\b/)) return 'report';
  if (has(/\b(meeting|call|workshop|session|consult)\b/)) return 'meeting';
  if (has(/\b(design|logo|brand|mockup|graphic|ad|creative)\b/) || ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) return 'design';
  if (ext === 'pdf') return 'document';
  return fallback;
}

/** "airpark-flyer-commercial-front.jpg" → "Airpark flyer commercial front"; names with capitals keep them. */
export function titleFromFile(path) {
  const name = nameOf(String(path || '').replace(/\/+$/, '')).replace(/\.[a-z0-9]{2,5}$/i, '');
  // A name with spaces already reads as words ("In-Store Specials"): only underscores go.
  let t = (/\s/.test(name) ? name.replace(/_+/g, ' ') : name.replace(/[-_]+/g, ' ')).replace(/\s+/g, ' ').trim();
  if (t && t === t.toLowerCase()) t = t[0].toUpperCase() + t.slice(1);
  return clean(t, 160) || 'Untitled';
}

/** The day a file found today counts for: its folder's month (…/2026/12/…) if that month is over, else today.
 *  Never a day still to come: next month's campaign, made this month, is this month's work. */
export function dayForPath(path, today) {
  const m = /(?:^|\/)(20\d\d)\/(0[1-9]|1[0-2])(?:\/|$)/.exec(String(path || ''));
  if (!m) return today;
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).toISOString().slice(0, 10);
  return today > last ? last : today;
}

/* ---------- reading a repository ---------- */

/** The repository's newest commit and its files: from GitHub (with the token, if set), or jsDelivr when GitHub is busy
 *  (public repositories only). private: whether GitHub says the repository is private. */
export async function githubFiles(repo, branch, { env = process.env, fetchImpl = fetch } = {}) {
  const token = githubToken(env);
  const h = headers(token);
  const info = await fetchImpl(`${GH}/repos/${repo}`, { headers: h });
  if (info.status === 404) throw new Error(token ? 'GitHub can’t find that repository, or the token can’t read it.' : 'GitHub can’t find that repository. It must be public, or add GITHUB_REPOS_TOKEN.');
  const isPrivate = info.ok ? Boolean((await info.json()).private) : false;
  const c = info.ok ? await fetchImpl(`${GH}/repos/${repo}/commits/${encodeURIComponent(branch)}`, { headers: h }) : info;
  if (c.ok) {
    const sha = String((await c.json()).sha || '');
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('GitHub gave no commit.');
    const t = await fetchImpl(`${GH}/repos/${repo}/git/trees/${sha}?recursive=1`, { headers: h });
    if (!t.ok) throw new Error(`GitHub ${t.status} listing the folder.`);
    const tree = await t.json();
    return { sha, private: isPrivate, files: (tree.tree || []).filter((x) => x.type === 'blob').map((x) => ({ path: x.path, size: Number(x.size) || 0, hash: x.sha || null })) };
  }
  if (c.status === 404 || c.status === 409) throw new Error(c.status === 409 ? 'The repository is empty so far.' : 'GitHub can’t find that branch.');
  if (isPrivate) throw new Error(`GitHub ${c.status}: try again later.`);
  // Rate limited (GitHub allows 60 calls an hour without a key): ask jsDelivr, which mirrors public repositories.
  const r = await fetchImpl(`https://data.jsdelivr.com/v1/packages/gh/${repo}@${encodeURIComponent(branch)}?structure=flat`);
  if (!r.ok) throw new Error(`GitHub ${c.status} and jsDelivr ${r.status}: try again later.`);
  const d = await r.json();
  return { sha: branch, private: false, files: (d.files || []).map((f) => ({ path: String(f.name || '').replace(/^\//, ''), size: Number(f.size) || 0, hash: f.hash || null })) };
}

/** One file's bytes from GitHub (private repositories). */
async function githubRaw(repo, sha, path, { env, fetchImpl }) {
  const res = await fetchImpl(`${GH}/repos/${repo}/contents/${encodePath(path)}?ref=${sha}`, { headers: headers(githubToken(env), 'application/vnd.github.raw') });
  if (!res.ok) throw new Error(`GitHub ${res.status} reading ${path}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** The repository's files an email uses, by path: links into the repository and paths relative to the email. */
export function pathsInEmail(html, repo, emailPath = '') {
  const [owner, name] = repo.split('/');
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?:cdn\\.jsdelivr\\.net/gh/${esc(owner)}/${esc(name)}@[^/"'\\s]+/|raw\\.githubusercontent\\.com/${esc(owner)}/${esc(name)}/[^/"'\\s]+/|github\\.com/${esc(owner)}/${esc(name)}/(?:raw|blob)/[^/"'\\s]+/|${esc(owner)}\\.github\\.io/${esc(name)}/)([^"'\\s)?#]+)`, 'gi');
  const out = [];
  for (const m of String(html).matchAll(re)) { try { out.push(decodeURIComponent(m[1])); } catch { out.push(m[1]); } }
  const dir = emailPath.includes('/') ? emailPath.slice(0, emailPath.lastIndexOf('/') + 1) : '';
  for (const m of String(html).matchAll(/\b(?:src|href|background|poster)\s*=\s*["']([^"'#?]+)/gi)) {
    const v = m[1].trim();
    if (!v || /^[a-z][a-z0-9+.-]*:/i.test(v) || v.startsWith('/')) continue;
    try { out.push(decodeURIComponent(new URL(v, `https://repo/${encodePath(dir)}`).pathname.slice(1))); } catch { /* not a path */ }
  }
  return [...new Set(out)];
}

/* ---------- choosing ---------- */

/** A month folder's key (2027/01 → "2027-01"), for choosing between copies. */
const monthKey = (path) => { const m = /(?:^|\/)(20\d\d)\/(0[1-9]|1[0-2])(?:\/|$)/.exec(path); return m ? `${m[1]}-${m[2]}` : ''; };
/** Of several copies of one file, the one to keep: the newest month folder, then the shortest path. */
const keeperOf = (copies) => [...copies].sort((a, b) => monthKey(b.path).localeCompare(monthKey(a.path)) || a.path.length - b.path.length || a.path.localeCompare(b.path))[0];
const COVER_WORDS = /hero|banner|header|preview|cover|feature/i;
/** A project's folder: the first folder inside a month folder (2027/01/spring-menu), for a file below it. */
const projectOf = (path) => { const m = /^(.*?(?:^|\/)20\d\d\/(?:0[1-9]|1[0-2]))\/([^/]+)\/.+$/.exec(path); return m ? `${m[1]}/${m[2]}` : null; };
/** The best cover among pictures: a hero or preview, a mockup, else the biggest that isn't a logo. */
function bestCover(paths, size) {
  return paths.find((p) => COVER_WORDS.test(nameOf(p))) || paths.find((p) => /mockup/i.test(nameOf(p)))
    || [...paths].filter((p) => !/logo|icon/i.test(nameOf(p))).sort((a, b) => (size.get(b) || 0) - (size.get(a) || 0))[0] || paths[0] || null;
}

/** Capitals from the folder's own names ("AmChar GA …") for titles made from lower-case file names ("amchar-ga-…"). */
function casingFrom(paths) {
  const known = new Map();
  const joined = new Map(); // "in store" → "In-Store"
  for (const p of paths) {
    const name = nameOf(p).replace(/\.[a-z0-9]{2,5}$/i, '');
    if (!/[A-Z]/.test(name)) continue;
    for (const w of name.split(/[^A-Za-z0-9-]+/)) {
      if (/^[A-Za-z0-9]+(-[A-Za-z0-9]+)+$/.test(w) && /[A-Z]/.test(w)) joined.set(w.toLowerCase().replace(/-/g, ' '), w);
      for (const part of w.split('-')) if (/[A-Z]/.test(part) && /[a-z]/i.test(part) && !known.has(part.toLowerCase())) known.set(part.toLowerCase(), part);
    }
  }
  return (title, path) => {
    const name = nameOf(String(path).replace(/\/+$/, '')).replace(/\.[a-z0-9]{2,5}$/i, '');
    if (/[A-Z\s]/.test(name)) return title; // the file was named with care: leave it
    let t = ` ${title} `;
    for (const [words, as] of joined) t = t.replace(new RegExp(` ${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} `, 'gi'), ` ${as} `);
    t = t.trim().split(' ').map((w) => (w.includes('-') ? w : known.get(w.toLowerCase()) || w)).join(' ');
    return t[0].toUpperCase() + t.slice(1);
  };
}

/* ---------- bringing a folder in ---------- */

/** Brings new files of a GitHub folder in as drafts. Files seen before are left alone, whatever was done with them.
 *  A private repository's files are copied into Storage, `budget` files and bytes a run; the rest come next run. */
export async function runGithubSource(source, { db = DB, env = process.env, fetchImpl = fetch, storage = STORAGE, now = Date.now(), max = 300, budget = { files: 60, bytes: 150 * 1024 * 1024 } } = {}) {
  const counts = { files: 0, added: 0, parts: 0, copies: 0 };
  try {
    const { sha, files, private: isPrivate } = await githubFiles(source.repo, source.branch, { env, fetchImpl });
    const priv = isPrivate || Boolean(source.private);
    if (priv && !githubToken(env)) throw new Error('This repository is private: add GITHUB_REPOS_TOKEN in Vercel so MKC Core can read it.');
    if (isPrivate && !source.private) await db.patch('frontrow', 'portfolio_sources', `id=eq.${source.id}`, { private: true });
    const prefix = source.path ? `${source.path}/` : '';
    const skip = (source.skip || []).map((s) => `${s.replace(/\/+$/, '')}/`);
    const media = files.filter((f) => {
      const ext = extOf(f.path);
      return MEDIA[ext] && (!prefix || f.path.startsWith(prefix)) && !skip.some((s) => f.path.startsWith(s) || f.path === s.slice(0, -1))
        && nameOf(f.path).toLowerCase() !== 'index.html' && !(ext !== 'mp4' && f.size > 25 * 1024 * 1024) && !(ext === 'mp4' && f.size > 20 * 1024 * 1024);
    });
    counts.files = media.length;
    const ref = (path) => `${source.repo}:${path}`;
    const have = new Map((await selectAll(db, 'frontrow', 'portfolio_items', `select=id,source_ref,status,image_path&company_id=eq.${source.company_id}&source=eq.github&order=id.asc`, { max: 50000 })).map((r) => [r.source_ref, r]));
    // Visuals already put on their pieces.
    const seen = new Set((await selectAll(db, 'frontrow', 'portfolio_items', `select=id,visual_ref&company_id=eq.${source.company_id}&visual_ref=not.is.null&order=id.asc`, { max: 50000 })).map((r) => r.visual_ref));
    const size = new Map(media.map((f) => [f.path, f.size]));
    // Copies: one piece per file's bytes. A copy already brought in settles the rest.
    const byBytes = new Map();
    for (const f of media) { const k = f.hash ? `hash|${f.hash}` : `path|${f.path}`; if (!byBytes.has(k)) byBytes.set(k, []); byBytes.get(k).push(f); }
    let fresh = [...byBytes.values()].filter((g) => !g.some((f) => have.has(ref(f.path)) || seen.has(ref(f.path))));
    const today = nyDay(now);
    const read = async (path) => {
      if (priv) return githubRaw(source.repo, sha, path, { env, fetchImpl });
      const res = await fetchImpl(cdn(source.repo, sha, path));
      if (!res.ok) throw new Error(`jsDelivr ${res.status} reading ${path}`);
      return new Uint8Array(await res.arrayBuffer());
    };

    // Visuals someone asked for: onto their pieces, the ask answered and its task done. One picture per ask.
    if (fresh.some((g) => g.some((f) => isPicture(f.path) && visualOf(f.path)))) {
      const asked = new Map((await db.select('frontrow', 'portfolio_items', `select=id,visual_item_id&company_id=eq.${source.company_id}&needs_visual=eq.true&limit=500`) || []).map((w) => [String(w.id).slice(0, 8).toLowerCase(), w]));
      const rest = [];
      for (const g of fresh) {
        const f = g.find((x) => isPicture(x.path) && asked.has(visualOf(x.path)));
        if (!f) { rest.push(g); continue; }
        const piece = asked.get(visualOf(f.path));
        asked.delete(visualOf(f.path));
        try {
          const pic = priv ? { image_path: await copyIn(source.company_id, f.path, await read(f.path), storage), image_url: null } : { image_url: cdn(source.repo, sha, f.path), image_path: null };
          await db.patch('frontrow', 'portfolio_items', `id=eq.${piece.id}`, { ...pic, needs_visual: false, visual_ref: ref(f.path) });
          if (piece.visual_item_id) await finishVisualTask(piece.visual_item_id, db);
          counts.visuals = (counts.visuals || 0) + 1;
        } catch (err) { console.error('portfolio visual failed', f.path, err && err.message); } // tried again next run
      }
      fresh = rest;
    }

    // Emails first: the pictures they show go inside them.
    const emails = fresh.filter((g) => typeOf(g[0].path) === 'text/html').slice(0, max).map((g) => { counts.copies += g.length - 1; return keeperOf(g); });
    const shows = new Map(); // email path → repository paths it uses
    const bytes = new Map(); // what was read already
    for (const e of emails.slice(0, 40)) {
      try {
        const b = await read(e.path);
        bytes.set(e.path, b);
        shows.set(e.path, pathsInEmail(new TextDecoder().decode(b.slice(0, 2_000_000)), source.repo, e.path).filter((p) => size.has(p)));
      } catch (err) { console.error('portfolio email read failed', e.path, err && err.message); }
    }
    const pictures = (emailPath) => (shows.get(emailPath) || []).filter(isPicture);

    // Every other fresh file once, as the copy an email shows if one does.
    const left = new Map(); // path → file
    for (const g of fresh.filter((x) => typeOf(x[0].path) !== 'text/html')) {
      const shown = g.find((f) => emails.some((e) => pictures(e.path).includes(f.path)));
      counts.copies += g.length - 1;
      const keep = shown || keeperOf(g);
      left.set(keep.path, keep);
    }
    const take = (path) => { const f = left.get(path); left.delete(path); return f; };

    // Units: a head (a new piece, or one already in) and the parts that go inside it. Units are brought in whole.
    const units = [];
    const linkedCover = new Map(); // a flyer or video an email links to → the email's preview picture
    for (const e of emails) {
      const parts = pictures(e.path).filter((p) => left.has(p)).map(take);
      units.push({ head: { path: e.path, cover: bestCover(pictures(e.path), size) }, parts });
      const preview = pictures(e.path).find((x) => /preview|cover|thumb/i.test(nameOf(x))) || bestCover(pictures(e.path), size);
      for (const p of shows.get(e.path) || []) if (!isPicture(p) && preview && !linkedCover.has(p)) linkedCover.set(p, preview);
    }
    // A video and its poster.
    for (const f of [...left.values()].filter((x) => typeOf(x.path) === 'video/mp4')) {
      const base = f.path.replace(/\.mp4$/i, '');
      const poster = [...left.keys()].find((p) => isPicture(p) && p.replace(/\.[a-z0-9]+$/i, '').toLowerCase() === `${base}-poster`.toLowerCase());
      take(f.path);
      units.push({ head: { path: f.path, cover: poster || linkedCover.get(f.path) || null }, parts: poster ? [take(poster)] : [] });
    }
    // Projects: a folder inside a month folder, its pictures inside it.
    const folders = new Map();
    for (const p of [...left.keys()].filter(isPicture)) { const dir = projectOf(p); if (dir) { if (!folders.has(dir)) folders.set(dir, []); folders.get(dir).push(p); } }
    for (const [dir, pics] of [...folders].sort(([a], [b]) => a.localeCompare(b))) {
      const existing = have.get(ref(`${dir}/`));
      if (pics.length < 2 && !existing) continue;
      units.push({ head: existing ? { existing } : { project: dir, cover: bestCover(pics.sort(), size) }, parts: pics.map(take) });
    }
    // The rest, one piece each.
    for (const f of [...left.values()].sort((a, b) => a.path.localeCompare(b.path))) units.push({ head: { path: f.path, cover: linkedCover.get(f.path) || null }, parts: [] });

    // How much this run brings in: at most `max` pieces; for a private repository, the copying budget.
    const chosen = [];
    let n = 0; let nFiles = 0; let nBytes = 0;
    for (const u of units) {
      const paths = [u.head.path, ...u.parts.map((f) => f.path)].filter(Boolean);
      const b = paths.reduce((s, p) => s + (size.get(p) || 0), 0);
      if (chosen.length && (n + 1 + u.parts.length > max || (priv && (nFiles + paths.length > budget.files || nBytes + b > budget.bytes)))) break;
      chosen.push(u); n += 1 + u.parts.length; nFiles += paths.length; nBytes += b;
    }
    counts.later = units.length - chosen.length;

    // Private: copy each file into Storage; a unit whose copy fails waits for the next run.
    const stored = new Map();
    const kept = [];
    for (const u of chosen) {
      if (!priv) { kept.push(u); continue; }
      try {
        for (const p of [u.head.path, ...u.parts.map((f) => f.path)].filter(Boolean)) stored.set(p, await copyIn(source.company_id, p, bytes.get(p) || await read(p), storage));
        kept.push(u);
      } catch (err) { console.error('portfolio copy failed', source.repo, err && err.message); counts.failed = (counts.failed || 0) + 1; }
    }

    const titled = casingFrom(media.map((f) => f.path));
    const picOf = (path) => {
      if (!path) return {};
      if (!priv) return { image_url: cdn(source.repo, sha, path) };
      const p = stored.get(path) || (have.get(ref(path)) || {}).image_path;
      return p ? { image_path: p } : {};
    };
    const fileRow = (path, cover) => {
      const type = typeOf(path);
      const pic = IMAGE_TYPES.includes(type);
      return {
        company_id: source.company_id, status: 'draft', source: 'github', source_ref: ref(path),
        kind: guessKind(nameOf(path), { ext: extOf(path), fallback: 'design' }), title: clean(titled(titleFromFile(path), path), 160) || 'Untitled', done_on: dayForPath(path, today),
        image_url: null, image_path: null, file_url: null, file_path: null, file_type: pic ? null : type,
        ...picOf(pic ? path : cover),
        ...(pic ? {} : priv ? { file_path: stored.get(path) } : { file_url: cdn(source.repo, sha, path) })
      };
    };
    const headRow = (h) => h.project
      ? { company_id: source.company_id, status: 'draft', source: 'github', source_ref: ref(`${h.project}/`), kind: guessKind(nameOf(h.project), { fallback: 'design' }),
        title: clean(titled(titleFromFile(h.project), h.project), 160) || 'Project', done_on: dayForPath(`${h.project}/`, today), image_url: null, image_path: null, file_url: null, file_path: null, file_type: null, ...picOf(h.cover) }
      : fileRow(h.path, h.cover);
    const newHeads = kept.filter((u) => !u.head.existing);
    const saved = [];
    for (let i = 0; i < newHeads.length; i += 100) saved.push(...(await db.insert('frontrow', 'portfolio_items', newHeads.slice(i, i + 100).map((u) => headRow(u.head))) || []));
    const idOf = new Map(saved.map((s) => [s.source_ref, s]));
    const parts = [];
    for (const u of kept) {
      const head = u.head.existing || idOf.get(headRow(u.head).source_ref);
      if (!head) continue;
      for (const f of u.parts) parts.push({ ...fileRow(f.path, null), part_of: head.id, status: u.head.existing ? u.head.existing.status : 'draft' });
    }
    for (let i = 0; i < parts.length; i += 100) await db.insert('frontrow', 'portfolio_items', parts.slice(i, i + 100));
    counts.parts = parts.length;
    counts.added = newHeads.length + parts.length;
    if (priv) counts.copied = stored.size;
    await db.patch('frontrow', 'portfolio_sources', `id=eq.${source.id}`, { last_run_at: new Date(now).toISOString(), last_sha: String(sha).slice(0, 100), last_counts: counts, last_error: null });
    return { id: source.id, ...counts };
  } catch (e) {
    const error = clean(String((e && e.message) || e), 300);
    console.error('portfolio github failed', source.repo, error);
    try { await db.patch('frontrow', 'portfolio_sources', `id=eq.${source.id}`, { last_run_at: new Date(now).toISOString(), last_error: error }); } catch { /* the row may be gone */ }
    return { id: source.id, ...counts, error };
  }
}

/** Puts one file of a private repository into the private bucket, under its account. */
async function copyIn(companyId, path, body, storage) {
  const type = typeOf(path);
  const base = nameOf(path).toLowerCase().replace(/\.[a-z0-9]{2,5}$/, '').normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'file';
  const dest = `companies/${companyId}/${crypto.randomUUID()}-${base}.${EXT[type]}`;
  const res = await storage(`/object/${BUCKET}/${encodePath(dest)}`, { method: 'POST', headers: { 'Content-Type': type, 'x-upsert': 'false' }, body });
  if (!res.ok) throw new Error(`Storage ${res.status} saving ${path}`);
  return dest;
}

/* ---------- each account's own repository ---------- */

/** "Chef Rhi's Neighborhood Food Kitchen" → "client-chef-rhis-neighborhood-food-kitchen". */
export function repoNameFor(name) {
  const s = String(name || '').toLowerCase().normalize('NFKD').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
  return `client-${s || 'account'}`;
}

/** The README a new repository starts with: where things go, and what MKC Core does with them. */
export function repoReadme(companyName, today) {
  const [y, m] = String(today).split('-');
  return `# ${companyName}: work and media

Everything made for ${companyName} goes here, so it's filed, backed up and shown on
their Frontrow portfolio. This repository is private.

## Where things go

Put each file in the folder of the month it was made:

    ${y}/${m}/
      spring-menu-flyer.pdf           each file is a piece of work
      spring-menu-flyer-preview.jpg   a picture with "preview" in its name
                                      becomes the cover of the PDF or email
                                      that shows it
      march-email.html                an email: the pictures it shows
                                      (by link, or next to it) go inside it
      brand-refresh/                  a folder: one project, with its
                                      pictures inside
      logo-intro.mp4                  a video
      logo-intro-poster.jpg           …and its cover

## What happens next

- Each morning MKC Core looks for new files and adds them to ${companyName}'s
  Portfolio as drafts. Nothing reaches the client until the account's team
  publishes it.
- It picks up pictures (PNG, JPG, GIF, WebP, up to 25 MB), PDFs, MP4 videos
  (up to 20 MB) and emails (HTML). Anything else (working files, .psd, .docx,
  exports) is kept here but not shown.
- The same file in two places counts once. A file is only brought in once,
  whatever the team does with it afterwards.

Set up by MKC Core on ${today}.
`;
}

/** Creates the account's private repository under the token's owner and connects it. Throws a friendly error. */
export async function createRepo(company, { db = DB, env = process.env, fetchImpl = fetch, now = Date.now(), by = null, owner = null } = {}) {
  const token = String(env.GITHUB_REPOS_TOKEN || '').trim();
  if (!token) throw bad('Add GITHUB_REPOS_TOKEN in Vercel first (Admin Console › Keys & Domains says how).', 409);
  const h = headers(token);
  let login = owner;
  if (!login) {
    const me = await fetchImpl(`${GH}/user`, { headers: h });
    if (!me.ok) throw bad(`GitHub didn’t accept GITHUB_REPOS_TOKEN (${me.status}). Check it hasn’t expired.`, 502);
    login = String((await me.json()).login || '');
  }
  const marker = `frontrow:${company.id}`;
  const base = repoNameFor(company.name);
  let made = null;
  for (let i = 1; i <= 5 && !made; i++) {
    const name = i === 1 ? base : `${base}-${i}`;
    const got = await fetchImpl(`${GH}/repos/${login}/${name}`, { headers: h });
    if (got.ok) {
      const r = await got.json();
      if (String(r.description || '').includes(marker)) made = { full: r.full_name, branch: r.default_branch || 'main', fresh: false };
      continue; // someone else's repository by that name
    }
    if (got.status !== 404) throw bad(`GitHub ${got.status} looking for ${name}. Try again later.`, 502);
    const res = await fetchImpl(`${GH}/user/repos`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({
      name, private: true, auto_init: false, has_issues: false, has_projects: false, has_wiki: false,
      description: `${clean(company.name, 200)}: work and media for the MKC Core portfolio (${marker})`
    }) });
    if (res.status === 422) continue; // taken meanwhile
    if (!res.ok) throw bad(`GitHub didn’t create the repository (${res.status}). The token needs Repository creation and Contents (read and write).`, 502);
    const r = await res.json();
    made = { full: r.full_name, branch: 'main', fresh: true };
  }
  if (!made) throw bad('Every name tried for the repository is taken. Create one by hand and add it as a GitHub folder.', 409);
  if (made.fresh) {
    // Its first commit: the README (this makes the main branch).
    const readme = repoReadme(company.name, nyDay(now));
    const res = await fetchImpl(`${GH}/repos/${made.full}/contents/README.md`, { method: 'PUT', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ message: 'Start the work folder', content: Buffer.from(readme, 'utf8').toString('base64'), branch: 'main' }) });
    if (!res.ok) console.error('portfolio repo readme failed', made.full, res.status);
  }
  let [source] = await db.select('frontrow', 'portfolio_sources', `select=*&company_id=eq.${company.id}&repo=eq.${encodeURIComponent(made.full)}`) || [];
  if (!source) [source] = await db.insert('frontrow', 'portfolio_sources', { company_id: company.id, kind: 'github', repo: made.full, branch: made.branch, path: '', skip: [], private: true, managed: true, created_by: by }) || [];
  return { source, created: made.fresh };
}

/** The daily job: a private repository for each active account (not a demo) without one of ours yet, `max` a run. */
export async function ensureRepos({ db = DB, env = process.env, fetchImpl = fetch, now = Date.now(), max = 20, deadline = Infinity } = {}) {
  if (!canCreateRepos(env)) return { skipped: 'GITHUB_REPOS_TOKEN is not set.' };
  let companies; let sources;
  try {
    companies = await db.select('frontrow', 'companies', 'select=id,name,active,demo&demo=eq.false&active=eq.true&order=name.asc') || [];
    sources = await db.select('frontrow', 'portfolio_sources', 'select=company_id&managed=eq.true&limit=20000') || [];
  } catch { return { skipped: 'sql/031 is not applied.' }; }
  const has = new Set(sources.map((s) => s.company_id));
  const out = { created: 0, connected: 0, errors: 0, waiting: 0 };
  const todo = companies.filter((c) => !has.has(c.id));
  if (!todo.length) return out;
  const me = await fetchImpl(`${GH}/user`, { headers: headers(String(env.GITHUB_REPOS_TOKEN).trim()) });
  if (!me.ok) return { ...out, waiting: todo.length, error: `GitHub didn’t accept GITHUB_REPOS_TOKEN (${me.status}).` };
  const owner = String((await me.json()).login || '');
  let tried = 0;
  for (const c of todo.slice(0, max)) {
    if (Date.now() > deadline) break;
    tried++;
    try { const r = await createRepo(c, { db, env, fetchImpl, now, owner }); if (r.created) out.created++; else out.connected++; }
    catch (e) {
      out.errors++;
      let why = e && e.message;
      if (e instanceof Response) { try { why = (await e.json()).error; } catch { why = `status ${e.status}`; } }
      out.error = why;
      console.error('portfolio repo failed', c.id, why);
    }
  }
  out.waiting = Math.max(0, todo.length - tried);
  return out;
}
