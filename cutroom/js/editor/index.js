// CutRoom Editor: a small, friendly video editor (main track, text, music).
// Loaded only when someone opens the Editor, so the Trimmer stays light.
import {
  RATIOS, TEXT_STYLES, FONTS, MIN_LEN, newProject, mediaMap, layout, duration, entryAt, clipLen,
  newClip, newTitle, newTrack, splitAt, findItem, removeItem, duplicateItem, snapshot, restore,
} from './model.js';
import { Library, IMPORT_ACCEPT, kindOf } from './library.js';
import { Preview } from './preview.js';
import { EditorTimeline } from './timeline.js';
import { renderProject, outputSize, browserReport } from './render.js';
import { recordProject, recordType } from './record.js';
import { makeBackup, readBackup, isBackup, BACKUP_EXT } from './backup.js';
import { saveEdit, getEdit, listEdits, deleteEdit, putBlob, getBlob, deleteBlob } from '../store.js';
import { icon, hydrateIcons, setIcon } from '../icons.js';
import {
  el, clamp, debounce, formatTime, formatDuration, formatBytes, safeName, downloadBlob, relativeDate, isMac,
  supportsFileSystemAccess, uid,
} from '../util.js';

const LAST_KEY = 'cutroom.edit.last';
const STORE_LIMIT = 300 * 1024 * 1024; // files up to this size are kept inside the browser with the project
const CSS_URL = new URL('../../css/editor.css', import.meta.url).href;

