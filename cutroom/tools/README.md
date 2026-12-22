# CutRoom tools

Browser tests, the Getting started tour's pictures and the change-log check for CutRoom (`cutroom/`).
Everything runs on invented sample media in `fixtures/` (a made-up "Sample Co." webinar, a vertical clip, a poster and synthesized music); never put real recordings there.

```
cd cutroom/tools
npm install
npx playwright install chrome   # Google Chrome plays H.264; or set CHROME_PATH=/path/to/chrome
npm test                         # all checks
npm run guide                    # remake every tour picture
node guide/make.js t-mark e-text # remake only some slides
```

## The tour

The tour is `GUIDE_STEPS` in `js/guide.js`: one slide per feature, in three chapters (Getting started, Trimmer, Editor), each with a picture in `media/guide/d/<id>.jpg`.
It opens by itself on someone's first visit and any time from **Help → Getting started**. Slides newer than someone's previous visit are labelled **New**.

**When you change CutRoom:**

1. **New button, menu item, tab, panel or pop-up:** add a slide to `GUIDE_STEPS` (or add its name to an existing slide's `covers`), and its set-up to `STEPS` in `guide/make.js`.
2. **New or changed slide:** set its `since` to the day it goes live.
3. **Push to main:** the **CutRoom tour and tests** GitHub action remakes the pictures, commits them, and runs every check. To do it by hand, run `npm run guide`.

`guide/check.js` fails when something in the app has no slide, a slide has no picture or set-up, or the pictures were made from an older version of the app (`media/guide/manifest.json`).

## The change log

`cutroom/changelog.json` records every change to CutRoom, oldest first. People read it in CutRoom under **Help → Change log** (search, filter by type, newest or oldest first, download CSV or JSON).

Each entry has `date`, `version`, `type` (new, improved, fixed, security, baseline), `audience` and `announce`, a plain-words `title` and `summary`, and optional `details`, `slides` (tour slides that show it) and `refs`.
CutRoom has no accounts, so `audience` is **everyone**, or **ai** for changes that only matter to people who have unlocked the AI features with the team passcode in that browser.
Announced entries appear once in a **What's new** pop-up, the next time someone opens CutRoom, if they apply to them. Someone opening CutRoom for the first time gets the tour instead. What has been seen is stored per browser.

Add an entry with every change and bump `VERSION` in `js/app.js` (see `CLAUDE.md`). `changelog/check.js` fails if an entry is malformed, `VERSION` has no entry, or the app (`index.html`, `js/`, `css/`, `api/`) changed after the newest entry. Put `[no changelog]` in a commit message to skip a change nobody would notice.

## Tests

| File | What it checks |
| --- | --- |
| `test/help.test.js` | the tour on a first visit, What's new once and only for entries that apply (AI ones need the passcode), the Help menu, the Change log's search, filters, order and CSV |
| `test/editor.test.js` | Editor multi-select: files and timeline items, box select, shared settings, delete and undo, cut/copy/paste, group moves, right-click menu, several files at once |
| `guide/check.js` | the tour covers every feature and its pictures are current |
| `changelog/check.js` | the change log is well formed and has an entry for the latest change and version |
