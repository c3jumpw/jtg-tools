-- 043 · Notebooks (MK, Dec 23, 2026).
--
-- MK's CRM and project notebooks were ClickUp Docs: updates tell the story, the notebook keeps the stuff.
-- Here a notebook is attached to an entry: a CRM record (lead, contact, deal, account, CRM task) or a
-- Work item. It opens with that kind of entry's starting pages, takes files, and is kept apart from
-- activity: nothing in it notifies anyone or adds a line to a log.
--
--   core.notebooks           one shared notebook an entry (main), and any others people add beside it
--   core.notebook_pages      pages and the pages under them; a page keeps its text as Markdown
--   core.notebook_versions   what a page said before, to look back at or put back
--   core.notebook_files      files in pages: private bucket notebook-files, opened with an hour-long link
--   core.notebook_shown      a meeting kept on one record and shown on another, never copied
--   core.notebook_templates  a kind of entry's own starting pages, when MK changes the built-in ones
--
-- Who sees one (lib/notebooks.js): whoever can open the entry. A private one is its owner's alone;
-- once that person's account is switched off, super admins can open it, so nothing is lost.
-- Nothing is deleted from here by the app: pages and notebooks are put away and can be brought back.
-- entry_id is core.tasks.id or core.work_items.id. A lead that becomes a contact keeps its row, so its
-- notebook goes with it.

create table if not exists core.notebooks (
  id               uuid primary key default gen_random_uuid(),
  entry_kind       text not null check (entry_kind in ('record', 'item')),
  entry_id         uuid not null,
  -- Empty: named for what it's on ("Lead Notebook"), so it follows a lead that becomes a contact.
  title            text not null default '' check (char_length(title) <= 120),
  main             boolean not null default false,
  private          boolean not null default false,
  owner_person_id  uuid references core.people (id) on delete set null,
  template         text not null default '',
  recorded_by      text,
  archived_at      timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (not (main and private))
);
create unique index if not exists notebooks_main on core.notebooks (entry_kind, entry_id) where main and archived_at is null;
create index if not exists notebooks_entry on core.notebooks (entry_kind, entry_id);
create index if not exists notebooks_owner on core.notebooks (owner_person_id) where private;
comment on table core.notebooks is 'Notebooks on CRM records and Work items. private: its owner''s alone.';

