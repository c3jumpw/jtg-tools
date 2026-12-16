/* MKC Core — Assistants (MK, Dec 16, 2026): each Digital Team assistant's
 * files. The assistants save their strategies, reports and text deliverables
 * from their Claude chats; pictures and PDFs are uploaded here, into the
 * private file store, as a new file or the next version of one.
 *
 * Route: #/assistants[/<code>]   Data: /api/agent-files (lib/agent-files.js).
 * An upload goes straight from the browser to Supabase Storage at a one-time
 * address the server hands out, so large files skip Vercel's size limit. */

const KIND_LABELS = { strategy: 'Strategy', playbook: 'Playbook', report: 'Report', deliverable: 'Deliverable', reference: 'Reference', draft: 'Draft' };
const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,application/pdf,.png,.jpg,.jpeg,.gif,.webp,.pdf';
const SOURCE_LABELS = { stored: 'Uploaded file', link: 'Link', text: 'Text' };

const openHref = (id) => `/api/agent-files?open=${encodeURIComponent(id)}`;
const mb = (n) => `${Math.max(0.1, Math.round(n / 104857.6) / 10)} MB`;

export async function viewAssistants(main, seq, x, code) {
  const { h, fill, pageHead } = x;
  document.title = 'Assistants · MKC Core';
  let data;
  try { data = await x.api('/api/agent-files'); }
  catch (e) { if (!x.stale(seq)) x.showError(main, e); return; }
  if (x.stale(seq)) return;

  const agents = data.agents;
  const agent = agents.find((a) => a.code === code) || agents[0] || null;
  const upload = (preset) => uploadDialog(x, data, agent, preset);
  const head = pageHead('Assistants', 'Each assistant’s strategies, reports and deliverables. The assistants save text files from their Claude chats; upload pictures and PDFs for them here.', [
    agent ? h('button', { type: 'button', class: 'btn btn-primary', 'data-tour': 'assistants-upload', onclick: () => upload(null) }, '+ Upload a file') : null
  ]);
  if (!agent) { fill(main, head, h('div', { class: 'empty' }, 'No assistants on the Digital Team yet.')); return; }

  const tabs = h('nav', { class: 'mw-tabs', 'aria-label': 'Assistants' }, agents.map((a) => h('a', { href: `#/assistants/${a.code}`, 'aria-current': a === agent ? 'page' : null }, a.name)));
  const about = h('p', { class: 'muted' }, [agent.title || 'Assistant', agent.client ? ` · ${agent.client}` : '', agent.status !== 'active' ? ` · ${x.titleCase(agent.status)}` : '']);

  const body = agent.files.length ? h('div', { class: 'card', style: 'padding:6px 8px' }, h('div', { class: 'table-wrap' }, h('table', { class: 'data stackable as-files' }, [
    h('thead', {}, h('tr', {}, ['File', 'Kind', 'Client', 'Latest', 'Versions', ''].map((t) => h('th', {}, t)))),
    h('tbody', {}, agent.files.map((f) => {
      const latest = f.versions[0];
      return h('tr', {}, [
        h('td', { class: 'primary-cell', 'data-label': 'File' }, latest
          ? h('a', { href: openHref(latest.id), target: '_blank', rel: 'noopener noreferrer' }, f.title)
          : f.title),
        h('td', { 'data-label': 'Kind' }, KIND_LABELS[f.kind] || f.kind),
        h('td', { 'data-label': 'Client' }, f.client || h('span', { class: 'muted' }, 'MKC')),
        h('td', { 'data-label': 'Latest' }, latest ? [`v${latest.version} · `, versionLabel(latest), h('div', { class: 'muted' }, x.fmtDate(latest.created_at))] : '—'),
        h('td', { 'data-label': 'Versions' }, f.versions.length > 1
          ? h('div', { class: 'chips' }, f.versions.slice(1, 8).map((v) => h('a', { class: 'chip-link', href: openHref(v.id), target: '_blank', rel: 'noopener noreferrer', title: v.note || null }, `v${v.version}`)))
          : h('span', { class: 'muted' }, 'Only one')),
        h('td', {}, h('button', { type: 'button', class: 'btn btn-secondary btn-sm', onclick: () => upload(f) }, 'New version'))
      ]);
    }))
  ]))) : h('div', { class: 'empty' }, `${agent.name} hasn’t saved any files yet. Files saved from ${agent.name}’s Claude chats, and pictures or PDFs you upload, show up here.`);

  fill(main, head, tabs, about, h('div', { 'data-tour': 'assistants-files' }, body));
}

