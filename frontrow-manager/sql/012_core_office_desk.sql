-- 012: MKC Core — the office's desk in the Work space (where the assistants file work).
--
-- Applied to MKC-Admin on 2026-12-12 with MK's go-ahead (migration core_office_desk_012). Additive only: one small table,
-- four projects in the private Super Admin space (empty, plus five empty bot
-- home projects), and a handful of functions. Nothing existing changes, and
-- nothing here touches the ClickUp copy (007) or the Sales queue (010)
-- except that a client activity line uses the Sales queue the way Sales does.
--
-- Why: the MKC office's assistants file their work in ClickUp today, by the
-- routing map in the office's own database (Office MKP, table office_routes).
-- This file gives each of those places a home in MKC Core, so the switch is
-- a change of rows in that map, not of every assistant's playbook.
--
--   office route      ClickUp today                  MKC Core (this file)
--   request, other    SA - Digital Team › Requests    Super Admin › Digital Team · Requests
--   bot-project       Staff · Name (CODE) lists       Super Admin › Staff · Name (CODE)
--   proposal          Daily Sync (checklist lines)    Super Admin › Digital Team · Daily Sync (work_checklist)
--   report            Reports                         Super Admin › Digital Team · Reports
--   client-activity   [LOG] on a CRM account          core.task_comments + core.outbox 'note' (as Sales)
--   entity-work       the list a playbook names       the brand space's project (by id, ClickUp list id or space)
--   cleanup           Clean-up Projects               Super Admin › Digital Team · Clean-up Projects
--   run-log           Run Log (one line per run)      no item here: the office's own run log (office_runs, Office MKP)
--   waiting           tag waiting-on-mk               tag waiting-on-mk on core.work_items.tags
--
-- How the assistants reach it: they already have the Supabase connector, so
-- each route's "how" in the office map names one of these functions, run on
-- this project (MKC-Admin) with execute_sql:
--
--   core.office_file(bot, route, title, body, due, where, waiting, priority)  -> jsonb
--   core.office_update(item, bot, status, due, clear_due, waiting, note)        -> jsonb
--   core.office_note(item, bot, text)                                           -> jsonb
--   core.office_propose(bot, sync_title, line)                                  -> jsonb
--   core.office_log_client(account, bot, what)                                  -> jsonb
--   core.office_waiting(tag)                                                    -> setof jsonb
--   core.office_open(bot)                                                       -> setof jsonb
--
-- The office's own app reads and changes the same items through the office
-- door (api/core-office.js), which reads the Work space when the office says
-- its task system is MKC Core.
--
-- The office's rules hold here too: an assistant writes only in the Digital
-- Team projects, its own home project, and items an assistant filed; a
-- change to anyone else's work is a proposal (a Daily Sync line) MK approves;
-- nothing is deleted; every write goes to core.audit_log (tool 'office').
--
-- Same security model as the rest of `core`: RLS on, no policies, and the
-- functions can be run by the server (service role) only.

-- ── Where each office place lives ───────────────────────────────────────

create table if not exists core.office_places (
  -- requests | daily-sync | reports | cleanup | home:<bot code>
  key         text primary key check (key ~ '^(requests|daily-sync|reports|cleanup|home:[a-z0-9_]{2,24})$'),
  project_id  uuid not null unique references core.work_projects (id) on delete cascade,
  created_at  timestamptz not null default now()
);
comment on table core.office_places is
  'The MKC office''s places in the Work space: the Digital Team projects and each assistant''s home project.';
alter table core.office_places enable row level security;
revoke all on core.office_places from public, anon, authenticated;
grant select, insert, update, delete on core.office_places to service_role;

-- ── The projects (Super Admin, private to super admins) ─────────────────
-- clickup_list_id names the ClickUp list each one stands in for, so the
-- Work space's import can bring the open ClickUp items over at the switch.

do $$
declare
  sa uuid;
  req jsonb := '[{"name":"not started","type":"open","color":"#87909e"},{"name":"in progress","type":"active","color":"#5f55ee"},{"name":"in review","type":"done","color":"#ee5e99"},{"name":"completed","type":"closed","color":"#008844"}]';
  tsk jsonb := '[{"name":"to do","type":"open","color":"#87909e"},{"name":"in progress","type":"active","color":"#5f55ee"},{"name":"waiting","type":"active","color":"#f76808"},{"name":"in review","type":"done","color":"#ee5e99"},{"name":"done","type":"closed","color":"#008844"}]';
  p record;
  pid uuid;