create table if not exists core.notebook_pages (
  id           uuid primary key default gen_random_uuid(),
  notebook_id  uuid not null references core.notebooks (id) on delete cascade,
  parent_id    uuid references core.notebook_pages (id) on delete cascade,
  title        text not null default '' check (char_length(title) <= 200),
  body         text not null default '' check (char_length(body) <= 200000),
  kind         text not null default 'page' check (kind in ('page', 'meeting', 'plan', 'process', 'prompt', 'media')),
  state        text check (state in ('idea', 'doing', 'done')),
  pinned       boolean not null default false,
  sort         double precision not null default 0,
  -- A section: the kind of page that + adds under it (Meetings adds meetings).
  adds         text check (adds in ('page', 'meeting', 'plan', 'process', 'prompt', 'media')),
  -- Nobody has written on it yet (js/notebook-kinds.js isBlank): kept out of search and exports.
  blank        boolean not null default true,
  -- A starting page's line on what goes there, shown until something is written.
  hint         text not null default '' check (char_length(hint) <= 300),
  met_on       date,
  transcript   text not null default '' check (char_length(transcript) <= 600000),
  version      int not null default 1,
  created_by   uuid references core.people (id) on delete set null,
  updated_by   uuid references core.people (id) on delete set null,
  recorded_by  text,
  archived_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists notebook_pages_book on core.notebook_pages (notebook_id);
create index if not exists notebook_pages_parent on core.notebook_pages (parent_id);
create index if not exists notebook_pages_recent on core.notebook_pages (updated_at desc) where archived_at is null;
comment on column core.notebook_pages.version is 'Goes up with each save, so two people on one page never write over each other unseen.';

create table if not exists core.notebook_versions (
  id         uuid primary key default gen_random_uuid(),
  page_id    uuid not null references core.notebook_pages (id) on delete cascade,
  title      text not null default '',
  body       text not null default '',
  saved_by   uuid references core.people (id) on delete set null,
  by_name    text not null default '',
  saved_at   timestamptz not null default now()
);
create index if not exists notebook_versions_page on core.notebook_versions (page_id, saved_at desc);
comment on table core.notebook_versions is 'What a notebook page said before a save, one about every ten minutes of work and whenever someone else takes over.';

create table if not exists core.notebook_files (
  id           uuid primary key default gen_random_uuid(),
  notebook_id  uuid not null references core.notebooks (id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 200),
  type         text not null default 'application/octet-stream',
  size_bytes   bigint,
  path         text not null unique,
  created_by   uuid references core.people (id) on delete set null,
  uploaded_at  timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists notebook_files_book on core.notebook_files (notebook_id);

create table if not exists core.notebook_shown (
  page_id     uuid not null references core.notebook_pages (id) on delete cascade,
  entry_kind  text not null check (entry_kind in ('record', 'item')),
  entry_id    uuid not null,
  primary key (page_id, entry_kind, entry_id)
);
create index if not exists notebook_shown_entry on core.notebook_shown (entry_kind, entry_id);

create table if not exists core.notebook_templates (
  entry_type  text primary key,
  pages       jsonb not null,
  updated_by  uuid references core.people (id) on delete set null,
  updated_at  timestamptz not null default now()
);
comment on table core.notebook_templates is 'Starting pages for a kind of entry, in place of the built-in ones (lib/notebook-templates.js).';

do $$
declare t text;
begin
  foreach t in array array['notebooks', 'notebook_pages', 'notebook_versions', 'notebook_files', 'notebook_shown', 'notebook_templates'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('revoke all on core.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on core.%I to service_role', t);
  end loop;
end $$;

-- Pictures, documents, recordings, code and the rest, up to 50 MB each. Private.
insert into storage.buckets (id, name, public, file_size_limit)
values ('notebook-files', 'notebook-files', false, 52428800)
on conflict (id) do nothing;

/* ---------- for the assistants ---------- */
--   core.hub_notebook(by, entry)                       an entry's shared notebooks: every page's title and id
--   core.hub_page(by, page)                            one page's text
--   core.hub_page_write(by, entry, title, body, …)     adds a page, or changes one (p_page)
-- An entry is a Work item's id, or a CRM record's id or ClickUp id. Private notebooks are never shown.

create or replace function core.hub_entry(p_by text, p_entry text, out kind text, out id uuid, out name text)
language plpgsql stable security definer set search_path = '' as $$
declare a record; v text := trim(coalesce(p_entry, '')); sp uuid;
begin
  a := core.hub_actor(p_by);
  if v ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select i.id, i.title, p.space_id into id, name, sp from core.work_items i join core.work_projects p on p.id = i.project_id where i.id = v::uuid and not i.archived;
    if found then
      if not (core.hub_sees(p_by, sp) or core.hub_may_change(p_by, v::uuid)) then raise exception 'hub: % can''t see that one', a.code; end if;
      kind := 'item'; return;
    end if;
    select t.id, t.name into id, name from core.tasks t where t.id = v::uuid and not t.gone;
  else
    select t.id, t.name into id, name from core.tasks t where t.clickup_id = v and not t.gone;
  end if;
  if id is null then raise exception 'hub: no task or CRM record %', p_entry; end if;
  kind := 'record';
end $$;

create or replace function core.hub_notebook(p_by text, p_entry text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e record;
begin
  e := core.hub_entry(p_by, p_entry);
  return jsonb_build_object('entry', e.name, 'notebooks', coalesce((
    select jsonb_agg(jsonb_build_object('id', n.id, 'title', nullif(n.title, ''), 'main', n.main, 'pages', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('page', p.id, 'title', p.title, 'under', p.parent_id, 'kind', nullif(p.kind, 'page'), 'state', p.state, 'met_on', p.met_on,
               'section', case when p.adds is not null then true end, 'empty', case when p.blank then true end, 'changed', to_char(p.updated_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'))) order by p.sort, p.created_at)
        from core.notebook_pages p where p.notebook_id = n.id and p.archived_at is null), '[]'::jsonb)) order by n.main desc, n.created_at)
      from core.notebooks n where n.entry_kind = e.kind and n.entry_id = e.id and not n.private and n.archived_at is null), '[]'::jsonb));
end $$;

create or replace function core.hub_page(p_by text, p_page uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r record; e record;
begin
  select p.*, n.entry_id, n.private, n.archived_at as put_away into r from core.notebook_pages p join core.notebooks n on n.id = p.notebook_id where p.id = p_page;
  if not found or r.private or r.archived_at is not null or r.put_away is not null then raise exception 'hub: no page %', p_page; end if;
  e := core.hub_entry(p_by, r.entry_id::text);
  return jsonb_strip_nulls(jsonb_build_object('page', r.id, 'on', e.name, 'title', r.title, 'kind', r.kind, 'state', r.state, 'met_on', r.met_on, 'body', r.body, 'transcript', nullif(r.transcript, ''), 'version', r.version));
end $$;

create or replace function core.hub_page_write(
  p_by      text,
  p_entry   text,                      -- a Work item's id, or a CRM record's id or ClickUp id (left out when p_page is given)
  p_title   text default null,
  p_body    text default null,         -- the whole page, as Markdown; replaces what was there
  p_kind    text default 'page',       -- page | meeting | plan | process | prompt | media
  p_under   uuid default null,         -- the page it goes under
  p_page    uuid default null,         -- change this page instead of adding one
  p_state   text default null,         -- idea | doing | done
  p_date    date default null          -- when a meeting was
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a record; e record; r record; nb uuid; pid uuid; k text := lower(coalesce(nullif(trim(p_kind), ''), 'page'));
begin
  a := core.hub_actor(p_by);
  if p_page is not null then
    select p.*, n.entry_id, n.private, n.archived_at as put_away into r from core.notebook_pages p join core.notebooks n on n.id = p.notebook_id where p.id = p_page for update of p;
    if not found or r.private or r.archived_at is not null or r.put_away is not null then raise exception 'hub: no page %', p_page; end if;
    e := core.hub_entry(p_by, r.entry_id::text);
    if coalesce(p_body, r.body) <> r.body or coalesce(p_title, r.title) <> r.title then
      insert into core.notebook_versions (page_id, title, body, saved_by, by_name) values (r.id, r.title, r.body, r.updated_by, coalesce(r.recorded_by, ''));
    end if;
    update core.notebook_pages set title = left(coalesce(nullif(trim(p_title), ''), title), 200), body = coalesce(p_body, body), state = coalesce(p_state, state), met_on = coalesce(p_date, met_on),
           blank = coalesce(p_body, body) = '' and transcript = '', version = version + 1, updated_by = case when a.is_agent then null else a.person_id end, recorded_by = a.code, updated_at = now() where id = p_page;
    update core.notebooks set updated_at = now() where id = r.notebook_id;
    pid := p_page; nb := r.notebook_id;
  else
    if nullif(trim(coalesce(p_title, '')), '') is null then raise exception 'hub: give the page a title'; end if;
    if k not in ('page', 'meeting', 'plan', 'process', 'prompt', 'media') then raise exception 'hub: a page is a page, meeting, plan, process, prompt or media'; end if;
    e := core.hub_entry(p_by, p_entry);
    if p_under is not null then
      select n.id into nb from core.notebook_pages p join core.notebooks n on n.id = p.notebook_id
       where p.id = p_under and p.archived_at is null and n.entry_kind = e.kind and n.entry_id = e.id and not n.private and n.archived_at is null;
      if nb is null then raise exception 'hub: that page isn''t in this entry''s notebook'; end if;
    else
      select n.id into nb from core.notebooks n where n.entry_kind = e.kind and n.entry_id = e.id and n.main and n.archived_at is null;
      if nb is null then
        insert into core.notebooks (entry_kind, entry_id, main, recorded_by) values (e.kind, e.id, true, a.code) on conflict do nothing returning core.notebooks.id into nb;
        if nb is null then select n.id into nb from core.notebooks n where n.entry_kind = e.kind and n.entry_id = e.id and n.main and n.archived_at is null; end if;
      end if;
    end if;
    insert into core.notebook_pages (notebook_id, parent_id, title, body, blank, kind, state, met_on, sort, recorded_by, created_by)
    values (nb, p_under, left(trim(p_title), 200), coalesce(p_body, ''), coalesce(p_body, '') = '', k, p_state, p_date,
            coalesce((select max(x.sort) + 1 from core.notebook_pages x where x.notebook_id = nb and x.parent_id is not distinct from p_under), 1), a.code, case when a.is_agent then null else a.person_id end)
    returning id into pid;
    update core.notebooks set updated_at = now() where id = nb;
  end if;
  perform core.hub_audit(p_by, 'hub.page', 'notebook_page', pid, jsonb_build_object('entry', e.id, 'new', p_page is null));
  return jsonb_build_object('page', pid, 'on', e.name, 'open', 'https://core.mkcworkspace.com/#/notebook/' || nb || '/' || pid);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'core' and p.proname in ('hub_entry', 'hub_notebook', 'hub_page', 'hub_page_write') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
