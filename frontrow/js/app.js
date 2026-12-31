/* Frontrow client app.
 *
 * One script for every organization's portal. The page shell (rendered by
 * api/page.js) carries the organization's public face in a JSON block; this
 * file draws the sign-in page, the account links, and the signed-in portal.
 *
 * Account links arrive as /<org>#setup=…, #reset=…, #signin=… or #request=…. The token
 * is read, wiped from the address bar at once, checked (read-only), and
 * spent only when the person submits the form — so a mail scanner that
 * opens the link can't use it up.
 *
 * Update pages are only ever shown through /api/view in a sandboxed iframe,
 * never inserted into this page.
 *
 * Each company also has a Portfolio (#/portfolio): the work done for it,
 * month by month, drawn by js/portfolio-gallery.js (shared with MKC Core).
 *
 * A company with project statements switched on also has a Statement
 * (#/statement, #/statement/<id>): one project's finished work and what was
 * agreed, billed and paid, drawn by js/statement-page.js (shared too). Its
 * link is steady, so a team can send the same one after every update.
 *
 * Settings (#/settings): notifications on this phone or computer
 * (js/notify-settings.js, shared with MKC Core), emails, text size, the app,
 * and where they're signed in.
 */

import { renderPortfolio } from './portfolio-gallery.js';
import { requestsView } from './site-requests.js';
import { renderStatement, renderStatementList } from './statement-page.js';
import { settingsKit, notifySettings, notifyNudge, installCard as appCard, deviceName } from './notify-settings.js';
import { keepOn, turnOff, onTap, pushState, askInstall, canInstall, isIos, isStandalone } from './push-client.js';

const app = document.getElementById('app');
const BOOT = JSON.parse(document.getElementById('fr-boot').textContent || '{}');
const ORG = BOOT.org || null;
const B = (ORG && ORG.branding) || {};
const TYPE_LABELS = { update: 'Update', task: 'Task', guide: 'Guide', report: 'Report', meeting: 'Meeting recap' };
const LINK_ERRORS = {
  badlink: 'That link isn’t valid. Ask for a new one below.',
  used: 'That link has already been used. If you need another, ask for one below.',
  expired: 'That link has expired. Ask for a new one below.',
  slow: 'Too many attempts. Wait a few minutes and try again.'
};
const state = { me: null, companyId: null, updates: null };

/* ---------- helpers ---------- */

function h(tag, attrs, kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const kid of [].concat(kids == null ? [] : kids)) {
    if (kid == null || kid === false) continue;
    el.append(typeof kid === 'string' ? document.createTextNode(kid) : kid);
  }
  return el;
}
const put = (el, ...kids) => el.replaceChildren(...kids.flat().filter((k) => k != null && k !== false));

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch(path, init); } catch {
    throw Object.assign(new Error('We can’t reach the portal right now. Check your connection and try again.'), { status: 0 });
  }
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) throw Object.assign(new Error((data && data.error) || 'Something went wrong. Please try again.'), { status: res.status, data });
  return data;
}

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  drop(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } }
};

/* Someone who opens a statement's link signed out goes on to it once they're
 * in, also by way of a sign-in email (which opens the portal afresh). Kept an
 * hour, on this device. */
const STATEMENT = /^#\/statement(?:\/([0-9a-f-]{36}))?$/i;
// Site requests: the list, a new one, or one of them. An email's button lands here too.
const REQUESTS = /^#\/requests(?:\/(new|[0-9a-f-]{36}))?$/i;
const NEXT = 'fr_next';
const keepPlace = () => { if (STATEMENT.test(location.hash) || REQUESTS.test(location.hash)) store.set(NEXT, JSON.stringify({ hash: location.hash, at: Date.now() })); };
function backToPlace() {
  let next = null;
  try { next = JSON.parse(store.get(NEXT) || 'null'); } catch { next = null; }
  store.drop(NEXT);
  if (next && !location.hash && (STATEMENT.test(next.hash) || REQUESTS.test(next.hash)) && Date.now() - next.at < 3600000) history.replaceState(null, '', location.pathname + next.hash);
}

function fmtDate(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

const orgPath = (slug) => `/${slug}`;
const homeOf = () => (ORG ? location.pathname.replace(/\/$/, '') || '/' : '/signin');

function setStatus(el, text, kind) {
  el.textContent = text || '';
  el.className = `status${kind ? ` is-${kind}` : ''}`;
}

function field(label, input, hint) {
  const id = input.id || `f${Math.random().toString(36).slice(2, 8)}`;
  input.id = id;
  return h('div', { class: 'field' }, [h('label', { for: id }, label), input, hint ? h('div', { class: 'hint' }, hint) : null]);
}

function passwordInput(attrs) {
  const input = h('input', { type: 'password', autocomplete: 'current-password', spellcheck: 'false', autocapitalize: 'off', ...attrs });
  const btn = h('button', {
    type: 'button', 'aria-label': 'Show password', 'aria-pressed': 'false',
    onclick: () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    }
  }, 'Show');
  return { input, wrap: h('div', { class: 'pw' }, [input, btn]) };
}

function logo(onDark = false) {
  if (!ORG) return h('img', { class: 'org-logo', src: '/assets/brand/frontrow-on-light.png', alt: 'Frontrow', width: '186', height: '41' });
  const src = onDark ? (B.logo_on_dark || B.logo) : B.logo;
  return src ? h('img', { class: 'org-logo', src, alt: ORG.name }) : h('span', { class: 'org-name' }, ORG.name);
}

