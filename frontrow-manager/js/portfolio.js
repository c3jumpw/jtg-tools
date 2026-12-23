/* MKC Core — an account's Portfolio tab (lib/portfolio.js, api/portfolio.js).
 *
 *   Review     drafts as they come in (from Work, the assistants, a GitHub folder
 *              or added here): add what each did for the client, then publish
 *              them together, or hide what isn't a deliverable
 *   Published  what the client sees, month by month
 *   Client view the client's page as they see it (js/portfolio-gallery.js)
 *   Sources    the account's Work lists, GitHub folders (its own private
 *              repository, or one it brings), and auto-publishing
 * A piece with no picture can ask the creative assistant for a visual (a Work
 * task); saving a picture on it marks the task done.
 *
 * x is MKC Core's helper kit (js/app.js WORK_KIT) plus can(power). */

import { card, openViewer, renderPortfolio } from './portfolio-gallery.js';
import { withIcon, TAB_ICONS } from './icons.js';

const SOURCE_WORDS = { work: 'From Work', github: 'From GitHub', assistant: 'From an assistant', manual: 'Added here', office: 'From the office' };
const todayNY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export async function tabPortfolio(body, seq, c, x, view = 'review') {
  const { h, fill, api, toast, fail, stale, showError } = x;
  let d;
  try { d = await api(`/api/portfolio?companyId=${encodeURIComponent(c.id)}`); } catch (e) { if (!stale(seq)) showError(body, e); return; }
  if (stale(seq)) return;
  const picked = new Set();
  const views = [
    { id: 'review', label: `To Review${d.counts.drafts ? ` (${d.counts.drafts})` : ''}` },
    { id: 'published', label: 'Published' },
    { id: 'client', label: 'Client View' },
    { id: 'sources', label: 'Where Work Comes From' }
  ];
  if (!views.some((v) => v.id === view)) view = 'review';
  const reload = (v = view) => tabPortfolio(body, seq, c, x, v);
  const post = async (payload, msg) => { const r = await api('/api/portfolio', { method: 'POST', body: { companyId: c.id, ...payload } }); if (msg) toast(typeof msg === 'function' ? msg(r) : msg); return r; };
  // A piece with no picture: ask the creative assistant for one, or take the ask back.
  const visualCtl = (i) => {
    if (!d.canEdit || i.kind === 'duty' || i.imageUrl || i.partOf) return null;
    if (i.needsVisual) return h('span', { class: 'pf-visual' }, ['Visual asked · ', h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => visual(i, false) }, 'Take Back')]);
    return h('button', { class: 'btn btn-link btn-sm', type: 'button', title: 'Ask the creative assistant for a picture of it (a Work task)', onclick: () => visual(i, true) }, 'Needs a Visual');
  };
  async function visual(i, on) {
    try {
      const r = await post({ op: 'visual', id: i.id, on });
      toast(!on ? 'Ask taken back.' : r.already ? 'A visual is already asked for.' : `Asked ${r.to || 'the team'} for a visual: a Work task in ${r.list}. Saving a picture on the piece marks it done.`);
      reload();
    } catch (e) { fail(e); }
  }
  const foot = (...bits) => { const b = bits.filter(Boolean); return b.length ? h('div', { class: 'pf-card-actions' }, b) : null; };

  const clientsLine = !d.clients.total
    ? `Nobody at ${c.name} is a contact yet. The page is ready for when they are.`
    : !d.clients.emailing
      ? `${d.clients.total} ${d.clients.total === 1 ? 'contact' : 'contacts'} at ${c.name}; nobody is emailed while the account isn’t active.`
      : `${d.clients.total} ${d.clients.total === 1 ? 'person' : 'people'} at ${c.name} can see it${d.clients.emailed ? `; ${d.clients.emailed} get an email when pieces are published` : ''}${d.clients.weekly ? `, ${d.clients.weekly} in their weekly summary` : ''}.`;
  const reviewLine = d.company.requiresReview
    ? (d.canApprove ? ' This account needs review: account managers send pieces for your approval.' : ' This account needs review: send pieces for a manager’s approval.')
    : '';
  const head = h('section', { class: 'card pf-head', 'data-tour': 'client-portfolio' }, [
    h('div', { class: 'pf-head-row' }, [
      h('div', {}, [
        h('h2', {}, 'Portfolio'),
        h('p', { class: 'sub' }, `Everything done for ${c.name}, month by month: strategy, creative, campaigns, systems and reports, with what each did for them. ${clientsLine}${reviewLine}`)
      ]),
      h('div', { class: 'btn-row' }, [
        d.canEdit ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: () => pieceDialog(null) }, 'Add a Piece') : null,
        d.canEdit ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            const r = await post({ op: 'check' });
            const added = (r.work.added || 0) + (r.assistants.added || 0) + r.github.reduce((s, g) => s + (g.added || 0), 0);
            const errs = r.github.filter((g) => g.error);
            toast(added ? `${added} new draft${added === 1 ? '' : 's'} to review.` : errs.length ? `GitHub: ${errs[0].error}` : 'Nothing new since the last check.');
            reload('review');
          } catch (err) { fail(err); e.currentTarget.disabled = false; }
        } }, 'Check for New Work') : null
      ])
    ]),
    h('nav', { class: 'tabs pf-views', 'aria-label': 'Portfolio sections' }, views.map((v) => h('a', { href: '#', 'aria-current': v.id === view ? 'page' : null, onclick: (e) => { e.preventDefault(); reload(v.id); } }, withIcon(TAB_ICONS.portfolio[v.id], v.label))))
  ]);
  const main = h('div', {});
  fill(body, head, main);

  /* ---------- review ---------- */
  function review() {
    if (!d.drafts.length) {
      fill(main, h('div', { class: 'empty' }, [
        h('strong', {}, 'Nothing waiting'),
        h('span', {}, ' Finished Work in this account’s lists, the assistants’ strategies and reports for it, and new files in its GitHub folders come in here as drafts. Every Monday the team is reminded to publish them.')
      ]));
      return;
    }
    const bar = h('div', { class: 'pf-bar' });
    const drawBar = () => fill(bar,
      h('label', { class: 'check-row' }, [h('input', { type: 'checkbox', checked: picked.size === d.drafts.length || null, onchange: (e) => { picked.clear(); if (e.target.checked) d.drafts.forEach((i) => picked.add(i.id)); review(); } }), ` ${picked.size ? `${picked.size} chosen` : 'Choose all'}`]),
      h('span', { class: 'spacer' }),
      d.canPublish ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', disabled: !picked.size || null, onclick: () => publish([...picked]) }, picked.size ? `${d.company.requiresReview ? 'Approve and Publish' : 'Publish'} ${picked.size}` : d.company.requiresReview ? 'Approve and Publish' : 'Publish') : null,
      d.canSubmit ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', disabled: !picked.size || null, onclick: () => move([...picked], 'in_review', 'Sent for approval. Managers and super admins are notified.') }, picked.size ? `Send ${picked.size} for Approval` : 'Send for Approval') : null,
      d.canApprove && d.counts.waiting ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: !picked.size || null, onclick: () => move([...picked], 'draft', 'Sent back to drafts.') }, 'Send Back') : null,
      h('button', { class: 'btn btn-secondary btn-sm', type: 'button', disabled: !picked.size || null, onclick: () => move([...picked], 'hidden', 'Hidden. Find them under Published › Hidden.') }, 'Hide'));
    drawBar();
    const noImpact = d.drafts.filter((i) => !i.impact && i.kind !== 'duty').length;
    fill(main,
      h('p', { class: 'muted pf-hint' }, `Open a piece to say what it did for ${c.name}: that line is what makes a strategy or a setup show its value. ${noImpact ? `${noImpact} still need${noImpact === 1 ? 's' : ''} one.` : 'All have one.'} Hide anything that isn’t worth showing (a product shot that’s only part of an email, an old logo).`),
      bar,
      h('div', { class: 'pf pf-grid pf-staff-grid' }, d.drafts.map((i) => card(i, {
        onOpen: (it) => pieceDialog(it),
        select: { checked: picked.has(i.id), onChange: (on) => { if (on) picked.add(i.id); else picked.delete(i.id); drawBar(); } },
        badge: i.status === 'in_review' ? h('span', { class: 'pf-waiting' }, 'Waiting for approval') : h('span', { class: 'pf-src' }, SOURCE_WORDS[i.source] || ''),
        foot: foot(!i.impact && i.kind !== 'duty' ? h('p', { class: 'pf-need' }, 'Add what it did for them') : null, visualCtl(i))
      }))));
  }

  async function publish(ids) {
    const n = ids.length;
    try {
      const r = await post({ op: 'status', ids, status: 'published' });
      toast(`Published ${n}.${r.emailed ? ` ${r.emailed} ${r.emailed === 1 ? 'person was' : 'people were'} emailed.` : ''}`);
      reload('review');
    } catch (e) { fail(e); }
  }
  async function move(ids, status, msg) {
    try { await post({ op: 'status', ids, status }, msg); reload(); } catch (e) { fail(e); }
  }

  /* ---------- published ---------- */
  function published() {
    const parts = [];
    if (!d.months.length) parts.push(h('div', { class: 'empty' }, 'Nothing published yet. Publish drafts from To Review.'));
    for (const m of d.months) {
      parts.push(h('section', { class: 'card pf-month-card' }, [
        h('div', { class: 'pf-month-head' }, [h('h2', {}, m.label), h('p', {}, [m.summary, m.updates ? ` · ${m.updates} update${m.updates === 1 ? '' : 's'} posted` : '', m.frozen ? ' · recap final' : ''].join(''))]),
        h('div', { class: 'pf pf-grid' }, [...m.gallery, ...m.duties].map((i) => card(i, {
          onOpen: (it) => pieceDialog(it),
          foot: d.canEdit ? foot(
            h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => move([i.id], 'draft', 'Back in To Review. The client no longer sees it.') }, 'Unpublish'),
            h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => move([i.id], 'hidden', 'Hidden.') }, 'Hide'),
            visualCtl(i)
          ) : null
        })))
      ]));
    }
    if (d.hidden.length) {
      parts.push(h('details', { class: 'card pf-hidden' }, [
        h('summary', {}, `Hidden (${d.hidden.length})`),
        h('p', { class: 'muted' }, 'Pieces kept off the portfolio. They don’t come back on their own.'),
        h('div', { class: 'pf pf-grid' }, d.hidden.map((i) => card(i, {
          onOpen: (it) => pieceDialog(it),
          foot: d.canEdit ? h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => move([i.id], 'draft', 'Back in To Review.') }, 'Back to Review') : null
        })))
      ]));
    }
    fill(main, ...parts);
  }

  /* ---------- the client's view ---------- */
  async function clientView() {
    fill(main, h('div', { class: 'loading' }, 'Loading…'));
    let v;
    try { v = await api(`/api/portfolio?client=${encodeURIComponent(c.id)}`); } catch (e) { showError(main, e); return; }
    fill(main, h('section', { class: 'card pf-client' }, [
      h('p', { class: 'note' }, `This is ${c.name}’s Portfolio page in their portal, as they see it: published pieces only.`),
      renderPortfolio(v, { companyName: c.name, empty: 'Published pieces show here, as the client sees them.' })
    ]));
  }

  /* ---------- sources ---------- */
  function sources() {
    const lists = d.lists.linked;
    const ghRows = d.sources.map((s) => h('li', {}, [
      h('div', {}, [
        h('strong', {}, `${s.repo}${s.path ? ` › ${s.path}` : ''}`), h('span', { class: 'muted' }, ` (${s.branch})`),
        s.private ? h('span', { class: 'badge pf-private' }, s.managed ? 'Its own, private' : 'Private') : null,
        ' ', h('a', { href: `https://github.com/${s.repo}${s.path ? `/tree/${encodeURIComponent(s.branch)}/${s.path}` : ''}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open on GitHub')
      ]),
      h('div', { class: 'muted' }, s.last_error ? `Last check: ${s.last_error}` : s.last_run_at ? `Checked ${x.fmtDate(s.last_run_at)}: ${s.last_counts.files || 0} files, ${s.last_counts.added || 0} new${s.last_counts.parts ? `, ${s.last_counts.parts} inside other pieces` : ''}${s.last_counts.later ? `; ${s.last_counts.later} more come next time` : ''}.` : s.managed ? 'Empty so far. Files the team puts in it come in each morning.' : 'Not checked yet: Check for New Work, or it runs overnight.'),
      s.skip && s.skip.length ? h('div', { class: 'muted' }, `Leaves out: ${s.skip.join(', ')}`) : null,
      d.canEdit ? h('div', { class: 'btn-row start' }, [
        h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => sourceDialog(s) }, 'Edit'),
        h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: async () => { try { await post({ op: 'source-delete', id: s.id }, 'Removed. Pieces it brought in stay.'); reload('sources'); } catch (e) { fail(e); } } }, 'Remove')
      ]) : null
    ]));
    const auto = h('input', { type: 'checkbox', checked: d.company.portfolioAuto || null, disabled: !d.canSettings || null, onchange: async (e) => {
      try { await post({ op: 'settings', portfolioAuto: e.target.checked }, e.target.checked ? 'Drafts will publish on their own each Monday.' : 'The team publishes drafts.'); } catch (err) { e.target.checked = !e.target.checked; fail(err); }
    } });
    fill(main,
      h('section', { class: 'card', 'data-tour': 'portfolio-sources' }, [
        h('h2', {}, 'Work lists'),
        h('p', { class: 'sub' }, `Items finished in these Work lists become ${c.name} drafts, as do items anywhere that are linked to ${c.name}. Members-only spaces never count.`),
        lists.length ? h('ul', { class: 'pf-src-list' }, lists.map((l) => h('li', {}, [h('strong', {}, l.name), h('span', { class: 'muted' }, ` in ${l.space}`)]))) : h('p', { class: 'muted' }, 'No lists yet.'),
        d.canEdit ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: listsDialog }, 'Choose Lists') : null
      ]),
      h('section', { class: 'card' }, [
        h('h2', {}, 'GitHub folders'),
        h('p', { class: 'sub' }, `Where ${c.name}’s work and media are filed: each new picture, PDF, video and email comes in as a draft. Pictures an email shows come in inside it, a folder inside a month folder is one project, and the same file twice counts once. An account normally has its own private repository; it can bring its own instead.`),
        ghRows.length ? h('ul', { class: 'pf-src-list' }, ghRows) : h('p', { class: 'muted' }, d.repos.tokenSet ? 'No folders yet. Active accounts get their own private repository each morning.' : 'No folders yet. Each account gets its own private repository once GITHUB_REPOS_TOKEN is set (Admin Console › Keys & Domains).'),
        h('div', { class: 'btn-row start' }, [
          d.repos.canCreate ? h('button', { class: 'btn btn-primary btn-sm', type: 'button', onclick: async (e) => {
            e.currentTarget.disabled = true;
            try { const r = await post({ op: 'repo' }); toast(`${r.created ? 'Created' : 'Connected'} ${r.source.repo}. Files the team puts in it come in each morning.`); reload('sources'); }
            catch (err) { fail(err); e.currentTarget.disabled = false; }
          } }, 'Create Its Private Repository') : null,
          d.canEdit ? h('button', { class: 'btn btn-secondary btn-sm', type: 'button', onclick: () => sourceDialog(null) }, ghRows.length ? 'Add a Folder' : 'Bring Its Own Repository') : null
        ])
      ]),
      h('section', { class: 'card' }, [
        h('h2', {}, 'Assistants'),
        h('p', { class: 'sub' }, `Strategies, playbooks, reports and deliverables the digital team saves for “${c.name}” come in as drafts on their own.`)
      ]),
      h('section', { class: 'card' }, [
        h('h2', {}, 'Publishing'),
        h('label', { class: 'check-row' }, [auto, ' Publish drafts on their own each Monday']),
        h('p', { class: 'muted' }, d.canSettings ? 'Off: every Monday the account’s team is reminded to look over the drafts and publish them. On: they publish without review.' : 'Managers choose whether drafts publish on their own.')
      ]));
  }

  /* ---------- dialogs ---------- */
  function pieceDialog(item) {
    const fresh = !item;
    const groups = d.groups.filter((g) => g.id !== 'duty');
    const kind = h('select', {}, [
      ...groups.map((g) => h('optgroup', { label: g.label }, d.kinds.filter((k) => k.group === g.id).map((k) => h('option', { value: k.id }, k.label)))),
      h('option', { value: 'duty' }, 'Task done (listed, not in the gallery)')
    ]);
    kind.value = item ? item.kind : 'design';
    const title = h('input', { type: 'text', maxlength: 160, value: item ? item.title : '' });
    const impact = h('input', { type: 'text', maxlength: 300, value: item ? item.impact : '', placeholder: 'e.g. Gave the January sale one message across email, flyer and store' });
    const note = h('textarea', { rows: 3, maxlength: 1000 }, item ? item.note : '');
    const day = h('input', { type: 'date', value: item ? item.doneOn : todayNY() });
    const link = h('input', { type: 'url', value: item ? item.linkUrl || '' : '', placeholder: 'https://… (a Canva view link, the live page, a doc)' });
    const pic = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' });
    const file = h('input', { type: 'file', accept: 'application/pdf,video/mp4,text/html,.html' });
    const picLink = h('input', { type: 'url', value: item ? item.imageLink || '' : '', placeholder: 'or a picture’s https:// address' });
    const status = h('p', { class: 'muted', 'aria-live': 'polite' });
    const readOnly = !d.canEdit;
    x.modal({
      title: fresh ? 'Add a piece' : item.title,
      sub: fresh ? `Something done for ${c.name}. It starts as a draft.` : `${SOURCE_WORDS[item.source] || ''}${item.status === 'published' ? ' · published' : item.status === 'hidden' ? ' · hidden' : item.status === 'in_review' ? ' · waiting for approval' : ' · draft'}`,
      body: [
        item && (item.imageUrl || item.fileUrl) ? h('div', { class: 'pf pf-dialog-preview' }, h('button', { class: 'btn btn-link btn-sm', type: 'button', onclick: () => openViewer(item) }, 'See it as the client will')) : null,
        item && item.needsVisual ? h('p', { class: 'note' }, 'A visual is asked for. Choosing a picture here marks its Work task done.') : null,
        h('div', { class: 'form-grid' }, [x.field('Kind of work', kind), x.field('Done on', day)]),
        x.field('Title', title),
        x.field('What it did for them', impact, 'One line, in the client’s terms: the result, or why it matters. Shown with the piece.'),
        x.field('Note', note, null, '(optional)'),
        x.field('Link', link, null, '(optional)'),
        h('div', { class: 'form-grid' }, [x.field('Picture', pic, item && item.stored && item.imageUrl ? 'Choose one to replace it.' : null, '(optional)'), x.field('Picture address', picLink, null, '(optional)')]),
        x.field('File', file, 'A PDF, an MP4 video (50 MB at most) or an email’s HTML.', '(optional)'),
        status
      ],
      submitLabel: readOnly ? 'Close' : fresh ? 'Add It' : 'Save',
      onSubmit: async () => {
        if (readOnly) return;
        const payload = { op: 'save', id: item ? item.id : undefined, kind: kind.value, title: title.value.trim(), impact: impact.value.trim(), note: note.value.trim(), doneOn: day.value, linkUrl: link.value.trim() };
        if (picLink.value.trim() !== (item ? item.imageLink || '' : '')) payload.imageUrl = picLink.value.trim();
        if (pic.files && pic.files[0]) { status.textContent = 'Uploading the picture…'; payload.image = await upload(pic.files[0]); }
        if (file.files && file.files[0]) { status.textContent = 'Uploading the file…'; payload.file = await upload(file.files[0]); }
        status.textContent = 'Saving…';
        await post(payload, fresh ? 'Added to To Review.' : 'Saved.');
        reload(fresh ? 'review' : view);
      }
    });
  }

  async function upload(f) {
    const type = f.type || (/\.html?$/i.test(f.name) ? 'text/html' : /\.pdf$/i.test(f.name) ? 'application/pdf' : '');
    const start = await post({ op: 'upload', name: f.name, type, size: f.size });
    const form = new FormData();
    form.append('cacheControl', '3600');
    form.append('', new File([f], f.name, { type }));
    let res;
    try { res = await fetch(start.uploadUrl, { method: 'PUT', headers: { 'x-upsert': 'false' }, body: form }); }
    catch { throw new Error('The upload didn’t go through. Check your connection and try again.'); }
    if (!res.ok) throw new Error(`The upload didn’t go through (${res.status}). Try again.`);
    return { path: start.path, type };
  }

  function listsDialog() {
    const all = [...d.lists.linked.map((l) => ({ ...l, on: true })), ...d.lists.available.map((l) => ({ ...l, on: false }))];
    const bySpace = new Map();
    for (const l of all) { if (!bySpace.has(l.space)) bySpace.set(l.space, []); bySpace.get(l.space).push(l); }
    const boxes = [];
    const body = [...bySpace].map(([space, ls]) => h('fieldset', { class: 'pf-fs' }, [
      h('legend', {}, space),
      ...ls.map((l) => { const i = h('input', { type: 'checkbox', value: l.id, checked: l.on || null }); boxes.push(i); return h('label', { class: 'check-row' }, [i, ` ${l.name}`, l.otherAccount ? h('span', { class: 'muted' }, ' (another account’s now)') : null]); })
    ]));
    x.modal({
      title: `Work lists for ${c.name}`,
      sub: 'What finishes in a ticked list becomes a draft here. A list belongs to one account at a time.',
      body: body.length ? body : [h('p', { class: 'muted' }, 'No Work lists you can see.')],
      submitLabel: 'Save',
      onSubmit: async () => { await post({ op: 'lists', lists: boxes.filter((b) => b.checked).map((b) => b.value) }, 'Saved. Check for New Work to bring in what finished lately.'); reload('sources'); }
    });
  }

  function sourceDialog(s) {
    const repo = h('input', { type: 'text', value: s ? s.repo : '', placeholder: 'owner/repository, or its github.com address' });
    const branch = h('input', { type: 'text', value: s ? s.branch : 'main' });
    const path = h('input', { type: 'text', value: s ? s.path : '', placeholder: 'e.g. 2026 (empty: the whole repository)' });
    const skip = h('textarea', { rows: 3, placeholder: 'One per line, e.g. 2026/12/airpark-brand' }, s ? (s.skip || []).join('\n') : '');
    x.modal({
      title: s ? 'GitHub folder' : 'Add a GitHub folder',
      sub: 'A public repository, or a private one MKC Core’s GitHub key can read. Files already brought in are never brought in twice, whatever you did with them.',
      body: [x.field('Repository', repo), h('div', { class: 'form-grid' }, [x.field('Branch', branch), x.field('Folder', path, null, '(optional)')]), x.field('Folders to leave out', skip, 'Another client’s folder in the same repository, say.', '(optional)')],
      submitLabel: s ? 'Save' : 'Add and Check',
      onSubmit: async () => {
        await post({ op: 'source', id: s ? s.id : undefined, repo: repo.value.trim(), branch: branch.value.trim(), path: path.value.trim(), skip: skip.value.split('\n') });
        if (!s) {
          const r = await post({ op: 'check' });
          const g = r.github.find((y) => y.error) || null;
          toast(g ? `Saved. GitHub: ${g.error}` : `Saved. ${r.github.reduce((n, y) => n + (y.added || 0), 0)} new drafts to review.`);
          reload('review');
        } else { toast('Saved.'); reload('sources'); }
      }
    });
  }

  if (view === 'review') review();
  else if (view === 'published') published();
  else if (view === 'client') clientView();
  else sources();
}
