import { esc } from './core.js';

/* Client emails, in the organization's colours, with "Powered by Frontrow"
 * underneath. Shared by Frontrow and MKC Core (copied). Table layout
 * and inline styles because email clients ignore most CSS. */

const HEX = /^#[0-9a-f]{6}$/i;

function site(env = process.env) {
  return (env.FRONTROW_URL || 'https://frontrow.mkcworkspace.com').replace(/\/$/, '');
}

function layout(org, inner, env) {
  const b = (org && org.branding) || {};
  const ink = HEX.test(b.ink || '') ? b.ink : '#15161D';
  const logoPath = b.logo_on_dark || '';
  const logo = /^\/assets\//.test(logoPath) ? `${site(env)}${logoPath}` : (/^https:\/\//.test(logoPath) ? logoPath : '');
  const head = logo
    ? `<img src="${esc(logo)}" height="40" alt="${esc(org.name)}" style="display:block;border:0;height:40px;width:auto">`
    : `<span style="font:bold 20px Arial,sans-serif;color:#ffffff">${esc(org ? org.name : 'Frontrow')}</span>`;
  return `<!doctype html><html><body style="margin:0;background:#F4F2EE;font-family:Arial,Helvetica,sans-serif;color:#1F2937">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F2EE;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:540px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:${ink};padding:22px 28px">${head}</td></tr>
<tr><td style="padding:28px">${inner}</td></tr></table>
<p style="font-size:12px;color:#6B7280;margin:16px 0 0">Powered by <a href="${esc(site(env))}" style="color:#6B7280">Frontrow</a></p>
</td></tr></table></body></html>`;
}

function button(org, url, label) {
  const b = (org && org.branding) || {};
  const accent = HEX.test(b.accent || '') ? b.accent : '#15161D';
  return `<p style="margin:0 0 24px"><a href="${esc(url)}" style="display:inline-block;background:${accent};color:#ffffff;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 26px;border-radius:999px">${esc(label)}</a></p>
<p style="margin:0 0 6px;font-size:13px;line-height:1.5;color:#6B7280">If the button doesn’t work, copy this link into your browser:</p>
<p style="margin:0 0 22px;font-size:13px;line-height:1.5;word-break:break-all"><a href="${esc(url)}" style="color:#374151">${esc(url)}</a></p>`;
}

const h1 = (t) => `<h1 style="margin:0 0 12px;font-size:22px;line-height:1.3;color:#111827">${esc(t)}</h1>`;
const p = (t) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#374151">${t}</p>`;
const small = (t) => `<p style="margin:0;font-size:12px;line-height:1.5;color:#6B7280">${t}</p>`;

export function setupEmail({ org, url, name, invitedBy, days }, env) {
  const when = days ? `${days} days` : '60 minutes';
  const subject = `Set up your ${org.name} client portal`;
  const inner = h1(name ? `Welcome, ${name.split(' ')[0]}` : 'Welcome') +
    p(`${invitedBy ? `${esc(invitedBy)} has invited you to` : 'Here’s your link to set up'} the ${esc(org.name)} client portal — one place for updates, tasks and guides from your team.`) +
    p('Choose a password and you’re in.') +
    button(org, url, 'Set up my account') +
    small(`The link works once and expires in ${when}. Didn’t expect this? You can ignore it — nothing happens until the link is used.`);
  const text = `Set up your ${org.name} client portal\n\nChoose a password here (the link works once and expires in ${when}):\n${url}`;
  return { subject, html: layout(org, inner, env), text };
}

export function resetEmail({ org, url }, env) {
  const subject = `Reset your ${org.name} portal password`;
  const inner = h1('Reset your password') +
    p(`Someone asked to reset the password for your ${esc(org.name)} client portal account.`) +
    button(org, url, 'Choose a new password') +
    small('The link works once and expires in 60 minutes. If it wasn’t you, ignore this email — your password stays the same.');
  const text = `Reset your ${org.name} portal password:\n${url}\n\nThe link works once and expires in 60 minutes. If it wasn't you, ignore this email.`;
  return { subject, html: layout(org, inner, env), text };
}

/** One-click sign-in: no password needed. */
export function signinEmail({ org, url }, env) {
  const subject = `Your ${org.name} portal sign-in link`;
  const inner = h1('Sign in to your portal') +
    p(`Tap the button to sign in to your ${esc(org.name)} client portal. No password needed.`) +
    button(org, url, 'Sign in') +
    small('The link works once and expires in 15 minutes. If you didn’t ask for it, ignore this email.');
  const text = `Sign in to your ${org.name} client portal:\n${url}\n\nThe link works once and expires in 15 minutes. If you didn't ask for it, ignore this email.`;
  return { subject, html: layout(org, inner, env), text };
}

