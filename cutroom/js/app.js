// CutRoom: main controller. Wires the player, timeline, clip list, export and
// local project storage together.
import { MediaFile, ACCEPT, describeMedia, audioTrackLabel } from './media.js';
import {
  parseYouTubeUrl, youtubeLink, youtubeWatchUrl, youtubeStudioUrl, parseYouTubeTime, EMBED_BLOCKED,
} from './youtube.js';
import {
  savedPasscode, savePasscode, forgetPasscode, checkPasscode, suggestFromMedia, suggestFromYouTube,
} from './ai.js';
import { Player } from './player.js';
import { ViewZoom } from './viewzoom.js';
import { initHelp } from './help.js';
import { Timeline } from './timeline.js';
import {
  DEFAULT_SETTINGS, exportClip, estimateSize, plan, clipFileName, zipClips, isCanceled, chosenAudio, audioPlan,
} from './exporter.js';
import { WEB_FRIENDLY_AUDIO, audioLabel } from './codecs.js';
import {
  saveProject, listProjects, deleteProject, getProject, toProjectFile, fromProjectFile, clipsToCsv, requestPersistence, listEdits,
} from './store.js';
import { hydrateIcons, icon, setIcon } from './icons.js';
import {
  CLIP_COLORS, formatTime, formatDuration, parseTime, formatBytes, safeName, baseName, clamp, uid, debounce, el,
  downloadBlob, relativeDate, isMac, supportsFileSystemAccess, supportsFolderSave,
} from './util.js';

const VERSION = '1.4.0';
const MIN_CLIP = 0.1;
const LARGE_ONE = 900 * 1024 ** 2;   // a single in-memory clip bigger than this risks running out of memory
const LARGE_TOTAL = 1.8 * 1024 ** 3;
const MEDIA_EXTS = ['.mp4', '.m4v', '.mov', '.mkv', '.webm', '.ts', '.mts', '.m2ts', '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac'];

const $ = id => document.getElementById(id);
const app = $('app');
const D = {
  welcome: $('welcome'), editor: $('editor'), recent: $('recent'), recentList: $('recent-list'),
  dropzone: $('dropzone'), fileInput: $('file-input'), projectInput: $('project-input'),
  name: $('project-name'), saveState: $('save-state'),
  video: $('video'), frames: $('frames'), audioPoster: $('audio-poster'), viewerNote: $('viewer-note'), viewerLoading: $('viewer-loading'),
  play: $('btn-play'), tcCurrent: $('tc-current'), tcDuration: $('tc-duration'),
  btnIn: $('btn-in'), btnOut: $('btn-out'), hint: $('hint'), speed: $('speed'), mute: $('btn-mute'), volume: $('volume'),
  clipList: $('clip-list'), clipCount: $('clip-count'), clipTotal: $('clip-total'), toggleAll: $('btn-toggle-all'),
  exportDesc: $('export-desc'), optsEncode: $('opts-encode'), optsAudio: $('opts-audio'), optFrame: $('opt-frame'), optCrop: $('opt-crop'),
  optCropWrap: $('opt-crop-wrap'), optSize: $('opt-size'), optTrack: $('opt-track'), optTrackWrap: $('opt-track-wrap'),
  optAudio: $('opt-audio'), optAudioWrap: $('opt-audio-wrap'), exportNote: $('export-note'),
  btnExport: $('btn-export'), btnFolder: $('btn-folder'), run: $('export-run'), runBar: $('run-bar'), runLabel: $('run-label'),
  done: $('export-done'), btnZip: $('btn-zip'), meta: $('media-meta'), zoom: $('zoom'), btnWave: $('btn-wave'),
  studio: $('studio'), modeBtns: document.querySelectorAll('[data-mode]'),
  ytHost: $('yt-host'), exportPanel: $('export'), plan: $('plan'), btnAi: $('btn-ai'),
  linkForm: $('link-form'), linkInput: $('link-input'),
  modal: $('modal'), modalTitle: $('modal-title'), modalBody: $('modal-body'), modalActions: $('modal-actions'), toasts: $('toasts'),
};

const S = {
  mode: null,           // 'file' | 'url' | 'youtube'
  project: null,
  media: null,
  info: null,
  handle: null,
  selectedId: null,
  pendingIn: null,
  undo: [],
  redo: [],
  results: new Map(),   // clipId -> { sig, blob?, ext, size, savedTo?, warning? }
  progress: new Map(),  // clipId -> { state, p, msg }
  exporting: null,      // AbortController while an export runs
  previewEnd: null,
  thumbAbort: null,
  waveAbort: null,
  clipThumbs: new Map(),
  lastT: -1,
};

const player = new Player(D.video, D.frames);
let help = null;   // Help menu, tour, What's new and change log (help.js)
const viewZoom = new ViewZoom($('viewer'), () => {
  if (!S.info?.hasVideo || S.mode === 'youtube') return null;
  if (player.mode === 'video' && !D.video.hidden) return D.video;
  if (player.mode === 'frames' && !D.frames.hidden) return D.frames;
  return null;
});
for (const ev of ['loadedmetadata', 'resize']) D.video.addEventListener(ev, () => viewZoom.apply());
const timeline = new Timeline($('timeline'), {
  onSeek: (t, phase) => seek(t, phase),
  onSelect: id => select(id, { seek: false }),
  onClipEdit: (id, range, phase) => onTimelineEdit(id, range, phase),
  onZoom: level => { D.zoom.value = level; },
  onClipDblClick: id => zoomToClip(id),
});

// ===================================================================== init
init();

function init() {
  hydrateIcons();
  $('app-version').textContent = `v${VERSION}`;
  $('browser-note').textContent = supportsFolderSave
    ? 'Works best in this browser: big clips can save straight to a folder.'
    : 'Tip: use Chrome or Edge for large movie files. They can save big clips straight to a folder.';
  D.fileInput.accept = ACCEPT;
  D.btnFolder.hidden = !supportsFolderSave;
  wireWelcome();
  wireEditor();
  wireKeyboard();
  wireDragDrop();
  wireModes();
  help = initHelp({
    version: VERSION,
    setMode: mode => setMode(mode),
    showShortcuts,
    aiUnlocked: () => !!savedPasscode(),
    hasHistory: async () => {
      try {
        if (Object.keys(localStorage).some(k => k.startsWith('cutroom.') && k !== 'cutroom.seen')) return true;
      } catch { /* ignore */ }
      const [a, b] = await Promise.all([listProjects().catch(() => []), listEdits().catch(() => [])]);
      return a.length + b.length > 0;
    },
  });
  // After a moment, so the page is drawn first: the tour on a first visit, What's new after an update.
  if (!/[?&]nohelp\b/.test(location.search)) setTimeout(() => { if (D.modal.hidden) help.showOnStart(); }, 700);
  renderRecent();
  requestAnimationFrame(loop);
  window.addEventListener('beforeunload', e => { if (S.exporting) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('unhandledrejection', e => {
    if (isCanceled(e.reason)) return;
    console.error(e.reason);
  });
}

// ================================================================ welcome
function wireWelcome() {
  D.dropzone.addEventListener('click', () => chooseMedia());
  D.dropzone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chooseMedia(); } });
  D.fileInput.addEventListener('change', () => {
    const f = D.fileInput.files?.[0];
    D.fileInput.value = '';
    if (f) openMedia(f);
  });
  $('btn-open-project-file').addEventListener('click', () => openProjectFile());
  D.linkForm.addEventListener('submit', e => { e.preventDefault(); openLink(D.linkInput.value); });
  D.linkInput.addEventListener('click', e => e.stopPropagation());
  D.projectInput.addEventListener('change', async () => {
    const f = D.projectInput.files?.[0];
    D.projectInput.value = '';
    if (f) importProjectFile(f);
  });
}

async function renderRecent() {
  let items = [];
  try { items = await listProjects(); } catch { /* storage unavailable */ }
  D.recent.hidden = items.length === 0;
  D.recentList.replaceChildren(...items.slice(0, 12).map(p => {
    const clips = p.clips?.length || 0;
    const row = el('div', { class: 'recent-item', tabindex: 0, role: 'button' },
      el('div', {},
        el('b', {}, p.name || 'Untitled project'),
        el('span', { class: 'meta' },
          `${recentSource(p.media)} · ${clips} clip${clips === 1 ? '' : 's'} · ${relativeDate(p.updatedAt)}`)),
      el('div', { class: 'actions' },
        el('button', { class: 'btn sm', html: `${icon('open')}Open` }),
        el('button', { class: 'btn ghost sm icon-only danger', title: 'Remove from this list', 'aria-label': 'Remove', html: icon('trash'), 'data-remove': '' })));
    row.addEventListener('click', async e => {
      if (e.target.closest('[data-remove]')) {
        const ok = await ask({
          title: 'Remove this project?',
          body: `“${p.name}” and its clip list will be removed from this browser. Your video file and any exported clips aren't touched.`,
          buttons: [{ label: 'Cancel', value: false }, { label: 'Remove', value: true, kind: 'primary' }],
        });
        if (ok) { await deleteProject(p.id); renderRecent(); }
        return;
      }
      resumeProject(p);
    });
    row.addEventListener('keydown', e => { if (e.key === 'Enter') resumeProject(p); });
    return row;
  }));
}

function showWelcome() {
  pauseAll();
  flushSave();
  closeMedia();
  app.classList.add('is-welcome');
  D.welcome.hidden = false;
  D.editor.hidden = true;
  document.title = 'CutRoom · clip long videos in your browser';
  renderRecent();
}

function showEditor() {
  app.classList.remove('is-welcome');
  D.welcome.hidden = true;
  D.editor.hidden = false;
}

// ============================================================ open media
async function chooseMedia({ project = null } = {}) {
  if (supportsFileSystemAccess) {
    try {
      const [handle] = await window.showOpenFilePicker({
        id: 'cutroom-media',
        types: [{ description: 'Video or audio', accept: { 'video/*': MEDIA_EXTS.slice(0, 8), 'audio/*': MEDIA_EXTS.slice(8) } }],
      });
      const file = await handle.getFile();
      return openMedia(file, { handle, project });
    } catch (err) {
      if (err?.name === 'AbortError') return;
      // fall through to the classic picker
    }
  }
  if (!project) { D.fileInput.click(); return; }
  const file = await pickFileClassic(ACCEPT);
  if (file) openMedia(file, { project });
}

function pickFileClassic(accept) {
  return new Promise(resolve => {
    const input = el('input', { type: 'file', accept, style: { display: 'none' } });
    input.addEventListener('change', () => { resolve(input.files?.[0] || null); input.remove(); });
    document.body.append(input);
    input.click();
  });
}

function closeMedia() {
  S.mode = null;
  app.classList.remove('is-youtube');
  if (D.ytHost) D.ytHost.hidden = true;
  $('yt-offsite').hidden = true;
  app.classList.remove('is-yt-offsite');
  S.thumbAbort?.abort();
  S.waveAbort?.abort();
  player.unload();
  S.media?.dispose();
  S.media = null;
  S.info = null;
  viewZoom.reset();
  for (const u of S.clipThumbs.values()) if (u?.url) URL.revokeObjectURL(u.url);
  S.clipThumbs.clear();
  S.results.clear();
  S.progress.clear();
}

/**
 * Opens a media file (a File, or the URL of a file). With `project`, it's
 * re-attached to a saved project; otherwise a new project starts.
 */
async function openMedia(src, { handle = null, project = null } = {}) {
  if (!beginOpen()) return;
  const hadProject = !!S.project && !project;
  const media = new MediaFile(src);
  let info;
  try {
    info = await media.probe();
  } catch (err) {
    console.error(err);
    media.dispose();
    return openFailed('This file can’t be opened', `${err.message || err}${media.url ? '' : ` (${media.name})`}`);
  }

  S.mode = media.url ? 'url' : 'file';
  S.media = media;
  S.info = info;
  S.handle = handle;
  const fromYouTube = project?.media?.kind === 'youtube' ? project.media : null;
  S.project = project ? normalizeProject(project, media, info) : newProject(media, info);

  const { mode } = await player.load(media);
  D.video.hidden = mode !== 'video' || !info.hasVideo;
  D.frames.hidden = mode !== 'frames';
  D.audioPoster.hidden = info.hasVideo;
  D.ytHost.hidden = true;
  $('audio-poster-name').textContent = media.name;
  showViewerNote(mode, info);
  const sizeText = media.size ? ` · ${formatBytes(media.size)}` : '';
  enterEditor({
    meta: `${media.name}${sizeText}${media.url ? ' · link' : ''} · ${formatDuration(info.duration)} · ${describeMedia(info)}`,
    hadProject, restored: fromYouTube ? null : project,
  });
  if (fromYouTube) {
    const diff = info.duration - (fromYouTube.duration || 0);
    if (Math.abs(diff) > 1.5) {
      toast(`This file is ${formatDuration(Math.abs(diff))} ${diff > 0 ? 'longer' : 'shorter'} than the YouTube video, so clip times may be off. Check a clip or two before exporting.`, 'warn', { timeout: 10000 });
    } else {
      toast('Original file attached. Your clips are ready to export.', 'ok');
    }
  }
}

