-- 044: MKC Core — a Trash, spam kept out, and what the CRM lists need to leave ClickUp.
--
-- MK, Dec 24, 2026: "can entries be removed, marked for delete on system. perhaps
-- a trash can feature would do … there were some spam inquiries that made it to
-- leads list" and "lets also work on unlinking entries in core from clickup …
-- importing some of the notebooks into the entries".
--
-- 1. The Trash. A CRM record (core.tasks) or a Work item (core.work_items) that
--    is deleted gets a row in core.trash and leaves every list, count, search
--    and hub answer: a record through gone, which every reader already leaves
--    out, an item through archived. trashed_at says it was a person's choice, so
--    the copy from ClickUp can't bring it back (the trigger below). Nothing is
--    erased by itself. Deleting forever removes the row and what hangs on it; its
--    line in core.trash stays, without its name, so the copy doesn't make it again.
--
-- 2. Spam. core.blocked_senders holds addresses and numbers a person marked as
--    spam; the site forms' intake and the copy put anything new from them
--    straight in the Trash (lib/spam.js).
--
-- 3. core.lists.fields: each list's own fields with their choices, saved from
--    ClickUp every night and as a list leaves. Without it a list that lives in
--    MKC Core would only know the fields and choices its records use today.
--
-- 4. core.notebook_imports: old ClickUp notebooks (Docs) to bring into the
--    Notebook of the record that links to them (lib/notebook-import.js), worked
--    through by a timer, a few at a time. Only reads ClickUp.
--
-- Additive only. The timer uses the key sql/023 made (vault secret
-- core_tick_key); nothing new is typed or shown.
-- Turn it off: select cron.unschedule('core-notebook-import');

alter table core.tasks      add column if not exists trashed_at timestamptz;
alter table core.work_items add column if not exists trashed_at timestamptz;
alter table core.lists      add column if not exists fields jsonb not null default '[]'::jsonb;
comment on column core.tasks.trashed_at is 'When a person (or the spam check) put it in the Trash (core.trash). While set, gone stays true.';
comment on column core.lists.fields is 'The list''s own fields: [{ id, name, type, options: [{ id, name }], links_to }], saved from ClickUp.';

create or replace function core.keep_trashed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.trashed_at is not null then new.gone := true; end if;
  return new;
end $$;
revoke all on function core.keep_trashed() from public, anon, authenticated;
drop trigger if exists tasks_keep_trashed on core.tasks;
create trigger tasks_keep_trashed before update on core.tasks for each row execute function core.keep_trashed();

create table if not exists core.trash (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('record', 'item')),
  entry_id     uuid not null,
  ref          text not null check (char_length(ref) <= 80),
  type         text not null check (type in ('leads', 'pipeline', 'contacts', 'companies', 'crm-tasks', 'item')),
  name         text not null default '' check (char_length(name) <= 500),
  place        text not null default '' check (char_length(place) <= 300),
  space_id     uuid references core.work_spaces (id) on delete cascade,
  reason       text not null default 'deleted' check (reason in ('deleted', 'spam')),
  caught       boolean not null default false,
  why          text not null default '' check (char_length(why) <= 300),
  with_id      uuid,
  deleted_by   uuid references core.people (id) on delete set null,
  deleted_at   timestamptz not null default now(),
  restored_by  uuid references core.people (id) on delete set null,
  restored_at  timestamptz,
  erased_by    uuid references core.people (id) on delete set null,
  erased_at    timestamptz
);
create unique index if not exists trash_open_idx on core.trash (kind, entry_id) where restored_at is null and erased_at is null;
create index if not exists trash_recent_idx on core.trash (deleted_at desc) where restored_at is null and erased_at is null;
create index if not exists trash_erased_idx on core.trash (ref) where erased_at is not null;
comment on table core.trash is
  'What was deleted in MKC Core, by whom and why; caught: the spam check did it. with_id: the item it went with (a sub-item). Erased rows keep only the id, so a copy can''t bring them back.';

create table if not exists core.blocked_senders (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('email', 'phone')),
  value       text not null check (char_length(value) between 3 and 200),
  shown       text not null default '' check (char_length(shown) <= 200),
  blocked_by  uuid references core.people (id) on delete set null,
  blocked_at  timestamptz not null default now(),
  hits        integer not null default 0,
  last_hit_at timestamptz,
  unique (kind, value)
);
comment on table core.blocked_senders is
  'Addresses and numbers marked as spam. value is how they are compared: a Gmail address without its dots or +tag, a number''s last ten digits.';

create table if not exists core.notebook_imports (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references core.tasks (id) on delete cascade,
  doc_id       text not null check (doc_id ~ '^[a-z0-9]{2,16}-[0-9]{1,12}$'),
  status       text not null default 'queued' check (status in ('queued', 'running', 'done', 'empty', 'failed')),
  notebook_id  uuid references core.notebooks (id) on delete set null,
  pages        integer not null default 0,
  files        integer not null default 0,
  files_left   integer not null default 0,
  tries        integer not null default 0,
  error        text check (char_length(error) <= 300),
  lease_until  timestamptz,
  asked_by     uuid references core.people (id) on delete set null,
  created_at   timestamptz not null default now(),
  finished_at  timestamptz,
  unique (task_id, doc_id)
);
create index if not exists notebook_imports_waiting_idx on core.notebook_imports (created_at) where status in ('queued', 'running');
comment on table core.notebook_imports is
  'An old ClickUp Doc being brought into a record''s Notebook: counts only, never what the pages say.';

do $$
declare t text;
begin
  foreach t in array array['trash', 'blocked_senders', 'notebook_imports'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('revoke all on core.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on core.%I to service_role', t);
  end loop;
end $$;

select cron.schedule(
  'core-notebook-import',
  '1-59/5 * * * *',
  $job$
  select net.http_post(
    url := 'https://core.mkcworkspace.com/api/notebooks?op=tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'core_tick_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  )
  where exists (select 1 from core.notebook_imports where status = 'queued'
     or (status = 'running' and lease_until < now()));
  $job$
);