/* ---------- the sign-in page frame ---------- */

function gate(content, { focus } = {}) {
  document.title = ORG ? `${ORG.name} · Client portal` : 'Sign in · Frontrow';
  const foot = h('footer', { class: 'gate-foot' }, [
    ORG && B.home_url ? h('a', { class: 'home-link', href: B.home_url }, B.home_url.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')) : h('span', {}),
    h('a', { class: 'powered', href: BOOT.frontrow && BOOT.frontrow.url ? BOOT.frontrow.url : '/' }, [
      h('img', { src: '/assets/brand/favicon-32.png', alt: '', width: '16', height: '16' }), 'Powered by ', h('b', {}, 'frontrow')
    ])
  ]);
  const main = h('main', { class: 'gate-main', id: 'main' }, [
    h('header', { class: 'gate-top' }, logo()),
    h('div', { class: 'gate-body' }, content),
    foot
  ]);
  const panel = ORG ? h('aside', { class: 'panel', 'aria-labelledby': 'panel-title' }, h('div', { class: 'panel-in' }, [
    h('h2', { id: 'panel-title' }, B.tagline || `Your ${ORG.name} team, all in one place.`),
    h('p', {}, ORG.branches && ORG.branches.length ? 'Whichever of our teams you work with, your updates live here.' : 'Updates, tasks and guides from your team — on any device.'),
    ORG.branches && ORG.branches.length
      ? h('ul', { class: 'tiles' }, ORG.branches.map((br) => h('li', {}, h('span', { class: `tile${br.tile === 'dark' ? ' tile-dark' : br.tile === 'tint' ? ' tile-tint' : ''}` },
        br.logo ? h('img', { src: br.logo, alt: br.name, loading: 'lazy', decoding: 'async' }) : br.name))))
      : h('div', { class: 'seats', 'aria-hidden': 'true' }, [h('i'), h('i', { class: 'on' }), h('i')])
  ])) : null;
  put(app, h('div', { class: `gate${ORG ? '' : ' solo'}` }, [main, panel]));
  if (focus) setTimeout(() => focus.focus(), 0);
}

/* ---------- sign in ---------- */

function signInView(message, kind = 'error') {
  const email = h('input', { type: 'email', autocomplete: 'username', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false', required: true, placeholder: 'you@yourcompany.com' });
  const pw = passwordInput({ required: true });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Sign in');
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  if (message) setStatus(status, message, kind);
  let busy = false;
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) { email.setAttribute('aria-invalid', 'true'); setStatus(status, 'Please check your email address.', 'error'); email.focus(); return; }
      if (!pw.input.value) { setStatus(status, 'Enter your password.', 'error'); pw.input.focus(); return; }
      email.removeAttribute('aria-invalid');
      busy = true; submit.disabled = true; submit.textContent = 'Signing in…'; setStatus(status, '');
      try {
        const r = await api('/api/login', { method: 'POST', body: { email: email.value.trim(), password: pw.input.value, org: ORG ? ORG.slug : '' } });
        if (r.org && (!ORG || r.org !== ORG.slug)) { location.replace(orgPath(r.org)); return; }
        await start();
      } catch (err) {
        busy = false; submit.disabled = false; submit.textContent = 'Sign in';
        pw.input.value = '';
        setStatus(status, err.message, 'error');
      }
    }
  }, [
    field('Email address', email),
    field('Password', pw.wrap),
    submit,
    h('div', { class: 'or', role: 'separator' }, h('span', {}, 'or')),
    h('button', { type: 'button', class: 'btn btn-ghost btn-block', onclick: () => signinLinkView(email.value) }, 'Email me a sign-in link'),
    status,
    BOOT.manager && !ORG ? h('p', { class: 'team-link' }, ['Work on the team? ', h('a', { href: BOOT.manager }, 'MKC Core sign in →')]) : null,
    h('div', { class: 'alt' }, [
      h('button', { type: 'button', class: 'link', onclick: () => accessView('setup', email.value) }, 'First time here? Set up your account'),
      h('button', { type: 'button', class: 'link', onclick: () => accessView('reset', email.value) }, 'Forgot password?')
    ])
  ]);
  gate([
    h('p', { class: 'eyebrow' }, 'Client portal'),
    h('h1', {}, 'Sign in to see your updates'),
    h('p', { class: 'lede' }, ORG ? `Progress updates, tasks and how-to guides from your ${ORG.name} team, all in one place.` : 'Progress updates, tasks and how-to guides from your team, all in one place.'),
    form
  ], { focus: email });
}

/* ---------- set up / forgot password (by email) ---------- */

function accessView(kind, prefill = '') {
  const email = h('input', { type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false', required: true, placeholder: 'you@yourcompany.com', value: prefill || '' });
  if (prefill) email.value = prefill;
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Email me a link');
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  let busy = false;
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) { email.setAttribute('aria-invalid', 'true'); setStatus(status, 'Please check your email address.', 'error'); email.focus(); return; }
      busy = true; submit.disabled = true; submit.textContent = 'Sending…'; setStatus(status, '');
      try {
        const r = await api('/api/access', { method: 'POST', body: { email: email.value.trim(), org: ORG ? ORG.slug : '' } });
        submit.textContent = 'Link sent — check your inbox'; submit.classList.add('btn-ok');
        setStatus(status, r.message, 'ok');
        setTimeout(() => { busy = false; submit.disabled = false; submit.classList.remove('btn-ok'); submit.textContent = 'Send another link'; }, 30000);
      } catch (err) {
        busy = false; submit.disabled = false; submit.textContent = 'Email me a link';
        setStatus(status, err.message, 'error');
      }
    }
  }, [
    field('Email address', email, 'Use the email your team has on file.'),
    submit,
    status,
    h('div', { class: 'alt' }, [h('button', { type: 'button', class: 'link', onclick: () => signInView() }, '← Back to sign in')])
  ]);
  gate([
    h('p', { class: 'eyebrow' }, kind === 'reset' ? 'Forgot password' : 'First time here'),
    h('h1', {}, kind === 'reset' ? 'Reset your password' : 'Set up your account'),
    h('p', { class: 'lede' }, kind === 'reset'
      ? 'Enter your email and we’ll send you a link to choose a new password.'
      : 'Enter your email. If your company has a portal with us, we’ll send you a link to choose a password — it takes a minute.'),
    form
  ], { focus: email });
}

