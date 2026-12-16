# CutRoom

**Pull the best moments out of long videos.** Open a movie, webinar, interview or podcast recording, mark as many clips as you need, and download them one by one, all at once as a .zip, or straight into a folder.

Live: **https://cutroom.mkcworkspace.com** (also at https://jtg-tools.mkcworkspace.com/cutroom/)

No login and no upload. Clipping happens in the browser on your own computer, which is why a 50 GB movie opens instantly and nothing ever leaves the machine. The only server piece is the optional AI helper (below), which is locked with a team passcode.

## Using it

1. **Open** a file: drop it on the page or click *Choose a file*. You can also paste a link:
   - a **YouTube link** opens in YouTube's own player so you can *mark* clips on it (planning only: YouTube doesn't allow downloads). When you're ready, *Open the original file to export* moves your clips onto the real file. *Copy clip links* gives timestamped YouTube links for reviews.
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
| `js/player.js` | One player API over `<video>` and the frame-preview fallback. |
| `js/timeline.js` | Zoomable canvas timeline with draggable clip ranges and snapping. |
| `js/exporter.js` | Trimming (copy or re-encode), reframing, zipping, streaming to disk. |
| `js/codecs.js` | Lazy-loads the Dolby decoder and AAC encoder only when a file needs them. |
| `js/store.js` | IndexedDB autosave, project files, CSV clip lists. |
| `js/youtube.js` | YouTube link parsing and the embedded player (planning mode). |
| `js/ai.js` | Passcode handling, sound extraction (MP3) and calls to the AI function. |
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
4. **Quick polish:** fade in/out, volume boost, a logo overlay, still frame export (thumbnails).
5. **Join clips** into one highlight reel.
6. **Handoff:** send finished clips to Google Drive, Canva or the CRM.

## Versions

- **1.2.0** (2026-12-16): the sound wave now shows for files of any length (built in the background, with a Show/Hide button) and is scaled so speech stays visible next to loud moments; double-click a clip or press Z to zoom in on it for precise trimming; sturdier drag and drop with clear messages for folders, several files, and cloud or Photos files that aren't on the computer yet.

- **1.1.0** (2026-12-16): open from a link; YouTube planning mode (mark on YouTube, export from the original file, copy timestamped links); AI clip suggestions with Gemini behind a team passcode.

- **1.0.0** (2026-12-16): first release. Multi-clip marking, Fast and Re-encode export, 9:16/1:1/4:5 reframing, zip and folder export, Dolby-to-AAC conversion, audio track choice, autosave, project files, clip lists in and out.