export async function mountEditor(root, api) {
  if (!document.querySelector(`link[href="${CSS_URL}"]`)) {
    const link = el('link', { rel: 'stylesheet', href: CSS_URL });
    document.head.append(link);
    await new Promise(r => { link.onload = r; link.onerror = r; });
  }
  const { ask, dialog, toast } = api;
  root.innerHTML = TEMPLATE;
  hydrateIcons(root);
  const $ = sel => root.querySelector(sel);
  const D = {
    name: $('#ed-name'), save: $('#ed-save'), undo: $('#ed-undo'), redo: $('#ed-redo'), menuBtn: $('#ed-menu-btn'), menu: $('#ed-menu'),
    exportBtn: $('#ed-export'), importBtn: $('#ed-import'), fileInput: $('#ed-file'), mediaGrid: $('#ed-media'), missing: $('#ed-missing'),
    tabs: root.querySelectorAll('.ed-tab'), panes: root.querySelectorAll('.ed-pane'), textPresets: $('#ed-text-presets'),
    stage: $('#ed-stage'), canvas: $('#ed-canvas'), empty: $('#ed-empty'), play: $('#ed-play'), time: $('#ed-time'), total: $('#ed-total'),
    ratio: $('#ed-ratio'), inspector: $('#ed-inspector'), timeline: $('#ed-timeline'), split: $('#ed-split'), dup: $('#ed-dup'),
    del: $('#ed-del'), zoomIn: $('#ed-zoom-in'), zoomOut: $('#ed-zoom-out'), fit: $('#ed-fit'), lib: $('.ed-lib'),
  };
  D.fileInput.accept = IMPORT_ACCEPT;

  const E = {
    project: null, lib: new Library(), selectedId: null, undo: [], redo: [], missing: new Set(), posters: new Map(),
    handles: new Map(), visible: false, pendingSnap: null,
  };
  const P = () => E.project;
  const mm = () => mediaMap(E.project);

  // ---------------------------------------------------------------- engines
  const preview = new Preview(D.canvas, E.lib, P);
  const timeline = new EditorTimeline(D.timeline, {
    getProject: P,
    posterOf: m => E.posters.get(m.id),
    isMissing: m => E.missing.has(m.id),
    onSeek: t => preview.seek(t),
    onSeekOnClick: (t) => preview.seek(t),
    onSelect: id => select(id),
    onBeginEdit: () => begin(),
    onChange: phase => {
      preview.invalidate();
      if (phase === 'commit') commit();
      else timeline.render();
    },
    onDropMedia: (id, track, where) => {
      const m = mm().get(id);
      if (m) addToTimeline(m, { track, ...where });
    },
  });
  preview.addEventListener('time', () => { timeline.setTime(preview.t, preview.playing); renderTime(); });
  preview.addEventListener('play', () => setIcon(D.play, 'pause'));
  preview.addEventListener('pause', () => setIcon(D.play, 'play'));
  new ResizeObserver(() => fitPreview()).observe(D.stage);

  function fitPreview() {
    const r = D.stage.getBoundingClientRect();
    if (E.project && r.width > 0) preview.fit(r.width - 24, r.height - 24);
  }

  // ---------------------------------------------------------------- history & saving
  function begin() {
    if (E.pendingSnap) return;
    E.pendingSnap = snapshot(E.project);
  }
  function commit({ inspector = true } = {}) {
    if (E.pendingSnap) {
      if (E.pendingSnap !== snapshot(E.project)) {
        E.undo.push(E.pendingSnap);
        if (E.undo.length > 150) E.undo.shift();
        E.redo = [];
      }
      E.pendingSnap = null;
    }
    if (!findItem(E.project, E.selectedId)) E.selectedId = null;
    preview.selectedId = E.selectedId;
    timeline.selectedId = E.selectedId;
    timeline.render();
    if (inspector) renderInspector();
    renderBar();
    preview.seek(clamp(preview.t, 0, duration(E.project)));
    saveSoon();
  }
  function change(fn, opts) { begin(); fn(); commit(opts); }
  function undo() {
    if (!E.undo.length) return;
    E.redo.push(snapshot(E.project));
    restore(E.project, E.undo.pop());
    afterRestore();
  }
  function redo() {
    if (!E.redo.length) return;
    E.undo.push(snapshot(E.project));
    restore(E.project, E.redo.pop());
    afterRestore();
  }
  function afterRestore() {
    if (!findItem(E.project, E.selectedId)) E.selectedId = null;
    D.ratio.value = E.project.ratio;
    fitPreview();
    commit();
  }

  const saveNow = async () => {
    if (!E.project) return;
    E.project.updatedAt = Date.now();
    const record = { ...E.project, media: E.project.media.map(m => ({ ...m, handle: E.handles.get(m.id) || undefined })) };
    try {
      await saveEdit(record);
      D.save.innerHTML = `${icon('check')}Saved in this browser`;
    } catch (err) {
      console.warn(err);
      D.save.textContent = 'Couldn’t save in this browser';
    }
  };
  const saveDebounced = debounce(saveNow, 600);
  function saveSoon() { D.save.textContent = 'Saving…'; saveDebounced(); }

  // ---------------------------------------------------------------- projects
  async function openProject(record) {
    preview.pause();
    saveDebounced.flush?.();
    E.lib.releaseAll();
    E.posters.clear();
    E.missing.clear();
    E.handles.clear();
    const { media = [], ...rest } = record;
    E.project = { ...newProject(), ...rest, media: media.map(({ handle, ...m }) => { if (handle) E.handles.set(m.id, handle); return m; }) };
    E.selectedId = null; E.undo = []; E.redo = []; E.pendingSnap = null;
    try { localStorage.setItem(LAST_KEY, E.project.id); } catch { /* ignore */ }
    D.name.value = E.project.name;
    D.ratio.value = E.project.ratio;
    for (const m of E.project.media) {
      let file = null;
      if (m.stored) file = await getBlob(m.id).catch(() => null);
      if (!file && E.handles.has(m.id)) {
        try {
          const h = E.handles.get(m.id);
          if ((await h.queryPermission?.({ mode: 'read' })) === 'granted') file = await h.getFile();
        } catch { /* moved or renamed */ }
      }
      if (file) { E.lib.attach(m, file); loadPoster(m); }
      else E.missing.add(m.id);
    }
    preview.t = 0;
    fitPreview();
    renderAll();
    preview.seek(0);
  }

  async function newVideo() {
    const p = newProject();
    await saveEdit(p);
    await openProject(p);
    toast('New video started.', 'ok');
  }

  async function ensureProject() {
    if (E.project) return;
    let last = null;
    try { last = localStorage.getItem(LAST_KEY); } catch { /* ignore */ }
    const rec = last ? await getEdit(last).catch(() => null) : null;
    if (rec) await openProject(rec);
    else { const p = newProject(); await saveEdit(p).catch(() => {}); await openProject(p); }
  }

  async function openPicker() {
    const items = await listEdits().catch(() => []);
    if (!items.length) { toast('No saved videos yet.', 'info'); return; }
    const list = el('div', { class: 'ed-recent' });
    const d = dialog({ title: 'Your videos', body: list, buttons: [{ label: 'Close', onClick: () => d.close() }] });
    const draw = rows => list.replaceChildren(...rows.map(r => {
      const row = el('div', { class: 'recent-item', role: 'button', tabindex: 0 },
        el('div', {}, el('b', {}, r.name || 'Untitled video'),
          el('span', { class: 'meta' }, `${(r.video?.length || 0)} clip${r.video?.length === 1 ? '' : 's'} · ${formatDuration(duration({ ...newProject(), ...r }))} · ${relativeDate(r.updatedAt)}${r.id === E.project?.id ? ' · open now' : ''}`)),
        el('div', { class: 'actions' }, el('button', { class: 'btn ghost sm icon-only danger', 'data-del': '', title: 'Delete', html: icon('trash') })));
      row.addEventListener('click', async e => {
        if (e.target.closest('[data-del]')) {
          d.close();
          const ok = await ask({ title: 'Delete this video project?', body: `“${r.name}” will be removed from this browser, with any photos and clips stored in it. Files on your computer aren’t touched.`, buttons: [{ label: 'Cancel', value: false }, { label: 'Delete', value: true, kind: 'primary' }] });
          if (ok) {
            for (const m of r.media || []) if (m.stored) await deleteBlob(m.id).catch(() => {});
            await deleteEdit(r.id);
            if (r.id === E.project?.id) { E.project = null; await ensureProject(); }
            openPicker();
          }
          return;
        }
        d.close();
        if (r.id !== E.project?.id) openProject(await getEdit(r.id));
      });
      return row;
    }));
    draw(items);
  }

  // ---------------------------------------------------------------- media
  async function loadPoster(m) {
    const url = await E.lib.poster(m);
    if (url) { E.posters.set(m.id, url); renderMedia(); timeline.render(); }
  }

  async function chooseFiles() {
    if (supportsFileSystemAccess) {
      try {
        const handles = await window.showOpenFilePicker({ id: 'cutroom-editor', multiple: true });
        const files = await Promise.all(handles.map(h => h.getFile()));
        return importFiles(files, { handles, place: !E.project.video.length && !E.project.audio.length });
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    D.fileInput.click();
  }

  /** Adds files to the media library (and optionally the timeline). */
  async function importFiles(files, { handles = [], place = false, store = false } = {}) {
    await ensureProject();
    const added = [];
    const errors = [];
    const status = files.length > 2 ? toast(`Adding ${files.length} files…`, 'info', { timeout: 2500 }) : null;
    void status;
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      try {
        const m = await E.lib.probe(f);
        if (store || m.kind === 'image' || f.size <= STORE_LIMIT) {
          try { await putBlob(m.id, f); m.stored = true; } catch (err) { console.warn('store', err); }
        }
        if (handles[i]) E.handles.set(m.id, handles[i]);
        E.project.media.push(m);
        added.push(m);
        loadPoster(m);
      } catch (err) {
        errors.push(err.message || String(err));
      }
    }
    if (errors.length) toast(errors[0] + (errors.length > 1 ? ` (and ${errors.length - 1} more)` : ''), 'warn', { timeout: 8000 });
    if (!added.length) return [];
    if (place) {
      begin();
      for (const m of added) addToTimeline(m, { silent: true });
      commit();
    } else {
      renderMedia();
      saveSoon();
    }
    switchTab('media');
    toast(`Added ${added.length} file${added.length === 1 ? '' : 's'}${place ? ' to your video' : ''}.`, 'ok');
    return added;
  }

  function addToTimeline(m, { track, index, time, silent = false } = {}) {
    if (E.missing.has(m.id)) { toast('Reconnect this file first.', 'warn'); return; }
    const target = track || (m.kind === 'audio' ? 'audio' : 'video');
    const doIt = () => {
      if (target === 'audio') {
        if (!m.hasAudio) { toast('That file has no sound.', 'warn'); return; }
        const start = time ?? (E.project.audio.length ? Math.max(...E.project.audio.map(a => a.start + a.out - a.in)) : 0);
        const tr = newTrack(m, Math.max(0, start));
        E.project.audio.push(tr);
        E.selectedId = tr.id;
      } else {
        if (m.kind === 'audio') { toast('Put music on the music track (the bottom row).', 'info'); return; }
        const clip = newClip(m);
        const i = index ?? E.project.video.length;
        E.project.video.splice(clamp(i, 0, E.project.video.length), 0, clip);
        E.selectedId = clip.id;
      }
    };
    if (silent) doIt(); else change(doIt);
  }

  async function removeMedia(m) {
    const used = E.project.video.some(c => c.mediaId === m.id) || E.project.audio.some(a => a.mediaId === m.id);
    if (used) {
      const ok = await ask({ title: 'Remove this file?', body: `“${m.name}” is used in your video. Removing it also takes it off the timeline.`, buttons: [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'primary' }] });
      if (!ok) return;
    }
    E.project.video = E.project.video.filter(c => c.mediaId !== m.id);
    E.project.audio = E.project.audio.filter(a => a.mediaId !== m.id);
    E.project.media = E.project.media.filter(x => x.id !== m.id);
    E.lib.release(m.id);
    E.missing.delete(m.id);
    E.handles.delete(m.id);
    if (m.stored) deleteBlob(m.id).catch(() => {});
    E.undo = []; E.redo = [];
    commit();
    renderMedia();
  }

  async function reconnect() {
    let fixed = 0;
    for (const id of [...E.missing]) {
      const h = E.handles.get(id);
      if (!h) continue;
      try {
        let perm = await h.queryPermission?.({ mode: 'read' });
        if (perm !== 'granted') perm = await h.requestPermission?.({ mode: 'read' });
        if (perm === 'granted') {
          const f = await h.getFile();
          const m = mm().get(id);
          E.lib.attach(m, f); E.missing.delete(id); loadPoster(m); fixed++;
        }
      } catch { /* still missing */ }
    }
    if (E.missing.size) await findFiles();
    else if (fixed) toast(`Reconnected ${fixed} file${fixed === 1 ? '' : 's'}.`, 'ok');
    renderAll();
  }

  async function findFiles() {
    const files = await new Promise(resolve => {
      const input = el('input', { type: 'file', multiple: true, accept: IMPORT_ACCEPT, style: { display: 'none' } });
      input.addEventListener('change', () => { resolve([...input.files]); input.remove(); });
      document.body.append(input);
      input.click();
    });
    let fixed = 0;
    for (const f of files) {
      const m = E.project.media.find(x => E.missing.has(x.id) && x.name === f.name && (!x.size || x.size === f.size))
        || E.project.media.find(x => E.missing.has(x.id) && x.name === f.name);
      if (!m) continue;
      E.lib.attach(m, f); E.missing.delete(m.id); loadPoster(m); fixed++;
      if (f.size <= STORE_LIMIT) { putBlob(m.id, f).then(() => { m.stored = true; saveSoon(); }).catch(() => {}); }
    }
    toast(fixed ? `Reconnected ${fixed} file${fixed === 1 ? '' : 's'}.` : 'Those files don’t match the missing ones (same name needed).', fixed ? 'ok' : 'warn');
    renderAll();
  }

  // ---------------------------------------------------------------- selection & editing
  function select(id) {
    E.selectedId = id;
    preview.selectedId = id;
    timeline.selectedId = id;
    timeline.render();
    renderInspector();
    preview.invalidate();
  }

  function selected() { return findItem(E.project, E.selectedId); }

  function splitSelected() {
    preview.pause();
    let newId = null;
    change(() => { newId = splitAt(E.project, preview.t, E.selectedId); if (newId) E.selectedId = newId; });
    if (!newId) toast('Move the playhead inside a clip to split it there.', 'info');
  }
  function deleteSelected() {
    if (!E.selectedId) return;
    change(() => { removeItem(E.project, E.selectedId); E.selectedId = null; });
  }
  function duplicateSelected() {
    if (!E.selectedId) return;
    change(() => { const id = duplicateItem(E.project, E.selectedId); if (id) E.selectedId = id; });
  }
  function addText(style) {
    const t0 = preview.t;
    const total = duration(E.project);
    const start = total > 0 && t0 >= total - 0.1 ? Math.max(0, total - 3) : t0;
    change(() => { const t = newTitle(style, start); E.project.text.push(t); E.selectedId = t.id; });
    setTimeout(() => D.inspector.querySelector('textarea')?.select(), 50);
  }

  // ---------------------------------------------------------------- rendering
  function renderAll() {
    renderMedia();
    timeline.selectedId = E.selectedId;
    timeline.render();
    renderInspector();
    renderBar();
    renderTime();
    preview.invalidate();
  }

  function renderBar() {
    D.undo.disabled = !E.undo.length;
    D.redo.disabled = !E.redo.length;
    const has = duration(E.project) > 0;
    D.exportBtn.disabled = !has;
    D.empty.hidden = has;
    const sel = selected();
    D.split.disabled = !has;
    D.dup.disabled = !sel;
    D.del.disabled = !sel;
  }

  function renderTime() {
    if (!E.project) return;
    D.time.textContent = formatTime(preview.t);
    D.total.textContent = formatTime(duration(E.project));
  }

  function renderMedia() {
    const p = E.project;
    const missing = p.media.filter(m => E.missing.has(m.id));
    D.missing.hidden = !missing.length;
    if (missing.length) {
      D.missing.querySelector('span').textContent = `${missing.length} file${missing.length === 1 ? ' needs' : 's need'} reconnecting`;
    }
    if (!p.media.length) {
      D.mediaGrid.replaceChildren(el('div', { class: 'ed-media-empty' },
        el('b', {}, 'No media yet'),
        el('span', {}, 'Add videos, photos and music, or drop them here. Clips from the Trimmer can be sent here too.')));
      return;
    }
    D.mediaGrid.replaceChildren(...p.media.map(m => {
      const poster = E.posters.get(m.id);
      const card = el('div', { class: `ed-card${E.missing.has(m.id) ? ' missing' : ''}`, draggable: 'true', 'data-id': m.id, title: `${m.name}\nDrag onto the timeline, or click + to add` },
        el('div', { class: 'ed-card-thumb', style: poster ? { backgroundImage: `url("${poster}")` } : {}, html: poster ? '' : icon(m.kind === 'audio' ? 'music' : m.kind === 'image' ? 'image' : 'film') },
          m.kind !== 'image' ? el('span', { class: 'ed-card-dur' }, formatDuration(m.duration)) : null,
          E.missing.has(m.id) ? el('span', { class: 'ed-card-missing' }, 'Missing') : null),
        el('div', { class: 'ed-card-name' }, m.name),
        el('div', { class: 'ed-card-actions' },
          el('button', { class: 'btn sm icon-only', 'data-add': '', title: m.kind === 'audio' ? 'Add to the music track' : 'Add to the end of the video', html: icon('plus') }),
          el('button', { class: 'btn ghost sm icon-only danger', 'data-remove': '', title: 'Remove from this project', html: icon('trash') })));
      card.addEventListener('dragstart', e => { e.dataTransfer.setData('application/x-cutroom-media', m.id); e.dataTransfer.effectAllowed = 'copy'; });
      card.addEventListener('click', e => {
        if (e.target.closest('[data-remove]')) return removeMedia(m);
        if (e.target.closest('[data-add]')) return addToTimeline(m);
      });
      card.addEventListener('dblclick', () => addToTimeline(m));
      return card;
    }));
  }

  // ---- inspector building blocks ----
  function field(label, control, hint) {
    return el('div', { class: 'ed-field' }, el('span', { class: 'ed-field-label' }, label), control, hint ? el('span', { class: 'ed-hint' }, hint) : null);
  }
  function slider({ value, min, max, step, fmt, onInput }) {
    const out = el('span', { class: 'ed-val' }, fmt(value));
    const r = el('input', { type: 'range', min, max, step, value });
    r.addEventListener('pointerdown', begin);
    r.addEventListener('keydown', begin);
    r.addEventListener('input', () => { const v = Number(r.value); out.textContent = fmt(v); onInput(v); preview.invalidate(); timeline.render(); });
    r.addEventListener('change', () => commit({ inspector: false }));
    return el('div', { class: 'ed-slider' }, r, out);
  }
  function seg(options, value, onPick) {
    const wrap = el('div', { class: 'ed-seg' });
    for (const [v, label] of options) {
      const b = el('button', { type: 'button', class: v === value ? 'on' : '' }, label);
      b.addEventListener('click', () => { change(() => onPick(v)); });
      wrap.append(b);
    }
    return wrap;
  }
  function colorInput(value, onPick) {
    const c = el('input', { type: 'color', value });
    c.addEventListener('focus', begin);
    c.addEventListener('pointerdown', begin);
    c.addEventListener('input', () => { onPick(c.value); preview.invalidate(); });
    c.addEventListener('change', () => commit({ inspector: false }));
    return c;
  }
  function check(label, checked, onPick) {
    const c = el('input', { type: 'checkbox', checked });
    c.addEventListener('change', () => change(() => onPick(c.checked)));
    return el('label', { class: 'check-row' }, c, label);
  }
  const pct = v => `${Math.round(v * 100)}%`;
  const secs = v => (v ? `${v.toFixed(1)}s` : 'Off');
  const signed = v => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`;

  function renderInspector() {
    const box = D.inspector;
    const p = E.project;
    const found = selected();
    if (!found) {
      box.replaceChildren(
        el('h3', {}, 'Video settings'),
        field('Shape', seg(Object.entries(RATIOS).map(([k, v]) => [k, k]), p.ratio, v => { p.ratio = v; D.ratio.value = v; setTimeout(fitPreview)}), RATIOS[p.ratio].hint),
        field('Background', colorInput(p.background, v => { p.background = v; }), 'Shows behind photos and videos that don’t fill the frame.'),
        el('div', { class: 'ed-tip' },
          el('b', {}, 'How it works'),
          el('ol', {},
            el('li', {}, 'Add media on the left, then drag it onto the timeline.'),
            el('li', {}, 'Click a clip to change it here. Drag its edges to trim; press S to split at the playhead.'),
            el('li', {}, 'Add text from the Text tab and drag it around on the video.'),
            el('li', {}, 'Click Export video when you’re done.'))));
      return;
    }
    const { kind, item } = found;
    const m = item.mediaId ? mm().get(item.mediaId) : null;
    const head = (title, sub) => el('div', { class: 'ed-insp-head' }, el('h3', {}, title), sub ? el('span', { class: 'muted small' }, sub) : null);
    const actions = el('div', { class: 'ed-insp-actions' },
      el('button', { class: 'btn sm', type: 'button', onclick: duplicateSelected, html: `${icon('copy')}Duplicate` }),
      el('button', { class: 'btn sm danger', type: 'button', onclick: deleteSelected, html: `${icon('trash')}Delete` }));

    if (kind === 'clip') {
      const photo = m?.kind === 'image';
      const parts = [head(photo ? 'Photo' : 'Video clip', `${m?.name || 'Missing file'} · ${formatDuration(clipLen(item, m))}`)];
      parts.push(field('Frame', seg([['fit', 'Fit'], ['fill', 'Fill']], item.fit, v => { item.fit = v; }), item.fit === 'fill' ? 'Fills the frame; edges may be cropped.' : 'Shows all of it; may leave bars.'));
      if (photo) {
        parts.push(field('Duration', slider({ value: item.dur, min: 0.5, max: 30, step: 0.5, fmt: v => `${v.toFixed(1)}s`, onInput: v => { item.dur = v; } })));
      }
      if (!photo && m?.hasAudio) {
        parts.push(field('Volume', slider({ value: item.volume, min: 0, max: 2, step: 0.05, fmt: pct, onInput: v => { item.volume = v; } })));
        parts.push(check('Mute this clip', item.muted, v => { item.muted = v; }));
      }
      parts.push(field('Fade in', slider({ value: item.fadeIn, min: 0, max: 3, step: 0.1, fmt: secs, onInput: v => { item.fadeIn = v; } })));
      parts.push(field('Fade out', slider({ value: item.fadeOut, min: 0, max: 3, step: 0.1, fmt: secs, onInput: v => { item.fadeOut = v; } })));
      const adj = item.adjust || (item.adjust = { brightness: 0, contrast: 0, saturation: 0 });
      parts.push(el('h4', {}, 'Color'));
      parts.push(field('Brightness', slider({ value: adj.brightness, min: -0.6, max: 0.6, step: 0.02, fmt: signed, onInput: v => { adj.brightness = v; } })));
      parts.push(field('Contrast', slider({ value: adj.contrast, min: -0.6, max: 0.6, step: 0.02, fmt: signed, onInput: v => { adj.contrast = v; } })));
      parts.push(field('Saturation', slider({ value: adj.saturation, min: -1, max: 1, step: 0.02, fmt: signed, onInput: v => { adj.saturation = v; } })));
      if (adj.brightness || adj.contrast || adj.saturation) {
        const reset = el('button', { class: 'link small', type: 'button' }, 'Reset color');
        reset.addEventListener('click', () => change(() => { item.adjust = { brightness: 0, contrast: 0, saturation: 0 }; }));
        parts.push(reset);
      }
      parts.push(actions);
      box.replaceChildren(...parts);
      return;
    }

    if (kind === 'text') {
      const area = el('textarea', { rows: 3, spellcheck: 'true' });
      area.value = item.text;
      area.addEventListener('focus', begin);
      area.addEventListener('input', () => { item.text = area.value; preview.invalidate(); timeline.render(); });
      area.addEventListener('change', () => commit({ inspector: false }));
      const fontSel = el('select', { class: 'select sm' }, ...Object.entries(FONTS).map(([k, f]) => el('option', { value: k }, f.label)));
      fontSel.value = item.font;
      fontSel.addEventListener('change', () => change(() => { item.font = fontSel.value; }, { inspector: false }));
      box.replaceChildren(
        head('Text', `${formatTime(item.start)} · ${formatDuration(item.dur)}`),
        field('Words', area),
        field('Style', seg(Object.entries(TEXT_STYLES).map(([k, s]) => [k, s.label]), item.style, v => {
          const s = TEXT_STYLES[v];
          Object.assign(item, { style: v, font: s.font, size: s.size, color: s.color, box: s.box, boxColor: s.boxColor, align: s.align, x: s.x, y: s.y, bold: s.bold });
        })),
        field('Font', fontSel),
        field('Size', slider({ value: item.size, min: 0.03, max: 0.2, step: 0.005, fmt: v => `${Math.round(v * 1000) / 10}`, onInput: v => { item.size = v; } })),
        el('div', { class: 'ed-row' }, field('Text color', colorInput(item.color, v => { item.color = v; })), field('Box color', colorInput(item.boxColor, v => { item.boxColor = v; }))),
        check('Show a box behind the text', item.box, v => { item.box = v; }),
        check('Bold', item.bold, v => { item.bold = v; }),
        field('Place', seg([['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']], null, v => { item.y = v === 'top' ? 0.14 : v === 'middle' ? 0.5 : 0.85; if (item.align !== 'left') item.x = 0.5; }), 'Or drag the text on the video.'),
        field('Align', seg([['left', 'Left'], ['center', 'Center']], item.align, v => { item.align = v; item.x = v === 'left' ? 0.06 : 0.5; })),
        check('Fade in and out', item.fade, v => { item.fade = v; }),
        actions);
      return;
    }

    // music
    box.replaceChildren(
      head('Music & sound', `${m?.name || 'Missing file'} · ${formatDuration(item.out - item.in)}`),
      field('Volume', slider({ value: item.volume, min: 0, max: 2, step: 0.05, fmt: pct, onInput: v => { item.volume = v; } })),
      field('Fade in', slider({ value: item.fadeIn, min: 0, max: 5, step: 0.1, fmt: secs, onInput: v => { item.fadeIn = v; } })),
      field('Fade out', slider({ value: item.fadeOut, min: 0, max: 5, step: 0.1, fmt: secs, onInput: v => { item.fadeOut = v; } })),
      el('button', { class: 'btn sm', type: 'button', html: `${icon('target')}Start here (at the playhead)`, onclick: () => change(() => { item.start = preview.t; }) }),
      actions);
  }

  function switchTab(name) {
    D.tabs.forEach(t => t.classList.toggle('on', t.dataset.tab === name));
    D.panes.forEach(p => { p.hidden = p.dataset.pane !== name; });
  }

  // ---------------------------------------------------------------- preview interaction (drag titles)
  D.canvas.addEventListener('pointerdown', e => {
    const r = D.canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    const hit = preview.titleAt(x, y);
    if (!hit) {
      const lay = layout(E.project);
      const entry = entryAt(lay, preview.t);
      select(entry ? entry.clip.id : null);
      return;
    }
    const t = E.project.text.find(i => i.id === hit.id);
    if (!t) return;
    select(t.id);
    D.canvas.setPointerCapture(e.pointerId);
    const x0 = t.x, y0 = t.y;
    let moved = false;
    const move = ev => {
      const dx = (ev.clientX - e.clientX) / r.width, dy = (ev.clientY - e.clientY) / r.height;
      if (!moved && Math.abs(dx) + Math.abs(dy) < 0.004) return;
      if (!moved) { moved = true; begin(); }
      let nx = clamp(x0 + dx, 0, 1), ny = clamp(y0 + dy, 0, 1);
      if (t.align !== 'left' && Math.abs(nx - 0.5) < 0.015) nx = 0.5;
      if (Math.abs(ny - 0.5) < 0.015) ny = 0.5;
      t.x = nx; t.y = ny;
      preview.invalidate();
    };
    const up = () => {
      D.canvas.removeEventListener('pointermove', move);
      D.canvas.removeEventListener('pointerup', up);
      if (moved) commit({ inspector: false });
    };
    D.canvas.addEventListener('pointermove', move);
    D.canvas.addEventListener('pointerup', up);
  });
  D.canvas.addEventListener('dblclick', e => {
    const r = D.canvas.getBoundingClientRect();
    if (preview.titleAt(e.clientX - r.left, e.clientY - r.top)) D.inspector.querySelector('textarea')?.focus();
  });

  // ---------------------------------------------------------------- export
  async function exportVideo() {
    preview.pause();
    const total = duration(E.project);
    if (total <= 0) return;
    const missingUsed = [...E.missing].filter(id => E.project.video.some(c => c.mediaId === id) || E.project.audio.some(a => a.mediaId === id));
    if (missingUsed.length) { toast('Some files in your video need reconnecting first (see the Media panel).', 'warn'); return; }
    const res = el('select', { class: 'select' }, ...[1080, 720, 480].map(h => {
      const s = outputSize(E.project, h);
      return el('option', { value: h }, `${h}p · ${s.width}×${s.height}`);
    }));
    const fps = el('select', { class: 'select' }, el('option', { value: 30 }, '30 fps (standard)'), el('option', { value: 24 }, '24 fps (film look)'), el('option', { value: 60 }, '60 fps (smooth motion)'));
    const body = el('div', { class: 'ai-form' },
      el('p', {}, `${RATIOS[E.project.ratio].label} · ${formatDuration(total)}. Your video is made on this computer; nothing is uploaded.`),
      el('div', { class: 'field-row' }, el('label', { class: 'field' }, el('span', {}, 'Quality'), res), el('label', { class: 'field' }, el('span', {}, 'Frame rate'), fps)),
      el('p', { class: 'muted small' }, 'Exporting usually takes less time than the video lasts. Keep this tab open while it runs.'));
    const d = dialog({ title: 'Export video', body, buttons: [{ label: 'Cancel', onClick: () => d.close() }, { label: 'Export MP4', kind: 'primary', onClick: () => run() }] });

    async function run() {
      const ctrl = new AbortController();
      const bar = el('div', { class: 'bar' }, el('div', { class: 'bar-fill' }));
      const label = el('p', { class: 'muted' }, 'Getting ready…');
      d.setTitle('Exporting…');
      d.setBody(el('div', { class: 'ai-run' }, bar, label));
      d.setButtons([{ label: 'Cancel', onClick: () => { ctrl.abort(); d.close(); } }]);
      const started = performance.now();
      let out;
      try {
        out = await renderProject({
          project: E.project, lib: E.lib, height: Number(res.value), fps: Number(fps.value), signal: ctrl.signal,
          onProgress: (f, text) => {
            bar.firstChild.style.width = `${Math.round(f * 100)}%`;
            const el2 = (performance.now() - started) / 1000;
            const left = f > 0.03 ? el2 / f - el2 : null;
            label.textContent = `${text}${left != null && f < 1 ? ` · about ${formatDuration(left)} left` : ''}`;
          },
        });
      } catch (err) {
        if (ctrl.signal.aborted || err?.name === 'AbortError') { toast('Export canceled.', 'info'); return; }
        console.error(err);
        if (err?.code === 'no-encoder' && recordType()) { offerRecording(err); return; }
        showFailure(err);
        return;
      }
      finished(out);
    }

    function finished(out) {
      const name = `${safeName(E.project.name, 'CutRoom video')}.${out.ext || 'mp4'}`;
      d.setTitle('Your video is ready');
      d.setBody(el('div', {},
        el('p', {}, `${name} · ${formatBytes(out.blob.size)} · ${out.width}×${out.height}`),
        out.ext === 'webm' ? el('p', { class: 'muted small' }, 'This browser records WebM files. They play in Chrome, Edge, Firefox and VLC and upload to YouTube; for Instagram or iPhone, export from another browser or convert it.') : null));
      d.setButtons([
        { label: 'Close', onClick: () => d.close() },
        { label: 'Download', kind: 'primary', onClick: () => { downloadBlob(out.blob, name); d.close(); toast(`Downloading ${name}`, 'ok'); } },
      ]);
    }

    function offerRecording(err) {
      const total = duration(E.project);
      d.setTitle('Record your video instead?');
      d.setBody(el('div', { class: 'ai-form' },
        el('p', {}, err.message),
        el('p', {}, `CutRoom can still make your video by playing it and recording it. It takes as long as the video (${formatDuration(total)}), and this tab needs to stay open and in front the whole time. The sound is muted while it records.`),
        el('p', { class: 'muted small' }, 'Your project is saved and isn’t affected either way.')));
      d.setButtons([
        { label: 'Cancel', onClick: () => d.close() },
        { label: 'Record video', kind: 'primary', onClick: () => record() },
      ]);
    }

    async function record() {
      const ctrl = new AbortController();
      const bar = el('div', { class: 'bar' }, el('div', { class: 'bar-fill' }));
      const label = el('p', { class: 'muted' }, 'Getting ready…');
      d.setTitle('Recording your video…');
      d.setBody(el('div', { class: 'ai-run' }, bar, label));
      d.setButtons([{ label: 'Cancel', onClick: () => { ctrl.abort(); d.close(); } }]);
      let out;
      try {
        out = await recordProject({
          preview, project: E.project, height: Number(res.value), fps: Number(fps.value), signal: ctrl.signal,
          onProgress: (f, text) => { bar.firstChild.style.width = `${Math.round(f * 100)}%`; label.textContent = text; },
        });
      } catch (err) {
        if (ctrl.signal.aborted || err?.name === 'AbortError') { toast('Recording canceled.', 'info'); return; }
        console.error(err);
        showFailure(err);
        return;
      }
      finished(out);
    }

    async function showFailure(err) {
      const report = await browserReport().catch(() => '');
      d.setTitle('Export didn’t finish');
      d.setBody(el('div', {},
        el('p', {}, err.message || String(err)),
        el('p', { class: 'muted small' }, 'Your project is still saved in this browser. Nothing is lost.'),
        report ? el('details', { class: 'ed-report' }, el('summary', {}, 'Details for support'), el('pre', {}, report)) : null));
      d.setButtons([
        ...(report ? [{ label: 'Copy details', onClick: () => navigator.clipboard.writeText(report).then(() => toast('Details copied.', 'ok'), () => toast('Couldn’t copy. Select the text instead.', 'warn')) }] : []),
        { label: 'Close', kind: 'primary', onClick: () => d.close() },
      ]);
    }
  }

  // ---------------------------------------------------------------- backups
  async function saveBackup() {
    preview.pause();
    await saveNow();
    const p = E.project;
    const used = p.media.filter(m => E.lib.file(m.id));
    const missing = p.media.length - used.length;
    const small = used.filter(m => m.stored || m.kind === 'image');
    const big = used.filter(m => !small.includes(m));
    const sum = list => list.reduce((n, m) => n + (E.lib.file(m.id)?.size || 0), 0);
    const includeBig = el('input', { type: 'checkbox', checked: true });
    const body = el('div', { class: 'ai-form' },
      el('p', {}, 'Saves this video project and its files as one file. Open it with Video → Open a backup… in any browser or on another computer.'),
      el('p', { class: 'muted small' }, `${small.length} file${small.length === 1 ? '' : 's'} kept in this browser (${formatBytes(sum(small))}).`),
      big.length ? el('label', { class: 'check-row' }, includeBig, `Also include ${big.length} large file${big.length === 1 ? '' : 's'} linked from your computer (${formatBytes(sum(big))})`) : null,
      missing ? el('p', { class: 'muted small' }, `${missing} file${missing === 1 ? ' isn’t' : 's aren’t'} connected right now and won’t be included; reconnect ${missing === 1 ? 'it' : 'them'} first to include ${missing === 1 ? 'it' : 'them'}.`) : null);
    const go = await ask({ title: 'Save a backup', body, buttons: [{ label: 'Cancel', value: false }, { label: 'Save backup', value: true, kind: 'primary' }] });
    if (!go) return;
    const files = [...small, ...(big.length && includeBig.checked ? big : [])].map(m => ({ id: m.id, file: E.lib.file(m.id) }));
    const record = { ...p, media: p.media.map(m => ({ ...m })) };
    const blob = makeBackup(record, files);
    const name = `${safeName(p.name, 'CutRoom video')}${BACKUP_EXT}`;
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const h = await window.showSaveFilePicker({ suggestedName: name, id: 'cutroom-backup', types: [{ description: 'CutRoom video backup', accept: { 'application/octet-stream': [BACKUP_EXT] } }] });
        const w = await h.createWritable();
        toast('Saving the backup…', 'info', { timeout: 2500 });
        await blob.stream().pipeTo(w);
        toast(`Backup saved: ${h.name} (${formatBytes(blob.size)})`, 'ok');
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
        console.warn(err);
      }
    }
    downloadBlob(blob, name);
    toast(`Downloading ${name} (${formatBytes(blob.size)})`, 'ok');
  }

  function chooseBackup() {
    const input = el('input', { type: 'file', accept: BACKUP_EXT, style: { display: 'none' } });
    input.addEventListener('change', () => { const f = input.files[0]; input.remove(); if (f) openBackup(f); });
    document.body.append(input);
    input.click();
  }

  async function openBackup(file) {
    let data;
    try { data = await readBackup(file); } catch (err) { toast(err.message, 'warn', { timeout: 8000 }); return; }
    // New ids, so a backup opened in the same browser never clashes with the original.
    const ids = new Map();
    const src = data.project;
    const media = (src.media || []).map(m => { const id = uid('m_'); ids.set(m.id, id); return { ...m, id, stored: false }; });
    const remap = list => (list || []).map(x => ({ ...x, mediaId: ids.get(x.mediaId) || x.mediaId }));
    const project = { ...newProject(src.name), ...src, id: uid('e_'), media, video: remap(src.video), audio: remap(src.audio), createdAt: Date.now(), updatedAt: Date.now() };
    let stored = 0;
    for (const [oldId, f] of data.files) {
      const id = ids.get(oldId);
      if (!id) continue;
      try { await putBlob(id, f); project.media.find(m => m.id === id).stored = true; stored++; } catch (err) { console.warn('backup store', err); }
    }
    await saveEdit(project);
    await openProject(project);
    const missing = project.media.length - stored;
    toast(`Opened “${project.name}”${missing ? `. ${missing} file${missing === 1 ? ' wasn’t' : 's weren’t'} in the backup; use Reconnect to add ${missing === 1 ? 'it' : 'them'}.` : '.'}`, missing ? 'warn' : 'ok', { timeout: 7000 });
  }

  // ---------------------------------------------------------------- wiring
  D.play.addEventListener('click', () => preview.toggle());
  root.querySelector('#ed-start').addEventListener('click', () => preview.seek(0));
  root.querySelector('#ed-end').addEventListener('click', () => preview.seek(duration(E.project)));
  D.ratio.replaceChildren(...Object.entries(RATIOS).map(([k, v]) => el('option', { value: k }, `${v.label}`)));
  D.ratio.addEventListener('change', () => { change(() => { E.project.ratio = D.ratio.value; }); fitPreview(); D.ratio.blur(); });
  D.exportBtn.addEventListener('click', exportVideo);
  D.importBtn.addEventListener('click', chooseFiles);
  root.querySelector('#ed-empty-add').addEventListener('click', chooseFiles);
  D.fileInput.addEventListener('change', () => {
    const files = [...D.fileInput.files];
    D.fileInput.value = '';
    if (files.length) importFiles(files, { place: !E.project.video.length && !E.project.audio.length });
  });
  D.missing.querySelector('button').addEventListener('click', reconnect);
  D.undo.addEventListener('click', undo);
  D.redo.addEventListener('click', redo);
  D.split.addEventListener('click', splitSelected);
  D.dup.addEventListener('click', duplicateSelected);
  D.del.addEventListener('click', deleteSelected);
  D.zoomIn.addEventListener('click', () => timeline.zoomIn());
  D.zoomOut.addEventListener('click', () => timeline.zoomOut());
  D.fit.addEventListener('click', () => timeline.fit());
  D.tabs.forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  for (const [k, s] of Object.entries(TEXT_STYLES)) {
    const b = el('button', { type: 'button', class: `ed-text-preset ed-tp-${k}` }, el('span', {}, s.label));
    b.addEventListener('click', () => addText(k));
    D.textPresets.append(b);
  }
  D.name.addEventListener('input', () => { E.project.name = D.name.value.trim() || 'Untitled video'; saveSoon(); });
  D.name.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') D.name.blur(); });
  D.menuBtn.addEventListener('click', e => { e.stopPropagation(); D.menu.hidden = !D.menu.hidden; });
  document.addEventListener('click', e => { if (!D.menu.hidden && !D.menu.contains(e.target)) D.menu.hidden = true; });
  D.menu.addEventListener('click', e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    D.menu.hidden = true;
    ({ new: newVideo, open: openPicker, add: chooseFiles, backup: saveBackup, restore: chooseBackup })[b.dataset.action]?.();
  });

  // Files dropped onto the Editor go into the media library.
  root.addEventListener('dragover', e => {
    if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); root.classList.add('ed-dropping'); }
  });
  root.addEventListener('dragleave', e => { if (!root.contains(e.relatedTarget)) root.classList.remove('ed-dropping'); });
  root.addEventListener('drop', e => {
    root.classList.remove('ed-dropping');
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    const backup = files.find(isBackup);
    if (backup) { openBackup(backup); return; }
    const usable = files.filter(f => kindOf(f));
    if (!usable.length) { toast('Drop videos, photos or music files.', 'warn'); return; }
    importFiles(usable, { place: !E.project.video.length && !E.project.audio.length });
  });

  document.addEventListener('keydown', e => {
    if (!E.visible || !document.getElementById('modal').hidden) return;
    const typing = e.target.closest?.('input, textarea, select, [contenteditable]') && e.target.type !== 'range' && e.target.type !== 'checkbox';
    if (typing) return;
    const mod = e.metaKey || e.ctrlKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (mod && k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && k === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k === 'd') { e.preventDefault(); duplicateSelected(); return; }
    if (mod && k === 'e') { e.preventDefault(); exportVideo(); return; }
    if (mod && k === 's') { e.preventDefault(); saveBackup(); return; }
    if (mod || e.altKey) return;
    const fr = 1 / 30;
    const map = {
      ' ': () => { if (e.target.tagName === 'BUTTON') e.target.blur(); preview.toggle(); },
      k: () => preview.toggle(),
      s: splitSelected,
      Delete: deleteSelected,
      Backspace: deleteSelected,
      Escape: () => select(null),
      ArrowLeft: () => preview.seek(preview.t - (e.shiftKey ? 1 : fr)),
      ArrowRight: () => preview.seek(preview.t + (e.shiftKey ? 1 : fr)),
      Home: () => preview.seek(0),
      End: () => preview.seek(duration(E.project)),
      '+': () => timeline.zoomIn(), '=': () => timeline.zoomIn(), '-': () => timeline.zoomOut(), '0': () => timeline.fit(),
      t: () => addText('title'),
    };
    if (map[k]) { e.preventDefault(); map[k](); }
  });

  // ---------------------------------------------------------------- public API
  return {
    async show() {
      E.visible = true;
      await ensureProject();
      fitPreview();
      timeline.render();
      preview.invalidate();
    },
    hide() {
      E.visible = false;
      preview.pause();
      saveDebounced.flush?.();
    },
    importFiles,
    get visible() { return E.visible; },
    shortcuts: [
      ['Space', 'Play / pause'], ['S', 'Split at the playhead'], ['T', 'Add a title'], ['Delete', 'Delete the selected item'],
      [`${isMac ? '⌘' : 'Ctrl'} + D`, 'Duplicate'], ['← →', 'Move one frame (Shift: one second)'], [`${isMac ? '⌘' : 'Ctrl'} + Z`, 'Undo'],
      ['+  −  0', 'Zoom the timeline'], [`${isMac ? '⌘' : 'Ctrl'} + E`, 'Export'],
      [`${isMac ? '⌘' : 'Ctrl'} + S`, 'Save a backup file (your work also saves itself in this browser)'],
    ],
    _debug: { E, preview, timeline },
  };
}

const TEMPLATE = `
<div class="ed">
  <div class="ed-bar">
    <input id="ed-name" class="name-input" aria-label="Video name" spellcheck="false">
    <span id="ed-save" class="save-state"></span>
    <div class="ed-bar-right">
      <button class="btn ghost icon-only" id="ed-undo" title="Undo (Ctrl+Z)" aria-label="Undo" data-icon="undo"></button>
      <button class="btn ghost icon-only" id="ed-redo" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" data-icon="redo"></button>
      <div class="menu-wrap">
        <button class="btn ghost" id="ed-menu-btn" data-icon="folder">Video</button>
        <div class="menu" id="ed-menu" hidden>
          <button data-action="new" data-icon="plus">New video</button>
          <button data-action="open" data-icon="open">Your videos…</button>
          <button data-action="add" data-icon="film">Add media…</button>
          <button data-action="backup" data-icon="save">Save a backup…<span class="menu-key">${isMac ? '⌘' : 'Ctrl+'}S</span></button>
          <button data-action="restore" data-icon="open">Open a backup…</button>
        </div>
      </div>
      <button class="btn primary" id="ed-export" data-icon="download">Export video</button>
    </div>
  </div>
  <div class="ed-main">
    <aside class="ed-lib">
      <div class="ed-tabs">
        <button class="ed-tab on" data-tab="media" data-icon="film">Media</button>
        <button class="ed-tab" data-tab="text" data-icon="text">Text</button>
      </div>
      <div class="ed-pane" data-pane="media">
        <button class="btn primary block" id="ed-import" data-icon="plus">Add media</button>
        <input type="file" id="ed-file" multiple hidden>
        <div class="ed-missing" id="ed-missing" hidden><span></span><button class="btn sm">Reconnect</button></div>
        <div class="ed-media-grid" id="ed-media"></div>
      </div>
      <div class="ed-pane" data-pane="text" hidden>
        <p class="muted small">Click a style to add it at the playhead, then type your words on the right.</p>
        <div class="ed-text-presets" id="ed-text-presets"></div>
      </div>
    </aside>
    <section class="ed-center">
      <div class="ed-stage" id="ed-stage">
        <canvas id="ed-canvas"></canvas>
        <div class="ed-empty" id="ed-empty">
          <span data-icon="clapper"></span>
          <b>Make a video</b>
          <span>Add videos, photos and music, put them in order, add text, then export one MP4.</span>
          <button class="btn primary" id="ed-empty-add" data-icon="plus">Add media</button>
        </div>
      </div>
      <div class="ed-transport">
        <div class="ed-t-left">
          <button class="btn ghost icon-only" id="ed-start" title="Go to start (Home)" aria-label="Go to start" data-icon="frameback"></button>
          <button class="btn play" id="ed-play" title="Play / pause (Space)" aria-label="Play" data-icon="play"></button>
          <button class="btn ghost icon-only" id="ed-end" title="Go to end (End)" aria-label="Go to end" data-icon="framefwd"></button>
          <span class="ed-timecode"><span id="ed-time">0:00.00</span> <span class="muted">/ <span id="ed-total">0:00.00</span></span></span>
        </div>
        <label class="ed-ratio-wrap">Shape <select id="ed-ratio" class="select sm"></select></label>
      </div>
    </section>
    <aside class="ed-inspector" id="ed-inspector"></aside>
  </div>
  <div class="ed-tl-wrap">
    <div class="ed-tl-tools">
      <button class="btn sm" id="ed-split" data-icon="split" title="Split at the playhead (S)">Split</button>
      <button class="btn ghost sm" id="ed-dup" data-icon="copy" title="Duplicate (Ctrl+D)">Duplicate</button>
      <button class="btn ghost sm danger" id="ed-del" data-icon="trash" title="Delete (Del)">Delete</button>
      <span class="grow"></span>
      <button class="btn ghost sm icon-only" id="ed-zoom-out" data-icon="zoomout" title="Zoom out (−)" aria-label="Zoom out"></button>
      <button class="btn ghost sm icon-only" id="ed-zoom-in" data-icon="zoomin" title="Zoom in (+)" aria-label="Zoom in"></button>
      <button class="btn ghost sm" id="ed-fit" title="Show everything (0)">Fit</button>
    </div>
    <div id="ed-timeline"></div>
  </div>
</div>`;