/* ---------- one-click sign-in by email ---------- */

function signinLinkView(prefill = '') {
  const email = h('input', { type: 'email', autocomplete: 'email', inputmode: 'email', autocapitalize: 'off', spellcheck: 'false', required: true, placeholder: 'you@yourcompany.com' });
  if (prefill) email.value = prefill;
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Email me a sign-in link');
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  let busy = false;
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) { email.setAttribute('aria-invalid', 'true'); setStatus(status, 'Please check your email address.', 'error'); email.focus(); return; }
      email.removeAttribute('aria-invalid');
      busy = true; submit.disabled = true; submit.textContent = 'Sending…'; setStatus(status, '');
      try {
        const r = await api('/api/access', { method: 'POST', body: { email: email.value.trim(), org: ORG ? ORG.slug : '', mode: 'signin' } });
        submit.textContent = 'Link sent — check your inbox'; submit.classList.add('btn-ok');
        setStatus(status, r.message, 'ok');
        setTimeout(() => { busy = false; submit.disabled = false; submit.classList.remove('btn-ok'); submit.textContent = 'Send another link'; }, 30000);
      } catch (err) {
        busy = false; submit.disabled = false; submit.textContent = 'Email me a sign-in link';
        setStatus(status, err.message, 'error');
      }
    }
  }, [
    field('Email address', email, 'Use the email your team has on file.'),
    submit,
    status,
    h('div', { class: 'alt' }, [h('button', { type: 'button', class: 'link', onclick: () => signInView() }, '← Sign in with a password')])
  ]);
  gate([
    h('p', { class: 'eyebrow' }, 'No password needed'),
    h('h1', {}, 'Sign in with an email link'),
    h('p', { class: 'lede' }, isIos() && isStandalone()
      ? 'The link opens Safari, not this app. To sign in here, go back and use your password. You only need to do it once a month.'
      : 'We’ll email you a link. Open it on this device and you’re in. It works once and lasts 15 minutes.'),
    form
  ], { focus: email });
}

/** Arrived from a sign-in email (#signin=…). The link is only spent when the
 *  person taps Continue, so a mail scanner that opens it can't use it up. */
function finishSigninView(token) {
  const go = h('button', { class: 'btn btn-primary btn-block', type: 'button' }, 'Continue to my portal');
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  go.addEventListener('click', async () => {
    if (go.disabled) return;
    go.disabled = true; go.textContent = 'Signing you in…'; setStatus(status, '');
    try {
      const r = await api('/api/login', { method: 'POST', body: { t: token } });
      if (r.firstTime) return welcomeView(r.org, '');
      if (r.org && (!ORG || r.org !== ORG.slug)) { location.replace(orgPath(r.org)); return; }
      await start();
    } catch (err) {
      const code = err.data && err.data.code;
      if (['badlink', 'used', 'expired'].includes(code)) return linkProblem(LINK_ERRORS[code], 'signin');
      go.disabled = false; go.textContent = 'Continue to my portal';
      setStatus(status, err.message, 'error');
    }
  });
  gate([
    h('p', { class: 'eyebrow' }, 'Sign in'),
    h('h1', {}, 'Finish signing in'),
    h('p', { class: 'lede' }, 'Tap below to open your portal on this device. You’ll stay signed in for 30 days.'),
    go,
    status
  ], { focus: go });
}

/* ---------- links from emails ---------- */

async function tokenFlow(kind, token) {
  gate([h('p', { class: 'boot', role: 'status' }, 'Checking your link…')]);
  let info;
  try {
    info = await api('/api/token', { method: 'POST', body: { t: token, kind } });
  } catch (err) {
    const code = err.data && err.data.code;
    return linkProblem(LINK_ERRORS[code] || err.message, kind);
  }
  if (kind === 'request') return requestForm(token, info);
  return passwordForm(kind, token, info);
}

function linkProblem(message, kind) {
  gate([
    h('p', { class: 'eyebrow' }, 'Link problem'),
    h('h1', {}, 'This link can’t be used'),
    h('p', { class: 'lede' }, message),
    h('button', { class: 'btn btn-primary btn-block', type: 'button', onclick: () => (kind === 'signin' ? signinLinkView() : accessView(kind === 'reset' ? 'reset' : 'setup')) }, 'Get a new link'),
    h('div', { class: 'alt' }, [h('button', { type: 'button', class: 'link', onclick: () => signInView() }, 'Sign in instead')])
  ]);
}

