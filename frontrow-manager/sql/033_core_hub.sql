-- 033: MKC Core — the hub: one way in, one way to change, one way to read.
--
-- MK, Dec 22, 2026: "Core is like our infrastructure. Everything we do is put
-- inside of Core." Duet, the office's assistants and any new tool record every
-- activity here first; Google Calendar and the other apps follow from it.
--
--   core.hub_record(by, type, title, …)   record something: task, reminder, handoff, event, trip, note
--   core.hub_update(by, id, …)            change it: done, reopen, cancel, move, retitle, reassign, add a note
--   core.hub_brief(who, by, days, back)   what is overdue, due, coming, waiting on you, handed off and just done
--   core.hub_find(by, words)              the entries that mention those words, open ones first
--   core.hub_link_google(by, id, …)       names the Google Calendar entry that is the same thing
--
-- Where things live (nothing is kept twice):
--   task, reminder, handoff   core.work_items, so they show in My Work and on an assistant's desk
--   event, trip, note         core.events (new): things that happen rather than get done
--
-- Who sees an entry is always its space's rule (lib/work.js canSeeSpace). "Only
-- the owner" is a members-only space of their own, made the first time (for
-- MK, his assistants Pia and Sloane are on it too: MK, Dec 22).
-- Any assistant may record into any space, like a mail slot; it reads and
-- changes only what it may see: its own desk, what it recorded, what it is
-- assigned, the open spaces and spaces it is a member of. An assistant with
-- acts_for (Duet and Pia, for MK) sees and changes what that person can.
-- Nothing is deleted: cancelling archives. Every write goes to core.audit_log
-- (tool 'hub').
--
-- Additive: new columns, three new tables, new functions, and core.agent_brief
-- gains the key 'hub'. No existing row changes, except agents.acts_for for Pia.
--
-- Before running, name MK's core.people id (not kept in this public file):
--   select set_config('hub.mk', '<id>', false);

do $$ begin
  if nullif(current_setting('hub.mk', true), '') is null
     and not exists (select 1 from information_schema.columns where table_schema = 'core' and table_name = 'agents' and column_name = 'acts_for') then
    raise exception 'Set hub.mk to MK''s core.people id first (see the top of this file).';
  end if;
end $$;

-- ── Columns ─────────────────────────────────────────────────────────────

alter table core.agents add column if not exists acts_for uuid references core.people (id) on delete set null;
comment on column core.agents.acts_for is 'The person this assistant acts for: it sees and changes what they can (core.hub_*).';

alter table core.work_items
  add column if not exists remind_at   timestamptz,
  add column if not exists recorded_by text,
  add column if not exists came_from   text,
  add column if not exists came_ref    text;
comment on column core.work_items.remind_at is 'When to remind, if not at the due time itself.';
comment on column core.work_items.came_ref is 'Its id where it came from (came_from: duet, fathom, gmail, a scan…), so it is never recorded twice.';
create unique index if not exists work_items_came_ref on core.work_items (came_from, came_ref) where came_ref is not null;
create index if not exists work_items_completed on core.work_items (completed_at) where closed;

-- ── Events, trips and notes ─────────────────────────────────────────────

