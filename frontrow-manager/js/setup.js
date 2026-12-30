/* MKC Core — Admin Console › Set Up (MK, Dec 23, 2026: "a wizard / set up menu
 * for new MKC domains and resend accounts, Systeme IO accounts, etc.").
 *
 *   #/admin/setup                    what to add, and what is unfinished
 *   #/admin/setup/domain[/<domain>]  a sending domain, step by step
 *   #/admin/setup/resend/<letter>    a Resend account
 *   #/admin/setup/systeme[/<id>]     a Systeme.io sub-account; MKC's own can be connected
 *   #/admin/setup/google             MKC Core's app at Google, for Google Calendar
 *
 * Each step shows done or not from what the server finds in Resend, the
 * domain's DNS and Vercel's settings (lib/setup.js), so leaving and coming
 * back picks up where things stand. Keys are pasted in Vercel, never here. */

import { withIcon } from './icons.js';

const STATUS = { verified: 'Ready', pending: 'Resend is checking', not_started: 'Waiting for its DNS records', failed: 'Resend didn’t find the records', temporary_failure: 'Resend lost the records', partially_verified: 'Partly ready', partially_failed: 'Partly ready', listed: 'On our list only' };
const KEY = { full: 'Working', sending: 'Can only send', wrong: 'Resend doesn’t accept it', down: 'Resend isn’t answering', none: 'Not set yet' };
const root = '#/admin/setup';
const VERCEL = 'https://vercel.com/c3-jumpw/mkc-core';
/** Where each DNS host lists its domains. */
const HOST_URL = { GoDaddy: 'https://dcc.godaddy.com/control/portfolio', Cloudflare: 'https://dash.cloudflare.com', Vercel: 'https://vercel.com/c3-jumpw/~/domains', Namecheap: 'https://ap.www.namecheap.com/domains/list/', Squarespace: 'https://account.squarespace.com/domains', 'Amazon Route 53': 'https://console.aws.amazon.com/route53/v2/hostedzones', Hostinger: 'https://hpanel.hostinger.com', Wix: 'https://manage.wix.com/account/domains' };

export async function viewSetup(body, seq, x, kind, id) {
  const { h, fill } = x;
  let d;
  try { d = await x.api('/api/setup'); } catch (e) { if (!x.stale(seq)) x.showError(body, e); return; }
  if (x.stale(seq)) return;
  if (kind === 'domain') return domainPage(body, seq, x, d, id ? decodeURIComponent(id) : '');
  if (kind === 'resend') return resendPage(body, x, d, id);
  if (kind === 'systeme') return systemePage(body, x, d, id);
  if (kind === 'google') return googlePage(body, x, d);
  fill(body, home(x, d));
}

/* ---------- pieces ---------- */

/** Text to copy, in a box with its button. */
function copyBox(x, text, label) {
  const { h } = x;
  const b = h('button', { class: 'btn btn-secondary btn-sm', type: 'button', 'aria-label': `Copy ${label}`, onclick: async () => {
    try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; setTimeout(() => { b.textContent = 'Copy'; }, 1500); } catch { x.toast('Press and hold the text to copy it.', 'err'); }
  } }, 'Copy');
  return h('div', { class: 'su-copy' }, [h('code', {}, text), b]);
}
const out = (x, href, label) => x.h('a', { class: 'btn btn-secondary btn-sm', href, target: '_blank', rel: 'noopener noreferrer' }, [label, x.icon('external', 14)]);

/** Numbered steps. state: done, now, later. A done step folds to its line. */
function stepList(x, steps) {
  const { h } = x;
  const now = steps.findIndex((s) => !s.done);
  return h('ol', { class: 'su-steps' }, steps.map((s, n) => {
    const state = s.done ? 'done' : n === now || s.open ? 'now' : 'later';
    const head = [h('span', { class: 'su-n', 'aria-hidden': 'true' }, s.done ? x.icon('done', 22) : String(n + 1)), h('span', { class: 'su-t' }, [h('b', {}, s.title), s.said ? h('span', { class: 'su-said' }, s.said) : null]), h('span', { class: 'sr-only' }, state === 'done' ? 'Done' : state === 'now' ? 'Do this now' : 'Later')];
    if (state === 'done') return h('li', { class: 'su-step su-done' }, s.body ? h('details', { open: s.keepOpen || null }, [h('summary', { class: 'su-head' }, head), h('div', { class: 'su-body' }, s.body)]) : h('div', { class: 'su-head' }, head));
    return h('li', { class: `su-step su-${state}`, 'aria-current': n === now ? 'step' : null }, [h('div', { class: 'su-head' }, head), state === 'now' ? h('div', { class: 'su-body' }, s.body) : null]);
  }));
}
const back = (x) => x.h('a', { class: 'su-back', href: root }, [x.icon('prev', 16), 'Set Up']);