function passwordForm(kind, token, info) {
  const first = (info.name || '').split(' ')[0];
  const pw = passwordInput({ autocomplete: 'new-password', required: true, minlength: '10' });
  const again = passwordInput({ autocomplete: 'new-password', required: true });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, kind === 'setup' ? 'Create my account' : 'Save new password');
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  // Lets password managers save the login against the right email.
  const user = h('input', { type: 'email', autocomplete: 'username', value: info.email, readonly: true, class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true' });
  user.value = info.email;
  let busy = false;
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      if (pw.input.value.length < 10) { setStatus(status, 'Use at least 10 characters.', 'error'); pw.input.focus(); return; }
      if (pw.input.value !== again.input.value) { setStatus(status, 'The two passwords don’t match.', 'error'); again.input.focus(); return; }
      busy = true; submit.disabled = true; submit.textContent = 'Saving…'; setStatus(status, '');
      try {
        const r = await api('/api/set-password', { method: 'POST', body: { t: token, password: pw.input.value } });
        if (r.firstTime) return welcomeView(r.org, first);
        location.replace(r.org ? orgPath(r.org) : homeOf());
      } catch (err) {
        busy = false; submit.disabled = false; submit.textContent = kind === 'setup' ? 'Create my account' : 'Save new password';
        const code = err.data && err.data.code;
        if (['badlink', 'used', 'expired'].includes(code)) return linkProblem(LINK_ERRORS[code], kind);
        setStatus(status, err.message, 'error');
      }
    }
  }, [
    user,
    h('div', { class: 'field' }, [h('label', {}, 'Email'), h('div', { class: 'hint', style: 'font-size:1rem;color:inherit' }, info.email)]),
    field(kind === 'setup' ? 'Choose a password' : 'New password', pw.wrap, 'At least 10 characters. A short sentence is easy to remember and hard to guess.'),
    field('Type it again', again.wrap),
    submit,
    status
  ]);
  gate([
    h('p', { class: 'eyebrow' }, kind === 'setup' ? 'Set up your account' : 'Reset your password'),
    h('h1', {}, kind === 'setup' ? (first ? `Welcome, ${first}` : 'Welcome') : 'Choose a new password'),
    h('p', { class: 'lede' }, kind === 'setup' ? 'Choose a password and you’re in. You’ll stay signed in on this device for 30 days.' : 'Your other devices will be signed out.'),
    form
  ], { focus: pw.input });
}

function welcomeView(orgSlug, first) {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /android/i.test(navigator.userAgent);
  const go = h('a', { class: 'btn btn-primary btn-block', href: orgSlug ? orgPath(orgSlug) : homeOf() }, 'Open my portal');
  gate([
    h('div', { class: 'done-icon', 'aria-hidden': 'true' }),
    h('h1', {}, first ? `You’re all set, ${first}` : 'You’re all set'),
    h('p', { class: 'lede' }, 'Your account is ready. We’ve emailed you these steps too.'),
    h('div', { class: 'howto' }, [
      h('h3', {}, 'Put it on your home screen'),
      h('ol', { class: 'steps-list' }, ios
        ? [h('li', {}, 'Open this page in Safari.'), h('li', {}, 'Tap the Share button (the square with an arrow).'), h('li', {}, 'Choose Add to Home Screen, then Add.')]
        : android
          ? [h('li', {}, 'Open this page in Chrome.'), h('li', {}, 'Tap the ⋮ menu.'), h('li', {}, 'Choose Install app or Add to Home screen.')]
          : [h('li', {}, 'On iPhone: Safari → Share → Add to Home Screen.'), h('li', {}, 'On Android: Chrome → ⋮ → Install app.'), h('li', {}, 'On a computer: bookmark this page.')])
    ]),
    go
  ], { focus: go });
}

function requestForm(token, info) {
  const name = h('input', { type: 'text', autocomplete: 'name', required: true, maxlength: '120' });
  const company = h('input', { type: 'text', autocomplete: 'organization', maxlength: '200' });
  const message = h('textarea', { maxlength: '2000', placeholder: 'Who you work with, or anything that helps us find your account.' });
  const submit = h('button', { class: 'btn btn-primary btn-block', type: 'submit' }, 'Send request');
  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  let busy = false;
  const form = h('form', {
    novalidate: true,
    onsubmit: async (e) => {
      e.preventDefault();
      if (busy) return;
      if (!name.value.trim()) { setStatus(status, 'Please add your name.', 'error'); name.focus(); return; }
      busy = true; submit.disabled = true; submit.textContent = 'Sending…';
      try {
        await api('/api/access-confirm', { method: 'POST', body: { t: token, fullName: name.value, companyName: company.value, message: message.value } });
        gate([
          h('div', { class: 'done-icon', 'aria-hidden': 'true' }),
          h('h1', {}, 'Request sent'),
          h('p', { class: 'lede' }, `Thanks. Your team has your request and will be in touch at ${info.email}. Once you’re added, use “Set up your account” on the sign-in page.`),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => signInView() }, 'Back to sign in')
        ]);
      } catch (err) {
        busy = false; submit.disabled = false; submit.textContent = 'Send request';
        const code = err.data && err.data.code;
        if (['badlink', 'used', 'expired'].includes(code)) return linkProblem(LINK_ERRORS[code], 'setup');
        setStatus(status, err.message, 'error');
      }
    }
  }, [
    h('div', { class: 'field' }, [h('label', {}, 'Email'), h('div', { style: 'font-size:1rem' }, info.email)]),
    field('Your name', name),
    field('Company', company),
    field('Anything else?', message),
    submit, status
  ]);
  gate([
    h('p', { class: 'eyebrow' }, 'Request access'),
    h('h1', {}, 'Ask for a portal account'),
    h('p', { class: 'lede' }, 'We couldn’t find an active account for your email. Tell us who you are and your team will set you up.'),
    form
  ], { focus: name });
}