/** Opens a public YouTube video in YouTube's own player, for marking clips. */
async function openYouTube(url, { project = null } = {}) {
  const yt = parseYouTubeUrl(url);
  if (!yt) { toast('That doesn’t look like a YouTube video link.', 'warn'); return; }
  if (!beginOpen()) return;
  const hadProject = !!S.project && !project;
  D.video.hidden = true; D.frames.hidden = true; D.audioPoster.hidden = true;
  // Videos already known to play only on YouTube go straight to off-site marking.
  if (project?.media?.offsite && project.media.duration > 0) {
    return startYouTube(yt, { duration: project.media.duration, title: project.media.name, offsite: true, project, hadProject });
  }
  D.ytHost.hidden = false;
  let res;
  try {
    res = await player.loadYouTube(yt.id, D.ytHost);
  } catch (err) {
    D.ytHost.hidden = true;
    player.unload();
    if (EMBED_BLOCKED.has(err.code)) return offerOffsite(yt, { project, hadProject });
    return openFailed('This YouTube video can’t be opened', err.message || String(err));
  }
  startYouTube(yt, { duration: res.duration, title: res.title, offsite: false, project, hadProject });
}

function startYouTube(yt, { duration, title, offsite, project, hadProject }) {
  const info = {
    formatName: 'YouTube', hasVideo: true, hasAudio: true, duration, fps: 30, width: 0, height: 0,
    videoCodec: null, audioCodec: null, audioTracks: [], primaryAudioId: null, primaryVideoId: null,
    canDecodeVideo: false, canDecodeAudio: false,
  };
  if (offsite) player.loadClock(duration);
  S.mode = 'youtube';
  S.media = { kind: 'youtube', id: yt.id, url: yt.url, name: title, size: 0, offsite, info, dispose() {} };
  S.info = info;
  S.handle = null;
  S.project = project ? normalizeProject(project, S.media, info) : newProject(S.media, info);
  D.viewerNote.hidden = true;
  D.ytHost.hidden = offsite;
  $('yt-offsite').hidden = !offsite;
  app.classList.toggle('is-yt-offsite', offsite);
  $('yt-studio').href = youtubeStudioUrl(yt.id);
  const where = offsite ? 'YouTube (plays on youtube.com only)' : 'YouTube';
  enterEditor({ meta: `${where} · ${title} · ${formatDuration(duration)}`, hadProject, restored: project });
}

/** Asks for the video's length so clips can be marked while it plays on youtube.com. */
async function offerOffsite(yt, { project, hadProject }) {
  D.viewerLoading.hidden = true;
  const length = await askLength({
    title: 'This video only plays on YouTube',
    intro: 'Its owner has turned off playing on other sites, so it can’t play inside CutRoom. You can still mark clip times: watch it on YouTube in a separate window and paste or type the times here.',
    id: yt.id,
    value: project?.media?.duration,
    confirm: 'Mark times anyway',
  });
  if (length == null) { S.project = null; showWelcome(); return; }
  startYouTube(yt, { duration: length, title: project?.media?.name || 'YouTube video', offsite: true, project, hadProject });
}

/** Dialog that asks how long a YouTube video is. Resolves with seconds, or null if canceled. */
async function askLength({ title, intro, id, value, confirm }) {
  let error = '';
  for (;;) {
    const input = el('input', {
      class: 'text-input', type: 'text', placeholder: 'e.g. 1:02:15', spellcheck: 'false', 'aria-label': 'Video length',
    });
    if (value) input.value = fmtClock(value);
    const link = el('a', { href: youtubeWatchUrl(id), target: '_blank', rel: 'noopener' }, 'Open it on YouTube');
    const body = el('div', { class: 'ai-form' },
      el('p', {}, intro),
      el('label', { class: 'field' }, el('span', {}, 'How long is the video?'), input),
      el('p', { class: 'muted small' }, 'The length shows under the YouTube player (e.g. 0:00 / 1:02:15). ', link, ' to check it.'),
      error ? el('p', { class: 'form-error', role: 'alert' }, error) : null);
    setTimeout(() => input.focus(), 40);
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); D.modalActions.querySelector('.primary')?.click(); } });
    const go = await ask({ title, body, buttons: [{ label: 'Cancel', value: false }, { label: confirm, value: true, kind: 'primary' }] });
    if (!go) return null;
    const secs = parseYouTubeTime(input.value);
    if (secs != null && secs >= 1 && secs < 24 * 3600) return secs;
    error = 'Type the length as minutes:seconds or hours:minutes:seconds, like 12:30 or 1:02:15.';
    value = null;
  }
}

const fmtClock = secs => {
  const s = Math.round(secs);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
};

// ---- off-site marking (video plays on youtube.com)
let ytWindow = null;
function watchOnYouTube() {
  if (!S.media?.offsite) return;
  const url = youtubeWatchUrl(S.media.id, now());
  const w = Math.min(1100, screen.availWidth - 80), h = Math.min(700, screen.availHeight - 80);
  ytWindow = window.open(url, 'cutroom-youtube', `popup,width=${w},height=${h},left=${screen.availWidth - w - 20},top=60`);
  if (!ytWindow) window.open(url, '_blank', 'noopener');
}

function offsiteMark(which) {
  if (!S.media?.offsite) return;
  const input = $('yt-off-input');
  const text = input.value.trim();
  if (text) {
    const t = parseYouTubeTime(text);
    if (t == null) {
      toast('Paste a YouTube link copied at the current time, or type a time like 12:34.', 'warn');
      input.focus();
      return;
    }
    if (t > S.info.duration + 0.5) {
      toast(`That’s past the end of the video (${fmtClock(S.info.duration)}). Use “Change video length” if the length is wrong.`, 'warn', { timeout: 7000 });
      return;
    }
    seek(t);
  }
  const before = S.project.clips.length;
  if (which === 'in') markIn(); else markOut();
  if (which === 'in' || S.project.clips.length > before) input.value = '';
  input.focus();
}

async function changeOffsiteLength() {
  if (!S.media?.offsite) return;
  const length = await askLength({
    title: 'Video length', intro: 'Set how long the YouTube video is, so the timeline matches it.',
    id: S.media.id, value: S.info.duration, confirm: 'Save',
  });
  if (length == null) return;
  const lastEnd = Math.max(0, ...S.project.clips.map(c => c.end));
  if (length < lastEnd) { toast(`Some clips end at ${fmtClock(lastEnd)}, after that length. Shorten or delete them first.`, 'warn', { timeout: 7000 }); return; }
  S.info.duration = length;
  player.duration = length;
  S.project.media = mediaMeta(S.media, S.info);
  timeline.setMedia({ duration: length, hasVideo: true, fps: S.info.fps });
  timeline.setClips(S.project.clips, S.selectedId);
  D.tcDuration.textContent = fmt(length);
  D.meta.textContent = `YouTube (plays on youtube.com only) · ${S.media.name} · ${formatDuration(length)}`;
  changed();
}

/** Shared start of every open: returns false if opening isn't possible right now. */
function beginOpen() {
  if (S.exporting) { toast('Wait for the export to finish (or cancel it) before opening another file.', 'warn'); return false; }
  pauseAll();
  flushSave();
  document.activeElement?.blur?.();
  showEditor();
  D.viewerLoading.hidden = false;
  D.viewerNote.hidden = true;
  closeMedia();
  return true;
}

async function openFailed(title, message) {
  D.viewerLoading.hidden = true;
  await ask({ title, body: message, buttons: [{ label: 'OK', value: true, kind: 'primary' }] });
  S.project = null;
  showWelcome();
}

function enterEditor({ meta, hadProject, restored }) {
  const info = S.info;
  D.viewerLoading.hidden = true;
  S.selectedId = S.project.clips[0]?.id || null;
  S.pendingIn = null;
  S.undo = []; S.redo = [];
  S.previewEnd = null;
  requestPersistence();
  app.classList.toggle('is-youtube', S.mode === 'youtube');
  viewZoom.reset();
  player.playbackRate = Number(D.speed.value);
  timeline.setMedia({ duration: info.duration, hasVideo: info.hasVideo, fps: info.fps });
  timeline.setClips(S.project.clips, S.selectedId);
  timeline.setPendingIn(null);
  seek(0);
  D.name.value = S.project.name;
  document.title = `${S.project.name} · CutRoom`;
  D.tcDuration.textContent = fmt(info.duration);
  D.meta.textContent = meta;
  D.meta.title = meta;
  renderAll();
  persist(true);
  startThumbnails();
  maybeStartWaveform();
  if (hadProject) toast('Your previous project is saved under Recent projects.', 'ok');
  if (restored && restored.clips?.length) toast(`Welcome back: ${restored.clips.length} clip${restored.clips.length === 1 ? '' : 's'} restored.`, 'ok');
}

function showViewerNote(mode, info) {
  const notes = [];
  if (info.hasVideo && mode === 'frames') {
    notes.push('This file can’t play directly in this browser, so you’re seeing a silent frame-by-frame preview. Marking and exporting work normally.');
  } else if (info.hasVideo && mode === 'none') {
    notes.push(`This browser can’t show ${(info.videoCodec || 'this').toUpperCase()} video, but you can still mark clips by time and use Fast export. For a picture, try Chrome or Edge${info.videoCodec === 'hevc' || info.videoCodec === 'prores' ? ', or Safari on a Mac' : ''}.`);
  } else if (!info.hasVideo && mode === 'none') {
    notes.push('This browser can’t play this audio format, but you can still mark clips by time and export them.');
  }
  const a = info.hasAudio ? info.audioTracks.find(t => t.id === info.primaryAudioId) : null;
  if (a && mode === 'video' && info.hasVideo && !WEB_FRIENDLY_AUDIO.has(a.codec) && !(a.codec || '').startsWith('pcm')) {
    notes.push(`The sound is ${audioLabel(a.codec)}, which browsers can’t play, so the preview is silent. Exported clips convert it to AAC stereo so they play everywhere.`);
  }
  if (!notes.length) { D.viewerNote.hidden = true; return; }
  D.viewerNote.innerHTML = `${icon('alert')}<span>${notes.join(' ')}</span>`;
  const close = el('button', { class: 'btn ghost sm icon-only', 'aria-label': 'Dismiss', html: icon('x') });
  close.addEventListener('click', () => { D.viewerNote.hidden = true; });
  D.viewerNote.append(close);
  D.viewerNote.hidden = false;
}

function mediaMeta(media, info) {
  if (media.kind === 'youtube') {
    return { kind: 'youtube', id: media.id, url: media.url, name: media.name, size: 0, duration: info.duration, hasVideo: true, hasAudio: true, offsite: !!media.offsite || undefined };
  }
  return {
    kind: media.url ? 'url' : 'file', url: media.url || undefined,
    name: media.name, size: media.size, lastModified: media.lastModified, type: media.type,
    duration: info.duration, width: info.width, height: info.height, hasVideo: info.hasVideo, hasAudio: info.hasAudio,
  };
}

function newProject(media, info) {
  const now = Date.now();
  return {
    id: uid('p_'), name: baseName(media.name) || 'Untitled project', createdAt: now, updatedAt: now,
    media: mediaMeta(media, info), clips: [], colorIndex: 0, settings: { ...DEFAULT_SETTINGS },
  };
}

function normalizeProject(p, media, info) {
  const d = info.duration;
  const clips = (p.clips || [])
    .map(c => ({ ...c, id: c.id || uid('c_'), start: clamp(c.start, 0, d), end: clamp(c.end, 0, d), include: c.include !== false, color: c.color || CLIP_COLORS[0] }))
    .filter(c => c.end - c.start >= MIN_CLIP)
    .sort((a, b) => a.start - b.start);
  const { handle, ...rest } = p;
  void handle;
  if (p.media?.kind === 'youtube' && media.kind !== 'youtube') rest.youtube = { id: p.media.id, url: p.media.url };
  return {
    ...rest,
    media: mediaMeta(media, info),
    clips,
    colorIndex: p.colorIndex ?? clips.length,
    settings: { ...DEFAULT_SETTINGS, ...(p.settings || {}) },
    createdAt: p.createdAt || Date.now(),
  };
}