export function requestEmail({ org, url }, env) {
  const name = org ? org.name : 'Frontrow';
  const subject = `Confirm your ${name} portal access request`;
  const inner = h1('We couldn’t find an active account') +
    p(`There’s no active client account for this email at ${esc(name)} yet. If you’d like access, confirm your request and your team will be in touch.`) +
    button(org, url, 'Request access') +
    small('The link expires in 24 hours. Didn’t ask for this? Ignore this email and nothing will happen.');
  const text = `There's no active client account for this email at ${name} yet. To request access, open:\n${url}\n\nThe link expires in 24 hours.`;
  return { subject, html: layout(org, inner, env), text };
}

/** Sent once, when a contact first sets their password. */
export function welcomeEmail({ org, portalUrl, name }, env) {
  const subject = `You’re all set — put ${org.name} on your home screen`;
  const step = (n, t) => `<tr><td style="width:28px;vertical-align:top;padding:0 0 10px"><span style="display:inline-block;width:22px;height:22px;border-radius:11px;background:#EEF0F4;color:#111827;font:bold 12px/22px Arial,sans-serif;text-align:center">${n}</span></td><td style="padding:0 0 10px;font-size:15px;line-height:1.5;color:#374151">${t}</td></tr>`;
  const inner = h1(name ? `You’re all set, ${name.split(' ')[0]}` : 'You’re all set') +
    p(`Your ${esc(org.name)} client portal is ready. Sign in any time at:`) +
    p(`<a href="${esc(portalUrl)}" style="color:#111827;font-weight:bold">${esc(portalUrl.replace(/^https:\/\//, ''))}</a>`) +
    `<h2 style="margin:24px 0 10px;font-size:17px;color:#111827">Add it to your phone like an app</h2>` +
    `<p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#111827">iPhone or iPad (Safari)</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 14px">${step(1, 'Open your portal link in <b>Safari</b> and sign in.')}${step(2, 'Tap the <b>Share</b> button (the square with an arrow).')}${step(3, 'Choose <b>Add to Home Screen</b>, then <b>Add</b>.')}</table>` +
    `<p style="margin:0 0 8px;font-size:14px;font-weight:bold;color:#111827">Android (Chrome)</p>` +
    `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 18px">${step(1, 'Open your portal link in <b>Chrome</b> and sign in.')}${step(2, 'Tap the <b>⋮</b> menu in the top corner.')}${step(3, 'Choose <b>Install app</b> or <b>Add to Home screen</b>.')}</table>` +
    small('The icon opens your portal full-screen, and you stay signed in for 30 days.');
  const text = `You're all set. Your ${org.name} client portal: ${portalUrl}

Add it to your phone like an app:
iPhone (Safari): open the link, tap Share, then Add to Home Screen.
Android (Chrome): open the link, tap the ⋮ menu, then Install app or Add to Home screen.`;
  return { subject, html: layout(org, inner, env), text };
}

/** "Here's your client portal": sent from MKC Core's Templates & Prompts when
 *  someone on the team invites a person by email (frontrow-manager/lib/templates.js). */
export function inviteText({ org, portalUrl, name, sender }) {
  const hello = name ? `Hi ${String(name).trim().split(/\s+/)[0]},` : 'Hello,';
  return `${hello} here's your ${org.name} client portal: ${portalUrl}\n\nEnter your email there and we'll email you a sign-in link. No password needed. If it says there's no account for your email yet, ask for access on that page and we'll approve it.${sender ? `\n\n${sender}` : ''}`;
}
export function inviteEmail({ org, portalUrl, name, sender }, env) {
  const subject = `Your ${org.name} client portal`;
  const hello = name ? `Hi ${String(name).trim().split(/\s+/)[0]},` : 'Hello,';
  const inner = h1(`Your ${org.name} client portal`) +
    p(`${esc(hello)} ${sender ? `${esc(sender)} at ${esc(org.name)}` : esc(org.name)} has a client portal for you: your updates, tasks and reports in one place.`) +
    button(org, portalUrl, 'Open your portal') +
    p('Enter your email there and we’ll email you a sign-in link. No password needed.') +
    small('If it says there’s no account for your email yet, ask for access on that page and your team will approve it.');
  return { subject, html: layout(org, inner, env), text: inviteText({ org, portalUrl, name, sender }) };
}