/* ---------- signed in ---------- */

function installCard() {
  const standalone = isStandalone();
  const ios = isIos();
  const android = /android/i.test(navigator.userAgent);
  const key = `fr_install_dismissed_${ORG ? ORG.slug : 'x'}`;
  if (standalone || (!ios && !android) || store.get(key)) return null;
  const card = h('div', { class: 'install', role: 'note' });
  const close = h('button', { class: 'x', type: 'button', 'aria-label': 'Dismiss', onclick: () => { store.set(key, '1'); card.remove(); } }, '×');
  const action = canInstall() && !ios
    ? h('button', { class: 'link', type: 'button', onclick: async () => { await askInstall(); card.remove(); } }, 'Install now')
    : null;
  put(card, [
    h('img', { src: `${B.icon || '/assets/brand'}/icon-192.png`, alt: '' }),
    h('div', {}, [
      h('b', {}, `Add ${ORG ? ORG.name : 'your portal'} to your home screen`),
      h('p', {}, ios ? 'Tap Share, then “Add to Home Screen”. You can then get notifications too.' : 'Tap ⋮, then “Install app”.'),
      action
    ]),
    close
  ]);
  return card;
}

function shell(content) {
  const me = state.me;
  const orgs = me.organizations || [];
  put(app, h('div', { class: 'portal' }, [
    h('header', { class: 'topbar' }, h('div', { class: 'topbar-in' }, [
      h('a', { href: '#/', 'aria-label': 'Your updates' }, logo()),
      h('span', { class: 'spacer' }),
      h('span', { class: 'who', title: me.email }, me.fullName || me.email),
      h('a', { class: 'btn btn-ghost btn-gear', href: '#/settings', 'aria-label': 'Settings', 'aria-current': location.hash === '#/settings' ? 'page' : null }, [gear(), h('span', {}, 'Settings')]),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: signOut }, 'Sign out')
    ])),
    h('main', { class: 'wrap', id: 'main', tabindex: '-1' }, [
      orgs.length > 1 ? h('nav', { class: 'orgs', 'aria-label': 'Organizations', style: 'margin-bottom:16px' },
        orgs.map((o) => h('a', { href: orgPath(o.slug), 'aria-current': ORG && o.slug === ORG.slug ? 'page' : null }, o.name))) : null,
      ...[].concat(content)
    ]),
    h('footer', { class: 'portal-foot' }, h('a', { class: 'powered', href: (BOOT.frontrow && BOOT.frontrow.url) || '/' }, [
      h('img', { src: '/assets/brand/favicon-32.png', alt: '', width: '16', height: '16' }), 'Powered by ', h('b', {}, 'frontrow')
    ]))
  ]));
}

async function signOut() {
  // This device's notifications stop with the sign-in.
  await turnOff(api).catch(() => null);
  try { await api('/api/me?action=logout', { method: 'POST' }); } catch { /* cookie is cleared server-side either way */ }
  state.me = null;
  history.replaceState(null, '', location.pathname);
  signInView('You’re signed out.', 'ok');
}

function myCompanies() {
  return (state.me.companies || []).filter((c) => !ORG || c.org === ORG.slug);
}

/* The company being looked at, its switcher (for people with more than one), and the Updates | Portfolio | Statement tabs. */
function companyHead(view) {
  const companies = myCompanies();
  const company = companies.find((c) => c.id === state.companyId) || companies[0];
  state.companyId = company.id;
  const switcher = companies.length > 1 ? (() => {
    const s = h('select', { onchange: (e) => { state.companyId = e.target.value; state.updates = null; route(); } }, companies.map((c) => h('option', { value: c.id }, c.name)));
    s.value = company.id;
    return h('div', { class: 'bar' }, field('Company', s));
  })() : null;
  const tabs = h('nav', { class: 'views', 'aria-label': 'Sections' }, [
    h('a', { href: '#/', 'aria-current': view === 'updates' ? 'page' : null }, 'Updates'),
    h('a', { href: '#/portfolio', 'aria-current': view === 'portfolio' ? 'page' : null }, 'Portfolio'),
    company.statement ? h('a', { href: '#/statement', 'aria-current': view === 'statement' ? 'page' : null }, 'Statement') : null,
    // One list for every account they have, so it shows whichever is chosen here.
    asksHere() ? h('a', { href: '#/requests', 'aria-current': view === 'requests' ? 'page' : null }, 'Requests') : null
  ]);
  return { company, switcher, tabs };
}

const asksHere = () => (state.me.companies || []).some((c) => c.requests);

/* Site requests (js/site-requests.js): what that page needs from this one. */
function requestsPage(id) {
  requestsView({
    h, put, api, field, fmtDate, toast, problem,
    tabs: () => companyHead('requests').tabs,
    frame: (kids, title) => { document.title = `${title} · ${ORG ? ORG.name : 'Client portal'}`; shell(kids); },
    failed: (err, box, above = []) => { if (err.status === 401) { keepPlace(); return signInView('Your session has ended. Sign in again to continue.'); } return put(box, ...above, h('p', { class: 'error', role: 'alert' }, err.message)); }
  }, id);
}