// ============================================================ thumbnails
async function startThumbnails() {
  const info = S.info;
  if (!info?.hasVideo || !S.media?.input) return;
  const ctrl = new AbortController();
  S.thumbAbort = ctrl;
  const count = clamp(Math.round(info.duration / 15), 24, 180);
  try {
    for await (const th of S.media.thumbnails(count, { height: 72, signal: ctrl.signal })) {
      if (ctrl.signal.aborted) break;
      timeline.setThumb(th.index, th.url, count);
    }
  } catch (err) { console.warn('thumbnails', err); }
  if (!ctrl.signal.aborted) refreshClipThumbs();
}

const WAVE_PREF = 'cutroom.wave';
const wavePref = () => { try { return localStorage.getItem(WAVE_PREF) !== 'off'; } catch { return true; } };

/** The sound wave is built in the background for any file whose sound this browser can read. */
function maybeStartWaveform() {
  S.waveAbort?.abort();
  S.wave = { state: 'none', progress: 0 };
  const a = S.info && S.media?.input ? chosenAudio(S.info, S.project.settings) : null;
  if (!a || !a.canDecode || S.info.duration > 8 * 3600) { renderWaveButton(); return; }
  S.wave.state = 'off';
  timeline.setWaveVisible(wavePref());
  if (wavePref()) startWaveform();
  else renderWaveButton();
}

async function startWaveform() {
  S.waveAbort?.abort();
  const ctrl = new AbortController();
  S.waveAbort = ctrl;
  S.wave = { state: 'building', progress: 0 };
  timeline.setWaveVisible(true);
  renderWaveButton();
  const buckets = Math.min(240000, Math.max(2000, Math.round(S.info.duration * 25)));
  try {
    const peaks = await S.media.waveform(buckets, {
      signal: ctrl.signal,
      onPartial: (p, progress) => {
        if (ctrl.signal.aborted) return;
        S.wave.progress = progress;
        timeline.setPeaks(p);
        renderWaveButton();
      },
    });
    if (peaks && !ctrl.signal.aborted) {
      timeline.setPeaks(peaks);
      S.wave = { state: 'ready', progress: 1 };
    }
  } catch (err) {
    console.warn('waveform', err);
    if (!ctrl.signal.aborted) S.wave = { state: 'none', progress: 0 };
  }
  if (!ctrl.signal.aborted) renderWaveButton();
}

function toggleWave() {
  if (!S.wave || S.wave.state === 'none') return;
  const showing = timeline.waveVisible && S.wave.state !== 'off';
  if (showing) {
    timeline.setWaveVisible(false);
    if (S.wave.state === 'building') { S.waveAbort?.abort(); S.wave.state = 'off'; timeline.setPeaks(null); }
    try { localStorage.setItem(WAVE_PREF, 'off'); } catch { /* ignore */ }
  } else {
    try { localStorage.removeItem(WAVE_PREF); } catch { /* ignore */ }
    if (S.wave.state === 'ready') timeline.setWaveVisible(true); else startWaveform();
  }
  renderWaveButton();
}

function renderWaveButton() {
  const w = S.wave || { state: 'none' };
  D.btnWave.hidden = w.state === 'none';
  const label = w.state === 'building'
    ? `Audio wave ${Math.round((w.progress || 0) * 100)}%`
    : timeline.waveVisible && w.state === 'ready' ? 'Hide audio wave' : 'Show audio wave';
  D.btnWave.lastChild.textContent = label;
  D.btnWave.classList.toggle('on', timeline.waveVisible && w.state !== 'off');
  D.btnWave.title = w.state === 'building'
    ? 'Building the sound wave in the background. You can keep working.'
    : 'The sound wave helps you cut at pauses and find speech';
}

const refreshClipThumbs = debounce(async () => {
  if (!S.media?.info?.canDecodeVideo || !S.project) return;
  for (const c of [...S.project.clips]) {
    const have = S.clipThumbs.get(c.id);
    if (have && Math.abs(have.t - c.start) < 0.02) continue;
    const url = await S.media.posterAt(c.start);
    if (!S.project) return;
    if (have?.url) URL.revokeObjectURL(have.url);
    S.clipThumbs.set(c.id, { t: c.start, url });
    const node = D.clipList.querySelector(`.clip[data-id="${c.id}"] .clip-thumb`);
    if (node && url) node.style.backgroundImage = `url("${url}")`;
  }
}, 350);

// ============================================================ playback
function now() { return player.currentTime; }
function fmt(t) { return formatTime(t, { forceHours: (S.info?.duration || 0) >= 3600 }); }

function seek(t, phase) {
  if (!S.info) return;
  t = clamp(t, 0, S.info.duration);
  if (phase !== 'preview') S.previewEnd = null;
  player.currentTime = t;
  updateTimeUI(t);
}

function togglePlay() {
  if (!S.info) return;
  if (player.paused) { S.previewEnd = null; player.play(); } else pauseAll();
}

function pauseAll() {
  S.previewEnd = null;
  if (!player.paused) player.pause();
}

function playClip(clip) {
  if (!clip) return;
  select(clip.id, { seek: false });
  player.currentTime = clip.start;
  updateTimeUI(clip.start);
  S.previewEnd = clip.end;
  player.play();
}

function stepFrame(dir) {
  pauseAll();
  seek(now() + dir / (S.info?.fps || 30));
}

function nudge(sec) { seek(now() + sec); }

player.addEventListener('play', () => setIcon(D.play, 'pause'));
player.addEventListener('pause', () => { setIcon(D.play, 'play'); updateTimeUI(now()); });
player.addEventListener('ended', () => setIcon(D.play, 'play'));
player.addEventListener('seeked', () => updateTimeUI(now()));

function loop() {
  requestAnimationFrame(loop);
  if (!S.info) return;
  const t = now();
  if (S.previewEnd != null && t >= S.previewEnd - 0.01) {
    const end = S.previewEnd;
    S.previewEnd = null;
    player.pause();
    player.currentTime = end;
  }
  if (t !== S.lastT) {
    updateTimeUI(t);
    if (!player.paused) timeline.follow();
  }
}

function updateTimeUI(t) {
  S.lastT = t;
  if (document.activeElement !== D.tcCurrent) D.tcCurrent.value = fmt(t);
  timeline.setPlayhead(t);
  if (S.pendingIn != null) {
    const len = $('hint-len');
    if (len) len.textContent = `${formatDuration(Math.abs(t - S.pendingIn))} so far`;
  }
}

// ============================================================ clips
const clips = () => S.project?.clips || [];
const getClip = id => clips().find(c => c.id === id);
const snapshot = () => JSON.stringify(clips());

function pushHistory(snap = snapshot()) {
  S.undo.push(snap);
  if (S.undo.length > 200) S.undo.shift();
  S.redo = [];
  renderUndo();
}

function restore(snap) {
  S.project.clips = JSON.parse(snap);
  if (!getClip(S.selectedId)) S.selectedId = S.project.clips[0]?.id || null;
  for (const id of [...S.results.keys()]) if (!getClip(id)) S.results.delete(id);
  changed();
}

function undo() {
  if (!S.undo.length) return;
  S.redo.push(snapshot());
  restore(S.undo.pop());
  toast('Undone', 'info', { timeout: 1200 });
}

function redo() {
  if (!S.redo.length) return;
  S.undo.push(snapshot());
  restore(S.redo.pop());
}

function sortClips() { S.project.clips.sort((a, b) => a.start - b.start || a.end - b.end); }

/** Call after any change to clips: re-renders and autosaves. */
function changed() {
  sortClips();
  timeline.setClips(clips(), S.selectedId);
  renderClips();
  renderExport();
  renderUndo();
  renderHint();
  persist();
  refreshClipThumbs();
}

function nextClipName() {
  let n = clips().length + 1;
  const names = new Set(clips().map(c => c.name));
  while (names.has(`Clip ${n}`)) n++;
  return `Clip ${n}`;
}

function addClip(start, end, name) {
  const d = S.info.duration;
  start = clamp(start, 0, d); end = clamp(end, 0, d);
  if (end - start < MIN_CLIP) return null;
  const clip = {
    id: uid('c_'), name: name || nextClipName(), start, end, include: true,
    color: CLIP_COLORS[(S.project.colorIndex++) % CLIP_COLORS.length],
  };
  S.project.clips.push(clip);
  return clip;
}

function markIn() {
  if (!S.info) return;
  S.pendingIn = now();
  timeline.setPendingIn(S.pendingIn);
  renderHint();
  D.btnIn.classList.add('armed');
}

function markOut() {
  if (!S.info) return;
  if (S.pendingIn == null) {
    toast('First mark where the clip starts: press I (or “Mark start”).', 'info');
    D.btnIn.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 300 });
    return;
  }
  const t = now();
  const a = Math.min(S.pendingIn, t), b = Math.max(S.pendingIn, t);
  if (b - a < MIN_CLIP) { toast('That clip is too short. Move the playhead further, then mark the end again.', 'warn'); return; }
  pushHistory();
  const clip = addClip(a, b);
  cancelPending();
  S.selectedId = clip.id;
  changed();
  scrollClipIntoView(clip.id);
  toast(`${clip.name} added · ${formatDuration(clip.end - clip.start)}`, 'ok', { timeout: 1800 });
}

function cancelPending() {
  S.pendingIn = null;
  timeline.setPendingIn(null);
  D.btnIn.classList.remove('armed');
  renderHint();
}

function select(id, { seek: doSeek = true } = {}) {
  S.selectedId = id;
  timeline.setClips(clips(), id);
  for (const n of D.clipList.querySelectorAll('.clip')) n.classList.toggle('selected', n.dataset.id === id);
  const c = getClip(id);
  if (c && doSeek) { seek(c.start); timeline.reveal(c.start, c.end); }
  renderHint();
}

function updateClip(id, patch, { history = true } = {}) {
  const c = getClip(id);
  if (!c) return;
  if (history) pushHistory();
  Object.assign(c, patch);
  if (patch.start != null || patch.end != null) invalidate(id);
  changed();
}

function deleteClip(id) {
  const c = getClip(id);
  if (!c) return;
  pushHistory();
  const idx = clips().indexOf(c);
  S.project.clips.splice(idx, 1);
  S.results.delete(id);
  S.progress.delete(id);
  if (S.selectedId === id) S.selectedId = clips()[Math.min(idx, clips().length - 1)]?.id || null;
  changed();
  toast(`Deleted ${c.name}`, 'info', { action: { label: 'Undo', fn: undo } });
}

function duplicateClip(id) {
  const c = getClip(id);
  if (!c) return;
  pushHistory();
  const copy = addClip(c.start, c.end, `${c.name} copy`);
  if (copy) { S.selectedId = copy.id; changed(); scrollClipIntoView(copy.id); }
}

function setEdgeToPlayhead(id, edge) {
  const c = getClip(id);
  if (!c) return;
  const t = now();
  if (edge === 'start') {
    if (t >= c.end - MIN_CLIP) return toast('The start has to be before the end of the clip.', 'warn');
    updateClip(id, { start: t });
  } else {
    if (t <= c.start + MIN_CLIP) return toast('The end has to be after the start of the clip.', 'warn');
    updateClip(id, { end: t });
  }
}

function invalidate(id) {
  S.results.delete(id);
  S.progress.delete(id);
}

function onTimelineEdit(id, range, phase) {
  const c = getClip(id);
  if (!c) return;
  if (!S.dragSnap) S.dragSnap = snapshot();
  c.start = range.start; c.end = range.end;
  timeline.setClips(clips(), S.selectedId);
  updateClipCard(c);
  if (phase === 'commit') {
    pushHistory(S.dragSnap);
    S.dragSnap = null;
    invalidate(id);
    changed();
  }
}

/** Zooms the timeline in on a clip (or back out, if it's already zoomed to it). */
function zoomToClip(id) {
  const c = getClip(id);
  if (!c) return;
  select(id, { seek: false });
  const len = c.end - c.start;
  const visible = timeline.viewW / timeline.pps;
  if (timeline.zoom > 1 && visible < len * 2) { timeline.fit(); return; }
  timeline.zoomToRange(c.start, c.end);
}

