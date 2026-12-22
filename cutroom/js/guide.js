// The Getting started tour: one slide per feature, with a screenshot made from
// invented sample media by tools/guide/make.js (media/guide/d/<id>.jpg).
//
// When you change CutRoom (see CLAUDE.md):
//   - a new button, menu item, tab or pop-up needs a slide here, or its name in
//     an existing slide's `covers` (tools/guide/check.js fails otherwise);
//   - set a new or changed slide's `since` to the day it goes live;
//   - add its set-up to STEPS in tools/guide/make.js. The GitHub action
//     "CutRoom tour and tests" retakes the pictures on every push.
//
// `body` is trusted HTML written here (only <b>, <i>, <kbd>, <br>).
// `mode` is the screen the slide is about ('trim' or 'edit'); "Show me" opens it.

export const GUIDE_DECKS = [
  { id: 'start', label: 'Getting started', blurb: 'What CutRoom does and where things are' },
  { id: 'trimmer', label: 'Trimmer', blurb: 'Cut clips out of long videos' },
  { id: 'editor', label: 'Editor', blurb: 'Make short videos from clips, photos, text and music' },
];

export const GUIDE_STEPS = [
  // ── Getting started ────────────────────────────────────────────────
  {
    id: 'welcome', deck: 'start', since: '2026-12-22', mode: 'trim',
    title: 'Two tools in one',
    body: 'The <b>Trimmer</b> cuts the best moments out of long videos. The <b>Editor</b> puts clips, photos, text and music together into a short video. Switch between them at the top. Nothing is uploaded: your files stay on your computer, and there’s no account to make.',
    covers: ['mode:trim', 'mode:edit', '#btn-open-editor'],
  },
  {
    id: 'open', deck: 'start', since: '2026-12-22', mode: 'trim',
    title: 'Open a video',
    body: 'Drop a video or audio file on the page, or click to choose one. Big files are fine, even full movies. You can also paste a link to a video file or a YouTube video, or open a project file someone shared.',
    covers: ['#file-input', '#link-form', '#link-input', '#btn-open-project-file'],
  },
  {
    id: 'recent', deck: 'start', since: '2026-12-22', mode: 'trim',
    title: 'Your work saves itself',
    body: 'Every change saves automatically in this browser. Pick up where you left off under <b>Recent projects</b>. Projects stay in the browser and on the computer where you made them, so save a project file (Trimmer) or a backup (Editor) to move them.',
    covers: ['recent', '#project-name', '#btn-undo', '#btn-redo'],
  },
  {
    id: 'help', deck: 'start', since: '2026-12-22', mode: 'trim',
    title: 'Help is always one click away',
    body: 'The <b>Help</b> menu opens this tour, <b>What’s new</b> (the latest changes), the full <b>Change log</b> and the <b>keyboard shortcuts</b> (or press <kbd>?</kbd>). After an update, What’s new shows you what changed, once.',
    covers: ['#btn-help', 'help:guide', 'help:whats-new', 'help:changelog', 'help:shortcuts', 'whats-new'],
  },

  // ── Trimmer ────────────────────────────────────────────────────────
  {
    id: 't-mark', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Mark your clips',
    body: 'Play or scrub to where a moment begins and press <b>Mark start</b> (<kbd>I</kbd>), then <b>Mark end</b> (<kbd>O</kbd>) where it ends. Mark as many clips as you like; each one appears in the list on the right and as a colored block on the timeline.',
    covers: ['#btn-in', '#btn-out', '#btn-play', '#btn-back', '#btn-fwd', '#btn-frame-back', '#btn-frame-fwd', '#tc-current', '#speed', '#btn-mute', '#volume'],
  },
  {
    id: 't-clips', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Fine-tune clips in the list',
    body: 'Rename a clip, type exact start and end times, play just that clip, or delete it. Untick a clip to leave it out of the export; <b>Select all</b> includes or leaves out every clip. Drag a clip’s edges on the timeline to trim it.',
    covers: ['clips', '#btn-toggle-all'],
  },
  {
    id: 't-timeline', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Find the moment on the timeline',
    body: 'Zoom the timeline with <b>−</b> / <b>+</b> or the slider, <b>Fit</b> to see the whole file. The <b>sound wave</b> shows speech and pauses. Double-click a clip (or press <kbd>Z</kbd>) to zoom in on it for precise trimming.',
    covers: ['#btn-wave', '#btn-zoom-out', '#btn-zoom-in', '#zoom', '#btn-fit'],
  },
  {
    id: 't-preview-zoom', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Zoom the preview',
    body: 'The whole picture always fits the preview. Hover over it for <b>−</b> / <b>+</b>, <b>Fit</b> and <b>Fill</b>; Ctrl/⌘ + scroll or a trackpad pinch zooms where you point, and you can drag to look around. Press <kbd>F</kbd> to fit again.',
    covers: ['zoom:out', 'zoom:fit', 'zoom:in', 'zoom:fill'],
  },
  {
    id: 't-export', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Export: Fast or Re-encode',
    body: '<b>Fast</b> copies the original video with frame-exact cuts: quick even for full movies, no quality loss. <b>Re-encode</b> can reframe to vertical 9:16, square or 4:5 (choose which part to keep), resize, and choose the sound track or sound only.',
    covers: ['export:mode', '#opt-frame', '#opt-crop', '#opt-size', '#opt-track', '#opt-audio'],
  },
  {
    id: 't-batch', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Download one, all, or into a folder',
    body: '<b>Export clips</b> makes every included clip; download them one by one or all at once as a <b>.zip</b>. <b>Save to a folder…</b> writes them straight into a folder on your computer, best for big clips.',
    covers: ['#btn-export', '#btn-zip', '#btn-folder', '#btn-cancel'],
  },
  {
    id: 't-project', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'The Project menu',
    body: 'Start a new project, save or open a <b>project file</b> (to share clip times or move to another computer), open a link, add clips from a list of times, or download and copy the clip list.',
    covers: ['#btn-project-menu', 'menu:new', 'menu:save-file', 'menu:open-file', 'menu:open-link', 'menu:import-list', 'menu:export-csv', 'menu:copy-list'],
  },
  {
    id: 't-ai', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Suggest clips with AI',
    body: '<b>Suggest clips</b> listens to the video with Google Gemini and proposes the best moments, with titles and reasons, for you to keep or drop. It needs the team passcode, asked for once in each browser.',
    covers: ['#btn-ai'],
  },
  {
    id: 't-youtube', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Plan clips on a YouTube video',
    body: 'Paste a YouTube link to mark clip times while it plays; <b>Copy clip links</b> gives timestamped links for reviews. YouTube doesn’t allow downloading, so <b>Open the original file to export</b> moves your clips onto the real file. If a video only plays on YouTube, watch it in a YouTube window and paste the times.',
    covers: ['#btn-attach', '#btn-copy-links', '#yt-off-form', '#yt-off-input', '#yt-off-in', '#yt-off-out', '#yt-off-watch', '#yt-off-length'],
  },
  {
    id: 't-send', deck: 'trimmer', since: '2026-12-22', mode: 'trim',
    title: 'Send clips to the Editor',
    body: '<b>Send clips to the Editor</b> puts your included clips into the Editor, lined up and ready for text, music and a vertical version.',
    covers: ['#btn-send'],
  },

  // ── Editor ─────────────────────────────────────────────────────────
  {
    id: 'e-overview', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'The Editor at a glance',
    body: 'Your files and text styles are on the left, the preview in the middle, settings for whatever you select on the right, and the timeline below: <b>text</b> on top, <b>video and photos</b> in the middle (they play back to back), <b>music</b> underneath.',
    covers: ['ed-tab:media', 'ed-tab:text', '#ed-name', '#ed-undo', '#ed-redo', '#ed-play', '#ed-start', '#ed-end'],
  },
  {
    id: 'e-add', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Add media',
    body: 'Click <b>Add media</b> or drop videos, photos and music on the Editor. Drag a file onto the timeline, or click its <b>+</b>. Ctrl/⌘ + click or Shift + click selects several files to add, drag or remove together.',
    covers: ['#ed-import', '#ed-file', '#ed-empty-add', 'lib:add', 'lib:remove', 'lib:clear'],
  },
  {
    id: 'e-timeline', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Arrange, trim and split',
    body: 'Drag clips to reorder them, drag their edges to trim. <b>Split</b> (<kbd>S</kbd>) cuts at the playhead, <b>Duplicate</b> copies, <b>Delete</b> removes. Zoom the timeline with <b>−</b> / <b>+</b> or Ctrl/⌘ + scroll. Everything can be undone.',
    covers: ['#ed-split', '#ed-dup', '#ed-del', '#ed-zoom-out', '#ed-zoom-in', '#ed-fit'],
  },
  {
    id: 'e-multi', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Work on several items at once',
    body: 'Ctrl/⌘ + click or Shift + click to select several items, or drag a box on an empty part of the timeline. Move them together, change their settings together, or use <b>More…</b> (or right-click) to cut, copy, paste at the playhead, select all or clear the timeline.',
    covers: ['#ed-more', 'multi-select'],
  },
  {
    id: 'e-clip', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Clip settings',
    body: 'Click a clip to change it on the right: <b>Fit</b> (whole picture) or <b>Fill</b> (fills the frame), volume up to 200%, mute, fade in and out, and brightness, contrast and saturation. Photos get a duration.',
    covers: ['clip-settings'],
  },
  {
    id: 'e-text', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Add text',
    body: 'On the <b>Text</b> tab, click a style (Title, Caption, Lower third, Headline) to add it at the playhead. Type the words on the right and drag the text on the preview to place it. Font, size, colors, a box behind it and a fade are all adjustable.',
    covers: ['text-settings'],
  },
  {
    id: 'e-music', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Music and sound',
    body: 'Drag music onto the bottom row (or click its <b>+</b>). Set its volume, fade it in and out, or start it at the playhead. Lower a clip’s volume to let the music through.',
    covers: ['music-settings'],
  },
  {
    id: 'e-shape', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Vertical, square or wide',
    body: 'Choose the shape under the preview: <b>16:9</b> for YouTube and websites, <b>9:16</b> for Reels, TikTok and Shorts, <b>1:1</b> or <b>4:5</b> for feeds. Each clip fits or fills the new shape.',
    covers: ['#ed-ratio'],
  },
  {
    id: 'e-export', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Export your video',
    body: '<b>Export video</b> makes one MP4 at 1080p, 720p or 480p, on your computer. If the browser can’t make video files, CutRoom offers to record the video as it plays instead.',
    covers: ['#ed-export'],
  },
  {
    id: 'e-projects', deck: 'editor', since: '2026-12-22', mode: 'edit',
    title: 'Your videos and backups',
    body: 'The <b>Video</b> menu starts a new video, reopens <b>your videos</b> and adds media. <b>Save a backup…</b> (Ctrl/⌘ + S) saves a video and its files as one file; <b>Open a backup…</b> opens it in any browser or on another computer.',
    covers: ['#ed-menu-btn', 'ed-menu:new', 'ed-menu:open', 'ed-menu:add', 'ed-menu:backup', 'ed-menu:restore'],
  },
];