async function portfolioView() {
  const { company, switcher, tabs } = companyHead('portfolio');
  document.title = `Portfolio · ${company.name} · ${ORG ? ORG.name : 'Client portal'}`;
  const box = h('div', {}, h('p', { class: 'boot', role: 'status' }, 'Loading your portfolio…'));
  shell([
    h('h1', { class: 'page-title' }, company.name),
    h('p', { class: 'page-sub' }, `The work your ${ORG ? ORG.name : ''} team has done for you, month by month: strategy, creative, campaigns, systems and reports.`.replace('  ', ' ')),
    switcher,
    tabs,
    box
  ]);
  try {
    const d = await api(`/api/portfolio?companyId=${encodeURIComponent(company.id)}`);
    if (state.companyId !== company.id) return;
    put(box, renderPortfolio(d, { companyName: company.name }));
  } catch (err) {
    if (err.status === 401) return signInView('Your session has ended. Sign in again to continue.');
    put(box, h('p', { class: 'error', role: 'alert' }, err.message));
  }
}

/* Project statements: one opens straight away; with several, the list comes first. */
async function statementView(id) {
  const failed = (err, box) => {
    if (err.status === 401) { keepPlace(); return signInView('Your session has ended. Sign in again to continue.'); }
    return put(box, h('p', { class: 'error', role: 'alert' }, err.message));
  };
  let doc = null, problemWith = null;
  if (id) {
    const at = location.hash;
    try { doc = await api(`/api/statement?id=${encodeURIComponent(id)}`); } catch (err) { problemWith = err; }
    if (location.hash !== at) return; // moved on while it loaded
    if (doc) {
      const own = (state.me.companies || []).find((c) => c.id === doc.company.id);
      // Another organization's portal has this company: open it there.
      if (own && ORG && own.org !== ORG.slug) { location.replace(`${orgPath(own.org)}#/statement/${id}`); return; }
      if (state.companyId !== doc.company.id) { state.companyId = doc.company.id; state.updates = null; }
    }
  }
  const { company, switcher, tabs } = companyHead('statement');
  document.title = `Statement · ${company.name} · ${ORG ? ORG.name : 'Client portal'}`;
  const box = h('div', {}, h('p', { class: 'boot', role: 'status' }, 'Loading your statement…'));
  const many = h('div', {});
  shell([
    h('h1', { class: 'page-title' }, company.name),
    h('p', { class: 'page-sub' }, 'Finished work and what was agreed, project by project.'),
    switcher,
    tabs,
    many,
    box
  ]);
  if (problemWith) return failed(problemWith, box);
  const show = (d) => {
    const key = `fr_st_${d.project.id}`;
    put(box, renderStatement(d, { since: store.get(key) }));
    store.set(key, new Date().toISOString());
  };
  try {
    if (doc) {
      show(doc);
      const all = (await api(`/api/statement?companyId=${encodeURIComponent(company.id)}`)).statements;
      if (all.length > 1) put(many, h('a', { class: 'back', href: '#/statement' }, '← All projects'));
      return;
    }
    const { statements } = await api(`/api/statement?companyId=${encodeURIComponent(company.id)}`);
    if (state.companyId !== company.id) return;
    if (statements.length === 1) return show(await api(`/api/statement?id=${encodeURIComponent(statements[0].id)}`));
    put(box, statements.length ? renderStatementList(statements, (x) => `#/statement/${x}`) : h('div', { class: 'empty' }, [h('strong', {}, 'No statement yet'), 'Your team will share one here when there is something to show.']));
  } catch (err) { failed(err, box); }
}

async function listView() {
  const { company, switcher, tabs } = companyHead('updates');
  document.title = `${company.name} · ${ORG ? ORG.name : 'Client portal'}`;
  const list = h('div', {}, h('p', { class: 'boot', role: 'status' }, 'Loading your updates…'));
  shell([
    installCard() || notifyNudge(pushKit()),
    h('h1', { class: 'page-title' }, company.name),
    h('p', { class: 'page-sub' }, `Updates, tasks and guides from your ${ORG ? ORG.name : ''} team.`.replace('  ', ' ')),
    switcher,
    tabs,
    list,
    h('p', { class: 'prefs prefs-line' }, ['Choose your notifications and emails in ', h('a', { href: '#/settings' }, 'Settings'), '.'])
  ]);
  try {
    const d = await api(`/api/updates?companyId=${encodeURIComponent(company.id)}`);
    if (state.companyId !== company.id) return;
    state.updates = d.updates || [];
  } catch (err) {
    if (err.status === 401) return signInView('Your session has ended. Sign in again to continue.');
    return put(list, h('p', { class: 'error', role: 'alert' }, err.message));
  }
  if (!state.updates.length) {
    return put(list, h('div', { class: 'empty' }, [h('strong', {}, 'Nothing here yet'), 'Your team will post updates here as work progresses.']));
  }
  put(list, h('ul', { class: 'updates' }, state.updates.map((u) => h('li', {}, h('a', { class: 'card', href: `#/u/${u.id}` }, [
    h('div', { class: 'card-meta' }, [
      h('span', { class: 'chip' }, TYPE_LABELS[u.type] || 'Update'),
      u.type === 'task' ? h('span', { class: `chip ${u.taskDoneAt ? 'chip-done' : 'chip-todo'}` }, u.taskDoneAt ? 'Done' : 'To do') : null,
      u.replies ? h('span', { class: 'chip chip-talk' }, `${u.replies} message${u.replies === 1 ? '' : 's'}`) : null,
      h('time', { datetime: u.publishedAt }, fmtDate(u.publishedAt))
    ]),
    h('h2', { class: 'card-title' }, u.title),
    u.summary ? h('p', { class: 'card-sum' }, u.summary) : null
  ])))));
}