const TYPE_WORDS = { update: 'update', task: 'task for you', guide: 'guide', report: 'report', meeting: 'meeting recap' };
const quote = (t) => `<div style="margin:0 0 18px;padding:14px 16px;background:#F6F7F9;border-radius:10px;font-size:15px;line-height:1.6;color:#374151;white-space:pre-wrap">${esc(t)}</div>`;

/** "New from your team": sent when an update is published (each person who
 *  chose an email for every update). `message` is the team's optional note. */
export function updateEmail({ org, companyName, update, message, sender, portalUrl }, env) {
  const kind = TYPE_WORDS[update.type] || 'update';
  const subject = update.type === 'task' ? `Action needed: ${update.title}` : `New ${kind}: ${update.title}`;
  const inner = h1(update.title) +
    p(`${sender ? `${esc(sender)} has` : `Your ${esc(org.name)} team has`} shared a new ${esc(kind)}${companyName ? ` for ${esc(companyName)}` : ''}.`) +
    (message ? quote(message) : '') +
    (update.summary ? p(esc(update.summary)) : '') +
    button(org, portalUrl, update.type === 'task' ? 'See what’s needed' : 'Open your portal') +
    small('You get this email because you have a client portal. To get a weekly summary instead, or no emails, open your portal and choose under Email me.');
  const text = `${update.title}

${sender || `Your ${org.name} team`} shared a new ${kind}${companyName ? ` for ${companyName}` : ''}.
${message ? `\n${message}\n` : ''}${update.summary ? `\n${update.summary}\n` : ''}
Open your portal: ${portalUrl}

To get a weekly summary instead, or no emails, open your portal and choose under Email me.`;
  return { subject, html: layout(org, inner, env), text };
}

/** One step of a client's site request. Fixed wording: never what the client wrote (lib/request-kit.js). */
export function siteRequestEmail({ org, title, lines, label, url }, env) {
  const inner = h1(title) + lines.map((l) => p(esc(l))).join('') + button(org, url, label) +
    small('You get this email because you asked for a change to your website. To stop these, open your portal, then Settings.');
  return { subject: title, html: layout(org, inner, env), text: `${title}\n\n${lines.join('\n\n')}\n\n${label}: ${url}\n\nTo stop these, open your portal, then Settings.` };
}

/** New pieces in an account's portfolio, for people who chose an email for every update.
 *  items: [{ title, kind }]; kinds: lib/portfolio-view.js KINDS, for the words. */
export function portfolioEmail({ org, companyName, items, portalUrl, kinds = [] }, env) {
  const word = (k) => ((kinds.find((x) => x.id === k) || {}).label || 'Work');
  const n = items.length;
  const subject = `New in your portfolio: ${n} ${n === 1 ? 'piece' : 'pieces'} of work${companyName ? ` for ${companyName}` : ''}`;
  const shown = items.slice(0, 12);
  const rows = shown.map((i) => `<tr><td style="padding:10px 0;border-top:1px solid #E5E7EB"><p style="margin:0 0 2px;font-size:12px;color:#6B7280;text-transform:uppercase;letter-spacing:.04em">${esc(word(i.kind))}</p><p style="margin:0;font-size:15px;color:#15161D;font-weight:600">${esc(i.title)}</p></td></tr>`).join('');
  const more = n > shown.length ? p(`And ${n - shown.length} more.`) : '';
  const inner = h1('New in your portfolio') +
    p(`Your ${esc(org.name)} team added ${n} ${n === 1 ? 'piece' : 'pieces'} of work to ${companyName ? `${esc(companyName)}’s` : 'your'} portfolio.`) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px">${rows}</table>` + more +
    button(org, portalUrl, 'See your portfolio') +
    small('You get this email because you have a client portal. To get a weekly summary instead, or no emails, open your portal and choose under Email me.');
  const text = `New in your portfolio\n\nYour ${org.name} team added ${n} ${n === 1 ? 'piece' : 'pieces'} of work${companyName ? ` for ${companyName}` : ''}:\n\n${shown.map((i) => `- ${word(i.kind)}: ${i.title}`).join('\n')}${n > shown.length ? `\n- and ${n - shown.length} more` : ''}\n\nSee your portfolio: ${portalUrl}`;
  return { subject, html: layout(org, inner, env), text };
}

/** The weekly summary, for people who chose it. items: [{title, summary, type, companyName}];
 *  portfolio: [{ companyName, count }] pieces added to portfolios that week. */