function scrollClipIntoView(id) {
  requestAnimationFrame(() => D.clipList.querySelector(`.clip[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
}

// ============================================================ rendering
function renderAll() {
  renderClips();
  renderExport();
  renderUndo();
  renderHint();
}

function renderUndo() {
  $('btn-undo').disabled = !S.undo.length;
  $('btn-redo').disabled = !S.redo.length;
}

function renderHint() {
  if (!S.info) return;
  let html;
  if (S.pendingIn != null) {
    const len = Math.abs(now() - S.pendingIn);
    html = `Start marked at <span class="pill">${fmt(S.pendingIn)}</span> Play or scrub to where the moment ends, then press <b>Mark end</b> (O). <span class="muted" id="hint-len">${formatDuration(len)} so far</span> <button class="link" id="hint-cancel">Cancel</button>`;
  } else if (!clips().length) {
    html = `Play or scrub to where a moment begins, then press <b>Mark start</b> (I). Click anywhere on the timeline to jump there.`;
  } else {
    const c = getClip(S.selectedId);
    html = c
      ? `<b>${escapeHtml(c.name)}</b> selected. Drag its edges on the timeline to fine-tune, press <b>P</b> to play it, or mark another clip with <b>I</b> and <b>O</b>.`
      : `Mark another clip with <b>I</b> and <b>O</b>, or click a clip to select it.`;
  }
  D.hint.innerHTML = html;
  $('hint-cancel')?.addEventListener('click', cancelPending);
}

function renderClips() {
  const list = clips();
  D.clipCount.textContent = list.length;
  const included = list.filter(c => c.include !== false);
  const total = included.reduce((s, c) => s + (c.end - c.start), 0);
  D.clipTotal.textContent = list.length ? `${included.length} selected for export · ${formatDuration(total)}` : '';
  D.toggleAll.hidden = list.length < 2;
  D.toggleAll.textContent = included.length === list.length ? 'Include none' : 'Include all';

  if (!list.length) {
    D.clipList.replaceChildren(el('div', { class: 'empty' },
      el('b', {}, 'No clips yet'),
      el('span', { html: 'Press <kbd>I</kbd> at the start of a moment and <kbd>O</kbd> at its end. Add as many as you like.' })));
    return;
  }
  const focusedId = document.activeElement?.closest?.('.clip')?.dataset.id;
  const focusedField = document.activeElement?.dataset?.field;
  D.clipList.replaceChildren(...list.map((c, i) => clipCard(c, i)));
  if (focusedId && focusedField) D.clipList.querySelector(`.clip[data-id="${focusedId}"] [data-field="${focusedField}"]`)?.focus();
}

function clipCard(c, i) {
  const thumb = S.clipThumbs.get(c.id);
  const node = el('div', { class: `clip${c.id === S.selectedId ? ' selected' : ''}${c.include === false ? ' excluded' : ''}`, 'data-id': c.id, style: { '--c': c.color } },
    el('div', { class: 'clip-top' },
      el('input', { type: 'checkbox', class: 'clip-check', 'data-act': 'include', title: 'Include in export', 'aria-label': 'Include in export', checked: c.include !== false }),
      S.info?.hasVideo && S.media?.input ? el('div', { class: 'clip-thumb', style: thumb?.url ? { backgroundImage: `url("${thumb.url}")` } : {} }) : null,
      el('span', { class: 'clip-num' }, i + 1),
      el('input', { class: 'clip-name', 'data-field': 'name', value: c.name, spellcheck: 'false', 'aria-label': 'Clip name' }),
      el('button', { class: 'btn ghost sm icon-only', 'data-act': 'play', title: 'Play this clip (P)', 'aria-label': 'Play this clip', html: icon('play') }),
    ),
    el('div', { class: 'clip-times' },
      timeField('Start', 'start', c.start),
      timeField('End', 'end', c.end),
      el('span', { class: 'clip-dur', 'data-dur': '' }, formatDuration(c.end - c.start)),
    ),
    el('div', { class: 'clip-bottom' },
      clipStatus(c),
      el('span', { class: 'grow' }),
      el('button', { class: 'btn ghost sm icon-only', 'data-act': 'duplicate', title: 'Duplicate', 'aria-label': 'Duplicate clip', html: icon('copy') }),
      el('button', { class: 'btn ghost sm icon-only danger', 'data-act': 'delete', title: 'Delete (Del)', 'aria-label': 'Delete clip', html: icon('trash') }),
    ),
  );
  return node;
}

function timeField(label, field, value) {
  return el('label', { class: 'time-field', title: `${label} time. Type a time like 1:23.5, or use the button to set it to the playhead.` },
    el('span', {}, label),
    el('input', { 'data-field': field, value: fmt(value), spellcheck: 'false', 'aria-label': `${label} time` }),
    el('button', { type: 'button', 'data-act': `set-${field}`, title: `Set ${label.toLowerCase()} to playhead (Shift+${field === 'start' ? 'I' : 'O'})`, 'aria-label': `Set ${label.toLowerCase()} to playhead`, html: icon('target') }));
}

function resultValid(c) {
  const r = S.results.get(c.id);
  return r && r.sig === clipSig(c) ? r : null;
}

function clipStatus(c) {
  if (S.mode === 'youtube') {
    return el('div', { class: 'clip-status', 'data-status': '' },
      el('button', { class: 'btn ghost sm', 'data-act': 'yt-link', title: 'Copy a YouTube link that starts at this clip', html: `${icon('link')}Copy link` }));
  }
  const prog = S.progress.get(c.id);
  const r = resultValid(c);
  const wrap = el('div', { class: 'clip-status', 'data-status': '' });
  if (prog?.state === 'running' || prog?.state === 'queued') {
    wrap.append(el('div', { class: 'mini-bar' }, el('i', { style: { width: `${Math.round((prog.p || 0) * 100)}%` } })),
      el('span', {}, prog.state === 'queued' ? 'Waiting…' : `${Math.round((prog.p || 0) * 100)}%`));
    return wrap;
  }
  if (prog?.state === 'error') {
    wrap.classList.add('err');
    wrap.append(el('span', { title: prog.msg }, 'Export failed'), el('button', { class: 'btn ghost sm', 'data-act': 'export-one' }, 'Retry'));
    return wrap;
  }
  if (r?.blob) {
    wrap.append(el('button', { class: 'btn success sm dl', 'data-act': 'download', title: 'Download this clip', html: `${icon('download')}Download · ${formatBytes(r.size)}` }));
    if (r.warning) wrap.append(el('span', { class: 'warn', title: r.warning, html: icon('alert') }));
    return wrap;
  }
  if (r?.savedTo) {
    wrap.append(el('span', { html: `${icon('check')} Saved to “${escapeHtml(r.savedTo)}”` }));
    return wrap;
  }
  const est = S.media ? estimateSize(S.media, S.info, c, S.project.settings) : null;
  wrap.append(el('button', { class: 'btn ghost sm', 'data-act': 'export-one', title: 'Export and download just this clip', html: `${icon('download')}Export` }),
    el('span', { class: 'muted' }, est ? `≈ ${formatBytes(est)}` : ''));
  return wrap;
}

function updateClipCard(c) {
  const node = D.clipList.querySelector(`.clip[data-id="${c.id}"]`);
  if (!node) return;
  const s = node.querySelector('[data-field="start"]'), e = node.querySelector('[data-field="end"]');
  if (document.activeElement !== s) s.value = fmt(c.start);
  if (document.activeElement !== e) e.value = fmt(c.end);
  node.querySelector('[data-dur]').textContent = formatDuration(c.end - c.start);
}

function updateClipStatus(id) {
  const c = getClip(id);
  const node = D.clipList.querySelector(`.clip[data-id="${id}"] [data-status]`);
  if (c && node) node.replaceWith(clipStatus(c));
}

// ============================================================ export panel
function settings() { return S.project.settings; }

function clipSig(c) {
  const s = settings();
  return [c.start.toFixed(3), c.end.toFixed(3), s.mode, s.audio, s.audioTrackId, s.mode === 'encode' ? `${s.frame}|${s.cropPosition}|${s.size}` : ''].join('|');
}

function renderExport() {
  if (!S.info || !S.project) return;
  const yt = S.mode === 'youtube';
  D.exportPanel.hidden = yt;
  D.plan.hidden = !yt;
  renderAiButton();
  if (yt) return;
  const s = settings();
  const info = S.info;
  const canEncode = typeof window.VideoEncoder === 'function' || !info.hasVideo;
  if (s.mode === 'encode' && !canEncode) s.mode = 'fast';
  for (const b of document.querySelectorAll('.seg-btn')) {
    b.setAttribute('aria-checked', String(b.dataset.mode === s.mode));
    if (b.dataset.mode === 'encode') {
      b.disabled = !canEncode;
      b.querySelector('span').textContent = info.hasVideo ? 'Resize or reframe' : 'Convert to M4A';
    }
  }
  const p = plan(info, s);
  if (s.mode === 'fast') {
    const exact = p.ext === '.mp4' || p.ext === '.mov' || p.ext === '.m4a';
    D.exportDesc.textContent = info.hasVideo
      ? `Copies the original video: fast even for full movies, no quality loss. Saves ${p.ext.slice(1).toUpperCase()}${exact ? ' with frame-exact cuts' : ' (clips start on the nearest key frame)'}.`
      : `Copies the original audio, no quality loss. Saves ${p.ext.slice(1).toUpperCase()}.`;
  } else {
    D.exportDesc.textContent = info.hasVideo
      ? 'Makes a new MP4 (H.264 + AAC) that plays everywhere. Slower: about real-time, depending on your computer.'
      : 'Makes a new M4A (AAC) file.';
  }
  D.optsEncode.hidden = s.mode !== 'encode' || !info.hasVideo;
  D.optFrame.value = s.frame;
  D.optCrop.value = String(s.cropPosition);
  D.optCropWrap.hidden = s.frame === 'original';
  D.optSize.value = String(s.size);

  // audio track + sound handling
  const tracks = info.audioTracks;
  D.optTrackWrap.hidden = tracks.length < 2;
  if (tracks.length >= 2 && D.optTrack.options.length !== tracks.length) {
    D.optTrack.replaceChildren(...tracks.map((t, i) => el('option', { value: t.id }, audioTrackLabel(t, i))));
  }
  const chosen = chosenAudio(info, s);
  if (chosen) D.optTrack.value = String(chosen.id);
  const ap = audioPlan(info, s);
  D.optAudioWrap.hidden = !(s.mode === 'fast' && info.hasVideo && chosen && !WEB_FRIENDLY_AUDIO.has(chosen.codec) && chosen.canDecode);
  if (chosen) {
    D.optAudio.options[0].textContent = 'Convert to AAC stereo (recommended)';
    D.optAudio.options[1].textContent = `Keep original ${audioLabel(chosen.codec)}`;
    D.optAudioWrap.title = `${audioLabel(chosen.codec)} sound doesn't play in browsers, on most social platforms or in many apps. Converting only touches the sound; the picture is copied untouched.`;
  }
  D.optAudio.value = s.audio === 'original' ? 'original' : 'auto';
  D.optsAudio.hidden = D.optTrackWrap.hidden && D.optAudioWrap.hidden;

  // size estimate + notes
  const inc = clips().filter(c => c.include !== false);
  const est = inc.reduce((sum, c) => sum + (estimateSize(S.media, info, c, s) || 0), 0);
  const notes = [];
  if (ap.note) notes.push(ap.note);
  if (est > LARGE_TOTAL && !supportsFolderSave) notes.push('These clips are large. This browser has to hold each one in memory, so very big clips may fail. Chrome or Edge can save them straight to a folder.');
  D.exportNote.hidden = !notes.length;
  D.exportNote.innerHTML = notes.length ? `${icon('alert')}<span>${notes.map(escapeHtml).join(' ')}</span>` : '';

  const busy = !!S.exporting;
  D.btnExport.disabled = busy || !inc.length;
  D.btnFolder.disabled = busy || !inc.length;
  D.btnExport.lastChild.textContent = inc.length
    ? `Export ${inc.length} clip${inc.length === 1 ? '' : 's'}${est ? ` · ≈ ${formatBytes(est)}` : ''}`
    : 'Export clips';
  const ready = inc.filter(c => resultValid(c)?.blob);
  D.done.hidden = busy || ready.length < 1;
  D.btnZip.lastChild.textContent = `Download all (.zip) · ${ready.length} clip${ready.length === 1 ? '' : 's'}`;
}

function setSetting(patch) {
  Object.assign(settings(), patch);
  persist();
  renderExport();
  renderClips();
}

// ============================================================ exporting
async function exportClips(list, { toFolder = false, autoDownload = false, quiet = false } = {}) {
  if (S.mode === 'youtube') { attachOriginal(); return; }
  if (!list.length || S.exporting) return;
  pauseAll();
  const s = { ...settings() };
  const info = S.info;
  const allClips = clips();

  if (!toFolder) {
    const todo = list.filter(c => !resultValid(c)?.blob);
    const sizes = todo.map(c => estimateSize(S.media, info, c, s) || 0);
    const total = sizes.reduce((a, b) => a + b, 0);
    if (total > LARGE_TOTAL || sizes.some(x => x > LARGE_ONE)) {
      if (supportsFolderSave) {
        const choice = await ask({
          title: 'These clips are big',
          body: `This export is about ${formatBytes(total)}. To avoid running out of memory, save the clips straight into a folder on your computer instead of downloading.`,
          buttons: [{ label: 'Cancel', value: 'cancel' }, { label: 'Download anyway', value: 'memory' }, { label: 'Choose a folder', value: 'folder', kind: 'primary' }],
        });
        if (choice === 'cancel' || choice == null) return;
        if (choice === 'folder') toFolder = true;
      } else {
        const go = await ask({
          title: 'These clips are big',
          body: `This export is about ${formatBytes(total)}. This browser has to build each clip in memory, so clips over 1–2 GB may fail. For big movie clips, Chrome or Edge can save straight to a folder.`,
          buttons: [{ label: 'Cancel', value: false }, { label: 'Try anyway', value: true, kind: 'primary' }],
        });
        if (!go) return;
      }
    }
  }

  let dir = null;
  if (toFolder) {
    try {
      dir = await window.showDirectoryPicker({ id: 'cutroom-export', mode: 'readwrite', startIn: 'downloads' });
    } catch (err) {
      if (err?.name !== 'AbortError') toast(`Couldn’t open that folder: ${err.message}`, 'err');
      return;
    }
  }

  const ctrl = new AbortController();
  S.exporting = ctrl;
  for (const c of list) S.progress.set(c.id, { state: 'queued', p: 0 });
  renderClips();
  renderExport();
  D.run.hidden = false;
  D.done.hidden = true;
  const used = new Set();
  let ok = 0, failed = 0, lastBlob = null, lastName = null;
  const warnings = new Set();

  for (let i = 0; i < list.length; i++) {
    if (ctrl.signal.aborted) break;
    const c = list[i];
    const p = plan(info, s);
    const fileName = clipFileName(c, allClips.indexOf(c), p.ext, used);
    const sig = clipSig(c);
    const setP = v => {
      S.progress.set(c.id, { state: 'running', p: v });
      D.runBar.style.width = `${((i + v) / list.length) * 100}%`;
      D.runLabel.textContent = `${list.length > 1 ? `Clip ${i + 1} of ${list.length} · ` : ''}${Math.round(v * 100)}%`;
      const bar = D.clipList.querySelector(`.clip[data-id="${c.id}"] .mini-bar i`);
      if (bar) { bar.style.width = `${Math.round(v * 100)}%`; bar.parentElement.nextSibling.textContent = `${Math.round(v * 100)}%`; }
      else updateClipStatus(c.id);
    };
    setP(0);
    try {
      if (dir) {
        const existing = resultValid(c);
        const fh = await dir.getFileHandle(fileName, { create: true });
        if (existing?.blob) {
          const w = await fh.createWritable();
          await w.write(existing.blob);
          await w.close();
          S.results.set(c.id, { ...existing, savedTo: dir.name });
        } else {
          const w = await fh.createWritable();
          try {
            const res = await exportClip({ media: S.media, clip: c, settings: s, writable: w, onProgress: setP, signal: ctrl.signal });
            if (res.warning) warnings.add(res.warning);
            S.results.set(c.id, { sig, savedTo: dir.name, ext: res.ext, warning: res.warning });
          } catch (err) {
            try { await w.close(); } catch { /* already closed */ }
            try { await dir.removeEntry(fileName); } catch { /* nothing to remove */ }
            throw err;
          }
        }
      } else {
        const existing = resultValid(c);
        if (existing?.blob) {
          lastBlob = existing.blob;
        } else {
          const res = await exportClip({ media: S.media, clip: c, settings: s, onProgress: setP, signal: ctrl.signal });
          if (res.warning) warnings.add(res.warning);
          S.results.set(c.id, { sig, blob: res.blob, ext: res.ext, size: res.blob.size, warning: res.warning });
          lastBlob = res.blob;
        }
        lastName = fileName;
      }
      S.progress.delete(c.id);
      ok++;
    } catch (err) {
      if (isCanceled(err) || ctrl.signal.aborted) { S.progress.delete(c.id); break; }
      console.error(err);
      failed++;
      S.progress.set(c.id, { state: 'error', p: 0, msg: err.message || String(err) });
      toast(`${c.name}: ${err.message || err}`, 'err', { timeout: 9000 });
    }
    updateClipStatus(c.id);
  }

  const canceled = ctrl.signal.aborted;
  for (const c of list) if (S.progress.get(c.id)?.state !== 'error') S.progress.delete(c.id);
  S.exporting = null;
  D.run.hidden = true;
  D.runBar.style.width = '0';
  renderClips();
  renderExport();

  if (canceled) { toast('Export canceled.', 'info'); return; }
  for (const w of warnings) toast(w, 'warn', { timeout: 9000 });
  if (quiet) return ok;
  if (!ok) return;
  if (dir) {
    toast(`Saved ${ok} clip${ok === 1 ? '' : 's'} to the “${dir.name}” folder.`, 'ok', { timeout: 6000 });
  } else if (autoDownload && list.length === 1 && lastBlob) {
    downloadBlob(lastBlob, lastName);
    toast(`Downloading ${lastName}`, 'ok');
  } else {
    toast(`${ok} clip${ok === 1 ? '' : 's'} ready${failed ? ` (${failed} failed)` : ''}. Download them one by one, or all at once as a .zip.`, 'ok', { timeout: 6000 });
  }
}

function downloadClip(id) {
  const c = getClip(id);
  const r = c && resultValid(c);
  if (!r?.blob) return exportClips([c], { autoDownload: true });
  const used = new Set();
  downloadBlob(r.blob, clipFileName(c, clips().indexOf(c), r.ext, used));
}

async function downloadZip() {
  const inc = clips().filter(c => c.include !== false && resultValid(c)?.blob);
  if (!inc.length) return;
  const total = inc.reduce((s, c) => s + resultValid(c).size, 0);
  if (total > LARGE_TOTAL) {
    const choice = await ask({
      title: 'That’s a big zip',
      body: `The clips add up to ${formatBytes(total)}. Building one zip this size needs a lot of memory.${supportsFolderSave ? ' Saving them into a folder is safer.' : ' You can also download the clips one by one.'}`,
      buttons: [{ label: 'Cancel', value: 'cancel' }, ...(supportsFolderSave ? [{ label: 'Save to a folder', value: 'folder' }] : []), { label: 'Make the zip', value: 'zip', kind: 'primary' }],
    });
    if (choice === 'folder') return exportClips(inc, { toFolder: true });
    if (choice !== 'zip') return;
  }
  const used = new Set();
  const items = inc.map(c => {
    const r = resultValid(c);
    return { fileName: clipFileName(c, clips().indexOf(c), r.ext, used), blob: r.blob };
  });
  D.btnZip.disabled = true;
  const old = D.btnZip.lastChild.textContent;
  D.btnZip.lastChild.textContent = 'Building zip…';
  try {
    const zip = await zipClips(items, `${safeName(S.project.name, 'CutRoom')} clips.zip`);
    downloadBlob(zip, zip.name);
  } catch (err) {
    toast(`Couldn’t build the zip: ${err.message}`, 'err');
  } finally {
    D.btnZip.disabled = false;
    D.btnZip.lastChild.textContent = old;
  }
}

// ============================================================ saving
const saveNow = async () => {
  if (!S.project) return;
  S.dirty = false;
  try {
    await saveProject({ ...S.project, handle: S.handle || undefined });
    setSaveState('saved');
  } catch (err) {
    console.warn(err);
    setSaveState('error');
  }
};
const saveSoon = debounce(saveNow, 500);

/** Writes any pending autosave now (before switching projects). */
function flushSave() { if (S.dirty) saveSoon.flush(); }

function persist(immediate = false) {
  if (!S.project) return;
  S.dirty = true;
  S.project.updatedAt = Date.now();
  setSaveState('saving');
  if (immediate) saveSoon.flush(); else saveSoon();
}

function setSaveState(state) {
  D.saveState.innerHTML = state === 'saved'
    ? `${icon('check')}Saved in this browser`
    : state === 'error' ? 'Couldn’t save in this browser' : 'Saving…';
}

function recentSource(m) {
  if (!m) return 'unknown file';
  if (m.kind === 'youtube') return `YouTube · ${m.name}`;
  if (m.kind === 'url') return `${m.name} · link`;
  return `${m.name} · ${formatBytes(m.size)}`;
}

async function resumeProject(record) {
  const full = (await getProject(record.id).catch(() => null)) || record;
  if (full.media?.kind === 'youtube') return openYouTube(full.media.url, { project: full });
  if (full.media?.kind === 'url' && full.media.url) return openMedia(full.media.url, { project: full });
  if (full.handle) {
    try {
      let perm = await full.handle.queryPermission?.({ mode: 'read' });
      if (perm !== 'granted') perm = await full.handle.requestPermission?.({ mode: 'read' });
      if (perm === 'granted') {
        const file = await full.handle.getFile();
        if (sameFile(file, full.media)) return openMedia(file, { handle: full.handle, project: full });
      }
    } catch { /* moved, renamed or permission refused: ask instead */ }
  }
  relink(full);
}

function sameFile(file, meta) {
  return meta && file.name === meta.name && file.size === meta.size;
}

async function relink(project) {
  const m = project.media || {};
  const body = el('div', {},
    el('p', {}, 'CutRoom saves your clip list, not the video itself. Choose the original file to carry on where you left off.'),
    el('div', { class: 'filecard', html: `${icon('film')}<div><b>${escapeHtml(m.name || 'Unknown file')}</b><small>${formatBytes(m.size)}${m.duration ? ` · ${formatDuration(m.duration)}` : ''}</small></div>` }));
  const go = await ask({
    title: `Find the video for “${project.name}”`,
    body,
    buttons: [{ label: 'Cancel', value: false }, { label: 'Choose file…', value: true, kind: 'primary' }],
  });
  if (!go) return;
  let file = null, handle = null;
  if (supportsFileSystemAccess) {
    try {
      [handle] = await window.showOpenFilePicker({ id: 'cutroom-media' });
      file = await handle.getFile();
    } catch (err) { if (err?.name === 'AbortError') return; }
  }
  if (!file) file = await pickFileClassic(ACCEPT);
  if (!file) return;
  if (!sameFile(file, m)) {
    const ok = await ask({
      title: 'This looks like a different file',
      body: `The project was made with “${m.name}” (${formatBytes(m.size)}), but you picked “${file.name}” (${formatBytes(file.size)}). If it's a different video, the clip times won't line up.`,
      buttons: [{ label: 'Pick again', value: 'again' }, { label: 'Use it anyway', value: 'use', kind: 'primary' }],
    });
    if (ok === 'again') return relink(project);
    if (ok !== 'use') return;
  }
  openMedia(file, { handle, project });
}

async function saveProjectFile() {
  if (!S.project) return;
  const json = JSON.stringify(toProjectFile(S.project), null, 2);
  const name = `${safeName(S.project.name, 'project')}.cutroom.json`;
  if (window.showSaveFilePicker) {
    try {
      const fh = await window.showSaveFilePicker({ id: 'cutroom-project', suggestedName: name, types: [{ description: 'CutRoom project', accept: { 'application/json': ['.json'] } }] });
      const w = await fh.createWritable();
      await w.write(json);
      await w.close();
      toast(`Project file saved as ${fh.name}`, 'ok');
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  downloadBlob(new Blob([json], { type: 'application/json' }), name);
  toast('Project file downloaded. Open it later with “Open project file”.', 'ok');
}

async function openProjectFile() {
  const f = await pickFileClassic('.json,.cutroom,application/json');
  if (f) importProjectFile(f);
}

async function importProjectFile(file) {
  try {
    const data = fromProjectFile(JSON.parse(await file.text()));
    const existing = data.id ? await getProject(data.id).catch(() => null) : null;
    const record = {
      ...(existing || {}),
      ...data,
      id: data.id || uid('p_'),
      createdAt: existing?.createdAt || Date.now(),
      updatedAt: Date.now(),
      colorIndex: data.clips.length,
      handle: existing?.handle,
    };
    await saveProject(record);
    resumeProject(record);
  } catch (err) {
    toast(err.message?.includes('CutRoom') ? err.message : 'That file isn’t a CutRoom project.', 'err');
  }
}

function exportCsv() {
  if (!S.project) return;
  downloadBlob(new Blob([clipsToCsv(S.project)], { type: 'text/csv' }), `${safeName(S.project.name, 'clips')} clip list.csv`);
}

async function copyList() {
  const text = clips().map((c, i) => `${i + 1}. ${c.name} | ${fmt(c.start)} - ${fmt(c.end)} (${formatDuration(c.end - c.start)})`).join('\n');
  try {
    await navigator.clipboard.writeText(text || '(no clips)');
    toast('Clip list copied.', 'ok');
  } catch {
    toast('Couldn’t copy. Your browser blocked the clipboard.', 'warn');
  }
}

/**
 * Paste a list of time ranges (from notes, a transcript, or an AI tool) and turn
 * every line into a clip. Also accepts JSON: [{ "start": 12.5, "end": 30, "name": "Hook" }].
 */
function parseClipList(text, duration) {
  const out = [];
  const t = text.trim();
  if (!t) return out;
  if (t.startsWith('[') || t.startsWith('{')) {
    try {
      let data = JSON.parse(t);
      if (!Array.isArray(data)) data = data.clips || [];
      for (const c of data) {
        const s = typeof c.start === 'number' ? c.start : parseTime(c.start);
        const e = typeof c.end === 'number' ? c.end : parseTime(c.end);
        if (s != null && e != null && e > s) out.push({ start: s, end: Math.min(e, duration), name: c.name || c.title || c.label || '' });
      }
      return out;
    } catch { /* fall through to line parsing */ }
  }
  const TIME = '(\\d{1,2}:\\d{2}(?::\\d{2})?(?:[.,]\\d+)?|\\d+(?:\\.\\d+)?s)';
  const re = new RegExp(`${TIME}\\s*(?:-|–|—|to|→|>|\\s)\\s*${TIME}`, 'i');
  for (const line of t.split(/\r?\n/)) {
    const m = line.match(re);
    if (!m) continue;
    const s = parseTime(m[1]), e = parseTime(m[2]);
    if (s == null || e == null || e <= s) continue;
    const name = (line.slice(0, m.index) + ' ' + line.slice(m.index + m[0].length))
      .replace(/^[\s\d.)#*-]+/, '').replace(/^[\s|:–—-]+|[\s|:–—-]+$/g, '').trim();
    out.push({ start: s, end: Math.min(e, duration), name });
  }
  return out;
}

async function importList() {
  if (!S.info) return;
  const area = el('textarea', { placeholder: '0:12:30 - 0:13:05  Opening hook\n1:02:10 – 1:03:00  Product demo\n1:45:00 to 1:46:30  Customer quote', spellcheck: 'false' });
  const status = el('p', { class: 'muted small' }, 'One clip per line: a start time, an end time, and an optional name. A JSON list works too.');
  area.addEventListener('input', () => {
    const n = parseClipList(area.value, S.info.duration).length;
    status.textContent = n ? `Found ${n} clip${n === 1 ? '' : 's'}.` : 'One clip per line: a start time, an end time, and an optional name. A JSON list works too.';
  });
  const body = el('div', {}, el('p', {}, 'Paste time ranges from your notes, a transcript, or an AI summary.'), area, status);
  setTimeout(() => area.focus(), 50);
  const go = await ask({ title: 'Add clips from a list', body, buttons: [{ label: 'Cancel', value: false }, { label: 'Add clips', value: true, kind: 'primary' }] });
  if (!go) return;
  const found = parseClipList(area.value, S.info.duration);
  if (!found.length) { toast('No time ranges found. Use lines like “1:02:10 - 1:03:00 Product demo”.', 'warn'); return; }
  pushHistory();
  let added = 0, firstId = null;
  for (const f of found) {
    const c = addClip(f.start, f.end, f.name || undefined);
    if (c) { added++; firstId ??= c.id; }
  }
  S.selectedId = firstId || S.selectedId;
  changed();
  toast(`Added ${added} clip${added === 1 ? '' : 's'}.`, 'ok');
}

// ============================================================ Trimmer / Editor
let editorCtl = null;
const inEditor = () => app.classList.contains('is-studio');

function wireModes() {
  for (const b of D.modeBtns) b.addEventListener('click', () => setMode(b.dataset.mode));
  $('btn-send').addEventListener('click', sendToEditor);
  window.addEventListener('hashchange', () => setMode(location.hash === '#editor' ? 'edit' : 'trim', { push: false }));
  // Wait until the whole app has loaded before opening the Editor from a link.
  if (location.hash === '#editor') setTimeout(() => setMode('edit', { push: false }), 0);
}

async function setMode(mode, { push = true } = {}) {
  const edit = mode === 'edit';
  if (edit === inEditor() && (!edit || editorCtl)) return;
  document.querySelectorAll('.mode-switch [data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  app.classList.toggle('is-studio', edit);
  if (push) history.replaceState(null, '', edit ? '#editor' : location.pathname + location.search);
  if (edit) {
    pauseAll();
    flushSave();
    D.welcome.hidden = true;
    D.editor.hidden = true;
    D.studio.hidden = false;
    document.title = 'Editor · CutRoom';
    if (!editorCtl) {
      D.studio.innerHTML = '<div class="viewer-loading"><span class="spinner"></span><span>Opening the Editor…</span></div>';
      try {
        const { mountEditor } = await import('./editor/index.js');
        editorCtl = await mountEditor(D.studio, { ask, dialog, toast });
      } catch (err) {
        console.error(err);
        D.studio.innerHTML = '';
        toast(`The Editor couldn’t open: ${err.message}`, 'err');
        return setMode('trim');
      }
    }
    await editorCtl.show();
  } else {
    editorCtl?.hide();
    D.studio.hidden = true;
    if (S.project && S.info) {
      D.editor.hidden = false;
      document.title = `${S.project.name} · CutRoom`;
    } else {
      app.classList.add('is-welcome');
      D.welcome.hidden = false;
      document.title = 'CutRoom · clip long videos in your browser';
      renderRecent();
    }
  }
}

/** Exports the selected clips (using the current export settings) and adds them to the Editor. */
async function sendToEditor() {
  if (S.mode === 'youtube') { attachOriginal(); return; }
  const list = clips().filter(c => c.include !== false);
  if (!list.length) { toast('Tick at least one clip to send.', 'warn'); return; }
  const ready = await exportClips(list, { quiet: true });
  const used = new Set();
  const files = list.map(c => {
    const r = resultValid(c);
    return r?.blob ? new File([r.blob], clipFileName(c, clips().indexOf(c), r.ext, used), { type: r.blob.type, lastModified: Date.now() }) : null;
  }).filter(Boolean);
  if (!files.length) { if (ready !== undefined) toast('Those clips couldn’t be prepared for the Editor.', 'warn'); return; }
  await setMode('edit');
  await editorCtl?.importFiles(files, { place: true, store: true });
}

// ============================================================ links & YouTube
/** Opens whatever was pasted: a YouTube link plans clips, any other link is read as a file. */
function openLink(text, { project = null } = {}) {
  const t = String(text || '').trim();
  if (!t) return;
  if (parseYouTubeUrl(t)) return openYouTube(t, { project });
  if (/^https?:\/\//i.test(t)) return openMedia(t, { project });
  toast('Paste a full link starting with https://', 'warn');
}

async function openLinkPrompt() {
  const input = el('input', { type: 'url', class: 'text-input', placeholder: 'https://…', spellcheck: 'false', 'aria-label': 'Link' });
  const body = el('div', {},
    el('p', {}, 'Paste a YouTube link to mark clips on it, or a direct link to a video or audio file.'),
    input,
    el('p', { class: 'muted small' }, 'File links must lead straight to the file, and the site must allow other websites to read it.'));
  setTimeout(() => input.focus(), 40);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); D.modalActions.querySelector('.primary')?.click(); } });
  const go = await ask({ title: 'Open a link', body, buttons: [{ label: 'Cancel', value: false }, { label: 'Open', value: true, kind: 'primary' }] });
  if (go) openLink(input.value);
}

async function attachOriginal() {
  if (S.mode !== 'youtube') return;
  const go = await ask({
    title: 'Open the original video file',
    body: el('div', {},
      el('p', {}, 'YouTube doesn’t allow downloading, so clips are exported from the video file itself. Open it and your clips will move onto it, ready to export.'),
      el('p', { class: 'muted small' }, 'Your channel’s video: ', el('a', { href: youtubeStudioUrl(S.media.id), target: '_blank', rel: 'noopener' }, 'open it in YouTube Studio'), ', then ⋮ → Download. Your team’s original export is even better quality.')),
    buttons: [{ label: 'Cancel', value: false }, { label: 'Choose file…', value: true, kind: 'primary' }],
  });
  if (!go) return;
  flushSave();
  chooseMedia({ project: S.project });
}

async function copyText(text, message = 'Copied.') {
  try { await navigator.clipboard.writeText(text); toast(message, 'ok'); }
  catch { toast('Couldn’t copy. Your browser blocked the clipboard.', 'warn'); }
}

function copyClipLinks() {
  const id = S.mode === 'youtube' ? S.media.id : S.project?.youtube?.id;
  if (!id) return;
  const text = clips().map((c, i) => `${i + 1}. ${c.name} (${fmt(c.start)} to ${fmt(c.end)}): ${youtubeLink(id, c.start)}`).join('\n');
  copyText(text || '(no clips yet)', 'Clip links copied. Paste them into a message or doc.');
}

// When someone clicks inside the YouTube player, give keyboard focus back to
// CutRoom so the I/O shortcuts keep working.
window.addEventListener('blur', () => {
  if (S.mode !== 'youtube') return;
  setTimeout(() => {
    if (document.activeElement?.tagName === 'IFRAME') { document.activeElement.blur(); window.focus(); }
  }, 200);
});

// ============================================================ AI suggestions
const BRIEF_KEY = 'cutroom.ai.brief';
const QUICK_BRIEFS = [
  'Best highlights for social media',
  'Quotable soundbites',
  'Funny moments',
  'Product or service mentions',
  'Questions and answers',
  'Emotional, inspiring moments',
];
const LENGTHS = {
  short: { label: 'Short · 10–30 s (Reels, TikTok, Shorts)', min: 10, max: 30 },
  medium: { label: 'Medium · 30–60 s', min: 30, max: 60 },
  long: { label: 'Long · 1–3 min', min: 60, max: 180 },
};

function aiAvailable() {
  if (!S.info) return false;
  if (S.mode === 'youtube') return true;
  const a = chosenAudio(S.info, settings());
  return !!(a && a.canDecode);
}

function renderAiButton() {
  D.btnAi.hidden = !S.info;
  D.btnAi.disabled = !aiAvailable();
  D.btnAi.title = aiAvailable()
    ? 'Let Gemini suggest clips (needs the team passcode)'
    : 'AI suggestions need sound this browser can read';
}

function storedBrief() {
  try { return JSON.parse(localStorage.getItem(BRIEF_KEY) || '{}'); } catch { return {}; }
}

async function openAiDialog() {
  if (!aiAvailable()) {
    toast(S.info?.hasAudio ? 'This browser can’t read this file’s sound, so Gemini can’t listen to it.' : 'AI suggestions listen to the sound, and this file has none.', 'warn');
    return;
  }
  pauseAll();
  let passcode = savedPasscode();
  if (!passcode) {
    passcode = await askPasscode();
    if (!passcode) return;
  }
  aiBriefStep(passcode);
}

function askPasscode(message = '') {
  return new Promise(resolve => {
    const input = el('input', { type: 'password', class: 'text-input passcode', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Passcode', 'aria-label': 'Passcode' });
    const remember = el('input', { type: 'checkbox', checked: true });
    const error = el('p', { class: 'form-error', role: 'alert' }, message);
    const body = el('div', {},
      el('p', {}, 'AI features are for the team. Enter the passcode to continue.'),
      input,
      el('label', { class: 'check-row' }, remember, 'Remember on this computer'),
      error);
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const submit = async btn => {
      const code = input.value.trim();
      if (!code) { input.focus(); return; }
      btn.disabled = true;
      btn.textContent = 'Checking…';
      error.textContent = '';
      try {
        await checkPasscode(code);
        savePasscode(code, remember.checked);
        finish(code);
        d.close('ok');
      } catch (err) {
        error.textContent = err.message;
        input.value = '';
        input.focus();
        btn.disabled = !!err.locked;
        btn.textContent = 'Unlock';
      }
    };
    const d = dialog({
      title: 'Team passcode',
      body,
      buttons: [{ label: 'Cancel', onClick: () => d.close() }, { label: 'Unlock', kind: 'primary', onClick: submit }],
      onClose: () => finish(null),
    });
    input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); D.modalActions.querySelector('.primary')?.click(); } });
    setTimeout(() => input.focus(), 40);
  });
}