/** The part every key shares: put it in Vercel, then redeploy. */
function vercelSteps(x, variable) {
  const { h } = x;
  if (Array.isArray(variable)) return [
    h('ol', { class: 'su-how' }, [
      h('li', {}, ['In Vercel, open Environment Variables for mkc-core and choose Add. ', out(x, `${VERCEL}/settings/environment-variables`, 'Open Vercel')]),
      ...variable.map(([name, what]) => h('li', {}, [`Add one named exactly this, with ${what} as its value:`, copyBox(x, name, 'the name')])),
      h('li', {}, 'For both, tick Sensitive, keep Production ticked, and save.'),
      h('li', {}, ['Then in Deployments, open the ⋯ on the top one and choose Redeploy. They work after that, about two minutes. ', out(x, `${VERCEL}/deployments`, 'Open Deployments')])
    ]),
    h('p', { class: 'hint' }, 'Paste the secret only in Vercel. MKC Core shows whether it’s set, never the secret.')
  ];
  return [
    h('ol', { class: 'su-how' }, [
      h('li', {}, ['In Vercel, open Environment Variables for mkc-core and choose Add. ', out(x, `${VERCEL}/settings/environment-variables`, 'Open Vercel')]),
      h('li', {}, ['Name it exactly:', copyBox(x, variable, 'the name')]),
      h('li', {}, 'Paste the key as the value, tick Sensitive, keep Production ticked, and save.'),
      h('li', {}, ['Then in Deployments, open the ⋯ on the top one and choose Redeploy. A new key works after that, about two minutes. ', out(x, `${VERCEL}/deployments`, 'Open Deployments')])
    ]),
    h('p', { class: 'hint' }, 'Paste the key only in Vercel. MKC Core shows whether it’s set, never the key.')
  ];
}

/* ---------- the menu ---------- */

function home(x, d) {
  const { h } = x;
  const card = (ico, title, text, href, tour) => h('a', { class: 'su-card', href, 'data-tour': tour || null }, [h('span', { class: 'su-ico' }, x.icon(ico, 22)), h('span', {}, [h('b', {}, title), h('span', {}, text)])]);
  const open = [
    ...d.domains.filter((s) => !['verified', 'listed'].includes(s.status)).map((s) => ({ href: `${root}/domain/${s.name}`, title: s.name, text: STATUS[s.status] || s.status })),
    ...d.domains.filter((s) => s.status === 'verified' && !s.senders.length).map((s) => ({ href: `${root}/domain/${s.name}`, title: s.name, text: 'Ready to send, but no brand sends from it' })),
    ...d.accounts.filter((a) => a.key !== 'full').map((a) => ({ href: `${root}/resend/${a.letter}`, title: `Resend account ${a.letter}${a.label ? ` (${a.label})` : ''}`, text: `Key: ${KEY[a.key].toLowerCase()}` })),
    ...d.accounts.flatMap((a) => a.missing.map((m) => ({ href: '#/admin/keys', title: m, text: `Listed under account ${a.letter}, but Resend doesn’t have it there. Check the spelling in Keys and Domains.` }))),
    ...d.systeme.filter((s) => !s.set).map((s) => ({ href: `${root}/systeme/${s.id}`, title: `Systeme.io: ${s.name}`, text: 'Its key isn’t set yet' }))
  ];
  const ready = d.domains.filter((s) => s.status === 'verified' && s.senders.length);
  const line = (o) => h('li', {}, h('a', { href: o.href }, [h('span', {}, [h('b', {}, o.title), h('span', {}, o.text)]), x.icon('next', 18)]));
  return h('div', { class: 'su', 'data-tour': 'admin-setup' }, [
    h('p', { class: 'sub' }, 'Add something new, one step at a time. You can stop anywhere: MKC Core checks what’s done and picks up from there.'),
    h('div', { class: 'su-cards' }, [
      card('mail', 'A Domain', 'So a brand’s email comes from its own address.', `${root}/domain`),
      card('key', 'A Resend Account', d.next ? `The next one is account ${d.next.letter}. Each free account holds ${d.free} domains.` : 'All 26 letters are used.', d.next ? `${root}/resend/${d.next.letter}` : '#/admin/keys'),
      card('spark', 'A Systeme.io Account', 'A new sub-account, and which brands’ contacts go to it.', `${root}/systeme`),
      d.google ? card('calendar', 'Google Calendar', d.google.ready ? 'Set up. Each super admin connects their own in Settings.' : 'Once for MKC Core, so your calendars and My Work stay in step.', `${root}/google`) : null,
      card('link', 'A Website Form', 'A key so a site’s form sends its leads here.', '#/admin/core'),
      card('phone', 'A Phone Line', 'Which Quo lines come in, and who sees each.', '#/inbox/lines'),
      card('orgs', 'An Organization or Brand', 'Its name, logo and portal look.', '#/admin/orgs')
    ]),
    d.back && d.back.length ? h('section', { class: 'card' }, [h('h2', { class: 'has-ico' }, withIcon('funnels', 'Systeme.io accounts', 18)), h('p', { class: 'sub' }, 'Connected ones show their sign-ups and sales in Funnels.'),
      h('ul', { class: 'su-list' }, d.back.map((a) => line({ href: `${root}/systeme/${a.id}`, title: a.name, text: a.on ? `Connected${a.lastEventAt ? ` · last heard from ${x.fmtDate(a.lastEventAt, false)}` : ' · nothing yet'}` : 'Not connected' })))]) : null,
    open.length ? h('section', { class: 'card' }, [h('h2', { class: 'has-ico' }, withIcon('clock', `Not finished (${open.length})`, 18)), h('ul', { class: 'su-list' }, open.map(line))]) : null,
    ready.length ? h('details', { class: 'card su-ready' }, [h('summary', {}, `Domains that send now (${ready.length})`), h('ul', { class: 'su-list' }, ready.map((s) => line({ href: `${root}/domain/${s.name}`, title: s.name, text: `${s.senders.join(', ')} · account ${s.account}` })))]) : null
  ]);
}