export function digestEmail({ org, items, portalUrl, portfolio = [] }, env) {
  const added = portfolio.reduce((s, x) => s + x.count, 0);
  const total = items.length + added;
  const subject = `Your week with ${org.name}: ${total} new ${total === 1 ? 'item' : 'items'}`;
  const rows = items.map((u) => `<tr><td style="padding:12px 0;border-top:1px solid #E5E7EB"><p style="margin:0 0 4px;font-size:12px;color:#6B7280;text-transform:uppercase;letter-spacing:.04em">${esc(TYPE_WORDS[u.type] || 'update')}${u.companyName ? ` · ${esc(u.companyName)}` : ''}</p><p style="margin:0 0 4px;font-size:16px;font-weight:bold;color:#111827">${esc(u.title)}</p>${u.summary ? `<p style="margin:0;font-size:14px;line-height:1.5;color:#374151">${esc(u.summary)}</p>` : ''}</td></tr>`).join('');
  const work = portfolio.filter((x) => x.count > 0).map((x) => `${x.count} ${x.count === 1 ? 'piece' : 'pieces'} of work${x.companyName ? ` for ${x.companyName}` : ''}`);
  const inner = h1('This week from your team') +
    (rows ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${rows}</table>` : '') +
    (work.length ? p(`New in your portfolio: ${esc(work.join(', '))}.`) : '') +
    button(org, portalUrl, 'Open your portal') +
    small('You chose a weekly summary. To get an email for every update, or none, open your portal and choose under Email me.');
  const text = `This week from your team:\n\n${items.map((u) => `- ${u.title}${u.summary ? `: ${u.summary}` : ''}`).join('\n')}${work.length ? `\n- New in your portfolio: ${work.join(', ')}` : ''}\n\nOpen your portal: ${portalUrl}`;
  return { subject, html: layout(org, inner, env), text };
}

/** Plain emails to the MKC team (replies, tasks done, reminders, reviews). */
export function staffEmail({ title, intro, lines = [], url, label = 'Open MKC Core' }, env) {
  const team = { name: 'MKC Core', branding: { ink: '#15161D', accent: '#15161D' } };
  const list = lines.length ? `<ul style="margin:0 0 18px;padding-left:20px;font-size:15px;line-height:1.6;color:#374151">${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : '';
  const inner = h1(title) + (intro ? p(esc(intro)) : '') + list + (url ? button(team, url, label) : '');
  const text = `${title}\n\n${intro || ''}\n${lines.map((l) => `- ${l}`).join('\n')}\n\n${url || ''}`;
  return { subject: title, html: layout(team, inner, env), text };
}

// Client emails come from the client app's address (Frontrow's FROM_EMAIL).
// The Manager sends team sign-in links from its own FROM_EMAIL, so it sets
// CLIENT_FROM_EMAIL for the setup and reset emails it sends to clients.
export function clientFrom(env = process.env) {
  return env.CLIENT_FROM_EMAIL || env.FROM_EMAIL || '';
}

// Addresses that can never receive mail (RFC 2606/6761): the demo client's
// contact uses one, so testing the portal never sends an email anywhere.
export function undeliverable(to) {
  const domain = String(to || '').toLowerCase().split('@').pop();
  return /(^|\.)(invalid|example)$/.test(domain) || /^example\.(com|net|org)$/.test(domain);
}

// headers: extra mail headers (an unsubscribe link). out: gets Resend's own id for the email.
export async function sendEmail({ to, subject, html, text, key, from, replyTo, apiKey, headers, out }, env = process.env, fetchImpl = fetch) {
  if (undeliverable(to)) return null;
  const sender = from || clientFrom(env);
  // apiKey: another Resend account's key, for sending as a person's own address (lib/senders.js).
  const resendKey = apiKey || env.RESEND_API_KEY;
  if (!resendKey || !sender) return 'Email is not configured (RESEND_API_KEY / FROM_EMAIL).';
  try {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
        ...(key ? { 'Idempotency-Key': key } : {})
      },
      body: JSON.stringify({ from: sender, to: [to], subject, html, text, ...(replyTo ? { reply_to: [replyTo] } : {}), ...(headers ? { headers } : {}) })
    });
    if (!res.ok) return `Resend ${res.status}: ${(await res.text()).slice(0, 200)}`;
    if (out) { try { out.id = (await res.json()).id || null; } catch { /* sent all the same */ } }
    return null;
  } catch (e) {
    return `Resend unreachable: ${e.message}`;
  }
}
