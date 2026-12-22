# CutRoom

**Pull the best moments out of long videos, then turn them into finished posts.** Open a movie, webinar, interview or podcast recording, mark as many clips as you need, and download them one by one, all at once as a .zip, or straight into a folder. The **Editor** (second tab at the top) puts clips, photos, text and music together into a short video, Clipchamp-style.

Live: **https://cutroom.mkcworkspace.com** (also at https://jtg-tools.mkcworkspace.com/cutroom/)

No login and no upload. Clipping happens in the browser on your own computer, which is why a 50 GB movie opens instantly and nothing ever leaves the machine. The only server piece is the optional AI helper (below), which is locked with a team passcode.

## Using it

1. **Open** a file: drop it on the page or click *Choose a file*. You can also paste a link:
   - a **YouTube link** opens in YouTube's own player so you can *mark* clips on it (planning only: YouTube's terms don't allow downloading, so CutRoom never takes video from YouTube). When you're ready, *Open the original file to export* moves your clips onto the real file. *Copy clip links* gives timestamped YouTube links for reviews.
     - If the owner has turned off playing on other sites, CutRoom asks for the video's length and you mark times **off-site**: *Watch on YouTube* opens it in a window; pause, right-click the video → *Copy video URL at current time*, paste it into CutRoom and press *Start here* / *End here* (typed times like 12:34 work too).
     - Getting the file: for your own channel's videos, YouTube Studio → ⋮ → *Download* (720p or 360p MP4; the side panel links straight to it). For anyone else's, ask the owner for the file; YouTube's own *Clip* button shares 5–60 seconds without a file.
   - a **direct link to a video file** (your own storage or CDN) opens without downloading the whole file first. The site has to allow other websites to read it; Google Drive and social sites don't.
2. **Mark** clips: press **I** where a moment starts and **O** where it ends. Repeat for every clip.
   - Fine-tune by dragging a clip's edges on the timeline, typing a time, or using the ⌖ button to set an edge to the playhead. Double-click a clip (or press **Z**) to zoom in on it; the sound wave under the thumbnails shows pauses and speech so you can cut cleanly.
   - **P** plays the selected clip. **Ctrl/⌘+Z** undoes. **?** shows every shortcut.
   - *Project → Add clips from a list* turns pasted time ranges (from notes, a transcript or an AI summary) into clips.
   - **Suggest clips** (✦, team passcode) asks Google Gemini to find moments, e.g. "quotable soundbites" or "product mentions", at the length you choose. For a file, only a compressed mono copy of the sound is sent (about 2.4 MB per 10 minutes; long files go in 10-minute parts). For a YouTube link, Gemini watches the public video directly. You review the suggestions before any become clips.
3. **Export**:
   - **Fast** (default) copies the original video. It's quick even for full movies, and there's no quality loss. MP4 clips have frame-exact cuts.
   - **Re-encode** makes a fresh MP4 and can reframe to **9:16, 1:1 or 4:5** and resize to 1080p/720p/480p.
   - Each clip gets a **Download** button. **Download all (.zip)** grabs the batch. **Save to a folder…** (Chrome/Edge) writes clips straight to disk, which is the way to go for big clips.

Projects save automatically in the browser and appear under *Recent projects*. In Chrome and Edge, reopening a project reconnects to the video automatically; elsewhere you're asked to pick the same file again. *Project → Save project file* writes a small `.cutroom.json` you can keep, back up or send to a teammate.

## The Editor

A separate screen (switch with **Trimmer | Editor** at the top, or go to `#editor`) for making short videos from clips, photos and music. It is loaded only when opened, so the Trimmer stays light.