function aiBriefStep(passcode) {
  const prev = storedBrief();
  const area = el('textarea', { rows: 3, placeholder: 'e.g. Moments where the founder explains why customers switch to us', spellcheck: 'true' });
  area.value = prev.brief || '';
  area.style.minHeight = '84px';
  const chips = el('div', { class: 'chips' }, ...QUICK_BRIEFS.map(q => {
    const b = el('button', { type: 'button', class: 'chip' }, q);
    b.addEventListener('click', () => { area.value = q; area.focus(); });
    return b;
  }));
  const length = el('select', { class: 'select' }, ...Object.entries(LENGTHS).map(([k, v]) => el('option', { value: k }, v.label)));
  length.value = prev.length || 'short';
  const count = el('select', { class: 'select' }, ...[5, 8, 12, 20].map(n => el('option', { value: n }, `${n} clips`)));
  count.value = String(prev.count || 8);
  const yt = S.mode === 'youtube';
  const parts = yt ? 1 : Math.max(1, Math.ceil(S.info.duration / 600));
  const forget = el('button', { type: 'button', class: 'link small' }, 'Forget passcode');
  forget.addEventListener('click', () => { forgetPasscode(); d.close(); toast('Passcode forgotten on this computer.', 'ok'); });
  const body = el('div', { class: 'ai-form' },
    el('p', {}, yt
      ? 'Gemini watches this public YouTube video and suggests moments to clip.'
      : `Gemini listens to this file’s sound and suggests moments to clip. Only a compressed copy of the sound is sent to Google; the video stays on this computer.${parts > 2 ? ` A file this long is checked in ${parts} parts, which takes a few minutes.` : ''}`),
    el('label', { class: 'field' }, el('span', {}, 'What should Gemini look for?'), area),
    chips,
    el('div', { class: 'field-row' },
      el('label', { class: 'field' }, el('span', {}, 'Clip length'), length),
      el('label', { class: 'field' }, el('span', {}, 'How many'), count)),
    el('p', { class: 'muted small' }, 'Suggestions are a starting point. You review them before anything is added. ', forget));
  const d = dialog({
    title: 'Find clips with AI',
    body,
    buttons: [
      { label: 'Cancel', onClick: () => d.close() },
      {
        label: 'Find clips', kind: 'primary',
        onClick: () => {
          const opts = { brief: area.value.trim(), length: length.value, count: Number(count.value) };
          try { localStorage.setItem(BRIEF_KEY, JSON.stringify(opts)); } catch { /* ignore */ }
          aiRunStep(passcode, opts, d);
        },
      },
    ],
  });
  setTimeout(() => area.focus(), 40);
}