function viewerView(id) {
  const known = (state.updates || []).find((u) => u.id === id);
  document.title = `${known ? known.title : 'Update'} · ${ORG ? ORG.name : 'Client portal'}`;
  const talk = h('section', { class: 'talk', 'aria-labelledby': 'talk-h' }, h('p', { class: 'boot' }, 'Loading…'));
  shell([
    h('a', { class: 'back', href: '#/' }, '← All updates'),
    h('h1', { class: 'sr-only' }, known ? known.title : 'Update'),
    // Same sandbox as the server's CSP: no scripts or forms; links may open a new tab.
    h('iframe', { class: 'viewer', src: `/api/view?id=${encodeURIComponent(id)}`, title: known ? known.title : 'Update', sandbox: 'allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer' }),
    talk
  ]);
  conversation(talk, id, known);
}

/* Under each update: "I've done this" for tasks, and a conversation with the
 * team. Messages reach the team by email and show in their CRM. */
async function conversation(box, id, known) {
  let d;
  try { d = await api(`/api/replies?updateId=${encodeURIComponent(id)}`); }
  catch (err) { if (err.status === 401) return signInView('Your session has ended. Sign in again to continue.'); return put(box, h('p', { class: 'error' }, err.message)); }
  const isTask = known && known.type === 'task';
  const msg = h('p', { class: 'form-msg', role: 'status', 'aria-live': 'polite' });
  const area = h('textarea', { id: 'talk-text', rows: 3, maxlength: 5000, placeholder: 'Ask a question or reply to your team…' });
  const send = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Send');
  const list = h('ol', { class: 'talk-list' });
  const draw = (thread) => put(list, thread.length ? thread.map((m) => h('li', { class: `msg msg-${m.from}` }, [
    h('div', { class: 'msg-who' }, [h('b', {}, m.from === 'client' ? m.name : `${m.name}${ORG ? ` · ${ORG.name}` : ''}`), h('time', { datetime: m.at }, fmtDate(m.at))]),
    h('p', {}, m.body)
  ])) : [h('li', { class: 'msg-none' }, 'No messages yet. Questions about this update? Ask below and your team will reply.')]);
  draw(d.thread || []);
  const done = isTask ? h('div', { class: 'task-done' }, d.taskDoneAt
    ? [h('span', { class: 'chip chip-done' }, 'Done'), ` You marked this done on ${fmtDate(d.taskDoneAt)}.`]
    : [h('span', {}, 'Finished this task? Let your team know.'), h('button', { class: 'btn btn-primary', type: 'button', onclick: async (e) => {
        e.target.disabled = true;
        try { const r = await api('/api/replies?action=done', { method: 'POST', body: { updateId: id } }); put(e.target.parentElement, [h('span', { class: 'chip chip-done' }, 'Done'), ` Thanks. Your team has been told (${fmtDate(r.taskDoneAt)}).`]); if (known) known.taskDoneAt = r.taskDoneAt; }
        catch (err) { e.target.disabled = false; msg.textContent = err.message; }
      } }, 'Mark as done')]) : null;
  put(box, [
    done,
    h('h2', { id: 'talk-h', class: 'talk-h' }, 'Messages'),
    list,
    h('form', { class: 'talk-form', onsubmit: async (e) => {
      e.preventDefault();
      if (!area.value.trim()) { area.focus(); return; }
      send.disabled = true; msg.textContent = '';
      try { const r = await api('/api/replies', { method: 'POST', body: { updateId: id, body: area.value } }); area.value = ''; draw(r.thread || []); msg.textContent = 'Sent. Your team will reply here and by email.'; }
      catch (err) { msg.textContent = err.message; }
      finally { send.disabled = false; }
    } }, [h('label', { class: 'sr-only', for: 'talk-text' }, 'Your message'), area, h('div', { class: 'talk-actions' }, [msg, send])])
  ]);
}

/* ---------- settings ---------- */

function gear() {
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) el.setAttribute(k, v);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.5l-2-3.4l-2.3 1a7.6 7.6 0 0 0-2.6-1.5L14.2 2.5h-4.4l-.3 2.6a7.6 7.6 0 0 0-2.6 1.5l-2.3-1l-2 3.4l2 1.5a7.6 7.6 0 0 0 0 3l-2 1.5l2 3.4l2.3-1a7.6 7.6 0 0 0 2.6 1.5l.3 2.6h4.4l.3-2.6a7.6 7.6 0 0 0 2.6-1.5l2.3 1l2-3.4z');
  el.append(p);
  return el;
}

/** A short message at the bottom, gone after a few seconds. */
function toast(text, bad) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: `toast${bad ? ' toast-bad' : ''}`, role: bad ? 'alert' : 'status' }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), bad ? 7000 : 3500);
}
const problem = (err) => { if (err && err.status === 401) return signInView('Your session has ended. Sign in again to continue.'); return toast((err && err.message) || 'Something went wrong. Please try again.', true); };

const appName = () => (ORG ? (ORG.name.length <= 16 ? ORG.name : ORG.slug.toUpperCase()) : 'Frontrow');
const pushKit = () => ({ h, fill: put, api, toast, fail: problem, app: { name: appName(), icon: `${B.icon || '/assets/brand'}/icon-192.png` }, team: false, href: '#/settings' });

const TEXT = [['', 'Standard'], ['large', 'Large'], ['largest', 'Largest']];
function setText(v) {
  if (v) document.documentElement.setAttribute('data-text', v); else document.documentElement.removeAttribute('data-text');
  try { if (v) localStorage.setItem('fr_text', v); else localStorage.removeItem('fr_text'); } catch { /* private mode */ }
}

