-- 014: MKC Core — My Work: folders, today's lineup and Someday.
--
-- NOT YET APPLIED. Apply only on MK's yes. Additive only: two new tables and
-- two new nullable columns. Nothing existing is deleted or rewritten; the one
-- data change files the office desk's nine Super Admin projects into a new
-- "Digital Team" folder (projects keep their ids, so the office desk and the
-- assistants are unaffected). Until it is applied the app runs as before:
-- folders, the lineup and Someday stay switched off.
--
--   work_folders            a space's folders, holding projects (lists), as in
--                           ClickUp: Space › Folder › List
--   work_projects.folder_id the folder a project sits in (none: loose in the space)
--   work_lineup             the up-to-five items a person picks for a day,
--                           from Work or the CRM (ref_id = work_items.id or
--                           core.tasks.id, source says which)
--   work_items.someday_at   when an item was put away for Someday: kept on
--                           file, out of My Work, the Inbox and the morning email

-- ── Folders ─────────────────────────────────────────────────────────────

create table if not exists core.work_folders (
  id          uuid primary key default gen_random_uuid(),
  space_id    uuid not null references core.work_spaces (id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 120),
  sort        integer not null default 0,
  archived    boolean not null default false,
  created_by  uuid references core.people (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists work_folders_space_idx on core.work_folders (space_id, sort);
comment on table core.work_folders is
  'A folder in a Work space, holding projects (lists): Space › Folder › List, as in ClickUp.';

alter table core.work_projects add column if not exists folder_id uuid references core.work_folders (id) on delete set null;
create index if not exists work_projects_folder_idx on core.work_projects (folder_id);

-- ── Today's lineup ──────────────────────────────────────────────────────

create table if not exists core.work_lineup (
  person_id  uuid not null references core.people (id) on delete cascade,
  day        date not null,
  ref_id     uuid not null,
  source     text not null check (source in ('work', 'crm')),
  sort       integer not null default 0,
  added_at   timestamptz not null default now(),
  primary key (person_id, day, ref_id)
);
comment on table core.work_lineup is
  'The items a person picked for a day in My Work (at most five): a Work item or a CRM task or follow-up.';

-- ── Someday ─────────────────────────────────────────────────────────────

alter table core.work_items add column if not exists someday_at timestamptz;

-- ── Housekeeping ────────────────────────────────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['work_folders', 'work_lineup'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('revoke all on core.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on core.%I to service_role', t);
  end loop;
end $$;

drop trigger if exists work_folders_updated_at on core.work_folders;
create trigger work_folders_updated_at before update on core.work_folders for each row execute function core.set_updated_at();

-- ── The Digital Team folder ─────────────────────────────────────────────
-- The office desk's places (sql/012) go into one folder in the Super Admin
-- space, so they stop taking nine lines of the sidebar.

insert into core.work_folders (space_id, name, sort)
select s.id, 'Digital Team', 0
from core.work_spaces s
where s.slug = 'super-admin'
  and not exists (select 1 from core.work_folders f where f.space_id = s.id and f.name = 'Digital Team');

update core.work_projects p
set folder_id = f.id
from core.work_folders f
join core.work_spaces s on s.id = f.space_id and s.slug = 'super-admin'
where f.name = 'Digital Team'
  and p.space_id = s.id
  and p.folder_id is null
  and p.id in (select project_id from core.office_places);