- **Add media**: drop files on the Editor (they go to the Media panel, and onto the timeline when it's empty), use *Video → Add media…*, or press **Send clips to the Editor** under the Trimmer's export panel to bring the marked clips over. Drag a card from the Media panel onto the timeline, or click its **+** to add it at the end.
- **Timeline**: three rows: text on top, the video row (clips and photos play back to back) and music underneath. Drag to reorder, drag the edges to trim, **S** splits at the playhead, **Ctrl/⌘+D** duplicates, **Delete** removes. Everything can be undone.
- **Shape**: 16:9, vertical 9:16, square 1:1 or 4:5. Each clip can **Fit** (bars) or **Fill** (crops the edges).
- **Clip settings** (right panel): volume up to 200%, mute, fade in/out, brightness, contrast and saturation. Photos get a duration.
- **Text** tab: Title, Caption, Lower third and Headline styles. Type the words on the right; drag the text on the preview to place it. Font, size, colors, box and fade are adjustable.
- **Music**: add an audio file, then drag its card onto the music row (or click its **+**); set its volume and fades.
- **Export video**: 1080p, 720p or 480p at 24, 30 or 60 fps, as an MP4 (H.264 + AAC). If the browser can't encode video itself (WebCodecs missing or blocked, e.g. by an old browser or a privacy extension), CutRoom offers to **record** the video as it plays instead (MP4 where the browser can, otherwise WebM; takes as long as the video; the tab must stay in front). A failed export shows *Details for support* with a *Copy details* button.
- **Backups**: *Video → Save a backup…* (Ctrl/⌘+S) writes one `.cutroomvideo` file with the project and its files; *Open a backup…* (or dropping the file on the Editor) opens it in any browser or on another computer.
- **Several at once**: Ctrl/⌘ + click or Shift + click selects several timeline items or several files in the Media panel; dragging on an empty part of the timeline draws a selection box; Ctrl/⌘ + A selects all, Esc clears. Selected items move together, share settings in the right panel, and can be deleted, cut, copied, pasted at the playhead (Ctrl/⌘ + X / C / V), duplicated or split together. Right-click (or *More…*) for the menu, including *Clear timeline*.

## Help, tour and change log

- **Help → Getting started** opens a step-by-step tour with a picture of every feature (it opens by itself on a first visit). Slides are `GUIDE_STEPS` in `js/guide.js`; pictures are made from invented sample media by `tools/guide/make.js` and kept current by the **CutRoom tour and tests** GitHub action.
- **What's new** pops up once after an update with the changes that apply to that person (AI-only changes only for browsers with the passcode). **Help → Change log** lists every change since 1.0 (`changelog.json`), with search, filters, order and CSV/JSON download.
- No accounts, so "seen" is remembered per browser. Rules for keeping both current are in `CLAUDE.md` and `tools/README.md`.
- Videos save automatically in the browser (*Video → Your videos…*). Files up to 300 MB, and all photos and clips sent from the Trimmer, are kept with the video. Bigger files are linked to your copy on disk: Chrome and Edge reconnect them, other browsers ask for them again.

## Large movie files

- Files are read in small pieces straight from disk, so the whole file is never loaded into memory. Thumbnails decode one key frame each, so a 3-hour film builds its filmstrip in seconds.
- Each clip is built in memory, so CutRoom warns you when an export is big. In Chrome/Edge it then offers to save straight into a folder, which streams to disk with no size limit.
- MKV movies export to MP4 (frame-exact, no re-encoding) whenever the codecs fit.
- **Dolby Digital (AC-3/E-AC-3)** and other sound that doesn't play on the web is converted to stereo AAC by default. Only the sound is converted; the picture is copied untouched. You can keep the original instead.
- Files with several audio tracks (languages, commentary) show an **Audio track** picker.
- If the browser can't play a file directly (some MKVs, codecs), CutRoom falls back to a silent frame-by-frame preview so you can still find your cut points. DTS/TrueHD sound can only be copied as-is.

**Browsers:** Chrome or Edge on desktop are recommended (folder saving and file reconnecting). Firefox and Safari work too, with the in-memory limit on export size.

## AI helper setup (Vercel)

The Gemini key and the passcode never appear in this public code. They live in the Vercel project **jtg-tools-cutroom** (root directory `cutroom/`, domain `cutroom.mkcworkspace.com`), which serves this folder and the function `api/ai.js`.

| Environment variable | What it is |
|---|---|
| `GEMINI_API_KEY` | Google AI Studio key. Use one just for CutRoom and set a spending cap on it. |
| `CUTROOM_AI_PASSCODE` | The team passcode. Change it here any time; people are asked for the new one automatically. |
| `GEMINI_MODEL` | Optional. Model to try first; otherwise the newest known Flash model that works is used. |
| `CUTROOM_ALLOWED_ORIGINS` | Optional. Extra sites allowed to call the function (comma-separated). |

After changing a variable, redeploy the project (Deployments → ⋯ → Redeploy).

Protection: the passcode is checked on the server; after 5 wrong tries from one address it locks that address out for 15 minutes, doubling each time. A short numeric passcode is still guessable by a determined person, so keep the key's spending cap on and change the passcode if it's shared outside the team.

## How it's built

A plain static site with no build step: ES modules, served by GitHub Pages from this repo.

| File | What it does |
|---|---|
| `index.html` | Page structure; the import map points `mediabunny` at `vendor/`. |
| `js/app.js` | Controller: opening files, clip editing, undo, export flow, saving, shortcuts. |
| `js/media.js` | Probing files, thumbnails, waveform, choosing output formats. |
| `js/help.js` | Help menu, the Getting started tour viewer, the What's new pop-up and the Change log. |
| `js/guide.js` | `GUIDE_STEPS`: the tour's slides (one per feature) and chapters. |
| `changelog.json` | Every change, oldest first, with who it applies to and whether to announce it. |
| `media/guide/` | Tour pictures (made by `tools/guide/make.js`; don't edit by hand). |
| `tools/` | Browser tests, tour pictures and checks (see `tools/README.md`); not deployed. |
| `js/viewzoom.js` | Trimmer preview zoom and pan (fit, fill, steps, pinch, drag). |
| `js/player.js` | One player API over `<video>` and the frame-preview fallback. |
| `js/timeline.js` | Zoomable canvas timeline with draggable clip ranges and snapping. |
| `js/exporter.js` | Trimming (copy or re-encode), reframing, zipping, streaming to disk. |
| `js/codecs.js` | Lazy-loads the Dolby decoder and AAC encoder only when a file needs them. |
| `js/store.js` | IndexedDB autosave, project files, CSV clip lists. |
| `js/youtube.js` | YouTube link parsing and the embedded player (planning mode). |
| `js/ai.js` | Passcode handling, sound extraction (MP3) and calls to the AI function. |
| `js/editor/index.js` | The Editor screen: panels, inspector, undo, saving, import, export dialog, shortcuts. Loaded only when the Editor opens. |
| `js/editor/model.js` | The Editor's project: tracks, clips, titles, split/trim helpers, layout of the video row. |
| `js/editor/timeline.js` | Editor timeline: text, video and music rows, drag to move, trim and reorder, drops from the Media panel. |
| `js/editor/preview.js` | Live preview: drives `<video>`/`<audio>` elements and draws each frame through the shared compositor. |
| `js/editor/compose.js` | Draws one frame (fit/fill, color, titles); shared by preview and export so they match. |
| `js/editor/render.js` | Export: frame-by-frame render to H.264, audio mixed offline to AAC, written as MP4. |
| `js/editor/record.js` | Fallback export: records the preview with MediaRecorder when WebCodecs can't encode. |
| `js/editor/backup.js` | `.cutroomvideo` backup files: project plus media in one file, read back as slices. |
| `js/editor/library.js` | Media panel files: probing, posters, elements and readers for each file. |
| `api/ai.js` | Vercel function: checks the passcode and asks Gemini for clip suggestions. |

Libraries (vendored in `vendor/`, MPL-2.0 / MIT; licenses alongside):

- [Mediabunny](https://mediabunny.dev) 1.66.8: reading, trimming and writing media with WebCodecs.
- `@mediabunny/ac3`, `@mediabunny/aac-encoder` and `@mediabunny/mp3-encoder` 1.66.8: Dolby decoding, AAC encoding and MP3 encoding for AI sound extracts (WASM builds of FFmpeg's coders and LAME, loaded on demand).
- [client-zip](https://github.com/Touffy/client-zip) 2.6.0: streaming .zip creation.

To update a library: `npm install mediabunny@x.y.z @mediabunny/ac3@x.y.z @mediabunny/aac-encoder@x.y.z @mediabunny/mp3-encoder@x.y.z` somewhere, then copy each `dist/bundles/*.min.mjs` into `vendor/` renamed to `.min.js` (so any web host serves it as JavaScript). Keep all three Mediabunny packages on the same version.

Project file format (`.cutroom.json`): `{ app: "CutRoom", version: 1, name, media: { name, size, duration, … }, clips: [{ id, name, start, end, color, include }], settings }`. Times are seconds.

## Roadmap

The tool stays a clipper first. Next steps, roughly in order:

1. **More AI:** transcripts you can search to jump to a line, auto titles and captions for each clip, "find every time someone says X".
2. **Captions.** Generate subtitles for a clip and export them as an `.srt` file or burned in.
3. **Reframing with a drag-to-position crop box** (instead of left/center/right) and per-clip framing.
4. **Editor:** logo/watermark overlay, transitions between clips, auto captions from a transcript, a few brand templates.
5. **Still frame export** (thumbnails) from the Trimmer.
6. **Handoff:** send finished clips to Google Drive, Canva or the CRM.

## Versions

The full record, with every change, is `changelog.json` (Help → Change log in the app).

- **1.4.0** (2026-12-22): Editor multi-select (files and timeline items; box select; move, edit, delete, cut, copy, paste, duplicate and split together; right-click menus; clear timeline). Getting started tour with pictures of every feature, What's new pop-up and Change log under a new Help menu. Fix: files added right after opening the Editor could land in a replaced project.

- **1.3.3** (2026-12-21): the Trimmer preview always fits the whole picture (large or vertical videos were drawn too big and their edges cut off; exports were fine). New preview zoom: − / + / Fit / Fill buttons (bottom right of the preview), Ctrl/⌘ + scroll or pinch to zoom where you point, drag to look around, **F** to fit. Editor: Ctrl/⌘ + S saves a backup file.

- **1.3.2** (2026-12-21): Editor export tries more encoder options (software and hardware) and, when the browser can't encode video at all, records the video as it plays instead. Failed exports show copyable support details. New *Save a backup… / Open a backup…* to move a video project between browsers and computers.

- **1.3.1** (2026-12-17): YouTube videos whose owners block playing on other sites no longer dead-end: mark clip times off-site (watch in a YouTube window, paste time links or type times). Clearer wording that YouTube links are for marking only, with a direct YouTube Studio link for downloading your own channel's videos.

- **1.3.0** (2026-12-17): new **Editor** tab for putting clips, photos, text and music into a short video: split, trim, reorder, 16:9/9:16/1:1/4:5 with fit or fill, volume and fades, color tweaks, four text styles placed by dragging, background music, and MP4 export at 480p–1080p. *Send clips to the Editor* moves the Trimmer's clips over. Videos save in the browser.

- **1.2.0** (2026-12-16): the sound wave now shows for files of any length (built in the background, with a Show/Hide button) and is scaled so speech stays visible next to loud moments; double-click a clip or press Z to zoom in on it for precise trimming; sturdier drag and drop with clear messages for folders, several files, and cloud or Photos files that aren't on the computer yet.

- **1.1.0** (2026-12-16): open from a link; YouTube planning mode (mark on YouTube, export from the original file, copy timestamped links); AI clip suggestions with Gemini behind a team passcode.

- **1.0.0** (2026-12-16): first release. Multi-clip marking, Fast and Re-encode export, 9:16/1:1/4:5 reframing, zip and folder export, Dolby-to-AAC conversion, audio track choice, autosave, project files, clip lists in and out.