async function aiRunStep(passcode, opts, d) {
  const ctrl = new AbortController();
  const yt = S.mode === 'youtube';
  const bar = el('div', { class: `bar${yt ? ' indeterminate' : ''}` }, el('div', { class: 'bar-fill' }));
  const label = el('p', { class: 'muted' }, yt ? 'Gemini is watching the video. Long videos can take a minute or two.' : 'Preparing the sound…');
  d.setTitle('Finding clips…');
  d.setBody(el('div', { class: 'ai-run' }, bar, label));
  d.setButtons([{ label: 'Cancel', onClick: () => { ctrl.abort(); d.close(); } }]);
  // Esc / backdrop also cancels
  modalClose = () => ctrl.abort();

  const len = LENGTHS[opts.length] || LENGTHS.short;
  const common = { passcode, brief: opts.brief, count: opts.count, minLen: len.min, maxLen: len.max, signal: ctrl.signal };
  let suggestions;
  try {
    if (yt) {
      suggestions = await suggestFromYouTube({ ...common, url: S.media.url, duration: S.info.duration });
    } else {
      const a = chosenAudio(S.info, settings());
      suggestions = await suggestFromMedia({
        ...common, media: S.media, audioTrackId: a.id,
        onProgress: ({ prepared, analyzed, total }) => {
          bar.firstChild.style.width = `${Math.round(((prepared + analyzed) / (2 * total)) * 100)}%`;
          label.textContent = total === 1
            ? (prepared ? 'Gemini is listening…' : 'Preparing the sound…')
            : `Part ${Math.min(total, prepared + (prepared < total ? 1 : 0))} of ${total} · ${analyzed} reviewed by Gemini`;
        },
      });
    }
  } catch (err) {
    if (ctrl.signal.aborted || err?.name === 'AbortError') return;
    if (err.wrongPasscode) {
      forgetPasscode();
      const code = await askPasscode('The passcode has changed. Enter the new one.');
      if (code) aiRunStep(code, opts, dialog({ title: 'Finding clips…', body: '' }));
      return;
    }
    d.setTitle('Couldn’t get suggestions');
    d.setBody(el('p', {}, err.message || String(err)));
    d.setButtons([
      { label: 'Close', onClick: () => d.close() },
      { label: 'Try again', kind: 'primary', onClick: () => aiBriefStep(passcode) },
    ]);
    modalClose = null;
    return;
  }
  modalClose = null;
  aiResultsStep(passcode, suggestions, d);
}

