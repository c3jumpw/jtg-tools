# Frontrow Manager

The staff side of **Frontrow**, MKC's client portal platform. Staff add
clients from ClickUp, send setup links, and write and publish the updates,
tasks and guides clients see in their organization's portal (the `frontrow/`
app in this repo).

- Vercel project: `mkc-core` (named `jtg-tools-frontrow-manager` until Dec 15, 2026; same project id `prj_bnEuvgCGSHPrAz3K92rlCwz2qItG`), **Root Directory `frontrow-manager`**
  (if this address ever shows the client home page with "Client sign in", the
  project is building the `frontrow` folder: fix Root Directory and redeploy)
- Suggested domain: `frontrow-manager.mkcworkspace.com`
- Database: Supabase project MKC-Admin (`symbmscaajjmgywbifhv`), schema `frontrow`
  (migrations in `sql/`, all applied: 001 foundation, 002 org logos,
  003 one-click sign-in links, 004 demo client and staff_seen, 005 rhythm,
  review and replies, 006 staff from ClickUp, 007 MKC Core's copy of ClickUp
  work in schema `core`, … 013 space members, 014 My Work (folders, the
  daily lineup, Someday), 015 where each list lives (moving lists off
  ClickUp) and 016 the office's switch to MKC Core (carrying its open
  ClickUp items onto the desk), all applied 2026-12-14; 017 keys for other
  MKC services, 018 Sales edits, 019 calendar links and 020 Work colors, applied 2026-12-15)
- Also hosts **MKC Core**'s server functions for now (see "MKC Core" below)

## How Frontrow is organised

| Frontrow | ClickUp | Example |
| --- | --- | --- |
| Organization | Accounts → **Branch** label | Jump Tech Group (`JTG`), MCO, UNY, MKC (`MKC SA`) |
| Branch | Accounts → **Sub-Branch** | Fortune 5 Agency (`F5`), Anvil |
| Client (company) | a task in **Accounts** | Acme Plumbing |
| Contact | a task in **Contacts** (Primary Email) | pat@acme.com |
| Account | — (Frontrow only) | Pat's password login |

- A contact can be linked to several companies (ClickUp's relationship
  fields, read in both directions).
- **Who can sign in:** a contact linked to at least one company whose ClickUp
  **Account Status is Active**. Switch an account off in ClickUp and its
  people lose access at the next sync (nightly, or **Sync from ClickUp**).
- Each organization has its own branded sign-in page:
  `https://frontrow.mkcworkspace.com/jtg`, `/mco`, `/uny`, `/mkc` — or its own
  domain (Organizations → Edit → Custom domain).

## Day to day

- **CRM → "Add to Frontrow"** on a contact or account opens
  `/#/add/<ClickUp task id>` here: it imports the contact (or account) with
  its links and shows whether they can sign in, with **Email setup link** and
  **Copy link** buttons.
- **Portal users** (was Client accounts): everyone who can — or could — sign in, with their
  status. Email a setup link (7 days, works once; a reset link once they
  have a password), link someone to another client, switch an account off
  or on. Every link and change is noted on the ClickUp contact.
  **Copy link** (to send a setup link yourself) is offered only when it can't
  open someone else's account: never for reset links, and for account
  managers only when every client the person belongs to is theirs.
- **Client → People**: who sees this client's portal. Adding someone who isn't
  in ClickUp yet creates their ClickUp contact first. Account managers can't
  add someone who is already a contact on a client they don't manage — a
  manager does that.
- **Sync** (nightly, or **Sync from ClickUp**): people deleted or archived in
  ClickUp, or whose Primary Email was cleared, lose the access their ClickUp
  links gave them; links added by hand in Frontrow stay. If a fetch looks
  partial (under half the known contacts), that step is skipped.
- **Requests**: people who asked for access from a sign-in page and confirmed
  their email (each also lands in ClickUp as a contact with a note). Approve
  links them to an active client and emails a setup link.
