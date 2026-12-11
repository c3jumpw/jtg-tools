-- 009: MKC Core — the Work space (task management), first slice.
--
-- Applied to MKC-Admin on 2026-12-11 with MK's go-ahead. Additive only: new tables in `core`, nothing
-- existing changes, and nothing here touches the ClickUp copy from 007.
--
-- What it is: MKC's own home for admin work that lives in ClickUp today
-- outside the CRM (SA - Projects & Tasks, the Lightbulb lists, the Content
-- Strategy workflows, Process/System Creation and each brand's admin list).
-- Super Admin moves first; the other brands follow.
--
-- How it meets the CRM: the data is merged, the screens are linked.
--   * A work item can point at a CRM record (lead, deal, contact, account or
--     CRM task) through core.work_links. It points at the record's row in
--     core.tasks, the copy MKC Core already keeps, so the link survives the
--     CRM moving off ClickUp (phase 2 makes those rows the originals).
--   * core.work_feed puts native work items and the copied CRM and office
--     tasks into one list, so "My work" shows everything a person owes,
--     wherever it was made.
--
-- People and assistants: assignees are core.people rows. The AI assistants'
-- accounts are being added to Core separately; once they exist they are
-- assignable here with no change to this file.
--
-- Same security model as the rest of `core`: only the server, with the
-- service-role key, reaches these tables. RLS on, no policies.

-- ── Spaces: one per brand (Super Admin, Mambay Co, JTG, Unywebs) ─────────

create table if not exists core.work_spaces (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name        text not null,
  -- The brand's team in core.teams, when there is one.
  team_id     uuid references core.teams (id) on delete set null,
  -- A private space is seen by super admins only.
  private     boolean not null default false,
  sort        integer not null default 0,
  archived    boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
comment on table core.work_spaces is
  'Work space: one per brand. Holds projects. private = super admins only.';

-- ── Projects: a list of work with its own workflow ──────────────────────

create table if not exists core.work_projects (
  id               uuid primary key default gen_random_uuid(),
  space_id         uuid not null references core.work_spaces (id) on delete cascade,
  name             text not null,
  -- Which workflow template the project uses (lib/work.js WORKFLOWS).
  kind             text not null default 'tasks'
                   check (kind in ('tasks', 'ideas', 'content', 'process', 'requests')),
  -- The project's statuses in order: [{ name, type, color }], type one of
  -- open | active | done | closed. Copied from the template, editable.
  statuses         jsonb not null default '[]'::jsonb,
  description      text not null default '',
  -- Custom fields, as in ClickUp: [{ key, name, type, options }], type one of
  -- text | number | date | select | checkbox | url | money.
  fields           jsonb not null default '[]'::jsonb,
  -- Where it came from, when it was imported from ClickUp.
  clickup_list_id  text unique,
  sort             integer not null default 0,
  archived         boolean not null default false,
  created_by       uuid references core.people (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
comment on table core.work_projects is
  'Work space: a project (list) in a space, with its workflow statuses.';
create index if not exists work_projects_space_idx on core.work_projects (space_id, sort);

-- ── Items: tasks, ideas, content pieces, processes ──────────────────────

create table if not exists core.work_items (
  id                  uuid primary key default gen_random_uuid(),
  project_id          uuid not null references core.work_projects (id) on delete cascade,
  parent_id           uuid references core.work_items (id) on delete cascade,
  title               text not null check (length(title) between 1 and 300),
  body                text not null default '',
  status              text not null,
  -- open | active | done | closed, from the project's statuses.
  status_type         text not null default 'open' check (status_type in ('open', 'active', 'done', 'closed')),
  closed              boolean not null default false,
  priority            text check (priority in ('urgent', 'high', 'normal', 'low')),
  due_at              timestamptz,
  due_has_time        boolean not null default false,
  start_at            timestamptz,
  tags                text[] not null default '{}',
  -- Values for the project's custom fields: { key: value }.
  fields              jsonb not null default '{}'::jsonb,
  -- Time estimate in minutes, as in ClickUp.
  time_estimate_min   integer check (time_estimate_min is null or time_estimate_min >= 0),
  -- Repeats when done: the next one is made with the dates moved on.
  recurrence          text check (recurrence in ('daily', 'weekly', 'monthly', 'yearly')),
  sort                double precision not null default 0,
  created_by          uuid references core.people (id) on delete set null,
  completed_at        timestamptz,
  -- 'native' when made here; 'clickup' when imported (clickup_id kept so an
  -- import can run again without making duplicates).
  source              text not null default 'native' check (source in ('native', 'clickup')),
  clickup_id          text unique,
  archived            boolean not null default false,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
comment on table core.work_items is
  'Work space: one piece of work (task, idea, content piece or process) in a project.';
create index if not exists work_items_project_idx on core.work_items (project_id, closed, sort);
create index if not exists work_items_due_idx on core.work_items (due_at) where not closed and not archived;
create index if not exists work_items_parent_idx on core.work_items (parent_id) where parent_id is not null;

create table if not exists core.work_assignees (
  item_id     uuid not null references core.work_items (id) on delete cascade,
  person_id   uuid not null references core.people (id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (item_id, person_id)
);
create index if not exists work_assignees_person_idx on core.work_assignees (person_id);

-- Watchers: people who follow an item without being on it.
create table if not exists core.work_watchers (
  item_id     uuid not null references core.work_items (id) on delete cascade,
  person_id   uuid not null references core.people (id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (item_id, person_id)
);
create index if not exists work_watchers_person_idx on core.work_watchers (person_id);

-- ── Checklists inside an item ───────────────────────────────────────────

create table if not exists core.work_checklist (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references core.work_items (id) on delete cascade,
  body        text not null check (length(body) between 1 and 500),
  done        boolean not null default false,
  done_by     uuid references core.people (id) on delete set null,
  done_at     timestamptz,
  sort        double precision not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists work_checklist_item_idx on core.work_checklist (item_id, sort);

-- ── Time tracked ────────────────────────────────────────────────────────

create table if not exists core.work_time_entries (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references core.work_items (id) on delete cascade,
  person_id   uuid references core.people (id) on delete set null,
  minutes     integer not null check (minutes between 1 and 1440),
  note        text not null default '',
  worked_on   date not null default current_date,
  created_at  timestamptz not null default now()
);
create index if not exists work_time_item_idx on core.work_time_entries (item_id);
create index if not exists work_time_person_idx on core.work_time_entries (person_id, worked_on);

-- ── Comments and activity lines ─────────────────────────────────────────

create table if not exists core.work_comments (
  id                uuid primary key default gen_random_uuid(),
  item_id           uuid not null references core.work_items (id) on delete cascade,
  author_person_id  uuid references core.people (id) on delete set null,
  author_name       text not null default '',
  body              text not null check (length(body) between 1 and 10000),
  -- true for an activity line ("[LOG] what — who | when") rather than a note.
  is_log            boolean not null default false,
  created_at        timestamptz not null default now()
);
create index if not exists work_comments_item_idx on core.work_comments (item_id, created_at);

-- ── Links: to CRM records, Frontrow clients and other work items ────────

create table if not exists core.work_links (
  id                uuid primary key default gen_random_uuid(),
  item_id           uuid not null references core.work_items (id) on delete cascade,
  -- Exactly one target: a copied CRM record (core.tasks), a Frontrow client,
  -- or another work item.
  core_task_id      uuid references core.tasks (id) on delete cascade,
  company_id        uuid references frontrow.companies (id) on delete cascade,
  other_item_id     uuid references core.work_items (id) on delete cascade,
  relation          text not null default 'about' check (relation in ('about', 'blocks', 'blocked_by', 'related')),
  created_by        uuid references core.people (id) on delete set null,
  created_at        timestamptz not null default now(),
  check (num_nonnulls(core_task_id, company_id, other_item_id) = 1)
);
create index if not exists work_links_item_idx on core.work_links (item_id);
create index if not exists work_links_core_task_idx on core.work_links (core_task_id) where core_task_id is not null;
create index if not exists work_links_company_idx on core.work_links (company_id) where company_id is not null;

-- ── One feed: native work + the copied CRM and office tasks ─────────────

create or replace view core.work_feed with (security_invoker = true) as
  select
    'work'::text            as source,
    i.id                    as id,
    i.title                 as title,
    i.status                as status,
    i.status_type           as status_type,
    i.closed                as closed,
    i.priority              as priority,
    i.due_at                as due_at,
    p.name                  as project_name,
    s.slug                  as space_slug,
    s.private               as private,
    coalesce((select array_agg(a.person_id) from core.work_assignees a where a.item_id = i.id), '{}') as assignee_ids,
    null::text              as url,
    i.updated_at            as updated_at
  from core.work_items i
  join core.work_projects p on p.id = i.project_id
  join core.work_spaces s on s.id = p.space_id
  where not i.archived
  union all
  select
    case when l.kind like 'crm_%' then 'crm' else 'office' end,
    t.id, t.name, t.status,
    case t.status_type when 'custom' then 'active' else t.status_type end,
    t.closed, t.priority, t.due_at, l.name,
    case when l.kind like 'crm_%' then 'crm' else 'office' end,
    false, t.assignee_ids, t.url, t.clickup_updated_at
  from core.tasks t
  join core.lists l on l.id = t.list_id
  where not t.gone and not t.archived and l.active and l.kind in ('crm_tasks', 'office_requests', 'office_cleanup', 'office_daily_sync', 'staff_home');
comment on view core.work_feed is
  'Work space: native work items and the copied CRM and office tasks in one list, for "My work".';

-- ── Housekeeping ────────────────────────────────────────────────────────

do $$
declare t text;
begin
  foreach t in array array['work_spaces', 'work_projects', 'work_items', 'work_assignees', 'work_watchers', 'work_checklist', 'work_time_entries', 'work_comments', 'work_links'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('revoke all on core.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on core.%I to service_role', t);
  end loop;
end $$;
revoke all on core.work_feed from public, anon, authenticated;
grant select on core.work_feed to service_role;

drop trigger if exists work_spaces_updated_at on core.work_spaces;
create trigger work_spaces_updated_at before update on core.work_spaces for each row execute function core.set_updated_at();
drop trigger if exists work_projects_updated_at on core.work_projects;
create trigger work_projects_updated_at before update on core.work_projects for each row execute function core.set_updated_at();
drop trigger if exists work_items_updated_at on core.work_items;
create trigger work_items_updated_at before update on core.work_items for each row execute function core.set_updated_at();

-- The four brand spaces. Super Admin is private to super admins, as its
-- ClickUp space is today.
insert into core.work_spaces (slug, name, private, sort) values
  ('super-admin', 'Super Admin', true, 0),
  ('mambay-co', 'Mambay Co', false, 1),
  ('jtg', 'JTG', false, 2),
  ('unywebs', 'Unywebs', false, 3)
on conflict (slug) do nothing;