create table if not exists core.events (
  id                 uuid primary key default gen_random_uuid(),
  space_id           uuid not null references core.work_spaces (id) on delete restrict,
  kind               text not null check (kind in ('event', 'trip', 'note')),
  title              text not null check (char_length(title) between 1 and 300),
  notes              text not null default '' check (char_length(notes) <= 20000),
  -- All-day entries run from midnight to midnight, New York, ends_at being the midnight after the last day.
  starts_at          timestamptz not null,
  ends_at            timestamptz not null,
  all_day            boolean not null default false,
  remind_at          timestamptz,
  place              text check (char_length(place) <= 300),
  link               text check (link is null or link ~ '^https://'),
  guests             jsonb not null default '[]'::jsonb,
  -- What it is, e.g. birthday, accounting, public-event: can decide its Google calendar (sql/034).
  tags               text[] not null default '{}',
  owner_person_id    uuid references core.people (id) on delete set null,
  client_company_id  uuid references frontrow.companies (id) on delete set null,
  parent_id          uuid references core.events (id) on delete set null,
  status             text not null default 'on' check (status in ('on', 'cancelled')),
  recorded_by        text,
  came_from          text,
  came_ref           text,
  created_by         uuid references core.people (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (ends_at >= starts_at)
);
comment on table core.events is 'Events, trips and dated notes. Tasks and reminders are core.work_items. Seen by whoever sees the space.';
create index if not exists events_when on core.events (starts_at) where status = 'on';
create index if not exists events_owner on core.events (owner_person_id, starts_at);
create index if not exists events_parent on core.events (parent_id) where parent_id is not null;
create unique index if not exists events_came_ref on core.events (came_from, came_ref) where came_ref is not null;
drop trigger if exists events_updated_at on core.events;
create trigger events_updated_at before update on core.events for each row execute function core.set_updated_at();

-- ── The same thing in Google Calendar ───────────────────────────────────

create table if not exists core.calendar_links (
  id               uuid primary key default gen_random_uuid(),
  google_calendar  text not null,
  google_event     text not null,
  event_id         uuid unique references core.events (id) on delete cascade,
  item_id          uuid unique references core.work_items (id) on delete cascade,
  -- What each side looked like when they last agreed (the sync, sql/034).
  google_updated   timestamptz,
  core_updated     timestamptz,
  state            text not null default 'linked' check (state in ('linked', 'gone', 'error')),
  error            text,
  created_at       timestamptz not null default now(),
  unique (google_calendar, google_event),
  check (num_nonnulls(event_id, item_id) = 1)
);
comment on table core.calendar_links is 'Which Google Calendar entry is which Core event or Work item, so neither is ever made twice.';

-- ── Which space and list each name means ────────────────────────────────

create table if not exists core.hub_places (
  key         text primary key check (key ~ '^[a-z]{2,20}$'),
  label       text not null,
  space_id    uuid not null references core.work_spaces (id) on delete cascade,
  project_id  uuid not null references core.work_projects (id) on delete cascade,
  org_slug    text
);
comment on table core.hub_places is 'The names tools use for a space (personal, mkc, jtg, mco, uny) and the list its tasks go to.';

do $$
declare p record; sid uuid; pid uuid;
begin
  for p in select * from (values
      ('personal', 'Personal',    'mkp-space',   'To Dos',                 null),
      ('mkc',      'MKC',         'super-admin', 'Projects & Tasks',       'mkc'),
      ('mco',      'Mambay Co',   'mambay-co',   'Admin Projects & Tasks', 'mco'),
      ('jtg',      'JTG',         'jtg',         'Projects & Tasks',       'jtg'),
      ('uny',      'Unywebs',     'unywebs',     'Admin Tasks & Projects', 'uny')
    ) as v(key, label, slug, list, org)
  loop
    select id into sid from core.work_spaces where slug = p.slug;
    if sid is null then raise notice 'hub: no space %, skipped', p.slug; continue; end if;
    select id into pid from core.work_projects where space_id = sid and name = p.list and not archived order by created_at limit 1;
    if pid is null then
      insert into core.work_projects (space_id, name, kind, statuses, description, sort)
      values (sid, p.list, 'tasks', '[]'::jsonb, '', 0) returning id into pid;
      update core.work_projects set statuses = core.office_statuses(pid) where id = pid;
    end if;
    insert into core.hub_places (key, label, space_id, project_id, org_slug) values (p.key, p.label, sid, pid, p.org)
    on conflict (key) do nothing;
  end loop;
end $$;

alter table core.events enable row level security;
alter table core.calendar_links enable row level security;
alter table core.hub_places enable row level security;
revoke all on core.events, core.calendar_links, core.hub_places from public, anon, authenticated;
grant select, insert, update, delete on core.events, core.calendar_links, core.hub_places to service_role;

-- ── Who is who ──────────────────────────────────────────────────────────

-- Duet, MK's control center, and Pia act for MK.
do $$
declare mk uuid := nullif(current_setting('hub.mk', true), '')::uuid;
begin
  if mk is null then return; end if;
  if not exists (select 1 from core.people where id = mk and active) then raise exception 'hub.mk is not an active person'; end if;
  if not exists (select 1 from core.agents where code = 'duet') then
    perform core.agent_register('duet', 'Duet', 'MK''s control center', 'mk', 'active', 'duet');
  end if;
  update core.agents set acts_for = mk where code in ('duet', 'pa') and acts_for is distinct from mk;
end $$;

create or replace function core.hub_mk() returns uuid
language sql stable set search_path = '' as $$ select acts_for from core.agents where code = 'duet'; $$;

-- Who is calling: an assistant's code, 'mk', or a person's email.
create or replace function core.hub_actor(p_by text, out code text, out person_id uuid, out acts_for uuid, out is_agent boolean)
language plpgsql stable set search_path = '' as $$
declare v text := lower(trim(coalesce(p_by, ''))); a core.agents;
begin
  if v = '' then raise exception 'hub: say who is recording: your assistant code (duet, pa, ea…) or your email'; end if;
  if v = 'mk' or v like '%@%' then
    if v = 'mk' then person_id := core.hub_mk();
    else select p.id into person_id from core.people p where lower(p.email) = v and p.active and v not like '%@assistants.mkc.invalid'; end if;
    if person_id is null then raise exception 'hub: % is not someone on the team', p_by; end if;
    code := case when v = 'mk' then 'mk' else left(regexp_replace(split_part(v, '@', 1), '[^a-z0-9_]', '', 'g'), 24) end;
    acts_for := person_id; is_agent := false;
  else
    a := core.agent_find(v);
    code := a.code; person_id := a.person_id; acts_for := a.acts_for; is_agent := true;
  end if;
end $$;

-- Whether a person sees a space: the same rule as lib/work.js canSeeSpace.
create or replace function core.hub_person_sees(p_person uuid, p_space uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((
    select case
      when s.archived then false
      when s.members_only then s.slug <> 'super-admin' and m.person_id is not null
      when t.role = 'super_admin' then true
      when s.private then s.slug <> 'super-admin' and m.person_id is not null
      when t.role = 'manager' then true
      else t.role is not null and m.person_id is not null end
    from core.work_spaces s
    left join core.work_space_members m on m.space_id = s.id and m.person_id = p_person
    left join core.tool_access t on t.person_id = p_person and t.tool = 'frontrow'
    where s.id = p_space), false);
$$;

-- Whether a caller sees a space: as the person it acts for, else (an assistant) the open spaces and the ones it is on.
create or replace function core.hub_sees(p_code text, p_space uuid) returns boolean
language plpgsql stable set search_path = '' as $$
declare a record;
begin
  a := core.hub_actor(p_code);
  if a.acts_for is not null and core.hub_person_sees(a.acts_for, p_space) then return true; end if;
  if not a.is_agent then return false; end if;
  return exists (select 1 from core.work_spaces s where s.id = p_space and not s.archived
    and ((not s.private and not s.members_only)
         or exists (select 1 from core.work_space_members m where m.space_id = s.id and m.person_id = a.person_id)));
end $$;

-- Who an entry is for: 'mk', an assistant's code, an email, or a name on the team.
create or replace function core.hub_owner(p_owner text, out person_id uuid, out agent text)
language plpgsql stable set search_path = '' as $$
declare v text := lower(trim(coalesce(p_owner, 'mk'))); n int;
begin
  if v in ('', 'mk') then person_id := core.hub_mk(); return; end if;
  select a.person_id, a.code into person_id, agent from core.agents a where a.code = v and a.status <> 'retired';
  if agent is not null then return; end if;
  select min(p.id::text)::uuid, count(*) into person_id, n from core.people p
    where p.active and (lower(p.email) = v or lower(p.full_name) = v) and p.email not like '%@assistants.mkc.invalid';
  if n = 0 then
    select min(p.id::text)::uuid, count(*) into person_id, n from core.people p
      where p.active and lower(p.full_name) like v || ' %' and p.email not like '%@assistants.mkc.invalid';
  end if;
  if n <> 1 then raise exception 'hub: "%" is % on the team; use their email or an assistant''s code', p_owner, case when n = 0 then 'nobody' else 'more than one person' end; end if;
end $$;

-- A client account by name (never the demo). Says what it could be when it isn't sure.
create or replace function core.hub_client(p_client text) returns uuid
language plpgsql stable set search_path = '' as $$
declare v text := lower(trim(coalesce(p_client, ''))); ids uuid[]; names text;
begin
  if v = '' then return null; end if;
  select array_agg(id) into ids from frontrow.companies where lower(name) = v and not demo;
  if ids is null then
    select array_agg(id), string_agg(name, ', ' order by name) into ids, names from frontrow.companies where position(v in lower(name)) > 0 and not demo;
  end if;
  if ids is null then raise exception 'hub: no client account called "%"', p_client; end if;
  if cardinality(ids) > 1 then raise exception 'hub: "%" could be: %', p_client, names; end if;
  return ids[1];
end $$;

-- ── Times ───────────────────────────────────────────────────────────────

-- '2027-01-06' (a day), '2027-01-06 09:00' (New York time) or a full time with its offset.
create or replace function core.hub_time(p text, out at timestamptz, out has_time boolean)
language plpgsql stable set search_path = '' as $$
declare v text := trim(coalesce(p, ''));
begin
  if v = '' then return; end if;
  if v ~ '^\d{4}-\d{2}-\d{2}$' then
    at := v::date::timestamp at time zone 'America/New_York'; has_time := false;
  elsif v ~ '^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(:\d{2})?$' then
    at := replace(v, 'T', ' ')::timestamp at time zone 'America/New_York'; has_time := true;
  elsif v ~ '^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*(Z|[+-]\d{2}(:?\d{2})?)$' then
    at := v::timestamptz; has_time := true;
  else
    raise exception 'hub: "%" is not a time; use 2027-01-06, or 2027-01-06 09:00 (New York time)', p;
  end if;
end $$;

create or replace function core.hub_say(p_at timestamptz, p_has_time boolean) returns text
language sql stable set search_path = '' as $$
  select case when p_at is null then null
    when p_has_time then to_char(p_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM')
    else to_char(p_at at time zone 'America/New_York', 'Dy Mon FMDD') end;
$$;

-- The New York day a Work item is due (a day alone is kept as noon UTC of that day).
create or replace function core.hub_due_day(p_at timestamptz, p_has_time boolean) returns date
language sql immutable set search_path = '' as $$
  select case when p_at is null then null when p_has_time then (p_at at time zone 'America/New_York')::date else (p_at at time zone 'UTC')::date end;
$$;

-- ── One entry, as the functions answer with it ──────────────────────────

create or replace function core.hub_json(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', i.id, 'type', coalesce(i.fields ->> 'hub_type', 'task'), 'title', i.title,
    'when', case when i.due_has_time then core.hub_say(i.due_at, true) else to_char(core.hub_due_day(i.due_at, false), 'Dy Mon FMDD') end,
    'day', core.hub_due_day(i.due_at, i.due_has_time), 'remind', core.hub_say(i.remind_at, true),
    'status', i.status, 'done', i.closed, 'cancelled', nullif(i.archived, false), 'every', i.recurrence, 'priority', i.priority,
    'space', coalesce(h.key, s.slug), 'list', p.name, 'personal', nullif(s.members_only, false),
    'client', (select c.name from core.work_links l join frontrow.companies c on c.id = l.company_id where l.item_id = i.id limit 1),
    'owner', (select string_agg(q.full_name, ', ' order by q.full_name) from core.work_assignees w join core.people q on q.id = w.person_id where w.item_id = i.id),
    'by', coalesce(i.recorded_by, i.fields ->> 'office_bot'), 'handed_by', i.fields ->> 'handed_by', 'from', i.came_from,
    'google', (select g.google_event from core.calendar_links g where g.item_id = i.id),
    'url', 'https://core.mkcworkspace.com/#/work/p/' || i.project_id || '/' || i.id))
  from core.work_items i join core.work_projects p on p.id = i.project_id join core.work_spaces s on s.id = p.space_id
  left join core.hub_places h on h.space_id = s.id
  where i.id = p_id
  union all
  select jsonb_strip_nulls(jsonb_build_object(
    'id', e.id, 'type', e.kind, 'title', e.title,
    'when', core.hub_say(e.starts_at, not e.all_day),
    'until', case when e.kind = 'note' then null when e.all_day then nullif(core.hub_say(e.ends_at - interval '1 day', false), core.hub_say(e.starts_at, false)) else core.hub_say(e.ends_at, true) end,
    'day', (e.starts_at at time zone 'America/New_York')::date, 'remind', core.hub_say(e.remind_at, true),
    'cancelled', nullif(e.status = 'cancelled', false), 'place', e.place, 'link', e.link,
    'guests', nullif(e.guests, '[]'::jsonb), 'labels', nullif(to_jsonb(e.tags), '[]'::jsonb), 'part_of', e.parent_id,
    'space', coalesce(h.key, s.slug), 'personal', nullif(s.members_only, false),
    'client', (select c.name from frontrow.companies c where c.id = e.client_company_id),
    'owner', (select q.full_name from core.people q where q.id = e.owner_person_id),
    'by', e.recorded_by, 'from', e.came_from,
    'google', (select g.google_event from core.calendar_links g where g.event_id = e.id)))
  from core.events e join core.work_spaces s on s.id = e.space_id
  left join core.hub_places h on h.space_id = s.id
  where e.id = p_id;
$$;

-- The same, in one short line for a brief.
create or replace function core.hub_line(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select core.hub_json(p_id) - '{url,done,list,by,from,google,day,guests,owner,priority,every}'::text[];
$$;

-- ── Where an entry goes ─────────────────────────────────────────────────

-- A person's own space: members-only, with one list. Made the first time.
create or replace function core.hub_private(p_person uuid) returns uuid
language plpgsql set search_path = '' as $$
declare sl text := 'private-' || left(replace(p_person::text, '-', ''), 12); sid uuid; pid uuid; nm text;
begin
  select id into sid from core.work_spaces where slug = sl;
  if sid is not null then return sid; end if;
  select split_part(full_name, ' ', 1) into nm from core.people where id = p_person;
  insert into core.work_spaces (slug, name, private, members_only, sort) values (sl, 'Private · ' || coalesce(nm, 'mine'), true, true, 90) returning id into sid;
  insert into core.work_space_members (space_id, person_id) values (sid, p_person);
  -- MK's assistants always know what is on his plate (they see it; only the ones acting for him change it).
  if p_person = core.hub_mk() then
    insert into core.work_space_members (space_id, person_id)
    select sid, a.person_id from core.agents a where a.code in ('pa', 'ea') and a.status <> 'retired' and a.person_id is not null on conflict do nothing;
  end if;
  insert into core.work_projects (space_id, name, kind, statuses, description, sort) values (sid, 'To Dos', 'tasks', '[]'::jsonb, '', 0) returning id into pid;
  update core.work_projects set statuses = core.office_statuses(pid) where id = pid;
  return sid;
end $$;

create or replace function core.hub_space(p_space text, p_company uuid, p_owner uuid, p_visible text) returns uuid
language plpgsql set search_path = '' as $$
declare v text := lower(trim(coalesce(p_space, ''))); vis text := lower(trim(coalesce(p_visible, 'space'))); sid uuid;
begin
  if vis not in ('space', 'owner') then raise exception 'hub: p_visible is space (everyone on the space) or owner (only them)'; end if;
  if vis = 'owner' then
    if p_owner is null then raise exception 'hub: an entry only its owner sees needs an owner'; end if;
    return core.hub_private(p_owner);
  end if;
  if v in ('', 'client') then
    if p_company is null then raise exception 'hub: say which space: personal, mkc, mco, jtg, uny, or client with p_client'; end if;
    select h.space_id into sid from frontrow.companies c join frontrow.organizations o on o.id = c.organization_id
      join core.hub_places h on h.org_slug = o.slug where c.id = p_company;
    if sid is null then raise exception 'hub: that client''s organization has no space yet; name one with p_space'; end if;
    return sid;
  end if;
  select space_id into sid from core.hub_places where key = v;
  if sid is null then select id into sid from core.work_spaces where slug = v and not archived; end if;
  if sid is null then raise exception 'hub: no space "%"; use personal, mkc, mco, jtg, uny or client', p_space; end if;
  return sid;
end $$;

-- The list a task goes to in a space: the one named (id or name), else the space's own.
create or replace function core.hub_list(p_space uuid, p_list text) returns uuid
language plpgsql stable set search_path = '' as $$
declare v text := trim(coalesce(p_list, '')); pid uuid;
begin
  if v <> '' then
    select id into pid from core.work_projects where space_id = p_space and not archived and (id::text = lower(v) or lower(name) = lower(v)) order by sort limit 1;
    if pid is null then raise exception 'hub: no list "%" there; its lists are %', p_list,
      (select string_agg(name, ', ' order by sort) from core.work_projects where space_id = p_space and not archived); end if;
    return pid;
  end if;
  select project_id into pid from core.hub_places where space_id = p_space;
  if pid is null then select id into pid from core.work_projects where space_id = p_space and not archived and kind = 'tasks' order by sort, created_at limit 1; end if;
  if pid is null then raise exception 'hub: that space has no task list yet; add one, or name a list with p_list'; end if;
  return pid;
end $$;

create or replace function core.hub_audit(p_actor text, p_action text, p_entity text, p_id uuid, p_detail jsonb) returns void
language sql set search_path = '' as $$
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  select case when a.is_agent then null else a.person_id end, 'hub', p_action, p_entity, p_id::text,
         jsonb_build_object('actor_type', case when a.is_agent then 'agent' else 'person' end, 'by', a.code) || coalesce(p_detail, '{}'::jsonb)
  from core.hub_actor(p_actor) a;
$$;

-- ── Record ──────────────────────────────────────────────────────────────

create or replace function core.hub_record(
  p_by       text,                    -- who is recording: duet, pa, ea… or a person's email
  p_type     text,                    -- task | reminder | handoff | event | trip | note
  p_title    text,
  p_space    text default null,       -- personal | mkc | mco | jtg | uny | client
  p_notes    text default '',
  p_when     text default null,       -- 2027-01-06, or 2027-01-06 09:00 (New York)
  p_until    text default null,       -- an event's or trip's end
  p_remind   text default null,       -- when to remind, if not at p_when itself
  p_owner    text default 'mk',       -- mk, an assistant's code (goes to their desk), an email or a name
  p_client   text default null,       -- a client account it is about
  p_source   text default null,       -- where it came from: duet, fathom, gmail, scan… (default: p_by)
  p_ref      text default null,       -- its id there; the same one is never recorded twice
  p_visible  text default 'space',    -- space | owner (them and their own assistants)
  p_place    text default null,
  p_link     text default null,
  p_guests   text[] default null,     -- emails, for an event
  p_list     text default null,       -- a list in the space, for a task
  p_every    text default null,       -- daily | weekdays | weekly | monthly | yearly (tasks and reminders)
  p_priority text default null,
  p_tags     text[] default null,
  p_parent   uuid default null,       -- the trip an event is part of
  p_done     boolean default false    -- record something already finished
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  a record; o record; w record; u record; r record;
  ty text := lower(replace(trim(coalesce(p_type, '')), '-', ''));
  t text := left(regexp_replace(trim(coalesce(p_title, '')), '\s+', ' ', 'g'), 300);
  src text := lower(left(trim(coalesce(nullif(trim(coalesce(p_source, '')), ''), p_by)), 40));
  ref text := nullif(left(trim(coalesce(p_ref, '')), 300), '');
  company uuid; sid uuid; pid uuid; nid uuid; st jsonb; ends timestamptz; j jsonb; allday boolean;
begin
  a := core.hub_actor(p_by);
  if ty not in ('task', 'reminder', 'handoff', 'event', 'trip', 'note') then
    raise exception 'hub: the type is task, reminder, handoff, event, trip or note, not "%"', p_type;
  end if;
  if t = '' then raise exception 'hub: it needs a title'; end if;
  w := core.hub_time(p_when); u := core.hub_time(p_until); r := core.hub_time(p_remind);
  if r.at is not null and not r.has_time then raise exception 'hub: a reminder needs a time of day, like 2027-01-06 09:00'; end if;
  if p_every is not null and p_every not in ('daily', 'weekdays', 'weekly', 'monthly', 'yearly') then
    raise exception 'hub: it repeats daily, weekdays, weekly, monthly or yearly';
  end if;
  if p_priority is not null and p_priority not in ('urgent', 'high', 'normal', 'low') then
    raise exception 'hub: priority is urgent, high, normal or low';
  end if;

  -- The same thing from the same place is the same entry.
  if ref is not null then
    perform pg_advisory_xact_lock(hashtextextended('hub:' || src || ':' || ref, 0));
    select id into nid from core.work_items where came_from = src and came_ref = ref;
    if nid is null then select id into nid from core.events where came_from = src and came_ref = ref; end if;
    if nid is not null then return core.hub_json(nid) || jsonb_build_object('already', true); end if;
  end if;

  company := core.hub_client(p_client);
  o := core.hub_owner(p_owner);

  -- Events, trips and notes.
  if ty in ('event', 'trip', 'note') then
    if p_every is not null then raise exception 'hub: a repeating event is made in Google Calendar; its dates come into Core from there'; end if;
    if w.at is null then
      if ty <> 'note' then raise exception 'hub: % needs p_when', case ty when 'trip' then 'a trip' else 'an event' end; end if;
      w.at := now(); w.has_time := true;
    end if;
    allday := not w.has_time and not coalesce(u.has_time, false);
    ends := case
      when u.at is null and w.has_time then w.at + case when ty = 'note' then interval '0' else interval '30 minutes' end
      when u.at is null then ((w.at at time zone 'America/New_York') + interval '1 day') at time zone 'America/New_York'
      when u.has_time then u.at
      else ((u.at at time zone 'America/New_York') + interval '1 day') at time zone 'America/New_York' end;
    if ends < w.at then raise exception 'hub: it ends before it starts'; end if;
    if p_parent is not null and not exists (select 1 from core.events where id = p_parent) then raise exception 'hub: no such trip (p_parent)'; end if;
    sid := core.hub_space(p_space, company, o.person_id, p_visible);
    select e.id into nid from core.events e where ref is null and e.space_id = sid and e.title = t and e.starts_at = w.at and e.status = 'on' and ty <> 'note' limit 1;
    if nid is not null then return core.hub_json(nid) || jsonb_build_object('already', true); end if;
    insert into core.events (space_id, kind, title, notes, starts_at, ends_at, all_day, remind_at, place, link, guests, tags, owner_person_id,
                             client_company_id, parent_id, recorded_by, came_from, came_ref, created_by)
    values (sid, ty, t, left(coalesce(p_notes, ''), 20000), w.at, ends, allday, r.at, nullif(left(trim(coalesce(p_place, '')), 300), ''), nullif(trim(coalesce(p_link, '')), ''),
            coalesce((select jsonb_agg(jsonb_build_object('email', lower(trim(g)))) from unnest(p_guests) g where trim(g) <> ''), '[]'::jsonb), core.office_labels(p_tags),
            o.person_id, company, p_parent, a.code, src, ref, case when a.is_agent then null else a.person_id end)
    returning id into nid;
    perform core.hub_audit(p_by, 'hub.record', 'event', nid, jsonb_build_object('type', ty, 'from', src));
    return core.hub_json(nid);
  end if;

  -- Tasks, reminders and hand-offs.
  if ty = 'reminder' then
    if w.at is null then w := r; r := null; end if;
    if w.at is null or not w.has_time then raise exception 'hub: a reminder needs p_when with a time, like 2027-01-06 09:00'; end if;
    r := core.hub_time(p_remind);
    if r.at = w.at then r.at := null; end if;
  end if;
  if ty = 'handoff' and o.agent is null and o.person_id = a.person_id then raise exception 'hub: a hand-off goes to someone else (p_owner)'; end if;
  if p_every is not null and w.at is null then raise exception 'hub: something that repeats needs its first p_when'; end if;
  if p_every is not null and r.at is not null then raise exception 'hub: something that repeats reminds at its own time; leave p_remind out'; end if;

  if o.agent is not null and p_list is null then
    -- An assistant's work goes on its desk, the way the office files it.
    if a.is_agent and a.code = o.agent then
      j := core.office_file(a.code, 'bot-project', t, coalesce(p_notes, ''), core.hub_due_day(w.at, true), null, false, p_priority, p_tags);
    else
      j := core.office_hand(a.code, o.agent, t, coalesce(p_notes, ''), core.hub_due_day(w.at, true), p_priority, p_tags);
    end if;
    nid := (j ->> 'id')::uuid;
    if j ? 'already' then return core.hub_json(nid) || jsonb_build_object('already', true); end if;
  else
    sid := core.hub_space(p_space, company, o.person_id, p_visible);
    pid := core.hub_list(sid, p_list);
    if ref is null then
      select i.id into nid from core.work_items i where i.project_id = pid and i.title = t and not i.closed and not i.archived
        and i.created_at > now() - interval '1 day' order by i.created_at desc limit 1;
      if nid is not null then return core.hub_json(nid) || jsonb_build_object('already', true); end if;
    end if;
    st := core.office_statuses(pid) -> 0;
    insert into core.work_items (project_id, title, body, status, status_type, closed, priority, tags, fields, sort, source, created_by)
    values (pid, t, left(coalesce(p_notes, ''), 20000), st ->> 'name', coalesce(st ->> 'type', 'open'), false, p_priority, core.office_labels(p_tags),
            case when ty = 'handoff' then jsonb_build_object('handed_by', a.code) else '{}'::jsonb end,
            extract(epoch from clock_timestamp()) * 1000, 'native', case when a.is_agent then a.acts_for else a.person_id end)
    returning id into nid;
    insert into core.work_assignees (item_id, person_id) values (nid, o.person_id) on conflict do nothing;
  end if;

  update core.work_items set
      due_at = case when w.at is null then null when w.has_time then w.at else ((w.at at time zone 'America/New_York')::date::text || 'T12:00:00Z')::timestamptz end,
      due_has_time = coalesce(w.has_time, false), remind_at = r.at, recurrence = p_every,
      recorded_by = a.code, came_from = src, came_ref = ref, fields = fields || jsonb_build_object('hub_type', ty)
    where id = nid;
  if company is not null then insert into core.work_links (item_id, company_id, relation) values (nid, company, 'about'); end if;
  if p_done then perform core.hub_close(nid); end if;
  perform core.hub_audit(p_by, 'hub.record', 'work_item', nid, jsonb_build_object('type', ty, 'from', src));
  return core.hub_json(nid);
end $$;

-- Closes an item in its list's first closed status (the next one of something that repeats is made).
create or replace function core.hub_close(p_item uuid) returns void
language plpgsql set search_path = '' as $$
declare st jsonb; i record;
begin
  select * into i from core.work_items where id = p_item;
  if i.closed then return; end if;
  select s into st from jsonb_array_elements(core.office_statuses(i.project_id)) s where s ->> 'type' = 'closed' limit 1;
  if st is null then raise exception 'hub: that list has no finished status'; end if;
  update core.work_items set status = st ->> 'name', status_type = 'closed', closed = true, completed_at = now() where id = p_item;
  if i.recurrence is not null then perform core.office_repeat(p_item); end if;
end $$;

-- ── Change ──────────────────────────────────────────────────────────────

-- Whether a caller may change an entry: it sees the space (acting for someone, or on an open space or one it is on),
-- or it is the office's, its own, or assigned to it.
create or replace function core.hub_may_change(p_by text, p_id uuid) returns boolean
language plpgsql stable set search_path = '' as $$
declare a record; i record; e record;
begin
  a := core.hub_actor(p_by);
  select w.*, p.space_id into i from core.work_items w join core.work_projects p on p.id = w.project_id where w.id = p_id;
  if found then
    if a.acts_for is not null and core.hub_person_sees(a.acts_for, i.space_id) then return true; end if;
    if a.is_agent and core.office_may_change(p_id) then return true; end if;
    return i.recorded_by = a.code or exists (select 1 from core.work_assignees w where w.item_id = p_id and w.person_id = a.person_id);
  end if;
  select * into e from core.events where id = p_id;
  if not found then return false; end if;
  if a.acts_for is not null and core.hub_person_sees(a.acts_for, e.space_id) then return true; end if;
  return coalesce(e.recorded_by = a.code or e.owner_person_id = a.person_id, false);
end $$;

create or replace function core.hub_update(
  p_by      text,
  p_id      uuid,
  p_status  text default null,        -- done | reopen | cancel, or one of its list's statuses
  p_note    text default null,        -- what happened, e.g. 'MK approved it in person'
  p_title   text default null,
  p_notes   text default null,
  p_when    text default null,        -- a new time, or 'none'
  p_until   text default null,
  p_remind  text default null,        -- a new time, or 'none'
  p_owner   text default null,
  p_place   text default null,
  p_link    text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  a record; i record; e record; w record; u record; r record; o record; is_item boolean;
  st jsonb; s text := lower(trim(coalesce(p_status, ''))); changed text[] := '{}'; len interval; ends timestamptz; starts timestamptz; allday boolean;
  n text := nullif(left(trim(coalesce(p_note, '')), 10000), '');
begin
  a := core.hub_actor(p_by);
  if not exists (select 1 from core.work_items where id = p_id) and not exists (select 1 from core.events where id = p_id) then raise exception 'hub: no entry %', p_id; end if;
  if not core.hub_may_change(p_by, p_id) then
    raise exception 'hub: % may not change that one; hand it to its owner, or propose it on the Daily Sync', a.code;
  end if;
  w := core.hub_time(nullif(lower(trim(coalesce(p_when, ''))), 'none'));
  u := core.hub_time(p_until);
  r := core.hub_time(nullif(lower(trim(coalesce(p_remind, ''))), 'none'));
  if r.at is not null and not r.has_time then raise exception 'hub: a reminder needs a time of day'; end if;
  if p_owner is not null then o := core.hub_owner(p_owner); end if;

  select * into i from core.work_items where id = p_id for update;
  is_item := found;
  if is_item then
    if s in ('done', 'finished', 'complete', 'completed', 'closed') then
      if not i.closed then perform core.hub_close(p_id); changed := changed || 'status'::text; end if;
    elsif s in ('cancel', 'cancelled') then
      update core.work_items set archived = true where id = p_id; changed := changed || 'cancelled'::text;
    elsif s <> '' then
      select x into st from jsonb_array_elements(core.office_statuses(i.project_id)) x
        where case when s = 'reopen' then x ->> 'type' = 'open' else lower(x ->> 'name') = s end limit 1;
      if st is null then raise exception 'hub: "%" is not a status there; use done, reopen, cancel or %', p_status,
        (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(core.office_statuses(i.project_id)) x); end if;
      if st ->> 'type' = 'closed' then perform core.hub_close(p_id); end if;
      update core.work_items set status = st ->> 'name', status_type = st ->> 'type', closed = st ->> 'type' = 'closed', archived = false,
        completed_at = case when st ->> 'type' = 'closed' then coalesce(completed_at, now()) end where id = p_id;
      changed := changed || 'status'::text;
    end if;
    if nullif(trim(coalesce(p_title, '')), '') is not null then update core.work_items set title = left(trim(p_title), 300) where id = p_id; changed := changed || 'title'::text; end if;
    if p_notes is not null then update core.work_items set body = left(p_notes, 20000) where id = p_id; changed := changed || 'notes'::text; end if;
    if p_when is not null then
      update core.work_items set due_has_time = coalesce(w.has_time, false),
        due_at = case when w.at is null then null when w.has_time then w.at else ((w.at at time zone 'America/New_York')::date::text || 'T12:00:00Z')::timestamptz end
        where id = p_id;
      changed := changed || 'when'::text;
    end if;
    if p_remind is not null then update core.work_items set remind_at = r.at where id = p_id; changed := changed || 'remind'::text; end if;
    if p_owner is not null then
      delete from core.work_assignees where item_id = p_id;
      insert into core.work_assignees (item_id, person_id) values (p_id, o.person_id) on conflict do nothing;
      changed := changed || 'owner'::text;
    end if;
    if n is not null then
      insert into core.work_comments (item_id, author_person_id, author_name, body, kind, bot)
      values (p_id, case when a.is_agent then null else a.person_id end,
              case when a.is_agent then upper(a.code) || ' (AI assistant)' else (select full_name from core.people where id = a.person_id) end,
              n, case when a.is_agent then 'update' end, case when a.is_agent then a.code end);
      changed := changed || 'note'::text;
    end if;
  else
    select * into e from core.events where id = p_id for update;
    if s in ('cancel', 'cancelled') then update core.events set status = 'cancelled' where id = p_id or parent_id = p_id; changed := changed || 'cancelled'::text;
    elsif s = 'reopen' then update core.events set status = 'on' where id = p_id; changed := changed || 'status'::text;
    elsif s <> '' then raise exception 'hub: an event is cancelled or reopened; it is over when its time passes'; end if;
    if nullif(trim(coalesce(p_title, '')), '') is not null then update core.events set title = left(trim(p_title), 300) where id = p_id; changed := changed || 'title'::text; end if;
    if p_when is not null or p_until is not null then
      if p_when is not null and w.at is null then raise exception 'hub: an event needs a time; cancel it instead'; end if;
      starts := coalesce(w.at, e.starts_at);
      len := e.ends_at - e.starts_at;
      allday := case when p_when is null then e.all_day and not coalesce(u.has_time, false) else not w.has_time and not coalesce(u.has_time, false) end;
      ends := case
        when u.at is not null and u.has_time then u.at
        when u.at is not null then ((u.at at time zone 'America/New_York') + interval '1 day') at time zone 'America/New_York'
        when allday and not e.all_day then ((starts at time zone 'America/New_York') + interval '1 day') at time zone 'America/New_York'
        when e.all_day and not allday then starts + interval '30 minutes'
        when allday then ((starts at time zone 'America/New_York') + ((e.ends_at at time zone 'America/New_York') - (e.starts_at at time zone 'America/New_York'))) at time zone 'America/New_York'
        else starts + len end;
      if ends < starts then raise exception 'hub: it would end before it starts'; end if;
      update core.events set starts_at = starts, ends_at = ends, all_day = allday,
        remind_at = case when p_remind is null and remind_at is not null then remind_at + (starts - e.starts_at) else remind_at end where id = p_id;
      changed := changed || 'when'::text;
    end if;
    if p_remind is not null then update core.events set remind_at = r.at where id = p_id; changed := changed || 'remind'::text; end if;
    if p_owner is not null then update core.events set owner_person_id = o.person_id where id = p_id; changed := changed || 'owner'::text; end if;
    if p_place is not null then update core.events set place = nullif(left(trim(p_place), 300), '') where id = p_id; changed := changed || 'place'::text; end if;
    if p_link is not null then update core.events set link = nullif(trim(p_link), '') where id = p_id; changed := changed || 'link'::text; end if;
    if p_notes is not null then update core.events set notes = left(p_notes, 20000) where id = p_id; changed := changed || 'notes'::text; end if;
    if n is not null then
      update core.events set notes = left(trim(both E'\n' from notes || E'\n\n' || core.office_stamp() || ' ' || upper(a.code) || ': ' || n), 20000) where id = p_id;
      changed := changed || 'note'::text;
    end if;
  end if;
  if cardinality(changed) = 0 then return core.hub_json(p_id) || jsonb_build_object('changed', '[]'::jsonb); end if;
  perform core.hub_audit(p_by, 'hub.update', case when is_item then 'work_item' else 'event' end, p_id, jsonb_build_object('changed', to_jsonb(changed), 'status', p_status));
  return core.hub_json(p_id) || jsonb_build_object('changed', to_jsonb(changed));
end $$;

-- Names the Google Calendar entry that is the same thing, so the sync adopts it instead of making a second one.
create or replace function core.hub_link_google(p_by text, p_id uuid, p_calendar text, p_event text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ev boolean := exists (select 1 from core.events where id = p_id); l record;
begin
  if not core.hub_may_change(p_by, p_id) then raise exception 'hub: no entry % that % may change', p_id, p_by; end if;
  if nullif(trim(coalesce(p_calendar, '')), '') is null or nullif(trim(coalesce(p_event, '')), '') is null then raise exception 'hub: name the calendar and the event'; end if;
  select * into l from core.calendar_links where google_calendar = trim(p_calendar) and google_event = trim(p_event);
  if found and coalesce(l.event_id, l.item_id) <> p_id then raise exception 'hub: that Google entry is already linked to %', coalesce(l.event_id, l.item_id); end if;
  if not found then
    insert into core.calendar_links (google_calendar, google_event, event_id, item_id)
    values (trim(p_calendar), trim(p_event), case when ev then p_id end, case when not ev then p_id end);
    perform core.hub_audit(p_by, 'hub.link_google', case when ev then 'event' else 'work_item' end, p_id, '{}'::jsonb);
  end if;
  return core.hub_json(p_id);
end $$;

-- ── Read ────────────────────────────────────────────────────────────────

-- Finds entries by words in their title, notes or client, open ones first: how to get the id of something MK mentions.
create or replace function core.hub_find(p_by text, p_words text, p_limit int default 10) returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record; w text[]; seen uuid[];
begin
  a := core.hub_actor(p_by);
  w := array(select x from regexp_split_to_table(lower(coalesce(p_words, '')), '[^[:alnum:]]+') x where length(x) > 1);
  if cardinality(w) = 0 then raise exception 'hub: say a word or two of what to find'; end if;
  select coalesce(array_agg(s.id), '{}') into seen from core.work_spaces s where not s.archived and core.hub_sees(p_by, s.id);
  return query
  select core.hub_json(z.id) from (
    select i.id, i.closed as over, i.updated_at,
           (select count(*) from unnest(w) x where position(x in lower(i.title)) > 0) as hits,
           lower(concat_ws(' ', i.title, i.body, (select string_agg(c.name, ' ') from core.work_links l join frontrow.companies c on c.id = l.company_id where l.item_id = i.id))) as txt
      from core.work_items i join core.work_projects p on p.id = i.project_id
     where not i.archived and (p.space_id = any (seen) or i.recorded_by = a.code or i.fields ->> 'office_bot' = a.code
           or exists (select 1 from core.work_assignees q where q.item_id = i.id and q.person_id = a.person_id))
    union all
    select e.id, e.ends_at < now(), e.updated_at, (select count(*) from unnest(w) x where position(x in lower(e.title)) > 0),
           lower(concat_ws(' ', e.title, e.notes, e.place, (select c.name from frontrow.companies c where c.id = e.client_company_id)))
      from core.events e where e.status = 'on' and (e.space_id = any (seen) or e.recorded_by = a.code)
  ) z
  where not exists (select 1 from unnest(w) x where position(x in z.txt) = 0)
  order by z.over, z.hits desc, z.updated_at desc limit least(greatest(coalesce(p_limit, 10), 1), 50);
end $$;

-- What a person or assistant needs to know, as p_by may see it. days: how far ahead; back: how many days of finished work.
-- Entries marked personal must not be repeated where others might see them (a lock screen, a shared channel).
create or replace function core.hub_brief(p_who text default 'mk', p_by text default null, p_days int default 7, p_back int default 2) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  me record; o record; mk boolean; out jsonb; seen uuid[];
  today date := (now() at time zone 'America/New_York')::date;
  ahead int := least(greatest(coalesce(p_days, 7), 0), 60);
  since timestamptz := now() - make_interval(days => least(greatest(coalesce(p_back, 2), 0), 31));
begin
  o := core.hub_owner(p_who);
  me := core.hub_actor(coalesce(p_by, p_who));
  mk := o.agent is null and o.person_id = core.hub_mk();
  select coalesce(array_agg(s.id), '{}') into seen from core.work_spaces s where not s.archived and core.hub_sees(coalesce(p_by, p_who), s.id);

  with mine as (
    select i.id, i.title, i.closed, i.completed_at, i.priority, i.fields, i.due_at, i.due_has_time,
           core.hub_due_day(i.due_at, i.due_has_time) as due_day, p.space_id,
           (p.space_id = any (seen) or coalesce(i.recorded_by = me.code, false) or coalesce(i.fields ->> 'office_bot' = me.code, false)
            or exists (select 1 from core.work_assignees x where x.item_id = i.id and x.person_id = me.person_id)) as visible
      from core.work_items i join core.work_projects p on p.id = i.project_id join core.work_spaces s on s.id = p.space_id
     where not i.archived and not p.archived and not s.archived and i.someday_at is null
       and (exists (select 1 from core.work_assignees x where x.item_id = i.id and x.person_id = o.person_id)
            or (o.agent is not null and (i.fields ->> 'office_bot' = o.agent
                or i.project_id = (select project_id from core.office_places where key = 'home:' || o.agent))))
  ),
  v as (select * from mine where visible),
  opened as (select * from v where not closed),
  ev as (
    select e.* from core.events e
     where e.status = 'on' and e.owner_person_id = o.person_id and (e.space_id = any (seen) or e.recorded_by = me.code)
  ),
  handed as (
    select i.id, i.due_at from core.work_items i join core.work_projects p on p.id = i.project_id
     where not i.closed and not i.archived
       and (i.fields ->> 'handed_by' = coalesce(o.agent, 'mk') or (mk and i.fields ->> 'handed_by' = 'duet')
            or (o.agent is null and i.created_by = o.person_id and exists (select 1 from core.work_assignees x where x.item_id = i.id)))
       and not exists (select 1 from core.work_assignees x where x.item_id = i.id and x.person_id = o.person_id)
       and (p.space_id = any (seen) or me.code = coalesce(o.agent, 'mk') or me.acts_for = o.person_id)
  )
  select jsonb_build_object(
    'who', coalesce(o.agent, case when mk then 'mk' else (select full_name from core.people where id = o.person_id) end),
    'as_of', core.office_stamp(), 'today', today,
    'counts', jsonb_build_object('open', (select count(*) from opened), 'overdue', (select count(*) from opened where due_day < today),
      'due_today', (select count(*) from opened where due_day = today), 'no_date', (select count(*) from opened where due_day is null),
      'not_shown_to_you', (select count(*) from mine where not visible and not closed)),
    'events', coalesce((select jsonb_agg(core.hub_line(x.id) order by x.starts_at) from (select id, starts_at from ev
        where kind <> 'note' and ends_at > today::timestamp at time zone 'America/New_York'
          and starts_at < (today + ahead + 1)::timestamp at time zone 'America/New_York' order by starts_at limit 40) x), '[]'::jsonb),
    'overdue', coalesce((select jsonb_agg(core.hub_line(x.id) order by x.due_at) from (select id, due_at from opened where due_day < today order by due_at desc limit 25) x), '[]'::jsonb),
    'due_today', coalesce((select jsonb_agg(core.hub_line(x.id) order by x.due_has_time desc, x.due_at) from (select id, due_at, due_has_time from opened where due_day = today limit 40) x), '[]'::jsonb),
    'coming', coalesce((select jsonb_agg(core.hub_line(x.id) order by x.due_at) from (select id, due_at from opened where due_day > today and due_day <= today + ahead order by due_at limit 40) x), '[]'::jsonb),
    'handed_off', coalesce((select jsonb_agg(core.hub_line(x.id) || jsonb_build_object('owner', core.hub_json(x.id) -> 'owner') order by x.due_at nulls last) from (select id, due_at from handed order by due_at nulls last limit 25) x), '[]'::jsonb),
    'done', coalesce((select jsonb_agg(core.hub_line(x.id) order by x.completed_at desc) from (select id, completed_at from v where closed and completed_at >= since order by completed_at desc limit 40) x), '[]'::jsonb),
    'notes', coalesce((select jsonb_agg(core.hub_line(x.id) order by x.starts_at desc) from (select id, starts_at from ev where kind = 'note' and starts_at >= since order by starts_at desc limit 20) x), '[]'::jsonb)
  ) into out;

  -- CRM tasks assigned to a person who works in the CRM.
  if o.agent is null and (me.acts_for = o.person_id or me.person_id = o.person_id) then
    out := out || jsonb_build_object('crm', coalesce((select jsonb_agg(jsonb_build_object('title', x.name, 'day', x.day, 'status', x.status) order by x.day)
      from (select t.name, t.status, core.hub_due_day(t.due_at, t.due_has_time) as day from core.tasks t join core.lists l on l.id = t.list_id
             where l.kind = 'crm_tasks' and l.active and not t.closed and not t.gone and not t.archived and o.person_id = any (t.assignee_ids)
               and core.hub_due_day(t.due_at, t.due_has_time) <= today + ahead order by t.due_at limit 25) x), '[]'::jsonb));
  end if;

  -- What waits on MK, wherever it is, and how the team did.
  if mk then
    out := out || jsonb_build_object(
      'waiting_on_you', jsonb_build_object(
        'questions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'from', x.bot, 'ask', x.headline, 'item', x.title, 'days', x.days) order by x.days desc)
          from (select c.id, c.kind, c.bot, c.headline, i.title, floor(extract(epoch from now() - c.created_at) / 86400)::int as days
                  from core.work_comments c join core.work_items i on i.id = c.item_id join core.work_projects p on p.id = i.project_id
                 where c.kind in ('question', 'approval') and c.state = 'open' and not i.archived and (p.space_id = any (seen) or c.bot = me.code)
                 order by c.created_at limit 40) x), '[]'::jsonb),
        'items', coalesce((select jsonb_agg(core.hub_line(x.id)) from (select i.id from core.work_items i join core.work_projects p on p.id = i.project_id
                 where 'waiting-on-mk' = any (i.tags) and not i.closed and not i.archived and p.space_id = any (seen) order by i.created_at limit 40) x), '[]'::jsonb),
        'client_updates', coalesce((select jsonb_agg(jsonb_build_object('client', c.name, 'title', u.title)) from frontrow.updates u join frontrow.companies c on c.id = u.company_id where u.status = 'in_review' and not c.demo), '[]'::jsonb),
        'portfolio', coalesce((select jsonb_agg(jsonb_build_object('client', x.name, 'pieces', x.n)) from (select c.name, count(*) n from frontrow.portfolio_items f join frontrow.companies c on c.id = f.company_id
                 where f.status = 'in_review' and f.part_of is null and not c.demo group by 1) x), '[]'::jsonb),
        'answer_with', 'select core.office_answer(''<question id>'', ''<MK''''s words>'', ''duet'', ''answer|approve|deny|skip|resolve'');  items: core.hub_update(''<you>'', ''<item id>'', ''done'', ''<what MK said>'')'),
      'team', coalesce((select jsonb_agg(jsonb_build_object('code', x.code, 'name', x.name, 'last', core.hub_say(x.last, true), 'lines', x.n, 'waiting', x.waiting, 'failed', x.failed) order by x.last desc)
        from (select g.code, g.name, max(v.at) as last, count(*) n, count(*) filter (where v.status = 'waiting') waiting, count(*) filter (where v.status = 'failed') failed
                from core.agent_activity v join core.agents g on g.id = v.agent_id where v.at >= since group by 1, 2) x), '[]'::jsonb),
      'recorded', coalesce((select jsonb_object_agg(x.by, x.n) from (select coalesce(z.recorded_by, 'app') as by, count(*) n
                from (select recorded_by, created_at from core.work_items union all select recorded_by, created_at from core.events) z where z.created_at >= since group by 1) x), '{}'::jsonb));
  end if;
  return out;
end $$;

-- Every office run already reads core.agent_brief first (the office's start-of-run contract), so the hub comes with it:
-- the assistant's own entries, and MK's day for the ones who report to him.
create or replace function core.agent_brief(p_code text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare a core.agents;
begin
  a := core.agent_find(p_code);
  return jsonb_build_object(
    'agent', jsonb_build_object('code', a.code, 'name', a.name, 'title', a.title, 'team', a.team,
                                'reports_to', a.reports_to, 'status', a.status, 'client', a.client),
    'office_open', coalesce((select jsonb_agg(s.x) from (
        select x from core.office_open(a.code) x where x ->> 'type' = 'item' limit 25) s), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(x) from core.office_answers(a.code) x), '[]'::jsonb),
    'assigned', coalesce((select jsonb_agg(x order by x.due_at nulls last) from (
        select i.id, i.title, i.status, i.priority, i.due_at, p.name as project
          from core.work_assignees w
          join core.work_items i on i.id = w.item_id
          join core.work_projects p on p.id = i.project_id
         where w.person_id = a.person_id and not i.closed and not i.archived
         order by i.due_at nulls last limit 25) x), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(x order by x.at desc) from (
        select at, kind, status, summary, task_clickup_id as task, client, chat_url
          from core.agent_activity where agent_id = a.id order by at desc limit 15) x), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(x order by x.updated_at desc) from (
        select f.id, f.title, f.kind, nullif(f.client, '') as client, f.current_version as version, f.updated_at
          from core.agent_files f where f.agent_id = a.id and not f.archived order by f.updated_at desc limit 40) x), '[]'::jsonb),
    'hub', case when a.reports_to = 'mk' and core.hub_mk() is not null then core.hub_brief('mk', a.code)
                -- The others have their items above already: their events, hand-offs and counts.
                when core.hub_mk() is not null then core.hub_brief(a.code, a.code) - '{overdue,due_today,coming,done,notes}'::text[] end
  );
end $$;

-- ── Server only ─────────────────────────────────────────────────────────

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'core' and (p.proname like 'hub\_%' or p.proname = 'agent_brief') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
