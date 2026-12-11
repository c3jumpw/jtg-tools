-- 007: MKC Core, phase 1 — the copy of ClickUp work.
--
-- MKC Core is the company's own database: the MKC-Admin project, schema
-- `core` (beside people, teams, tool access and the audit log). Phase 1
-- copies ClickUp in, read-only:
--
--   CRM lists      Leads, Pipeline, Contacts, Accounts, Master CRM Tasks,
--                  with every comment (the CRM's "[LOG] …" activity lines
--                  included, also split into what / who / when).
--   MKC office     every list in Super Admin › SA - Digital Team: Daily
--                  Sync, Requests, Run Log, Reports, Clean-up Projects and
--                  each assistant's "Staff · Name (CODE)" home list.
--
-- ClickUp stays the source of truth in this phase: nothing here is edited
-- except by the copy. Frontrow Manager's server functions keep it fresh
-- (ClickUp webhooks as things change, plus a full pass every night) and are
-- the MKC office's one door in (api/core-office.js). This file sits in
-- frontrow-manager/sql because that Vercel project hosts Core's server
-- functions until the hub has its own.
--
-- Same security model as the rest of `core`: only the server, with the
-- service-role key, can reach these tables. RLS is on with no policies as a
-- second wall. Webhook secrets are kept in core.mirror_state for the same
-- reason the rest of the data is safe there: nothing but the service role
-- can read it.

-- ── Lists ───────────────────────────────────────────────────────────────

create table if not exists core.lists (
  id               uuid primary key default gen_random_uuid(),
  clickup_list_id  text not null unique,
  name             text not null default '',
  kind             text not null default 'other'
                   check (kind in ('crm_leads', 'crm_pipeline', 'crm_contacts', 'crm_accounts', 'crm_tasks',
                                   'office_daily_sync', 'office_requests', 'office_run_log', 'office_reports',
                                   'office_cleanup', 'office_other', 'staff_home', 'other')),
  -- For a "Staff · Name (CODE)" home list: the assistant's code, lower case.
  staff_code       text,
  folder_id        text,
  folder_name      text not null default '',
  space_id         text,
  space_name       text not null default '',
  -- The list's statuses in order: [{ name, type, color }].
  statuses         jsonb not null default '[]'::jsonb,
  -- false once the list is no longer in ClickUp or no longer copied.
  active           boolean not null default true,
  synced_at        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
comment on table core.lists is
  'ClickUp lists copied into MKC Core (phase 1, read-only): the CRM lists and the MKC office''s SA - Digital Team lists.';

-- ── Tasks ───────────────────────────────────────────────────────────────

create table if not exists core.tasks (
  id                   uuid primary key default gen_random_uuid(),
  clickup_id           text not null unique,
  list_id              uuid not null references core.lists (id) on delete cascade,
  parent_clickup_id    text,
  name                 text not null default '',
  description          text not null default '',
  status               text not null default '',
  -- ClickUp's status type: open | custom | done | closed.
  status_type          text not null default '',
  closed               boolean not null default false,
  priority             text check (priority in ('urgent', 'high', 'normal', 'low')),
  due_at               timestamptz,
  due_has_time         boolean not null default false,
  start_at             timestamptz,
  -- [{ clickup_id, name, email }] as ClickUp has them, and the matching
  -- core.people ids (matched by email).
  assignees            jsonb not null default '[]'::jsonb,
  assignee_ids         uuid[] not null default '{}',
  tags                 text[] not null default '{}',
  -- [{ id, name, type, value }], values made readable: a dropdown's option
  -- name, label names, related task ids.
  custom_fields        jsonb not null default '[]'::jsonb,
  url                  text not null default '',
  creator              jsonb,
  clickup_created_at   timestamptz,
  clickup_updated_at   timestamptz,
  clickup_closed_at    timestamptz,
  archived             boolean not null default false,
  -- true once the task is deleted in ClickUp or moved out of the copied lists.
  gone                 boolean not null default false,
  -- true when the comments need fetching again.
  comments_stale       boolean not null default true,
  comments_synced_at   timestamptz,
  synced_at            timestamptz not null default now(),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists tasks_list_idx on core.tasks (list_id, closed);
create index if not exists tasks_due_idx on core.tasks (due_at) where not closed and not gone;
create index if not exists tasks_stale_idx on core.tasks (comments_stale) where comments_stale;
comment on table core.tasks is
  'ClickUp tasks copied into MKC Core (phase 1, read-only), with status, due date, priority, assignees, description and custom fields.';

-- ── Comments ────────────────────────────────────────────────────────────

create table if not exists core.task_comments (
  id                  uuid primary key default gen_random_uuid(),
  clickup_comment_id  text not null unique,
  task_id             uuid not null references core.tasks (id) on delete cascade,
  author_clickup_id   text,
  author_name         text not null default '',
  author_email        text,
  body                text not null default '',
  posted_at           timestamptz not null,
  -- An activity line: "[LOG] what — who | when". who ends in "(AI
  -- assistant)" when an assistant wrote it (log_ai).
  is_log              boolean not null default false,
  log_what            text,
  log_who             text,
  log_ai              boolean not null default false,
  log_when            text,
  synced_at           timestamptz not null default now()
);
create index if not exists task_comments_task_idx on core.task_comments (task_id, posted_at desc);
create index if not exists task_comments_log_idx on core.task_comments (task_id, posted_at desc) where is_log;
comment on table core.task_comments is
  'Every comment on a copied task, oldest to newest. CRM activity lines ([LOG] …) are also split into what, who and when.';

-- ── Links between tasks ─────────────────────────────────────────────────

create table if not exists core.task_links (
  from_task_id   uuid not null references core.tasks (id) on delete cascade,
  to_clickup_id  text not null,
  -- The relationship field's name ("Main Contact", "Deals"); '' for a plain
  -- ClickUp task link.
  field_name     text not null default '',
  primary key (from_task_id, to_clickup_id, field_name)
);
create index if not exists task_links_to_idx on core.task_links (to_clickup_id);
comment on table core.task_links is
  'Relationships between copied tasks: relationship fields and plain task links, as ClickUp has them.';

-- ── Runs and state ──────────────────────────────────────────────────────

create table if not exists core.mirror_runs (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null default 'full' check (kind in ('full', 'manual')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  status       text not null default 'running' check (status in ('running', 'ok', 'partial', 'failed')),
  counts       jsonb not null default '{}'::jsonb,
  error        text
);
create index if not exists mirror_runs_started_idx on core.mirror_runs (started_at desc);
comment on table core.mirror_runs is 'Each full pass of the ClickUp copy: when, how it went, what it counted.';

create table if not exists core.mirror_state (
  key         text primary key,
  value       jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now()
);
comment on table core.mirror_state is
  'Small state for the ClickUp copy: the webhooks MKC Core registered (with their signing secrets) and when one last arrived. Service role only.';

-- ── Housekeeping ────────────────────────────────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['lists', 'tasks', 'task_comments', 'task_links', 'mirror_runs', 'mirror_state'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('revoke all on core.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on core.%I to service_role', t);
  end loop;
end $$;

drop trigger if exists lists_updated_at on core.lists;
create trigger lists_updated_at before update on core.lists for each row execute function core.set_updated_at();
drop trigger if exists tasks_updated_at on core.tasks;
create trigger tasks_updated_at before update on core.tasks for each row execute function core.set_updated_at();
drop trigger if exists mirror_state_updated_at on core.mirror_state;
create trigger mirror_state_updated_at before update on core.mirror_state for each row execute function core.set_updated_at();