function aiResultsStep(passcode, suggestions, d) {
  if (!suggestions.length) {
    d.setTitle('No matching moments');
    d.setBody(el('p', {}, 'Gemini didn’t find moments that match. Try describing what you want more broadly.'));
    d.setButtons([{ label: 'Close', onClick: () => d.close() }, { label: 'Try again', kind: 'primary', onClick: () => aiBriefStep(passcode) }]);
    return;
  }
  const chosen = new Set(suggestions.map((_, i) => i));
  const addBtnLabel = () => `Add ${chosen.size} clip${chosen.size === 1 ? '' : 's'}`;
  const list = el('div', { class: 'ai-results' }, ...suggestions.map((sug, i) => {
    const box = el('input', { type: 'checkbox', checked: true, 'aria-label': `Include ${sug.title || 'suggestion'}` });
    box.addEventListener('change', () => {
      if (box.checked) chosen.add(i); else chosen.delete(i);
      D.modalActions.querySelector('.primary').textContent = addBtnLabel();
      D.modalActions.querySelector('.primary').disabled = !chosen.size;
    });
    return el('label', { class: 'ai-item' }, box,
      el('div', {},
        el('div', { class: 'ai-item-top' },
          el('b', {}, sug.title || `Moment ${i + 1}`),
          el('span', { class: 'ai-time' }, `${fmt(sug.start)} – ${fmt(sug.end)} · ${formatDuration(sug.end - sug.start)}`)),
        sug.why ? el('div', { class: 'muted small' }, sug.why) : null,
        sug.quote ? el('div', { class: 'ai-quote' }, `“${sug.quote}”`) : null));
  }));
  d.setTitle(`${suggestions.length} suggested clip${suggestions.length === 1 ? '' : 's'}`);
  d.setBody(el('div', {}, el('p', { class: 'muted small' }, 'Untick any you don’t want. Added clips can be previewed, fine-tuned or deleted like any other.'), list));
  d.setButtons([
    { label: 'Back', onClick: () => aiBriefStep(passcode) },
    {
      label: addBtnLabel(), kind: 'primary',
      onClick: () => {
        const picked = suggestions.filter((_, i) => chosen.has(i));
        if (!picked.length) return;
        pushHistory();
        let first = null;
        for (const sug of picked) {
          const c = addClip(sug.start, sug.end, sug.title || undefined);
          if (c) first ??= c;
        }
        if (first) S.selectedId = first.id;
        changed();
        d.close();
        if (first) { select(first.id); scrollClipIntoView(first.id); }
        toast(`Added ${picked.length} AI-suggested clip${picked.length === 1 ? '' : 's'}. Press P to preview the selected one.`, 'ok', { timeout: 5000 });
      },
    },
  ]);
}

// ============================================================ wiring
function wireEditor() {
  D.play.addEventListener('click', togglePlay);
  $('btn-back').addEventListener('click', () => nudge(-5));
  $('btn-fwd').addEventListener('click', () => nudge(5));
  $('btn-frame-back').addEventListener('click', () => stepFrame(-1));
  $('btn-frame-fwd').addEventListener('click', () => stepFrame(1));
  D.btnIn.addEventListener('click', markIn);
  D.btnOut.addEventListener('click', markOut);
  D.speed.addEventListener('change', () => { player.playbackRate = Number(D.speed.value); });
  D.mute.addEventListener('click', () => toggleMute());
  D.volume.addEventListener('input', () => { player.volume = Number(D.volume.value); if (player.muted && player.volume > 0) toggleMute(); });
  D.tcCurrent.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      const t = parseTime(D.tcCurrent.value);
      if (t == null) toast('Type a time like 1:23:45 or 83.5', 'warn'); else seek(t);
      D.tcCurrent.blur();
    } else if (e.key === 'Escape') { D.tcCurrent.blur(); }
  });
  D.tcCurrent.addEventListener('blur', () => { D.tcCurrent.value = fmt(now()); });
  D.tcCurrent.addEventListener('focus', () => D.tcCurrent.select());

  D.btnAi.addEventListener('click', openAiDialog);
  $('btn-attach').addEventListener('click', attachOriginal);
  $('yt-off-watch').addEventListener('click', watchOnYouTube);
  $('yt-off-in').addEventListener('click', () => offsiteMark('in'));
  $('yt-off-out').addEventListener('click', () => offsiteMark('out'));
  $('yt-off-length').addEventListener('click', changeOffsiteLength);
  $('yt-off-form').addEventListener('submit', e => {
    e.preventDefault();
    // Enter: start a clip, or finish the one that's started.
    offsiteMark(S.pendingIn == null ? 'in' : 'out');
  });
  // Pasting a YouTube time link anywhere while marking off-site fills the box.
  document.addEventListener('paste', e => {
    if (!S.media?.offsite || inEditor() || e.target.closest?.('input, textarea, [contenteditable]')) return;
    const text = e.clipboardData?.getData('text') || '';
    if (parseYouTubeTime(text) == null) return;
    e.preventDefault();
    const input = $('yt-off-input');
    input.value = text.trim();
    input.focus();
  });
  $('btn-copy-links').addEventListener('click', copyClipLinks);
  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);

  D.name.addEventListener('input', () => {
    if (!S.project) return;
    S.project.name = D.name.value.trim() || 'Untitled project';
    document.title = `${S.project.name} · CutRoom`;
    persist();
  });
  D.name.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === 'Escape') D.name.blur(); });

  // project menu
  const menu = $('project-menu'), menuBtn = $('btn-project-menu');
  menuBtn.addEventListener('click', e => { e.stopPropagation(); menu.hidden = !menu.hidden; });
  document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target)) menu.hidden = true; });
  menu.addEventListener('click', e => {
    const b = e.target.closest('[data-action]');
    if (!b) return;
    menu.hidden = true;
    ({
      new: () => showWelcome(),
      'save-file': saveProjectFile,
      'open-file': openProjectFile,
      'import-list': importList,
      'open-link': openLinkPrompt,
      'export-csv': exportCsv,
      'copy-list': copyList,
    })[b.dataset.action]?.();
  });
  for (const k of menu.querySelectorAll('kbd.mod')) k.textContent = `${isMac ? '⌘' : 'Ctrl+'}${k.textContent}`;

  // timeline toolbar
  $('btn-zoom-in').addEventListener('click', () => timeline.zoomIn());
  $('btn-zoom-out').addEventListener('click', () => timeline.zoomOut());
  $('btn-fit').addEventListener('click', () => timeline.fit());
  D.zoom.addEventListener('input', () => timeline.setZoomLevel(Number(D.zoom.value)));
  D.btnWave.addEventListener('click', toggleWave);

  // clip list (event delegation)
  D.toggleAll.addEventListener('click', () => {
    const all = clips().every(c => c.include !== false);
    pushHistory();
    for (const c of clips()) c.include = !all;
    changed();
  });
  D.clipList.addEventListener('click', e => {
    const card = e.target.closest('.clip');
    if (!card) return;
    const id = card.dataset.id;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'play') return playClip(getClip(id));
    if (act === 'delete') return deleteClip(id);
    if (act === 'duplicate') return duplicateClip(id);
    if (act === 'set-start') { select(id, { seek: false }); return setEdgeToPlayhead(id, 'start'); }
    if (act === 'set-end') { select(id, { seek: false }); return setEdgeToPlayhead(id, 'end'); }
    if (act === 'download') return downloadClip(id);
    if (act === 'yt-link') return copyText(youtubeLink(S.media.id, getClip(id).start), 'Link copied. It starts at this clip.');
    if (act === 'export-one') return exportClips([getClip(id)], { autoDownload: true });
    if (act === 'include') return;
    if (e.target.closest('input, button, label')) { if (S.selectedId !== id) select(id, { seek: false }); return; }
    select(id);
  });
  D.clipList.addEventListener('change', e => {
    const card = e.target.closest('.clip');
    if (!card) return;
    const id = card.dataset.id, c = getClip(id);
    if (!c) return;
    if (e.target.dataset.act === 'include') return updateClip(id, { include: e.target.checked });
    const field = e.target.dataset.field;
    if (field === 'name') {
      const name = e.target.value.trim() || c.name;
      if (name !== S.nameBefore) { pushHistory(S.snapBefore); c.name = name; changed(); }
      return;
    }
    if (field === 'start' || field === 'end') {
      const t = parseTime(e.target.value);
      const other = field === 'start' ? c.end : c.start;
      const okRange = t != null && (field === 'start' ? t < other - MIN_CLIP + 1e-9 : t > other + MIN_CLIP - 1e-9);
      if (!okRange || t > S.info.duration + 0.001) {
        toast(t == null ? 'Type a time like 1:23.5 or 1:02:03' : field === 'start' ? 'The start has to be before the end.' : 'The end has to be after the start (and inside the video).', 'warn');
        e.target.value = fmt(c[field]);
        return;
      }
      updateClip(id, { [field]: clamp(t, 0, S.info.duration) });
      seek(c[field]);
    }
  });
  D.clipList.addEventListener('focusin', e => {
    if (e.target.dataset.field === 'name') { S.snapBefore = snapshot(); S.nameBefore = e.target.value; }
  });
  D.clipList.addEventListener('input', e => {
    if (e.target.dataset.field !== 'name') return;
    const c = getClip(e.target.closest('.clip').dataset.id);
    if (c) { c.name = e.target.value; timeline.setClips(clips(), S.selectedId); persist(); }
  });
  D.clipList.addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('input[data-field]')) { e.target.blur(); }
    if (e.key === 'Escape' && e.target.matches('input')) { e.target.blur(); }
  });

  // Dropdowns hand focus back after a choice, so keyboard shortcuts keep working.
  for (const sel of document.querySelectorAll('select')) sel.addEventListener('change', () => sel.blur());
  for (const b of document.querySelectorAll('.seg-btn, .transport button, .tl-toolbar button')) {
    b.addEventListener('mouseup', () => b.blur());
  }

  // export panel
  for (const b of document.querySelectorAll('.seg-btn')) b.addEventListener('click', () => setSetting({ mode: b.dataset.mode }));
  D.optFrame.addEventListener('change', () => setSetting({ frame: D.optFrame.value }));
  D.optCrop.addEventListener('change', () => setSetting({ cropPosition: Number(D.optCrop.value) }));
  D.optSize.addEventListener('change', () => setSetting({ size: Number(D.optSize.value) }));
  D.optTrack.addEventListener('change', () => { setSetting({ audioTrackId: Number(D.optTrack.value) }); timeline.setPeaks(null); maybeStartWaveform(); });
  D.optAudio.addEventListener('change', () => setSetting({ audio: D.optAudio.value }));
  D.btnExport.addEventListener('click', () => exportClips(clips().filter(c => c.include !== false)));
  D.btnFolder.addEventListener('click', () => exportClips(clips().filter(c => c.include !== false), { toFolder: true }));
  $('btn-cancel').addEventListener('click', () => S.exporting?.abort());
  D.btnZip.addEventListener('click', downloadZip);
}

