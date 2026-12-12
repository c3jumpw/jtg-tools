-- 010: MKC Core — Sales changes are saved in MKC Core first.
--
-- Applied to MKC-Admin on 2026-12-12 on MK's go-ahead (migration
-- core_sales_first_010). Additive only:
-- one new table in `core`; nothing existing changes. (008 is kept for
-- another piece of work.)
--
-- Until now a change made on MKC Core's Sales screens went to ClickUp first
-- and was copied back, so nothing could be saved while ClickUp was slow or
-- down. From here, the change is made to MKC Core's own record straight away
-- (core.tasks, and core.task_comments for a note or an activity line) and
-- queued here, and MKC Core sends it on to ClickUp so the old CRM app keeps
-- showing the same thing.
--
-- How the queue works (lib/outbox.js)
--   * One row per change, sent in the order it was made, per record.
--   * Sent at once when ClickUp answers; otherwise tried again with a
--     growing wait (on the next Sales change, and in the nightly pass).
--   * While a change waits, the copy from ClickUp (lib/mirror.js) puts it
--     back on top of what ClickUp says, so a ClickUp event arriving in the
--     meantime can't undo it.
--   * A change ClickUp refuses for good (a status it no longer has, a
--     deleted record) is marked failed and shown on the record; the copy
--     then shows what ClickUp holds.
--   * A note saved in Core first has a placeholder comment id, "core:" and a
--     uuid, until ClickUp gives it its real id.
--
-- The code checks this table exists before using it, so the app works the
-- old way (ClickUp first) until this file is applied.
--
-- Same security model as the rest of `core`: only the server, with the
-- service-role key, reaches it. RLS on, no policies.

create table if not exists core.outbox (
  id               uuid primary key default gen_random_uuid(),
  task_id          uuid not null references core.tasks (id) on delete cascade,
  -- What changed: status | priority | due | next_action | note.
  change           text not null check (change in ('status', 'priority', 'due', 'next_action', 'note')),
  -- { value } for a field; { text, comment_id } for a note (comment_id is
  -- the "core:…" placeholder in core.task_comments).
  payload          jsonb not null default '{}'::jsonb,
  -- pending: still to reach ClickUp. sent: ClickUp has it. failed: ClickUp
  -- refused it for good, or it kept failing.
  state            text not null default 'pending' check (state in ('pending', 'sent', 'failed')),
  tries            integer not null default 0,
  last_error       text,
  next_try_at      timestamptz not null default now(),
  actor_person_id  uuid references core.people (id) on delete set null,
  created_at       timestamptz not null default now(),
  sent_at          timestamptz
);
create index if not exists outbox_pending_idx on core.outbox (next_try_at, created_at) where state = 'pending';
create index if not exists outbox_task_idx on core.outbox (task_id, created_at) where state <> 'sent';
comment on table core.outbox is
  'Changes made in MKC Core (Sales) waiting to be sent on to ClickUp, in order, so the old CRM stays in step.';

alter table core.outbox enable row level security;
revoke all on core.outbox from public, anon, authenticated;
grant select, insert, update, delete on core.outbox to service_role;