/* ---------- a domain ---------- */

function domainPage(body, seq, x, d, name) {
  const { h, fill, field } = x;
  const roomy = d.accounts.filter((a) => a.key === 'full').sort((a, b) => a.used - b.used);
  const box = h('div', { class: 'su' });
  fill(body, box);
  let s = null, timer = null, checks = 0;
  const load = async (op) => { s = await x.api('/api/setup', { method: 'POST', body: { op, domain: name } }); };

  const start = () => {
    const input = h('input', { type: 'text', inputmode: 'url', autocapitalize: 'none', autocomplete: 'off', spellcheck: 'false', value: name, placeholder: 'befortune5.com' });
    const acct = h('select', {}, roomy.map((a) => h('option', { value: a.letter }, `Account ${a.letter}${a.label ? ` (${a.label})` : ''}: ${a.used} of ${d.free} free domains used`)));
    const err = h('p', { class: 'form-err', role: 'alert', hidden: true });
    const go = h('button', { class: 'btn btn-primary', type: 'submit' }, 'Add the Domain');
    const full = roomy.length && roomy[0].used >= d.free;
    fill(box, [back(x), h('h2', {}, 'Add a domain'),
      h('p', { class: 'sub' }, 'MKC Core adds it to one of your Resend accounts and shows the records to copy.'),
      roomy.length ? h('form', { class: 'card su-form', onsubmit: async (e) => {
        e.preventDefault();
        err.hidden = true; go.disabled = true; go.textContent = 'Adding…';
        try { const r = await x.api('/api/setup', { method: 'POST', body: { op: 'domain-add', domain: input.value, letter: acct.value } }); location.hash = `${root}/domain/${r.domain}`; } catch (ex) { err.textContent = (ex && ex.message) || 'That didn’t work. Try again.'; err.hidden = false; go.disabled = false; go.textContent = 'Add the Domain'; }
      } }, [
        field('Domain', input, 'One you own. A part of one works too, like bcm.mambaykanu.com.'),
        field('Resend account', acct, full ? `Every account has its ${d.free} free domains. Add a Resend account first, or move one of these to a paid plan.` : 'The one with the most room is chosen.'),
        err, h('div', { class: 'su-go' }, [go, full && d.next ? h('a', { class: 'btn btn-secondary', href: `${root}/resend/${d.next.letter}` }, 'Add a Resend Account') : null])
      ]) : h('div', { class: 'card' }, [h('p', {}, 'No Resend account here has a key that can add domains. Set one up first, with a Full access key.'), d.next ? h('a', { class: 'btn btn-primary', href: `${root}/resend/${d.next.letter}` }, 'Add a Resend Account') : null])
    ]);
    input.focus({ preventScroll: true });
  };

  const record = (r) => h('li', { class: `su-rec${r.seen ? ' su-seen' : ''}` }, [
    h('div', { class: 'su-rec-top' }, [h('b', {}, `${r.type} record`), r.optional ? h('span', { class: 'hint' }, 'Helps email stay out of spam') : null, h('span', { class: `su-chip ${r.seen ? 'ok' : ''}` }, r.seen ? '✓ Found' : 'Not there yet')]),
    r.seen ? null : h('dl', {}, [
      h('dt', {}, 'Name'), h('dd', {}, copyBox(x, r.short, `the name of the ${r.type} record`)),
      h('dt', {}, 'Value'), h('dd', {}, copyBox(x, r.value, `the value of the ${r.type} record`)),
      r.priority !== null ? h('dt', {}, 'Priority') : null, r.priority !== null ? h('dd', {}, copyBox(x, String(r.priority), 'the priority')) : null
    ])
  ]);

  const senderForm = () => {
    const nameIn = h('input', { type: 'text', maxlength: 80, placeholder: 'Fortune 5 Agency' });
    const covers = h('select', {}, [h('option', { value: '' }, 'Neither: chosen by hand'), ...d.orgs.map((o) => h('option', { value: `o:${o.id}` }, `${o.name} (whole organization)`)), ...d.branches.map((b) => h('option', { value: `b:${b.id}` }, b.name))]);
    const fromName = h('input', { type: 'text', maxlength: 80, placeholder: 'Pia at Fortune 5' });
    const user = h('input', { type: 'text', maxlength: 64, value: 'pia', autocapitalize: 'none', spellcheck: 'false', 'aria-label': 'The part before the @' });
    const err = h('p', { class: 'form-err', role: 'alert', hidden: true });
    covers.addEventListener('change', () => { const t = covers.selectedOptions[0].textContent.replace(/ \(whole organization\)$/, ''); if (covers.value && !nameIn.value) nameIn.value = t; if (covers.value && !fromName.value) fromName.value = `Pia at ${t}`; });
    return h('form', { class: 'su-form', onsubmit: async (e) => {
      e.preventDefault(); err.hidden = true;
      try {
        await x.api('/api/keys', { method: 'POST', body: { op: 'brand-save', name: nameIn.value, fromName: fromName.value, fromEmail: `${user.value.trim()}@${s.domain}`, replyTo: '', mailingAddress: '', isDefault: false, organizationId: covers.value.startsWith('o:') ? covers.value.slice(2) : null, branchId: covers.value.startsWith('b:') ? covers.value.slice(2) : null } });
        x.toast('Sender saved.'); await load('domain'); draw();
      } catch (ex) { err.textContent = (ex && ex.message) || 'That didn’t save.'; err.hidden = false; }
    } }, [
      field('Used for clients of', covers), field('Brand', nameIn), field('Sender name', fromName),
      h('label', { class: 'field' }, [h('span', { class: 'wk-label' }, 'Sends from'), h('span', { class: 'su-at' }, [user, h('span', {}, `@${s.domain}`)])]),
      h('p', { class: 'hint' }, 'Replies go to whoever sent the email until you give the brand an inbox in Keys and Domains.'),
      err, h('div', { class: 'su-go' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save the Sender'))
    ]);
  };

  const check = async (quiet) => {
    try { await load('domain-check'); if (!x.stale(seq)) draw(); if (!quiet) x.toast(s.status === 'verified' ? `${s.domain} can send.` : 'Checked. Not all of it is there yet.'); } catch (e) { if (!quiet) x.fail(e); }
  };
  // While its page is open: look again each half minute, for ten minutes.
  const again = () => { clearTimeout(timer); if (s.status === 'verified' || s.status === 'none' || s.status === 'listed' || checks >= 20) return; timer = setTimeout(async () => { if (x.stale(seq)) return; checks++; if (document.hidden) { again(); return; } await check(true); }, 30000); };

  function draw() {
    const need = s.records.filter((r) => !r.optional), found = need.filter((r) => r.seen).length;
    const verified = ['verified', 'listed'].includes(s.status);
    const host = s.dns && s.dns.host;
    const steps = [
      { title: 'Add it to Resend', done: true, said: s.account ? `Account ${s.account.letter}${s.account.label ? ` (${s.account.label})` : ''}` : '' },
      { title: 'Copy the records to its DNS', done: verified || (need.length > 0 && found === need.length), said: verified ? 'All there' : `${found} of ${need.length} found`, body: [
        h('p', {}, !s.dns ? 'Nothing answers for this domain. Check that it’s bought and spelled right.' : host ? `Its DNS is at ${host}. Find ${s.dns.zone} there and open its DNS.` : `Its DNS is at ${s.dns.servers.join(' and ')}.`),
        h('div', { class: 'su-go' }, [host ? out(x, HOST_URL[host], `Open ${host}`) : null, s.resendId ? out(x, `https://resend.com/domains/${s.resendId}`, 'Open in Resend') : null]),
        host === 'GoDaddy' ? h('p', { class: 'su-tip' }, ['Fastest: in Resend, choose ', h('b', {}, 'Auto Configure'), '. It signs in to GoDaddy and adds everything for you. Or add each record below by hand.']) : null,
        h('ul', { class: 'su-recs' }, s.records.map(record))
      ] },
      { title: 'Resend checks it', done: verified, said: verified ? 'Verified' : STATUS[s.status] || s.status, body: [h('p', {}, 'This often takes about 15 minutes after the records are in. This page looks again by itself; you can also leave and come back.')] },
      { title: 'Choose who clients see', done: s.senders.length > 0, said: s.senders.map((b) => b.from).join(', '), body: s.senders.length ? null : senderForm() },
      { title: 'Send yourself a test', done: false, body: s.senders.map((b) => h('div', { class: 'su-go' }, [h('button', { class: 'btn btn-primary', type: 'button', onclick: async (e) => {
        const t = e.currentTarget; t.disabled = true;
        try { const r = await x.api('/api/setup', { method: 'POST', body: { op: 'domain-test', slug: b.slug } }); x.toast(`Sent to ${r.sent}.`); } catch (ex) { x.fail(ex); }
        t.disabled = false;
      } }, `Send a Test as ${b.name}`)])) }
    ];
    fill(box, [back(x), h('div', { class: 'su-title' }, [h('h2', {}, s.domain), h('span', { class: `su-chip ${verified ? 'ok' : ''}` }, STATUS[s.status] || s.status)]),
      stepList(x, steps),
      verified ? null : h('div', { class: 'su-go' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: async (e) => { const b = e.currentTarget; b.disabled = true; b.textContent = 'Checking…'; await check(false); } }, 'Check Now'))
    ]);
    again();
  }

  if (!name) return start();
  fill(box, h('div', { class: 'loading' }, 'Looking it up…'));
  return load('domain').then(() => { if (x.stale(seq)) return; if (s.status === 'none') start(); else draw(); }).catch((e) => { if (!x.stale(seq)) x.showError(box, e); });
}

/* ---------- a Resend account ---------- */

function resendPage(body, x, d, letter) {
  const { h, fill, field } = x;
  const a = d.accounts.find((r) => r.letter === letter);
  if (!a && !(d.next && d.next.letter === letter)) { location.hash = root; return; }
  const row = a || { letter, label: '', notes: '', variable: d.next.variable, key: 'none', used: 0, domains: [], listed: false };
  const label = h('input', { type: 'text', maxlength: 80, value: row.label, placeholder: 'MCO brands' });
  const notes = h('input', { type: 'text', maxlength: 500, value: row.notes, placeholder: 'Signed up with admin@…' });
  const save = h('form', { class: 'su-form', onsubmit: async (e) => { e.preventDefault(); try { await x.api('/api/setup', { method: 'POST', body: { op: 'account-save', letter, label: label.value, notes: notes.value } }); x.toast('Saved.'); x.renderApp(); } catch (ex) { x.fail(ex); } } }, [
    field('What it’s for', label), field('Which login owns it', notes, 'So whoever comes next can find it. Never a password.'), h('div', { class: 'su-go' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save'))]);
  const works = row.key === 'full';
  fill(body, h('div', { class: 'su' }, [back(x), h('div', { class: 'su-title' }, [h('h2', {}, `Resend account ${letter}`), h('span', { class: `su-chip ${works ? 'ok' : ''}` }, KEY[row.key])]),
    stepList(x, [
      { title: 'Make the account', done: row.listed, said: row.label || (row.listed ? 'On the list' : ''), body: [h('p', {}, ['Sign up at Resend with an email you can always open, then note here what it’s for. ', out(x, 'https://resend.com/signup', 'Open Resend')]), save] },
      { title: 'Make its key', done: works, body: [h('p', {}, ['In Resend, open API Keys and choose Create API Key. Name it MKC Core and give it ', h('b', {}, 'Full access'), ', so MKC Core can add and check domains for you. Copy it; Resend shows it once.']), h('div', { class: 'su-go' }, out(x, 'https://resend.com/api-keys', 'Open API Keys'))], open: row.listed },
      { title: 'Put the key in Vercel', done: works, said: works ? row.variable : '', body: [row.key === 'sending' ? h('p', { class: 'su-tip' }, 'A key is set, but it can only send. Make one with Full access and save it over this one.') : row.key === 'wrong' ? h('p', { class: 'su-tip' }, 'A key is set, but Resend doesn’t accept it. Make a new one and save it over this one.') : null, ...vercelSteps(x, row.variable), h('div', { class: 'su-go' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => x.renderApp() }, 'Check the Key'))], open: row.listed },
      { title: 'Add its first domain', done: row.used > 0, said: row.domains.join(', '), body: [h('div', { class: 'su-go' }, h('a', { class: 'btn btn-primary', href: `${root}/domain` }, 'Add a Domain'))] }
    ]),
    row.listed && works ? h('details', { class: 'card su-ready' }, [h('summary', {}, 'What it’s for, and who owns it'), save]) : null
  ]));
}

/* ---------- a Systeme.io sub-account ---------- */

const EVENTS = 'Contact created, Contact tag added, Contact tag removed, Opt-In, New sale and Sale canceled';
/** What happens there, shown here (lib/systeme-hook.js): Connect and Disconnect, for MKC's own accounts only. */
function comesBack(x, d, a) {
  const { h, fill } = x;
  const box = h('section', { class: 'card su-back-in', 'data-tour': 'setup-systeme-connect' });
  const send = (body) => x.api('/api/setup', { method: 'POST', body: { id: a.id, ...body } });
  const main = a.id === 'MAIN';
  // Made for this connection and shown this once: closing the page is the end of them.
  const once = (hand) => fill(box, [h('h2', {}, 'Paste these in Systeme.io'), h('p', { class: 'su-tip' }, 'They’re shown this once. If you leave before pasting them, choose Disconnect and start again.'),
    h('ol', { class: 'su-how' }, [
      h('li', {}, [`In Systeme.io, inside ${a.name}, open Settings, then Webhooks, and choose Create. `, out(x, 'https://systeme.io/dashboard', 'Open Systeme.io')]),
      h('li', {}, ['Name it:', copyBox(x, 'MKC Core', 'the name')]), h('li', {}, ['The address:', copyBox(x, hand.url, 'the address')]), h('li', {}, ['The secret:', copyBox(x, hand.secret, 'the secret')]),
      h('li', {}, `Tick these events: ${EVENTS}. Then save.`)
    ]), h('div', { class: 'su-go' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => x.renderApp() }, 'I’ve Saved It'))]);
  const connect = (byHand) => x.modal({
    title: `Connect ${a.name}?`, submitLabel: 'Connect',
    body: [h('p', {}, byHand ? 'MKC Core makes an address and a secret for you to paste in Systeme.io. They’re shown once.' : 'MKC Core adds a webhook named MKC Core in that account. Nothing else changes there.'),
      h('p', {}, main ? 'From this account, only UnyBase’s sales are shown. UnyBase keeps looking after its customers.' : 'From then on, new sign-ups, sales and cancellations show in Funnels. A sign-up records a yes to email for its brand only. Nobody gets a message because of it.')],
    onSubmit: async () => { const r = await send({ op: 'systeme-connect', byHand }); if (r.byHand) once(r.byHand); else { x.toast(`${a.name} is connected.`); x.renderApp(); } }
  });
  const disconnect = () => x.modal({
    title: `Disconnect ${a.name}?`, sub: 'New events stop right away. What came in stays.', body: [], submitLabel: 'Disconnect', submitClass: 'btn-danger',
    onSubmit: async () => { const r = await send({ op: 'systeme-disconnect' }); x.toast(r.left ? 'Disconnected here. Also remove the webhook named MKC Core in Systeme.io (Settings, Webhooks).' : 'Disconnected, and its webhook is gone from Systeme.io.', 'ok', 9000); x.renderApp(); }
  });
  const btn = (label, onclick, kind = 'btn-secondary') => h('button', { class: `btn ${kind}`, type: 'button', onclick }, label);
  fill(box, [
    h('div', { class: 'su-title' }, [h('h2', {}, 'Sign-ups and sales, back here'), h('span', { class: `su-chip ${a.on ? 'ok' : ''}` }, a.on ? 'Connected' : 'Not connected')]),
    ...(!a.ready ? [h('p', { class: 'sub' }, 'This switches on once its database change is applied.')] : a.on ? [
      h('p', {}, a.lastEventAt ? `Last heard from it ${x.fmtDate(a.lastEventAt)}.` : 'Nothing has come in yet. Sign up once on one of its pages to try it.'),
      a.how === 'hand' && !a.lastEventAt ? h('p', { class: 'hint' }, 'Connected by hand: it works once the webhook is saved in Systeme.io.') : null,
      a.checkedAt ? h('p', { class: 'hint' }, `Checked ${x.fmtDate(a.checkedAt)}: ${a.checkNote || 'All in step.'}`) : a.key ? h('p', { class: 'hint' }, 'Each night MKC Core also looks for unsubscribes and missed sign-ups there.') : h('p', { class: 'hint' }, `With no key set (${a.variable}), there’s no nightly check.`),
      h('div', { class: 'su-go' }, [main ? null : h('a', { class: 'btn btn-secondary', href: '#/funnels' }, 'Open Funnels'), btn('Disconnect', disconnect)])
    ] : [
      h('p', {}, main ? 'Shows UnyBase’s sales in Funnels, and nothing more.' : 'Connect it, and new sign-ups, sales and cancellations show in Funnels.'),
      a.disconnectedAt ? h('p', { class: 'hint' }, `Disconnected ${x.fmtDate(a.disconnectedAt)}. What came in before is kept.`) : null,
      h('div', { class: 'su-go' }, [a.key ? btn('Connect', () => connect(false), 'btn-primary') : null, btn('Connect by Hand', () => connect(true), a.key ? 'btn-link' : 'btn-primary')]),
      a.key ? null : h('p', { class: 'hint' }, `By hand, because MKC Core has no key for this account.${main ? ' It doesn’t need one.' : ''}`)
    ])
  ]);
  return box;
}

function systemePage(body, x, d, id) {
  const { h, fill, field } = x;
  const mine = (d.back || []).find((a) => a.id === id) || null;
  // The main account sends nothing here and gets nothing from here, so it has only this.
  if (id === 'MAIN' && mine) { fill(body, h('div', { class: 'su' }, [back(x), h('h2', {}, `Systeme.io: ${mine.name}`), comesBack(x, d, mine)])); return; }
  const row = d.systeme.find((s) => s.id === id) || null;
  if (id && !row) { location.hash = root; return; }
  const custom = !row || row.custom;
  const name = h('input', { type: 'text', maxlength: 80, value: row ? row.name : '', placeholder: 'MCO' });
  const picked = new Set(row ? row.brands.map((b) => b.key) : []);
  const boxes = h('div', { class: 'su-brands' }, d.brands.map((b) => { const c = h('input', { type: 'checkbox', checked: picked.has(b.key) || null, onchange: () => (c.checked ? picked.add(b.key) : picked.delete(b.key)) }); return h('label', { class: 'check-row' }, [c, ` ${b.name}`]); }));
  const err = h('p', { class: 'form-err', role: 'alert', hidden: true });
  const form = custom ? h('form', { class: 'su-form', onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    try { const r = await x.api('/api/setup', { method: 'POST', body: { op: 'systeme-save', id: row ? row.id : '', name: name.value, brands: [...picked] } }); x.toast('Saved.'); if (row) x.renderApp(); else location.hash = `${root}/systeme/${r.id}`; } catch (ex) { err.textContent = (ex && ex.message) || 'That didn’t save.'; err.hidden = false; }
  } }, [field('Sub-account', name, 'As Systeme.io shows it.'), h('div', { class: 'field' }, [h('span', { class: 'wk-label' }, 'Brands whose contacts go there'), boxes, h('p', { class: 'hint' }, 'None ticked: they stay with Jump Tech Group’s. You can change this later.')]), err, h('div', { class: 'su-go' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Save'))]) : null;
  const said = h('p', { class: 'hint', role: 'status' });
  const test = h('button', { class: 'btn btn-secondary', type: 'button', onclick: async () => { test.disabled = true; said.textContent = 'Asking Systeme.io…'; try { const r = await x.api('/api/setup', { method: 'POST', body: { op: 'systeme-check', id } }); said.textContent = r.ok ? '✓ The key works. Contacts can go there.' : r.why; } catch (e) { said.textContent = (e && e.message) || 'That didn’t work.'; } test.disabled = false; } }, 'Check the Key');
  fill(body, h('div', { class: 'su' }, [back(x), h('div', { class: 'su-title' }, [h('h2', {}, row ? `Systeme.io: ${row.name}` : 'Add a Systeme.io account'), row ? h('span', { class: `su-chip ${row.set ? 'ok' : ''}` }, row.set ? 'Key set' : 'No key yet') : null]),
    stepList(x, [
      { title: 'Name it, and its brands', done: Boolean(row), said: row ? row.brands.map((b) => b.name).join(', ') || 'No brands yet' : '', body: form ? [h('p', {}, 'Make the sub-account in Systeme.io first, from your main account.'), form] : null },
      { title: 'Make its key', done: Boolean(row && row.set), body: [h('p', {}, ['Switch into this sub-account in Systeme.io, then open Settings and Public API keys, and create one named MKC Core. ', h('b', {}, 'Not from the main account:'), ' that key would put contacts in the wrong place.']), h('div', { class: 'su-go' }, out(x, 'https://systeme.io/dashboard', 'Open Systeme.io'))], open: Boolean(row) },
      { title: 'Put the key in Vercel', done: Boolean(row && row.set), said: row && row.set ? row.variable : '', body: row ? vercelSteps(x, row.variable) : null, open: Boolean(row) },
      { title: 'Check it', done: false, body: row ? [h('div', { class: 'su-go' }, test), said] : null, open: Boolean(row) }
    ]),
    mine ? comesBack(x, d, mine) : null,
    row && row.custom ? h('div', { class: 'su-go' }, h('button', { class: 'btn btn-link', type: 'button', onclick: () => x.modal({ title: `Take ${row.name} off?`, sub: 'Its brands’ contacts go back to where they went before. Nothing changes in Systeme.io, and its key stays in Vercel until you remove it there.', body: [], submitLabel: 'Take It Off', submitClass: 'btn-danger', onSubmit: async () => { await x.api('/api/setup', { method: 'POST', body: { op: 'systeme-delete', id: row.id } }); location.hash = root; } }) }, 'Take It Off')) : null
  ]));
}

/* ---------- Google Calendar ---------- */

/** MKC Core's own app at Google, made once. Nothing can be read back from Google before the first person connects, so the steps before Vercel show done together. */
function googlePage(body, x, d) {
  const { h, fill } = x;
  const g = d.google, done = g.ready, console_ = 'https://console.cloud.google.com';
  const list = (items) => h('ol', { class: 'su-how' }, items.map((i) => h('li', {}, i)));
  const steps = [
    { title: 'Make a project at Google', done, open: true, body: [h('p', {}, ['Sign in with the Google account that owns your calendars, name the project ', h('b', {}, 'MKC Core'), ', and create it. It’s free.']), h('div', { class: 'su-go' }, out(x, `${console_}/projectcreate`, 'Open Google Cloud'))] },
    { title: 'Turn on the Calendar API', done, open: true, body: [h('p', {}, 'Check that MKC Core is the project at the top of the page, then choose Enable.'), h('div', { class: 'su-go' }, out(x, `${console_}/apis/library/calendar-json.googleapis.com`, 'Open the Calendar API'))] },
    { title: 'Say what the app is', done, open: true, body: [
      list([
        ['Choose Get started, and name the app:', copyBox(x, 'MKC Core', 'the app’s name')],
        ['Pick your own email for support and contact, and ', h('b', {}, 'External'), ' for the audience.'],
        ['On Branding, fill in the home page:', copyBox(x, g.site, 'the home page')],
        ['Then the privacy policy:', copyBox(x, `${g.site}/privacy.html`, 'the privacy policy address')],
        ['And under Authorized domains, unless it’s there already:', copyBox(x, g.site.replace(/^https:\/\/(?:[^.]+\.)?([^.]+\.[^.]+)$/, '$1'), 'the domain')]
      ]), h('div', { class: 'su-go' }, out(x, `${console_}/auth/branding`, 'Open Branding'))] },
    { title: 'Publish it', done, open: true, body: [h('p', {}, ['On Audience, choose ', h('b', {}, 'Publish app'), ' and confirm, so it says In production. Left in Testing, Google ends the connection every seven days.']), h('p', { class: 'su-tip' }, 'If the button is grey, something on Branding is still empty. You don’t need to send it for verification: that’s for apps strangers use.'), h('div', { class: 'su-go' }, out(x, `${console_}/auth/audience`, 'Open Audience'))] },
    { title: 'Make its sign-in', done, open: true, body: [
      list([
        ['Choose Create client, then ', h('b', {}, 'Web application'), ', and name it MKC Core.'],
        ['Under Authorized redirect URIs, add this one exactly:', copyBox(x, g.callback, 'the redirect address')],
        'Choose Create. Google shows a Client ID and a Client secret: keep that window open for the next step.'
      ]), h('div', { class: 'su-go' }, out(x, `${console_}/auth/clients`, 'Open Clients'))] },
    { title: 'Put both in Vercel', done, open: true, said: done ? 'Both are set' : '', body: [...vercelSteps(x, [['GOOGLE_CLIENT_ID', 'the Client ID'], ['GOOGLE_CLIENT_SECRET', 'the Client secret']]), h('div', { class: 'su-go' }, h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => x.renderApp() }, 'Check Again'))] },
    { title: 'Connect your calendar', done: false, body: [h('p', {}, 'Each super admin connects their own, and chooses which calendars take part.'), h('div', { class: 'su-go' }, h('a', { class: 'btn btn-primary', href: '#/profile/settings/calendars' }, 'Open Calendars'))] }
  ];
  fill(body, h('div', { class: 'su', 'data-tour': 'setup-google' }, [back(x), h('div', { class: 'su-title' }, [h('h2', {}, 'Google Calendar'), h('span', { class: `su-chip ${done ? 'ok' : ''}` }, done ? 'Set up' : 'Not set up yet')]),
    h('p', { class: 'sub' }, 'Once for the whole of MKC Core, about ten minutes. Easiest on a computer.'), stepList(x, steps)]));
}