function settingsView() {
  document.title = `Settings · ${ORG ? ORG.name : 'Client portal'}`;
  const { row, section } = settingsKit(h);
  const kit = pushKit();

  const mail = h('select', {}, [h('option', { value: 'each' }, 'For every new update'), h('option', { value: 'weekly' }, 'A weekly summary'), h('option', { value: 'off' }, 'Never')]);
  mail.value = state.me.emailMode || 'each';
  mail.addEventListener('change', async () => {
    const v = mail.value;
    mail.disabled = true;
    try { await api('/api/me', { method: 'PATCH', body: { emailMode: v } }); state.me.emailMode = v; toast('Saved.'); }
    catch (err) { mail.value = state.me.emailMode || 'each'; problem(err); }
    mail.disabled = false;
  });

  const size = h('div', { class: 'st-seg', role: 'group', 'aria-label': 'Text size' });
  const drawSize = () => { const at = document.documentElement.getAttribute('data-text') || ''; put(size, TEXT.map(([v, l]) => h('button', { type: 'button', 'aria-pressed': String(at === v), onclick: () => { setText(v); drawSize(); } }, l))); };
  drawSize();

  const signins = h('div', {}, h('p', { class: 'st-hint' }, 'Loading…'));
  const drawSignins = (d) => {
    const others = d.sessions.filter((x) => !x.here).length;
    put(signins, [
      h('ul', { class: 'st-list' }, d.sessions.slice(0, 8).map((x) => h('li', {}, h('div', {}, [h('b', {}, deviceName(x.ua, kit.app.name)), x.here ? h('span', { class: 'st-here' }, 'This one') : null, h('span', { class: 'st-hint' }, `Signed in ${fmtDate(x.since)}`)])))),
      others ? h('div', { class: 'st-actions' }, h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async (e) => {
        if (!confirm(others === 1 ? 'Sign out the other device?' : `Sign out the other ${others} devices?`)) return;
        e.target.disabled = true;
        try { const st = await pushState([]); drawSignins(await api('/api/me?action=signout-others', { method: 'POST', body: { endpoint: st.endpoint } })); toast('Signed out everywhere else.'); } catch (err) { problem(err); e.target.disabled = false; }
      } }, 'Sign Out Everywhere Else')) : null
    ]);
  };
  api('/api/me?view=sessions').then(drawSignins).catch((err) => put(signins, h('p', { class: 'error' }, err.message)));

  const reset = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', onclick: async () => {
    reset.disabled = true;
    try { await api('/api/access', { method: 'POST', body: { email: state.me.email, org: ORG ? ORG.slug : '' } }); toast(`We’ve emailed a link to ${state.me.email}.`); } catch (err) { problem(err); reset.disabled = false; }
  } }, 'Email Me a Link');

  shell([
    h('a', { class: 'back', href: '#/' }, '← All updates'),
    h('h1', { class: 'page-title' }, 'Settings'),
    h('p', { class: 'page-sub' }, [state.me.fullName ? `${state.me.fullName} · ` : '', state.me.email]),
    h('div', { class: 'st-page' }, [
      notifySettings(kit),
      section('Emails', null, row('Email me', null, mail, { class: 'st-row st-wide' })),
      section('Text Size', null, row('How big words are', 'On this device only.', size, { class: 'st-row st-wide' })),
      appCard(kit),
      section('Password', null, row('Change your password', 'We’ll email you a link to choose a new one.', reset)),
      section('Where You’re Signed In', null, signins)
    ])
  ]);
}

function route() {
  if (!state.me) return;
  const m = location.hash.match(/^#\/u\/([0-9a-f-]{36})$/i);
  if (m) viewerView(m[1]); else if (location.hash === '#/portfolio') portfolioView(); else if (REQUESTS.test(location.hash) && asksHere()) requestsPage((location.hash.match(REQUESTS) || [])[1]); else if (STATEMENT.test(location.hash)) statementView((location.hash.match(STATEMENT) || [])[1]); else if (location.hash === '#/settings') settingsView(); else listView();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => { if (state.me && !/^#(setup|reset|request)=/.test(location.hash)) route(); });

// A notification tapped while the portal is open: go there in this window (another organization's page loads it).
onTap((to) => { if (to.pathname.replace(/\/$/, '') === location.pathname.replace(/\/$/, '')) location.hash = to.hash || '#/'; else location.assign(to.href); });

/* ---------- start ---------- */

async function start() {
  const link = location.hash.match(/^#(setup|reset|signin|request)=([A-Za-z0-9_-]{32,64})$/);
  if (link) {
    history.replaceState(null, '', location.pathname);
    if (link[1] === 'signin') return finishSigninView(link[2]);
    return tokenFlow(link[1], link[2]);
  }
  let me;
  try { me = await api('/api/me'); } catch (err) { return signInView(err.message); }
  if (!me || !me.authenticated) { keepPlace(); return signInView(); }
  state.me = me;
  const companies = me.companies || [];
  if (!companies.length) return signInView('Your account isn’t linked to an active client right now. Contact your account manager.');
  if (!ORG || !companies.some((c) => c.org === ORG.slug)) { location.replace(orgPath(companies[0].org) + (STATEMENT.test(location.hash) || REQUESTS.test(location.hash) ? location.hash : '')); return; }
  backToPlace();
  route();
  keepOn(api, pushKit().app);
}

start();