function versionLabel(v) {
  if (v.source === 'stored') return v.type === 'pdf' ? 'PDF' : `Picture (${String(v.type || '').toUpperCase()})`;
  return SOURCE_LABELS[v.source] || v.source;
}

/** The upload pop-up: a new file, or the next version of `preset` (an existing file). */
function uploadDialog(x, data, agent, preset) {
  const { h } = x;
  const who = h('select', { 'aria-label': 'Assistant', disabled: preset ? true : null }, data.agents.map((a) => h('option', { value: a.code, selected: a.code === agent.code ? true : null }, a.name)));
  const title = h('input', { type: 'text', maxlength: 200, placeholder: 'AmChar spring flyer', value: preset ? preset.title : '', readonly: preset ? true : null });
  const kind = h('select', { 'aria-label': 'Kind' }, data.kinds.map((k) => h('option', { value: k, selected: (preset ? preset.kind : 'deliverable') === k ? true : null }, KIND_LABELS[k] || k)));
  const client = h('input', { type: 'text', maxlength: 120, placeholder: 'Leave empty for MKC’s own work', value: preset ? preset.client || '' : '', readonly: preset ? true : null });
  const note = h('input', { type: 'text', maxlength: 400, placeholder: 'What changed, or where it’s used' });
  const file = h('input', { type: 'file', accept: ACCEPT, 'aria-label': 'File' });
  const status = h('p', { class: 'muted', role: 'status' }, `Pictures (PNG, JPG, GIF, WebP) or a PDF, up to ${mb(data.maxBytes)}.`);
  file.addEventListener('change', () => {
    const f = file.files && file.files[0];
    if (f && !title.value.trim()) title.value = f.name.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 200);
    if (f) status.textContent = `${f.name} · ${mb(f.size)}`;
  });

  x.modal({
    title: preset ? `New version of “${preset.title}”` : 'Upload a file',
    sub: preset ? `This becomes v${preset.version + 1}. Earlier versions stay.` : 'Saved in the assistant’s private file store. A title the assistant already has becomes its next version.',
    body: [
      x.field('Assistant', who),
      x.field('Title', title),
      x.field('Kind', kind),
      x.field('Client', client, null, '(optional)'),
      x.field('Note', note, null, '(optional)'),
      x.field('File', file),
      status
    ],
    submitLabel: 'Upload',
    onSubmit: async () => {
      const f = file.files && file.files[0];
      if (!f) throw new Error('Choose a picture or PDF to upload.');
      if (f.size > data.maxBytes) throw new Error(`That file is over ${mb(data.maxBytes)}.`);
      const type = f.type || (/\.pdf$/i.test(f.name) ? 'application/pdf' : '');
      if (!data.types.includes(type)) throw new Error('Only pictures (PNG, JPG, GIF, WebP) and PDFs can be uploaded here.');
      const meta = { code: who.value, title: title.value.trim(), kind: kind.value, client: client.value.trim(), note: note.value.trim() };
      if (!meta.title) throw new Error('Give the file a title.');
      status.textContent = 'Uploading…';
      const start = await x.api('/api/agent-files', { method: 'POST', body: { op: 'start', ...meta, name: f.name, type, size: f.size } });
      const form = new FormData();
      form.append('cacheControl', '3600');
      form.append('', new File([f], f.name, { type }));
      let res;
      try { res = await fetch(start.uploadUrl, { method: 'PUT', headers: { 'x-upsert': 'false' }, body: form }); }
      catch { throw new Error('The upload didn’t go through. Check your connection and try again.'); }
      if (!res.ok) throw new Error(`The upload didn’t go through (${res.status}). Try again.`);
      status.textContent = 'Saving…';
      const done = await x.api('/api/agent-files', { method: 'POST', body: { op: 'finish', ...meta, path: start.path } });
      const name = (data.agents.find((a) => a.code === meta.code) || {}).name || 'The assistant';
      x.toast(`Saved as v${done.version} in ${name}’s files.`);
      if (location.hash !== `#/assistants/${meta.code}`) location.hash = `#/assistants/${meta.code}`;
      else x.renderApp();
    }
  });
}