function toggleMute() {
  player.muted = !player.muted;
  setIcon(D.mute, player.muted ? 'mute' : 'volume');
}

function wireKeyboard() {
  document.addEventListener('keydown', e => {
    if (!D.modal.hidden) {
      if (e.key === 'Escape') closeModal(null);
      return;
    }
    if (inEditor()) {
      if (e.key === '?' && !e.target.closest?.('input, textarea')) showShortcuts();
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    const typing = e.target.closest?.('input, textarea, select, [contenteditable]') && e.target.type !== 'checkbox' && e.target.type !== 'range';
    if (mod && e.key.toLowerCase() === 's' && S.project) { e.preventDefault(); saveProjectFile(); return; }
    if (typing) return;
    if (e.key === '?' && !mod) { e.preventDefault(); showShortcuts(); return; }
    if (!S.info) return;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && e.key.toLowerCase() === 'e') { e.preventDefault(); D.btnExport.click(); return; }
    if (mod || e.altKey) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    // A focused button would also "click" on Space; let Space always mean play/pause.
    if (k === ' ' && e.target.tagName === 'BUTTON') e.target.blur();
    const sel = getClip(S.selectedId);
    const handled = (() => {
      switch (k) {
        case ' ': case 'k': togglePlay(); return true;
        case 'i':
          if (e.shiftKey) { if (sel) setEdgeToPlayhead(sel.id, 'start'); } else markIn();
          return true;
        case 'o':
          if (e.shiftKey) { if (sel) setEdgeToPlayhead(sel.id, 'end'); } else markOut();
          return true;
        case 'Escape': if (S.pendingIn != null) cancelPending(); else if (S.selectedId) { S.selectedId = null; select(null, { seek: false }); } return true;
        case 'ArrowLeft': nudge(e.shiftKey ? -5 : -1); return true;
        case 'ArrowRight': nudge(e.shiftKey ? 5 : 1); return true;
        case 'j': nudge(-10); return true;
        case 'l': nudge(10); return true;
        case ',': stepFrame(-1); return true;
        case '.': stepFrame(1); return true;
        case 'Home': seek(0); return true;
        case 'End': seek(S.info.duration); return true;
        case 'p': if (sel) playClip(sel); return true;
        case 'Delete': case 'Backspace': if (sel) deleteClip(sel.id); return true;
        case 'ArrowUp': case 'ArrowDown': {
          const list = clips(); if (!list.length) return true;
          let i = list.findIndex(c => c.id === S.selectedId);
          i = clamp(i + (k === 'ArrowUp' ? -1 : 1), 0, list.length - 1);
          if (i < 0) i = 0;
          select(list[i].id); scrollClipIntoView(list[i].id); return true;
        }
        case '+': case '=': timeline.zoomIn(); return true;
        case '-': case '_': timeline.zoomOut(); return true;
        case '0': timeline.fit(); return true;
        case 'z': if (sel) zoomToClip(sel.id); return true;
        case 'm': toggleMute(); return true;
        case 'f': viewZoom.fit(); return true;
        case '?': showShortcuts(); return true;
        default: return false;
      }
    })();
    if (handled) e.preventDefault();
  });
}

function wireDragDrop() {
  let depth = 0;
  const FILE_TYPES = ['Files', 'application/x-moz-file', 'public.file-url'];
  const hasFiles = dt => !!dt && [...(dt.types || [])].some(t => FILE_TYPES.includes(t));
  const reset = () => {
    depth = 0;
    document.body.classList.remove('dragging');
    D.dropzone.classList.remove('over');
  };
  window.addEventListener('dragenter', e => {
    if (!hasFiles(e.dataTransfer) || inEditor()) return;
    e.preventDefault();
    depth++;
    document.body.classList.add('dragging');
    D.dropzone.classList.add('over');
  });
  window.addEventListener('dragleave', e => {
    depth = Math.max(0, depth - 1);
    if (!depth || !e.relatedTarget) reset();
  });
  // Always claim the drop, so the browser never opens the file in its own tab instead.
  window.addEventListener('dragover', e => {
    if (inEditor()) {
      // The Editor handles its own drops (files and library cards). Elsewhere on
      // the page, refuse files so the browser doesn't open them in the tab.
      if (hasFiles(e.dataTransfer) && !e.defaultPrevented) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; }
      return;
    }
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = hasFiles(e.dataTransfer) ? 'copy' : 'none';
  });
  window.addEventListener('dragend', reset);
  window.addEventListener('drop', e => {
    e.preventDefault();
    reset();
    if (inEditor()) return;
    const dt = e.dataTransfer;
    if (!dt) return;
    // Everything has to be read now: the browser empties the drop once this handler returns.
    const items = [...(dt.items || [])].filter(i => i.kind === 'file');
    let handlePromise = Promise.resolve(null);
    try {
      if (items[0]?.getAsFileSystemHandle) handlePromise = items[0].getAsFileSystemHandle().catch(() => null);
    } catch { /* not available for this drop */ }
    const files = [...(dt.files || [])];
    let file = files[0] || null;
    if (!file) { try { file = items[0]?.getAsFile() || null; } catch { file = null; } }
    const count = Math.max(files.length, items.length);
    handlePromise.then(handle => {
      if (handle?.kind === 'directory') { toast('That’s a folder. Drop a single video or audio file.', 'warn'); return; }
      if (!file) {
        toast('That didn’t come through as a file. If it’s in iCloud, Google Drive or the Photos app, save it to your computer first, or use “Choose a file”.', 'warn', { timeout: 9000 });
        return;
      }
      if (/\.json$/i.test(file.name) || file.type === 'application/json') { importProjectFile(file); return; }
      if (count > 1) {
        const others = count - 1 === 1 ? 'the other file wasn’t' : `the other ${count - 1} files weren’t`;
        toast(`Opened ${file.name}. CutRoom works on one video at a time, so ${others} opened.`, 'info', { timeout: 7000 });
      }
      openMedia(file, { handle: handle?.kind === 'file' ? handle : null });
    });
  });
}

// ============================================================ dialogs
let modalClose = null;

/** Low-level dialog. Buttons: { label, kind, onClick(btn) }. onClose runs on Esc, backdrop or close(). */
function dialog({ title, body, buttons = [], onClose }) {
  if (modalClose) closeModal(null);
  const api = {
    setTitle(t) { D.modalTitle.textContent = t; },
    setBody(node) { D.modalBody.replaceChildren(typeof node === 'string' ? el('p', {}, node) : node); },
    setButtons(list) {
      D.modalActions.replaceChildren(...list.map(b => {
        const btn = el('button', { class: `btn ${b.kind || ''}`, type: 'button' }, b.label);
        if (b.disabled) btn.disabled = true;
        btn.addEventListener('click', () => b.onClick?.(btn));
        return btn;
      }));
    },
    close(value = null) { closeModal(value); },
  };
  api.setTitle(title);
  api.setBody(body);
  api.setButtons(buttons);
  D.modal.hidden = false;
  modalClose = value => onClose?.(value);
  return api;
}

function ask({ title, body, buttons }) {
  return new Promise(resolve => {
    const d = dialog({
      title, body,
      buttons: buttons.map(b => ({ ...b, onClick: () => d.close(b.value) })),
      onClose: value => resolve(value),
    });
    const primary = D.modalActions.querySelector('.primary');
    if (!D.modalBody.querySelector('textarea, input')) setTimeout(() => primary?.focus(), 30);
  });
}

function closeModal(value) {
  D.modal.hidden = true;
  const fn = modalClose;
  modalClose = null;
  fn?.(value);
}

D.modal.addEventListener('mousedown', e => { if (e.target === D.modal) closeModal(null); });

function showShortcuts() {
  const m = isMac ? '⌘' : 'Ctrl';
  const rows = inEditor() && editorCtl ? editorCtl.shortcuts : [
    ['Space or K', 'Play / pause'],
    ['I', 'Mark start of a new clip'],
    ['O', 'Mark end and add the clip'],
    ['Esc', 'Cancel a marked start'],
    ['← →', 'Back / forward 1 second'],
    ['Shift + ← →', 'Back / forward 5 seconds'],
    ['J  L', 'Back / forward 10 seconds'],
    [',  .', 'Previous / next frame'],
    ['↑ ↓', 'Select previous / next clip'],
    ['P', 'Play the selected clip'],
    ['Shift + I / O', 'Move selected clip’s start / end to the playhead'],
    ['Delete', 'Delete the selected clip'],
    [`${m} + Z`, 'Undo'],
    [`${m} + Shift + Z`, 'Redo'],
    ['+  −  0', 'Zoom timeline in / out / fit'],
    ['F', 'Fit the whole picture in the preview (Ctrl/⌘ + scroll or pinch zooms the picture)'],
    ['Z', 'Zoom in on the selected clip (again to zoom out). Double-clicking a clip does the same.'],
    [`${m} + scroll`, 'Zoom timeline at the mouse'],
    [`${m} + E`, 'Export clips'],
    [`${m} + S`, 'Save project file'],
  ];
  const dl = el('dl', { class: 'shortcuts' }, ...rows.flatMap(([k, v]) => [el('dt', {}, ...k.split(/(\s+)/).map(p => p.trim() && !['+', '/', 'or'].includes(p.trim()) ? el('kbd', {}, p.trim()) : p)), el('dd', {}, v)]));
  ask({ title: 'Keyboard shortcuts', body: dl, buttons: [{ label: 'Got it', value: true, kind: 'primary' }] });
}

function toast(message, type = 'ok', { timeout = 3500, action } = {}) {
  const iconName = { ok: 'check', warn: 'alert', err: 'alert', info: 'check' }[type] || 'check';
  const t = el('div', { class: `toast ${type}`, role: type === 'err' ? 'alert' : 'status', html: icon(iconName) }, el('span', {}, message));
  if (action) {
    const b = el('button', { class: 'btn sm' }, action.label);
    b.addEventListener('click', () => { action.fn(); t.remove(); });
    t.append(b);
  }
  D.toasts.append(t);
  while (D.toasts.children.length > 3) D.toasts.firstElementChild.remove();
  setTimeout(() => t.remove(), action ? Math.max(timeout, 6000) : timeout);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Exposed for automated tests only.
// Hooks for the browser tests and the tour's picture maker (tools/).
window.__cutroom = { S, parseClipList, timeline, player, seek, markIn, markOut, select, changed, setMode, viewZoom, get editor() { return editorCtl; }, get help() { return help; } };
