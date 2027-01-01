# Frontrow tools

Tour pictures, the tour check and the change-log check for Frontrow (the
client portal in `frontrow/` and the Manager in `frontrow-manager/`). Run on
invented sample data only.

| What | Where | Run |
| --- | --- | --- |
| Sample data (invented) | `harness/fixtures.js` | — |
| The real Manager on sample data | `harness/server.js` | `npm run serve`, then open the address it prints |
| Tour and Guide pictures | `guide/make.js` → `../guide/<step>.jpg` | `node guide/make.js` |
| Tour check | `guide/check.js` | `npm test` |
| Phone check: every pop-up and panel can be closed on a phone | `guide/phone.js` | `npm test` |
| Change-log check | `changelog/check.js` | `npm test` |

Setup once: `npm install && npx playwright install chromium`.

## When you change Frontrow

1. **Change log.** Append an entry to `frontrow-manager/changelog.json` (oldest
   first): `id`, `date` (the day it goes live), `version`, `app` (`manager`,
   `portal` or `both`), `type` (`new`, `improved`, `fixed`, `security`),
   `audience` (`everyone`, `admin` = managers and super admins, `super`),
   `announce` (shows in What's new), `title`, `summary`, optional `details`
   and `slides` (tour step ids for the picture and "Show me"). A change nobody
   would notice can skip it with `[no changelog]` in the commit message.
2. **Tour.** A new menu item, client tab, Settings section or pop-up needs a
   step in `GUIDE_STEPS` (`frontrow-manager/js/guide.js`) with `covers`,
   `since` and `min` (1 everyone … 4 super admins), and a picture set-up in
   `SHOTS` in `guide/make.js`.
3. **System map.** New routes, outside services or infrastructure: update
   `MAP` in `frontrow-manager/api/_system-map.js` (the Manager's tests fail
   until the map matches the code). Settings → System map has a prompt that
   asks an AI to do this.
4. **Checks.** `cd frontrow && npm test`, `cd frontrow-manager && npm test`,
   `cd frontrow-manager/tools && npm test`. The GitHub action **Frontrow tour
   and tests** runs them all and retakes the pictures on every push.

## Who sees what

- The tour runs the first time someone signs in with a role, showing the
  steps for that role. Guide (in the menu) shows them all, any time.
- What's new shows announced entries for the person's role that they haven't
  seen, once. Both are stored per person in `frontrow.staff_seen`.
- Previewing a role (Settings → Demo and testing) skips both.