- **Organizations**: portal links to share, branding, custom domains, branches.
- **Clients → Composer / Prompt library**: unchanged — Copy prompt, Draft with
  Gemini (paused while there's no key), Preview, Publish.
- **Guide**: the tour and a picture of every screen, for each person's role.
  The tour runs the first time someone signs in with a role; **What's new**
  shows announced changes that apply to them, once (`changelog.json`).
- **Change log** (managers and super admins): every change, searchable.
- **Menu**: grouped into My day, Clients and Team; each role sees only what it
  can use (`navItems` in `js/app.js`).
- **Admin Console** (super admins, from the bottom of the menu; old
  `#/settings` links open it):
  - *Roles and permissions*: the role table from `lib/access.js`, and who has
    each role.
  - *Demo and testing*: a sample client (invented, `companies.demo`, not in
    ClickUp, its contact on a `.invalid` address that is never emailed) whose
    portal opens in a new tab with a one-time link; **Preview as** a lower
    role (a cookie that only ever removes powers; a bar at the top ends it).
  - *System map*: how the apps, database and outside services connect, drawn
    from `api/_system-map.js`; download as HTML or save as PDF, and an AI
    prompt to update it from the code.

## Roles

| Role | Clients | Write & publish | Setup links | Clients, sync, requests, orgs | Team |
| --- | --- | --- | --- | --- | --- |
| Super admin | all | ✓ | ✓ | ✓ | ✓ |
| Manager | all | ✓ | ✓ | ✓ | — |
| Account manager | assigned | ✓ | ✓ (their clients) | — | — |
| Advisor (stored as `supervisor`) | assigned | read-only | — | — | — |

Enforced on the server (`lib/access.js`); the browser only hides buttons.

## Environment variables (Vercel → Settings → Environment Variables)

| Name | Value |
| --- | --- |
| `SUPABASE_URL` | `https://symbmscaajjmgywbifhv.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | service role key (Supabase → Settings → API) |
| `RESEND_API_KEY` | key of the Resend account where `frontrow.mkcworkspace.com` and `frontrow-manager.mkcworkspace.com` are verified; each subdomain is verified in Resend on its own |
| `FROM_EMAIL` | team sign-in links, e.g. `Frontrow Manager <signin@frontrow-manager.mkcworkspace.com>` |
| `CLIENT_FROM_EMAIL` | setup and reset emails to clients, same as Frontrow's `FROM_EMAIL`, e.g. `Frontrow <portal@frontrow.mkcworkspace.com>` |
| `SITE_URL` | this app's URL, e.g. `https://frontrow-manager.mkcworkspace.com` |
| `FRONTROW_URL` | the client app's URL, e.g. `https://frontrow.mkcworkspace.com` |
| `PORTAL_ADMIN_EMAILS` | comma-separated emails that are always super admin |
| `CLICKUP_API_TOKEN` | a **new** ClickUp personal token (see Security) |
| `CRON_SECRET` | a long random string; Vercel sends it to the daily jobs (ClickUp sync, and reminders, weekly summaries and report drafts) |
| `GEMINI_API_KEY` | optional; writing help (titles, summaries, email notes, reply drafts). Pages come from Copy prompt |
| `GEMINI_MODEL_FREE`, `GEMINI_MODEL_STANDARD`, `GEMINI_MODEL_PREMIUM`, `GEMINI_PAUSED` | optional (`GEMINI_PAUSED=1` forces the paused state); the level is chosen in Admin Console → AI drafting |
| `STAFF_FROM_EMAIL`, `MANAGER_URL` | optional; sender for team notices (default `FROM_EMAIL`) and the Manager address in them |
| `OFFICE_CORE_KEY` | a long random string (at least 32 characters) that opens MKC Core's door for the MKC office; the **same value** goes in the office's Vercel project (`mkp-tools-office`). Unset, the door stays shut |
| `CLICKUP_LIST_LEADS`, `CLICKUP_LIST_PIPELINE`, `CLICKUP_FOLDER_DIGITAL_TEAM`, `CLICKUP_WORKSPACE_ID`, `CLICKUP_OWNER_USER_ID`, `CORE_COMMENT_BUDGET`, `CORE_CLICKUP_PACE_MS` | optional; only if MKC Core's lists change (`lib/mirror.js` has the defaults) |

Daily jobs (`vercel.json` crons): `/api/sync` at 07:17 UTC (the Frontrow
sync, then MKC Core's nightly copy and a check of its ClickUp webhooks), and `/api/daily`
at 12:41 UTC (due-update reminders, weekly summaries on the chosen weekday,
monthly report drafts on the chosen day; switched in Admin Console →
Notifications).

ClickUp list and field ids default to the MKC workspace's
(`lib/clickup.js`); override with `CLICKUP_LIST_ACCOUNTS`,
`CLICKUP_LIST_CONTACTS`, `CLICKUP_FIELD_*` or `CLICKUP_ACTIVE_STATUSES` only
if those change.

## One-time setup

1. Supabase → Project Settings → **Data API → Exposed schemas**: add `frontrow`.
2. Vercel project `mkc-core` → Settings → General →
   **Root Directory** `frontrow-manager`; add the variables above; redeploy.
3. Add the domain (Settings → Domains). Until then the `*.vercel.app` URL is
   behind Vercel's login, which is fine for staff.
4. Sign in with a `PORTAL_ADMIN_EMAILS` address, open **Clients → Sync from
   ClickUp**, then Team → give everyone else their role.
5. Organizations → upload/point MCO and UNY logos when you have them
   (`/assets/orgs/<slug>/…` in the `frontrow` app, or an https link).

## MKC Core (phase 1)

MKC Core is MKC's own database: the MKC-Admin project, schema `core`. In
phase 1 it keeps a read-only copy of ClickUp work (`sql/007_core_work_mirror.sql`,
`lib/mirror.js`):

- **What:** the CRM lists (Leads, Pipeline, Contacts, Accounts, Master CRM
  Tasks) and every list in Super Admin › SA - Digital Team (Daily Sync,
  Requests, Run Log, Reports, Clean-up Projects, each assistant's
  "Staff · Name (CODE)" home list). Tasks with status, due date, priority,
  assignees, description, tags, custom fields and links; every comment, with
  CRM activity lines (`[LOG] what — who | when`) split into their parts.
- **How it stays current:** ClickUp webhooks (one per CRM list and one for the
  office folder, so no other space's events reach us) post to
  `/api/core-hook`, which checks the signature and copies the task again from
  ClickUp. The nightly job runs a full pass and re-checks the webhooks.
  Tasks that leave ClickUp are marked `gone`, never deleted.
- **Admin Console → MKC Core** (super admins): what is copied, the last pass,
  **Copy now** and **Connect webhooks**.
- **The office door** (`/api/core-office`, server to server with
  `OFFICE_CORE_KEY`): the MKC office reads the copy and makes the changes MK
  approves (status, due date, priority, comment, activity line, new request,
  new account). Writes still go to ClickUp in phase 1 and are read back from
  the copy.

First run after deploying: Admin Console → MKC Core → **Copy now** (repeat until
no comments are waiting; ClickUp allows about 100 calls a minute), then
**Connect webhooks**.

## Security

- The `frontrow` schema grants nothing to `anon`/`authenticated`; RLS is on
  with no policies. Only these two servers (service role) read or write it.
- Update pages are sanitised when saved and only ever served from `/api/view`
  under a `sandbox` CSP: no scripts, forms or same-origin access.
- Setup/reset links are stored as SHA-256 hashes, sit in the URL fragment
  (never sent to servers or logs), work once and expire. A new link retires
  the previous unused one. They always point at `FRONTROW_URL`, never a
  custom domain.
- Session cookies use the `__Host-` prefix, so other `*.mkcworkspace.com`
  sites can't set or overwrite them.
- Everything is written to `core.audit_log` (tool `frontrow`), which is
  append-only.
- The ClickUp token that was in this repo's history must be revoked in
  ClickUp; give Frontrow its own token in `CLICKUP_API_TOKEN` only.

## Tests

`npm test` (Node 20+, no dependencies) — unit tests plus end-to-end route
tests against a fake PostgREST and a fake ClickUp built from the migrations.
The system-map test fails when a route or outside service in the code is
missing from the map. Tour pictures, the tour check and the change-log check
live in `tools/` (see `tools/README.md`).