begin
  select id into sa from core.work_spaces where slug = 'super-admin';
  if sa is null then raise exception 'The Super Admin space is missing (sql/009).'; end if;
  for p in
    select * from (values
      ('requests',   'Digital Team · Requests',          'requests', req, '1600400000011903', 'Work MK asks the assistants for that outlives the chat.', 100),
      ('daily-sync', 'Digital Team · Daily Sync',        'requests', req, '1600400000011899', 'One item per check-in; each line is a change MK approves.', 101),
      ('reports',    'Digital Team · Reports',           'requests', req, '1600400000012089', 'Deliverables for MK to review.', 102),
      ('cleanup',    'Digital Team · Clean-up Projects', 'tasks',    tsk, '1600400000011901', 'Clean-up projects for the digital team.', 103),
      ('home:cos',       'Staff · Rowan (COS)',          'tasks',    tsk, '1600400000012088', 'Rowan''s ongoing projects and open items.', 110),
      ('home:tech',      'Staff · Theo (TECH)',          'tasks',    tsk, '1600400000012099', 'Theo''s ongoing projects and open items.', 111),
      ('home:relations', 'Staff · Reese (RELATIONS)',    'tasks',    tsk, '1600400000012092', 'Reese''s ongoing projects and open items.', 112),
      ('home:acct',      'Staff · Avery (ACCT)',         'tasks',    tsk, '1600400000012091', 'Avery''s ongoing projects and open items.', 113),
      ('home:creative',  'Staff · Iris (creative)',      'tasks',    tsk, '1600400000012042', 'Iris''s ongoing projects and open items.', 114)
    ) as v(key, name, kind, statuses, list_id, description, sort)
  loop
    if exists (select 1 from core.office_places where key = p.key) then continue; end if;
    select id into pid from core.work_projects where clickup_list_id = p.list_id;
    if pid is null then
      insert into core.work_projects (space_id, name, kind, statuses, description, clickup_list_id, sort)
      values (sa, p.name, p.kind, p.statuses, p.description, p.list_id, p.sort)
      returning id into pid;
    end if;
    insert into core.office_places (key, project_id) values (p.key, pid);
  end loop;
end $$;

-- ── Small helpers ───────────────────────────────────────────────────────

-- An assistant's code: lower case, 2 to 24 letters, digits or _.
create or replace function core.office_bot(p_bot text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if p_bot is null or lower(trim(p_bot)) !~ '^[a-z0-9_]{2,24}$' then
    raise exception 'office: % is not an assistant code', coalesce(p_bot, 'null');
  end if;
  return lower(trim(p_bot));
end $$;

-- "12/12/2026 | 7:05 AM" in New York, as the CRM's activity lines have it.
create or replace function core.office_stamp(p_at timestamptz default now()) returns text
language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'America/New_York', 'MM/DD/YYYY | FMHH12:MI AM');
$$;

-- The project's statuses (its own, else the template the app uses).
create or replace function core.office_statuses(p_project uuid) returns jsonb
language sql stable set search_path = '' as $$
  select case when jsonb_typeof(p.statuses) = 'array' and jsonb_array_length(p.statuses) > 0 then p.statuses
    else '[{"name":"to do","type":"open"},{"name":"in progress","type":"active"},{"name":"waiting","type":"active"},{"name":"in review","type":"done"},{"name":"done","type":"closed"}]'::jsonb end
  from core.work_projects p where p.id = p_project;
$$;

-- The home project of an assistant, made the first time it is needed.
create or replace function core.office_home(p_bot text) returns uuid
language plpgsql set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  pid uuid;
  sa uuid;
begin
  select project_id into pid from core.office_places where key = 'home:' || b;
  if pid is not null then return pid; end if;
  select id into sa from core.work_spaces where slug = 'super-admin';
  insert into core.work_projects (space_id, name, kind, statuses, description, sort)
  values (sa, 'Staff · ' || upper(b), 'tasks', '[]'::jsonb, 'Ongoing projects and open items of the assistant ' || upper(b) || '.', 120)
  returning id into pid;
  update core.work_projects set statuses = core.office_statuses(pid) where id = pid;
  insert into core.office_places (key, project_id) values ('home:' || b, pid);
  return pid;
end $$;

-- Whether an assistant may change an item: it is in an office place, or an assistant filed it.
create or replace function core.office_may_change(p_item uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from core.work_items i
    where i.id = p_item and not i.archived
      and (i.project_id in (select project_id from core.office_places) or i.fields ? 'office_bot')
  );
