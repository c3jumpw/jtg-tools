# jtg-tools

Each folder is its own tool, served from GitHub Pages (custom domain in `CNAME`); some have server functions on Vercel.

## MKC CRM (`mkc-crm/`, server functions in `api/`)

Every change to the CRM, however small, needs three things before it merges:

1. **Change-log entry** in `mkc-crm/changelog.json`.
   - Append it at the end; the file stays oldest first.
   - Fields:
     - `date`: the day it goes live.
     - `type`: `new`, `improved`, `fixed` or `security`.
     - `audience`: `everyone`, `admin` or `super`, meaning the lowest access level it applies to.
     - `announce`: `true` if people should see it in their What's new pop-up.
     - `title` and `summary`: plain words, written for the people using the CRM.
     - optional `details`, `slides` and `refs`.
   - Admins read the whole log on the Change Log page. People it applies to see the announced entries once, the next time they sign in.
   - A change nobody would notice (a code comment, an internal rename) can skip the entry instead: put `[no changelog]` in the commit message.
2. **Tour coverage.** If the change adds a screen, a record tab or button, a pop-up or a Settings section, add a slide to `GUIDE_STEPS` in `mkc-crm/index.html` and its set-up in `mkc-crm/tools/guide/make.js`. Set the slide's `since` to the date.
3. **Checks.** Run `cd mkc-crm/tools && npm test`. On every push, the GitHub action **CRM tour and tests** runs the same checks and retakes the tour pictures. Its change-log check fails if the CRM changed after the newest entry.

Details are in `mkc-crm/tools/README.md`. Sample data for tests and screenshots is invented (`mkc-crm/tools/harness/fixtures.js`); never put real records in it.

## Frontrow (`frontrow/` client portal, `frontrow-manager/` Manager)

Every change to Frontrow, however small, needs these before it merges:

1. **Change-log entry** in `frontrow-manager/changelog.json`: same fields as the CRM's, plus `app` (`manager`, `portal` or `both`). `audience` is `everyone`, `admin` (managers and super admins) or `super`. `[no changelog]` in the commit message skips it for a change nobody would notice.
2. **Tour coverage.** A new menu item, client tab, Settings section or pop-up needs a step in `GUIDE_STEPS` (`frontrow-manager/js/guide.js`) with its `since` date, and its picture set-up in `frontrow-manager/tools/guide/make.js`.
3. **System map.** If routes, outside services or infrastructure change, update `MAP` in `frontrow-manager/api/_system-map.js`.
4. **Checks.** Run `cd frontrow && npm test`, `cd frontrow-manager && npm test` and `cd frontrow-manager/tools && npm test`. On every push, the GitHub action **Frontrow tour and tests** runs them and retakes the tour pictures.

Details are in `frontrow-manager/tools/README.md`. Sample data for screenshots is invented (`frontrow-manager/tools/harness/fixtures.js`); never put real records in it.


## CutRoom (`cutroom/`)

Browser-based video clipper (no build step). Details, architecture and roadmap are in `cutroom/README.md`. Served two ways: GitHub Pages (`/cutroom/`) and the Vercel project `jtg-tools-cutroom` (root `cutroom/`, domain `cutroom.mkcworkspace.com`), which also runs `cutroom/api/ai.js` for Gemini suggestions.

- Never commit the AI passcode or Gemini key: they are Vercel environment variables (`CUTROOM_AI_PASSCODE`, `GEMINI_API_KEY`).

- Libraries are vendored in `cutroom/vendor/`; keep `mediabunny`, `@mediabunny/ac3` and `@mediabunny/aac-encoder` on the same version.
- Bump `VERSION` in `cutroom/js/app.js` and add a line under **Versions** in `cutroom/README.md` for user-visible changes.
- Test in Chrome with real files before merging: open, mark with I/O, export Fast and Re-encode, zip, reopen from Recent projects.

Every change to CutRoom, however small, also needs these before it merges:

1. **Change-log entry** in `cutroom/changelog.json`: append it at the end (the file stays oldest first) with `id`, `date` (the day it goes live), `version` (the new `VERSION`), `type` (`new`, `improved`, `fixed` or `security`), `audience` (`everyone`, or `ai` for changes that only matter to people with the AI passcode), `announce` (`true` to show it once in What's new), a plain-words `title` and `summary`, and optional `details`, `slides`, `refs`. A change nobody would notice can skip the entry: put `[no changelog]` in the commit message.
2. **Tour coverage.** A new button, menu item, tab, panel or pop-up needs a slide in `GUIDE_STEPS` (`cutroom/js/guide.js`) or its name in a slide's `covers`, with `since` set to the date, and its picture set-up in `cutroom/tools/guide/make.js`.
3. **Checks.** Run `cd cutroom/tools && npm test`. On every push, the GitHub action **CutRoom tour and tests** retakes the tour pictures, commits them and runs the same checks; its change-log check fails if CutRoom changed after the newest entry.

Details are in `cutroom/tools/README.md`. Sample media for tests and pictures is invented (`cutroom/tools/fixtures/`); never put real recordings in it.
