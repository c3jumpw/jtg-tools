-- 028: MKC Core — bring a whole ClickUp space into Work, and members-only spaces.
--
-- MK, Dec 17, 2026: bring a private ClickUp space in, and "keep private to all
-- team members except" three named people. Two things:
--
-- 1. Members-only spaces. A private space is seen by its members and by every
--    super admin. A members-only space is seen by its members alone: a super
--    admin who isn't one doesn't see it, its lists, its items, or them in My
--    Work, search and the morning email (lib/work.js canSeeSpace).
--
-- 2. The import (lib/space-import.js). One row per ClickUp space in
--    core.space_imports; MKC Core's server reads the space from ClickUp in
--    small passes (folders, lists, tasks with sub-tasks, checklists, custom
--    fields, assignees, then comments) and writes a Work space. It only reads
--    ClickUp. Running it again adds what is new and updates what changed in
--    ClickUp, and leaves alone anything edited in MKC Core since
--    (core.space_import_items remembers each item as it was brought in).
--    The timer below gives it a pass every 5 minutes while one is waiting.
--
-- Additive only. The timer uses the key sql/023 made (vault secret
-- core_tick_key, purpose 'core-tick'); nothing new is typed or shown.
-- Turn it off: select cron.unschedule('core-space-import');

alter table core.work_spaces add column if not exists members_only boolean not null default false;
alter table core.work_spaces add column if not exists clickup_space_id text unique;
alter table core.work_folders add column if not exists clickup_folder_id text unique;
alter table core.work_checklist add column if not exists clickup_id text unique;
alter table core.work_comments add column if not exists clickup_id text unique;
comment on column core.work_spaces.members_only is
  'Only the people in core.work_space_members see this space; super admins who are not members do not.';

-- Each person's assigned Work items in one read (lib/work.js myWork): a space
-- brought in from ClickUp can leave someone with thousands of assigned items,
-- too many to ask for by id.
create or replace view core.work_assigned with (security_invoker = true) as
  select a.person_id, i.id, i.project_id, i.parent_id, i.title, i.status, i.status_type, i.closed, i.archived,
         i.priority, i.due_at, i.due_has_time, i.recurrence, i.completed_at, i.updated_at, i.someday_at
    from core.work_assignees a
    join core.work_items i on i.id = a.item_id;
revoke all on core.work_assigned from public, anon, authenticated;
grant select on core.work_assigned to service_role;
create index if not exists work_items_open_idx on core.work_items (project_id) where not closed and not archived;

create table if not exists core.space_imports (
  id                uuid primary key default gen_random_uuid(),
  clickup_space_id  text not null unique check (clickup_space_id ~ '^[0-9]{4,24}$'),
  name              text not null default '' check (char_length(name) <= 120),
  space_id          uuid references core.work_spaces (id) on delete set null,
  members_only      boolean not null default true,
  member_ids        uuid[] not null default '{}',
  keep_fresh        boolean not null default false,
  status            text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'cancelled')),
  phase             text not null default 'structure' check (phase in ('structure', 'lists', 'comments')),
  cursor            jsonb not null default '{}'::jsonb,
  counts            jsonb not null default '{}'::jsonb,
  error             text,
  runs              integer not null default 0,
  lease_until       timestamptz,
  started_by        uuid references core.people (id) on delete set null,
  started_at        timestamptz,
  finished_at       timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table core.space_imports is
  'A ClickUp space being brought into Work (lib/space-import.js): where it is up to and how much came over. Counts only, no content.';

create table if not exists core.space_import_items (
  item_id             uuid primary key references core.work_items (id) on delete cascade,
  import_id           uuid not null references core.space_imports (id) on delete cascade,
  clickup_updated_at  timestamptz,
  item_stamp          timestamptz,
  comments_done       boolean not null default false,
  imported_at         timestamptz not null default now()
);
create index if not exists space_import_items_todo_idx on core.space_import_items (import_id) where not comments_done;
comment on table core.space_import_items is
  'Each Work item an import made: when ClickUp last changed it, and the item''s own updated_at as brought in, so an edit made in MKC Core since is kept.';

do $$
declare t text;
begin
  foreach t in array array['space_imports', 'space_import_items'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('revoke all on core.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on core.%I to service_role', t);
  end loop;
end $$;

drop trigger if exists space_imports_updated_at on core.space_imports;
create trigger space_imports_updated_at before update on core.space_imports for each row execute function core.set_updated_at();

select cron.schedule(
  'core-space-import',
  '*/5 * * * *',
  $job$
  select net.http_post(
    url := 'https://core.mkcworkspace.com/api/space-import?op=tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'core_tick_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  )
  where exists (select 1 from core.space_imports where status in ('queued', 'running')
     or (status = 'done' and keep_fresh and finished_at < now() - interval '22 hours'));
  $job$
);
