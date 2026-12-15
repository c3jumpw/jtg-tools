-- 015: MKC Core — where each copied list lives: ClickUp or MKC Core.
--
-- NOT YET APPLIED. Apply only on MK's yes. Additive only: three nullable or
-- defaulted columns on core.lists, one more allowed state on core.outbox and
-- one new table. Nothing existing is deleted or rewritten, and every list
-- keeps living in ClickUp until a super admin moves it (Settings → MKC Core).
--
-- Why: ClickUp drops to its Free plan as an archive once the CRM and the
-- Digital Team lists leave it (the build plan, Dec 14). Lists leave one at a
-- time, and each move can be undone:
--
--   lists.home             'clickup' (copied from ClickUp, changes sent back)
--                          or 'core' (lives in MKC Core: the nightly pass and
--                          webhooks leave it alone; changes stay here)
--   lists.left_clickup_*   when, and by whom, the list left ClickUp
--   outbox.state 'kept'    a change to a list that lives in MKC Core: saved
--                          here and not sent. Moving the list back turns its
--                          kept changes into pending ones, so ClickUp catches up.
--   clickup_strays         ClickUp edits to a list after it left (from the old
--                          MKC CRM, a ClickUp form, or ClickUp itself). They are
--                          logged instead of copied, for a super admin to bring
--                          in or dismiss, so nothing is lost and nothing is
--                          overwritten without a person deciding.

alter table core.lists add column if not exists home text not null default 'clickup' check (home in ('clickup', 'core'));
alter table core.lists add column if not exists left_clickup_at timestamptz;
alter table core.lists add column if not exists left_clickup_by uuid references core.people (id) on delete set null;

alter table core.outbox drop constraint if exists outbox_state_check;
alter table core.outbox add constraint outbox_state_check check (state in ('pending', 'sent', 'failed', 'kept'));

create table if not exists core.clickup_strays (
  id               uuid primary key default gen_random_uuid(),
  list_id          uuid not null references core.lists (id) on delete cascade,
  clickup_task_id  text not null,
  -- The record in MKC Core, when there is one (a task made in ClickUp after
  -- the list left has none until it is brought in).
  task_id          uuid references core.tasks (id) on delete set null,
  event            text not null default '',
  times            integer not null default 1,
  first_seen_at    timestamptz not null default now(),
  last_seen_at     timestamptz not null default now(),
  resolved_at      timestamptz,
  resolved_by      uuid references core.people (id) on delete set null,
  resolution       text check (resolution in ('brought', 'dismissed', 'rejoined'))
);
create unique index if not exists clickup_strays_open_idx on core.clickup_strays (clickup_task_id) where resolved_at is null;
create index if not exists clickup_strays_list_idx on core.clickup_strays (list_id, last_seen_at desc);
comment on table core.clickup_strays is
  'Edits made in ClickUp to a list after it moved to MKC Core: logged, not copied, until a super admin brings them in or dismisses them.';

alter table core.clickup_strays enable row level security;
revoke all on core.clickup_strays from public, anon, authenticated;
grant select, insert, update, delete on core.clickup_strays to service_role;
