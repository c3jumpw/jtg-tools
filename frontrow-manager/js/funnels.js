/* Funnels (lib/funnels.js): sign-ups and sales from MKC's own Systeme.io
 * accounts, funnel by funnel.
 *
 *   viewFunnels(main, seq, x)     #/funnels
 *
 * Managers see the counts. Super admins also see amounts, answer "Which brand
 * is this?", and decide what was kept aside. Everything here that came from
 * Systeme.io (names, addresses) is shown as text, never as a page's own code. */

import { withIcon } from './icons.js';

const many = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const post = (x, body) => x.api('/api/funnels', { method: 'POST', body });
const STATE = { writing: 'Writing', building: 'Building', testing: 'Testing', live: 'Live', paused: 'Paused', dropped: 'Dropped' };
const TONE = { live: 'published', testing: 'draft', building: 'blue', paused: 'archived', dropped: 'archived', writing: 'archived' };
const money = (sums) => sums.map((s) => new Intl.NumberFormat('en-US', { style: 'currency', currency: s.currency }).format(s.minor / 100)).join(' + ');
const RANK = ['live', 'testing', 'building', 'writing', 'paused', 'dropped'];
let brand = '';

export async function viewFunnels(main, seq, x) {
  const { h, fill } = x;
  let d;
  try { d = await x.api('/api/funnels'); } catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;
  const boss = d.me && d.me.boss;
  if (!d.ready) { fill(main, [x.pageHead('Funnels', 'Sign-ups and sales from Systeme.io.'), h('div', { class: 'empty' }, 'This page switches on once its database change is applied.')]); return; }
  if (brand && !d.brands.some((b) => b.key === brand)) brand = '';

  const again = () => x.renderApp();
  const run = async (body, said) => { try { const r = await post(x, body); x.toast(typeof said === 'function' ? said(r) : said); again(); } catch (e) { x.fail(e); } };
  const btn = (label, onclick, kind = 'btn-secondary') => h('button', { class: `btn ${kind} btn-sm`, type: 'button', onclick }, label);

  const list = h('ul', { class: 'fn-list' });
  const draw = () => {
    const rows = d.funnels.filter((f) => !brand || f.brand === brand).sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state) || a.name.localeCompare(b.name));
    fill(list, rows.length ? rows.map(row) : [h('li', { class: 'fn-none muted' }, 'No funnels yet.')]);
  };
  const num = (n, label) => h('div', {}, [h('dt', {}, label), h('dd', {}, String(n))]);
  const row = (f) => h('li', { class: 'fn-row' }, [
    h('div', { class: 'fn-who' }, [
      h('div', { class: 'fn-name' }, [boss ? h('button', { class: 'fn-open', type: 'button', onclick: () => edit(f) }, f.name) : h('b', {}, f.name), h('span', { class: `badge ${TONE[f.state]}` }, STATE[f.state] || f.state), f.check ? h('span', { class: 'badge off', title: 'Live, but no sign-up or sale for 14 days' }, 'Check it') : null]),
      h('span', { class: 'muted' }, [f.brandName || 'No brand yet', ` · ${f.account}`, f.owner ? ` · ${f.owner}` : ''].join('')),
      f.check ? h('span', { class: 'fn-why' }, 'It’s live, but nothing has come in for 14 days. Open the page and try it.') : null
    ]),
    h('dl', { class: 'fn-nums' }, [num(f.week, 'Last 7 days'), num(f.total, 'Sign-ups'), num(f.sales, 'Sales'),
      boss ? num(f.amounts.length ? money(f.amounts) : '–', 'Amount') : null, num(f.last ? x.fmtDate(f.last, false) : '–', 'Last sign-up')]),
    f.stopped || f.refunded ? h('p', { class: 'fn-foot muted' }, [f.stopped ? `${f.stopped} since unsubscribed` : '', f.refunded ? `${many(f.refunded, 'sale')} refunded or canceled` : ''].filter(Boolean).join(' · ')) : null
  ]);

  /* ---------- a super admin's part ---------- */

  const option = (value, label, on) => h('option', { value, selected: on ? true : null }, label);
  const brandSelect = (now, blank = 'Choose a brand') => h('select', {}, [option('', blank, !now), ...d.allBrands.map((b) => option(b.key, b.name, b.key === now))]);

  const edit = (f) => {
    const s = f ? f.set : { workspace: 'JTG', tag: '', page: '', pages: [], funnelId: '', systemeName: '', ownerId: '', workItemId: '' };
    const input = (value, more = {}) => h('input', { type: 'text', autocomplete: 'off', value, ...more });
    const name = input(f ? f.name : '', { maxlength: 120 }), br = brandSelect(f && f.brand, 'Not decided yet');
    const st = h('select', {}, d.states.map((k) => option(k, STATE[k], f ? f.state === k : k === 'writing')));
    const ws = h('select', { disabled: f ? true : null }, d.accounts.filter((a) => a.id !== 'MAIN').map((a) => option(a.id, a.name, a.id === s.workspace)));
    const tag = input(s.tag, { maxlength: 120, placeholder: 'F5CEO-Subscriber' }), page = input(s.page, { inputmode: 'url', autocapitalize: 'none', spellcheck: 'false', placeholder: 'befortune5.com/join' });
    const known = (d.accounts.find((a) => a.id === s.workspace) || { known: [] }).known;
    const num = known.length ? h('select', {}, [option('', 'Not chosen', !s.funnelId), ...known.map((k) => option(k.id, k.name || k.id, k.id === s.funnelId)), s.funnelId && !known.some((k) => k.id === s.funnelId) ? option(s.funnelId, s.systemeName || s.funnelId, true) : null]) : input(s.funnelId, { inputmode: 'numeric', maxlength: 18 });
    const own = h('select', {}, [option('', 'Nobody yet', !s.ownerId), ...d.team.map((p) => option(p.id, p.name, p.id === s.ownerId))]);
    const item = input(s.workItemId, { placeholder: 'Paste its address from Work' });
    x.modal({
      title: f ? f.name : 'Add a Funnel',
      body: [x.field('Name', name), x.field('Brand', br, 'Sign-ups count for this brand, and a yes to email is for this brand only.'), x.field('State', st, 'Live funnels are flagged when they go quiet for 14 days.'),
        x.field('Systeme.io account', ws), x.field('Sign-up page', page, s.pages.length ? `Also counts: ${s.pages.join(', ')}` : 'How a sign-up is recognized: the address of the page with the form.'),
        x.field('Sign-up tag', tag, 'The tag Systeme.io gives people who sign up here.'), x.field('Systeme.io funnel', num, 'How a sale is recognized. It fills in when the first sale is answered.'),
        x.field('Owner', own), x.field('Work item', item), s.workItemId ? h('p', {}, h('a', { href: `#/work/i/${s.workItemId}` }, 'Open the Work item')) : null],
      submitLabel: 'Save',
      onSubmit: async () => { const r = await post(x, { op: 'save', id: f ? f.id : undefined, name: name.value, brand: br.value, state: st.value, workspace: ws.value, tag: tag.value, page: page.value, funnelId: num.value, ownerId: own.value, workItemId: item.value }); x.toast(r.worked ? `Saved, and ${many(r.worked, 'waiting event')} worked on.` : 'Saved.'); again(); }
    });
  };

  const answer = (q) => {
    const fixed = q.place.startsWith('funnel:');
    const mine = d.funnels.filter((f) => f.set.workspace === q.workspace && f.brand);
    // Nothing chosen beforehand: a wrong brand here would be a guess.
    const which = h('select', {}, [option('', 'Choose', true), ...mine.map((f) => option(f.id, `${f.name} (${f.brandName})`)), q.place === 'page:' ? null : option('new', 'A new funnel')]);
    const name = h('input', { type: 'text', maxlength: 120, value: q.place.startsWith('sale:') ? q.name : '' }), br = brandSelect('');
    const onlyNew = !mine.length && q.place !== 'page:';
    const fresh = h('div', { hidden: fixed || onlyNew ? null : true }, [fixed ? null : x.field('Its name', name), x.field('Brand', br)]);
    which.addEventListener('change', () => { fresh.hidden = which.value !== 'new'; });
    x.modal({
      title: 'Which Brand Is This?', sub: `${q.name} · ${q.account}`,
      body: [h('p', {}, `${[q.signUps ? many(q.signUps, 'sign-up event') : '', q.sales ? many(q.sales, 'sale') : ''].filter(Boolean).join(' and ')} waiting. Once you answer, they’re counted, and later ones go straight there.`), fixed || onlyNew ? null : x.field('Funnel', which), fresh],
      submitLabel: 'Save',
      onSubmit: async () => { if (!fixed && !onlyNew && !which.value) throw new Error('Choose the funnel it belongs to.'); const r = await post(x, { op: 'answer', workspace: q.workspace, place: q.place, ...(fixed ? { brand: br.value } : which.value && which.value !== 'new' ? { funnelId: which.value } : { name: name.value, brand: br.value }) }); x.toast(`${many(r.worked, 'event')} worked on.`); again(); }
    });
  };
  const li = (title, text, acts) => h('li', {}, [h('div', { class: 'tr-main' }, [h('b', {}, title), h('span', { class: 'muted' }, text)]), h('div', { class: 'tr-acts' }, acts)]);

  const asks = boss && d.questions.length ? h('section', { class: 'card fn-ask', 'data-tour': 'funnels-questions' }, [h('h2', { class: 'has-ico' }, withIcon('ask', 'Which brand is this?', 18)), h('p', { class: 'sub' }, 'These came in from a page or product MKC Core doesn’t know. They’re kept, and count once you say.'),
    h('ul', { class: 'tr-list' }, d.questions.map((q) => li(q.name, `${q.account} · ${[q.signUps ? many(q.signUps, 'sign-up event') : '', q.sales ? many(q.sales, 'sale') : ''].filter(Boolean).join(', ')} since ${x.fmtDate(q.since, false)}`, [btn('Answer', () => answer(q), 'btn-primary'),
      btn('Don’t Count', () => x.modal({ title: 'Don’t count these?', sub: `${q.name} · ${q.account}`, body: [h('p', {}, 'What’s waiting is set aside. If more comes in from there, you’ll be asked again.')], submitLabel: 'Don’t Count', onSubmit: async () => { await post(x, { op: 'aside', workspace: q.workspace, place: q.place }); again(); } }))])))]) : null;
  const back = boss && d.again.length ? h('section', { class: 'card' }, [h('h2', { class: 'has-ico' }, withIcon('mail', 'Said no before, signed up again', 18)), h('p', { class: 'sub' }, 'Their no stands until you decide.'),
    h('ul', { class: 'tr-list' }, d.again.map((s) => li(s.email, `${s.brand} · ${s.funnel} · ${x.fmtDate(s.at, false)}`, [
      btn('Record a Yes', () => x.modal({ title: 'Record a yes?', sub: `${s.email} · ${s.brand}`, body: [h('p', {}, 'From then on they can get this brand’s email, and no other brand’s. Nothing is sent now. If Systeme.io still shows them as unsubscribed, change that there too, or tonight’s check puts the no back.')], submitLabel: 'Record the Yes', onSubmit: async () => { await post(x, { op: 'again', id: s.id, yes: true }); again(); } }), 'btn-primary'),
      btn('Keep the No', () => run({ op: 'again', id: s.id, yes: false }, 'The no stays.'))])))]) : null;
  const off = boss ? d.accounts.filter((a) => a.id !== 'MAIN' && !a.on) : [];
  const none = boss && off.length === d.accounts.length - 1;
  const kept = boss && (d.suspects.length || d.aside.length || d.waiting || d.failed || d.unlinked) ? h('details', { class: 'card fn-kept' }, [
    h('summary', {}, `Kept Aside${d.suspects.length ? ` (${many(d.suspects.length, 'likely robot')})` : ''}`),
    d.failed ? h('p', { class: 'fn-line' }, [`${many(d.failed, 'event')} couldn’t be worked on. `, btn('Try Again', () => run({ op: 'retry' }, (r) => (r.left ? `${r.worked} done, ${r.left} still not.` : 'All done.')))]) : null,
    d.waiting ? h('p', { class: 'fn-line' }, `${many(d.waiting, 'cancellation')} waiting for the sale to arrive.`) : null,
    d.unlinked ? h('p', { class: 'fn-line' }, `${many(d.unlinked, 'sale')} not linked to a funnel yet.`) : null,
    ...d.aside.map((a) => h('p', { class: 'fn-line' }, `${many(a.n, 'event')} in 30 days: ${a.reason}`)),
    d.suspects.length ? h('p', { class: 'sub' }, 'These look like form robots. They aren’t counted and get no email.') : null,
    d.suspects.length ? h('ul', { class: 'tr-list' }, d.suspects.map((s) => li(s.email, `${s.brand} · ${s.why} · ${x.fmtDate(s.at, false)}`, btn('Real Person', () => run({ op: 'real', id: s.id }, `${s.email} counts now.`))))) : null
  ]) : null;
  const uny = boss && d.unybase.sales ? h('p', { class: 'fn-uny muted' }, `UnyBase (main account): ${many(d.unybase.sales, 'sale')}${d.unybase.amounts.length ? `, ${money(d.unybase.amounts)}` : ''}${d.unybase.refunded ? `, ${d.unybase.refunded} refunded or canceled` : ''}. Shown only: UnyBase looks after its own customers.`) : null;

  const pick = d.brands.length > 1 ? h('label', { class: 'fn-pick' }, ['Brand', h('select', { 'aria-label': 'Brand', onchange: (e) => { brand = e.target.value; draw(); } }, [option('', 'All brands', !brand), ...d.brands.map((b) => option(b.key, b.name, b.key === brand))])]) : null;
  draw();
  fill(main, h('div', { class: 'fn', 'data-tour': 'funnels' }, [
    x.pageHead('Funnels', 'Sign-ups and sales from Systeme.io, one line a funnel.', boss ? [h('button', { class: 'btn btn-secondary', type: 'button', onclick: () => edit(null) }, 'Add a Funnel')] : null),
    boss && off.length ? h('p', { class: 'fn-off' }, [none ? 'No Systeme.io account is connected yet, so nothing comes in. ' : `Not connected: ${off.map((a) => a.name).join(', ')}. `, h('a', { href: '#/admin/setup' }, 'Open Set Up')]) : null,
    asks, back, pick, h('section', { class: 'card fn-card' }, list), uny, kept
  ]));
}