$$;

-- One item in the shape the functions answer with.
create or replace function core.office_item_json(p_item uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', i.id, 'title', i.title, 'status', i.status, 'closed', i.closed,
    'due', case when i.due_at is null then null else to_char(i.due_at at time zone 'America/New_York', 'YYYY-MM-DD') end,
    'priority', i.priority, 'tags', to_jsonb(i.tags),
    'project', p.name, 'space', s.slug,
    'bot', i.fields ->> 'office_bot', 'route', i.fields ->> 'office_route',
    'waiting', 'waiting-on-mk' = any (i.tags)
  )
  from core.work_items i join core.work_projects p on p.id = i.project_id join core.work_spaces s on s.id = p.space_id
  where i.id = p_item;
$$;

-- ── Filing an item ──────────────────────────────────────────────────────

create or replace function core.office_file(
  p_bot text,
  p_route text,
  p_title text,
  p_body text default '',
  p_due date default null,
  p_where text default null,
  p_waiting boolean default false,
  p_priority text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  r text := lower(trim(coalesce(p_route, '')));
  pid uuid;
  st jsonb;
  t text := regexp_replace(trim(coalesce(p_title, '')), '\s+', ' ', 'g');
  prefix text := upper(b) || ' · ';
  item uuid;
begin
  if r in ('request', 'other') then
    select project_id into pid from core.office_places where key = 'requests';
  elsif r = 'report' then
    select project_id into pid from core.office_places where key = 'reports';
  elsif r = 'cleanup' then
    select project_id into pid from core.office_places where key = 'cleanup';
  elsif r = 'bot-project' then
    pid := core.office_home(b);
  elsif r = 'entity-work' then
    -- A Work space project by id, by the ClickUp list it came from, or a brand space's task project.
    if p_where ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select id into pid from core.work_projects where id = p_where::uuid and not archived;
    elsif p_where ~ '^[0-9]{6,20}$' then
      select id into pid from core.work_projects where clickup_list_id = p_where and not archived;
    elsif p_where ~ '^[a-z0-9-]{2,40}$' then
      select p.id into pid from core.work_projects p join core.work_spaces s on s.id = p.space_id
        where s.slug = p_where and not s.archived and not p.archived and p.kind = 'tasks'
        order by p.sort, p.created_at limit 1;
    end if;
    if pid is null then
      raise exception 'office: no Work space project for "%"; file it with route request and say which space it belongs in', coalesce(p_where, '');
    end if;
  elsif r = 'proposal' then
    raise exception 'office: a proposal is a Daily Sync line; use core.office_propose';
  elsif r = 'client-activity' then
    raise exception 'office: client activity is a line on the account; use core.office_log_client';
  elsif r in ('run-log', 'waiting') then
    raise exception 'office: route % makes no item', r;
  else
    raise exception 'office: unknown route "%"', r;
  end if;
  if pid is null then raise exception 'office: the place for route % is missing (sql/012)', r; end if;

  if t = '' then raise exception 'office: an item needs a title'; end if;
  if upper(left(t, length(prefix))) <> upper(prefix) then t := prefix || t; end if;
  t := left(t, 300);
  if p_priority is not null and p_priority not in ('urgent', 'high', 'normal', 'low') then
    raise exception 'office: priority must be urgent, high, normal or low';
  end if;

  -- The same open item filed again within a day (a retried run) is the same item.
  select id into item from core.work_items
    where project_id = pid and title = t and not closed and not archived and created_at > now() - interval '1 day'
    order by created_at desc limit 1;
  if item is not null then
    return core.office_item_json(item) || jsonb_build_object('already', true);
  end if;

  st := core.office_statuses(pid) -> 0;
  insert into core.work_items (project_id, title, body, status, status_type, closed, priority, due_at, due_has_time, tags, fields, source)
  values (pid, t, left(coalesce(p_body, ''), 20000), st ->> 'name', coalesce(st ->> 'type', 'open'), false, p_priority,
          case when p_due is null then null else (p_due::text || 'T12:00:00Z')::timestamptz end, false,
          case when p_waiting then array['waiting-on-mk'] else '{}'::text[] end,
          jsonb_build_object('office_bot', b, 'office_route', r), 'native')
  returning id into item;

  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.file', 'work_item', item::text, jsonb_build_object('actor_type', 'assistant', 'bot', b, 'route', r, 'title', t));
  return core.office_item_json(item);
end $$;

-- ── Changing an item ────────────────────────────────────────────────────

create or replace function core.office_update(
  p_item uuid,
  p_bot text,
  p_status text default null,
  p_due date default null,
  p_clear_due boolean default false,
  p_waiting boolean default null,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  i record;
  st jsonb;
  changed text[] := '{}';
begin
  select * into i from core.work_items where id = p_item for update;
  if not found then raise exception 'office: no such item'; end if;
  if not core.office_may_change(p_item) then
    raise exception 'office: that item is not the office''s; propose the change on the Daily Sync instead';
  end if;
  if p_status is not null then
    select s into st from jsonb_array_elements(core.office_statuses(i.project_id)) s
      where lower(s ->> 'name') = lower(trim(p_status)) limit 1;
    if st is null then
      raise exception 'office: "%" is not a status there; its statuses are %', p_status,
        (select string_agg(s ->> 'name', ', ') from jsonb_array_elements(core.office_statuses(i.project_id)) s);
    end if;
    update core.work_items set status = st ->> 'name', status_type = st ->> 'type',
      closed = (st ->> 'type') = 'closed',
      completed_at = case when (st ->> 'type') = 'closed' then coalesce(completed_at, now()) else null end
    where id = p_item;
    changed := array_append(changed, 'status');
  end if;
  if p_clear_due then
    update core.work_items set due_at = null, due_has_time = false where id = p_item;
    changed := array_append(changed, 'due');
  elsif p_due is not null then
    update core.work_items set due_at = (p_due::text || 'T12:00:00Z')::timestamptz, due_has_time = false where id = p_item;
    changed := array_append(changed, 'due');
  end if;
  if p_waiting is true then
    update core.work_items set tags = array_append(array_remove(tags, 'waiting-on-mk'), 'waiting-on-mk') where id = p_item;
    changed := array_append(changed, 'waiting');
  elsif p_waiting is false then
    update core.work_items set tags = array_remove(tags, 'waiting-on-mk') where id = p_item;
    changed := array_append(changed, 'waiting');
  end if;
  if nullif(trim(coalesce(p_note, '')), '') is not null then
    insert into core.work_comments (item_id, author_name, body) values (p_item, upper(b) || ' (AI assistant)', left(trim(p_note), 10000));
    changed := array_append(changed, 'note');
  end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.update', 'work_item', p_item::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'changed', to_jsonb(changed), 'status', p_status, 'due', p_due, 'waiting', p_waiting));
  return core.office_item_json(p_item) || jsonb_build_object('changed', to_jsonb(changed));
end $$;

create or replace function core.office_note(p_item uuid, p_bot text, p_text text) returns jsonb
language sql security definer set search_path = '' as $$
  select core.office_update(p_item, p_bot, p_note => p_text);
$$;

-- ── A proposal: one line on a Daily Sync item ───────────────────────────
-- p_sync_title names the check-in, as the Daily Sync tasks are named today
-- ("Midday sweep · Fri Dec 12"). The item is made the first time.

create or replace function core.office_propose(p_bot text, p_sync_title text, p_line text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  pid uuid;
  t text := left(regexp_replace(trim(coalesce(p_sync_title, '')), '\s+', ' ', 'g'), 300);
  line text := left(regexp_replace(trim(coalesce(p_line, '')), '\s+', ' ', 'g'), 500);
  item uuid;
  st jsonb;
  cl uuid;
begin
  if t = '' or line = '' then raise exception 'office: a proposal needs the check-in''s title and a line'; end if;
  select project_id into pid from core.office_places where key = 'daily-sync';
  if pid is null then raise exception 'office: the Daily Sync project is missing (sql/012)'; end if;
  select id into item from core.work_items
    where project_id = pid and title = t and not closed and not archived and created_at > now() - interval '2 days'
    order by created_at desc limit 1;
  if item is null then
    st := core.office_statuses(pid) -> 0;
    insert into core.work_items (project_id, title, status, status_type, tags, fields, source)
    values (pid, t, st ->> 'name', coalesce(st ->> 'type', 'open'), array['sync'], jsonb_build_object('office_bot', b, 'office_route', 'proposal'), 'native')
    returning id into item;
  end if;
  select id into cl from core.work_checklist where item_id = item and lower(body) = lower(line) limit 1;
  if cl is null then
    insert into core.work_checklist (item_id, body, sort)
    values (item, line, coalesce((select max(sort) + 1 from core.work_checklist where item_id = item), 0))
    returning id into cl;
    insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
    values (null, 'office', 'office.propose', 'work_item', item::text, jsonb_build_object('actor_type', 'assistant', 'bot', b, 'line', line));
  end if;
  return core.office_item_json(item) || jsonb_build_object('line_id', cl, 'line', line);
end $$;

-- ── Client activity: a [LOG] line on a CRM account ──────────────────────
-- Saved in MKC Core first and queued for ClickUp, the way Sales saves a note
-- (sql/010), so the old CRM shows it too.

create or replace function core.office_log_client(p_account text, p_bot text, p_what text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  what text := left(regexp_replace(trim(coalesce(p_what, '')), '[\s|—]+', ' ', 'g'), 300);
  acc record;
  n int;
  cid text := 'core:' || gen_random_uuid()::text;
  line text;
begin
  if what = '' then raise exception 'office: an activity line needs what happened'; end if;
  select count(*) into n from core.tasks t join core.lists l on l.id = t.list_id
    where l.kind = 'crm_accounts' and not t.gone and (t.clickup_id = p_account or lower(t.name) = lower(trim(p_account)));
  if n = 0 then raise exception 'office: no CRM account "%"; a new account is a proposal MK approves', p_account; end if;
  if n > 1 then raise exception 'office: more than one CRM account is called "%"; give its id', p_account; end if;
  select t.* into acc from core.tasks t join core.lists l on l.id = t.list_id
    where l.kind = 'crm_accounts' and not t.gone and (t.clickup_id = p_account or lower(t.name) = lower(trim(p_account)));
  line := '[LOG] ' || what || ' — ' || upper(b) || ' (AI assistant) | ' || core.office_stamp();
  insert into core.task_comments (clickup_comment_id, task_id, author_name, body, posted_at, is_log, log_what, log_who, log_ai, log_when, synced_at)
  values (cid, acc.id, upper(b) || ' (AI assistant)', line, now(), true, what, upper(b), true, core.office_stamp(), now());
  insert into core.outbox (task_id, change, payload) values (acc.id, 'note', jsonb_build_object('text', line, 'comment_id', cid));
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.log', 'task', acc.clickup_id, jsonb_build_object('actor_type', 'assistant', 'bot', b, 'text', left(line, 300)));
  return jsonb_build_object('account', acc.name, 'account_id', acc.clickup_id, 'line', line, 'queued', true);
end $$;

-- ── Reads ───────────────────────────────────────────────────────────────

-- Everything open marked as waiting on MK: Work space items, and copied ClickUp items still carrying the tag.
create or replace function core.office_waiting(p_tag text default 'waiting-on-mk') returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select core.office_item_json(i.id) || jsonb_build_object('source', 'core')
  from core.work_items i join core.work_projects p on p.id = i.project_id
  where p_tag = any (i.tags) and not i.closed and not i.archived and not p.archived
  union all
  select jsonb_build_object('id', t.clickup_id, 'title', t.name, 'status', t.status, 'closed', t.closed,
           'due', case when t.due_at is null then null else to_char(t.due_at at time zone 'America/New_York', 'YYYY-MM-DD') end,
           'project', l.name, 'source', 'clickup', 'url', t.url, 'waiting', true)
  from core.tasks t join core.lists l on l.id = t.list_id
  where p_tag = any (t.tags) and not t.closed and not t.gone and not t.archived;
$$;

-- An assistant's open items: its home project and what it filed elsewhere.
create or replace function core.office_open(p_bot text) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select core.office_item_json(i.id)
  from core.work_items i
  where not i.closed and not i.archived
    and (i.fields ->> 'office_bot' = core.office_bot(p_bot)
         or i.project_id = (select project_id from core.office_places where key = 'home:' || core.office_bot(p_bot)))
  order by i.due_at nulls last, i.created_at;
$$;

-- ── Who may run them: the server only ───────────────────────────────────

do $$
declare f text;
begin
  foreach f in array array[
    'core.office_bot(text)', 'core.office_stamp(timestamptz)', 'core.office_statuses(uuid)', 'core.office_home(text)',
    'core.office_may_change(uuid)', 'core.office_item_json(uuid)',
    'core.office_file(text,text,text,text,date,text,boolean,text)',
    'core.office_update(uuid,text,text,date,boolean,boolean,text)', 'core.office_note(uuid,text,text)',
    'core.office_propose(text,text,text)', 'core.office_log_client(text,text,text)',
    'core.office_waiting(text)', 'core.office_open(text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
