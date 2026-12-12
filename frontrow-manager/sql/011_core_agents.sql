-- 011_core_agents.sql — MKC Core: the digital team's accounts, activity record and files
--
-- Applied to MKC-Admin on 2026-12-12 with MK's go-ahead (migration core_agents_008). Adds only.
-- Nothing existing is changed.
--
--   core.agents              one account per bot (Pia, Sloane, Avery, Theo, Reese, Iris, ...),
--                            all on the Digital Team (team = 'digital')
--   core.agent_activity      one line per piece of work: who, what, which task, link to the chat.
--                            Replaces the ClickUp Run Log.
--   core.agent_files         a file record: per agent, optionally per client; strategies,
--                            playbooks, reports, deliverables, references, drafts
--   core.agent_file_versions every saved version of a file (text body, a stored file or a link)
--   storage bucket agent-files  private; paths agents/<code>/<client or mkc>/<file id>/v<n>-<name>
--
-- Agents write from their Claude chats with the Supabase connector, only through these functions:
--   core.agent_log(code, kind, summary, task?, client?, chat_url?, status?, detail?)  -> activity id
--   core.agent_save_file(code, title, kind, body?, client?, link?, note?, chat_url?, storage_path?)
--                                                                          -> file id, version
--   core.agent_brief(code)       -> the agent's profile, latest activity and files (read at the start of a chat)
--   core.agent_register(code, name, title, reports_to, ...)  -> adds or updates an account (bring-in)
-- Every write also goes into core.audit_log with tool 'agent'.
--
-- No browser or anon access: RLS on, privileges only for service_role (and the owner).
-- VERSION HISTORY
--   v1  2026-12-12  Initial version, applied.

create table if not exists core.agents (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_]{2,24}$'),
  name text not null check (length(name) between 1 and 60),
  title text not null default '' check (length(title) <= 120),
  team text not null default 'digital' check (team in ('digital')),
  reports_to text not null default 'mk' check (reports_to ~ '^[a-z0-9_]{2,24}$'),
  status text not null default 'active' check (status in ('building', 'onboarding', 'active', 'paused', 'retired')),
  platform text not null default 'claude_project' check (length(platform) <= 40),
  claude_project_url text check (claude_project_url is null or claude_project_url ~ '^https://'),
  client text check (client is null or length(client) <= 120),
  notes text not null default '' check (length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists core.agent_activity (
  id bigint generated always as identity primary key,
  agent_id uuid not null references core.agents(id) on delete restrict,
  at timestamptz not null default now(),
  kind text not null check (kind in ('run', 'work', 'decision', 'file', 'strategy', 'note')),
  status text not null default 'ok' check (status in ('ok', 'waiting', 'failed')),
  summary text not null check (length(summary) between 1 and 500),
  task_clickup_id text check (task_clickup_id is null or task_clickup_id ~ '^[A-Za-z0-9_-]{5,20}$'),
  client text check (client is null or length(client) <= 120),
  chat_url text check (chat_url is null or chat_url ~ '^https://'),
  file_id uuid,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists agent_activity_agent_at on core.agent_activity (agent_id, at desc);
create index if not exists agent_activity_at on core.agent_activity (at desc);

create table if not exists core.agent_files (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references core.agents(id) on delete restrict,
  client text not null default '' check (length(client) <= 120),
  title text not null check (length(title) between 1 and 200),
  kind text not null check (kind in ('strategy', 'playbook', 'report', 'deliverable', 'reference', 'draft')),
  current_version int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists agent_files_one_title on core.agent_files (agent_id, lower(client), lower(title));

create table if not exists core.agent_file_versions (
  id bigint generated always as identity primary key,
  file_id uuid not null references core.agent_files(id) on delete restrict,
  version int not null,
  body text check (body is null or length(body) <= 200000),
  storage_path text check (storage_path is null or storage_path ~ '^agents/[a-z0-9_]{2,24}/'),
  link text check (link is null or link ~ '^https://'),
  note text not null default '' check (length(note) <= 500),
  chat_url text check (chat_url is null or chat_url ~ '^https://'),
  created_at timestamptz not null default now(),
  unique (file_id, version),
  check (body is not null or storage_path is not null or link is not null)
);

alter table core.agent_activity drop constraint if exists agent_activity_file_fk;
alter table core.agent_activity add constraint agent_activity_file_fk foreign key (file_id) references core.agent_files(id) on delete set null;

-- Same housekeeping as the other core tables.
drop trigger if exists agents_updated_at on core.agents;
create trigger agents_updated_at before update on core.agents for each row execute function core.set_updated_at();
drop trigger if exists agent_files_updated_at on core.agent_files;
create trigger agent_files_updated_at before update on core.agent_files for each row execute function core.set_updated_at();

alter table core.agents enable row level security;
alter table core.agent_activity enable row level security;
alter table core.agent_files enable row level security;
alter table core.agent_file_versions enable row level security;
revoke all on core.agents, core.agent_activity, core.agent_files, core.agent_file_versions from public, anon, authenticated;
grant select, insert, update on core.agents, core.agent_activity, core.agent_files, core.agent_file_versions to service_role;

-- The private file store.
insert into storage.buckets (id, name, public, file_size_limit)
values ('agent-files', 'agent-files', false, 26214400)
on conflict (id) do nothing;

/* ---------- functions ---------- */

create or replace function core.agent_find(p_code text) returns core.agents
language plpgsql stable set search_path = '' as $$
declare a core.agents;
begin
  select * into a from core.agents where code = lower(trim(coalesce(p_code, '')));
  if a.id is null then raise exception 'No agent with the code "%". Ask MK to add it in the office.', p_code; end if;
  if a.status = 'retired' then raise exception 'Agent "%" is retired.', a.code; end if;
  return a;
end $$;

create or replace function core.agent_log(
  p_code text, p_kind text, p_summary text,
  p_task text default null, p_client text default null, p_chat_url text default null,
  p_status text default 'ok', p_detail jsonb default '{}'::jsonb
) returns bigint
language plpgsql set search_path = '' as $$
declare a core.agents; new_id bigint;
begin
  a := core.agent_find(p_code);
  insert into core.agent_activity (agent_id, kind, status, summary, task_clickup_id, client, chat_url, detail)
  values (a.id, lower(trim(p_kind)), lower(trim(coalesce(p_status, 'ok'))), trim(p_summary),
          nullif(trim(coalesce(p_task, '')), ''), nullif(trim(coalesce(p_client, '')), ''),
          nullif(trim(coalesce(p_chat_url, '')), ''), coalesce(p_detail, '{}'::jsonb))
  returning id into new_id;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'agent', 'agent.' || lower(trim(p_kind)), 'agent_activity', new_id::text,
          jsonb_build_object('actor_type', 'agent', 'agent', a.code, 'summary', left(trim(p_summary), 300)));
  return new_id;
end $$;

create or replace function core.agent_save_file(
  p_code text, p_title text, p_kind text,
  p_body text default null, p_client text default null, p_link text default null,
  p_note text default '', p_chat_url text default null, p_storage_path text default null
) returns table (file_id uuid, version int)
language plpgsql set search_path = '' as $$
#variable_conflict use_column
declare a core.agents; f core.agent_files; v int; aid bigint; cl text := trim(coalesce(p_client, ''));
begin
  a := core.agent_find(p_code);
  if p_storage_path is not null and p_storage_path !~ ('^agents/' || a.code || '/') then
    raise exception 'A stored file must sit under agents/%/.', a.code;
  end if;
  select * into f from core.agent_files x
   where x.agent_id = a.id and lower(x.client) = lower(cl) and lower(x.title) = lower(trim(p_title));
  if f.id is null then
    insert into core.agent_files (agent_id, client, title, kind) values (a.id, cl, trim(p_title), lower(trim(p_kind)))
    returning * into f;
  end if;
  v := f.current_version + 1;
  insert into core.agent_file_versions (file_id, version, body, storage_path, link, note, chat_url)
  values (f.id, v, p_body, nullif(trim(coalesce(p_storage_path, '')), ''), nullif(trim(coalesce(p_link, '')), ''),
          left(coalesce(p_note, ''), 500), nullif(trim(coalesce(p_chat_url, '')), ''));
  update core.agent_files set current_version = v, kind = lower(trim(p_kind)), archived = false where id = f.id;
  aid := core.agent_log(a.code, case when lower(trim(p_kind)) in ('strategy', 'playbook') then 'strategy' else 'file' end,
    left(format('Saved %s "%s" v%s%s', lower(trim(p_kind)), trim(p_title), v, case when cl <> '' then ' for ' || cl else '' end), 500),
    null, nullif(cl, ''), p_chat_url, 'ok', jsonb_build_object('file_id', f.id, 'version', v));
  update core.agent_activity set file_id = f.id where id = aid;
  return query select f.id, v;
end $$;

create or replace function core.agent_brief(p_code text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare a core.agents;
begin
  a := core.agent_find(p_code);
  return jsonb_build_object(
    'agent', jsonb_build_object('code', a.code, 'name', a.name, 'title', a.title, 'team', a.team,
                                'reports_to', a.reports_to, 'status', a.status, 'client', a.client),
    'activity', coalesce((select jsonb_agg(x order by x.at desc) from (
        select at, kind, status, summary, task_clickup_id as task, client, chat_url
          from core.agent_activity where agent_id = a.id order by at desc limit 15) x), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(x order by x.updated_at desc) from (
        select f.id, f.title, f.kind, nullif(f.client, '') as client, f.current_version as version, f.updated_at
          from core.agent_files f where f.agent_id = a.id and not f.archived order by f.updated_at desc limit 40) x), '[]'::jsonb)
  );
end $$;

create or replace function core.agent_register(
  p_code text, p_name text, p_title text default '', p_reports_to text default 'mk',
  p_status text default 'onboarding', p_platform text default 'claude_project',
  p_claude_project_url text default null, p_client text default null
) returns uuid
language plpgsql set search_path = '' as $$
declare new_id uuid; c text := lower(trim(p_code));
begin
  insert into core.agents (code, name, title, reports_to, status, platform, claude_project_url, client)
  values (c, trim(p_name), coalesce(trim(p_title), ''), lower(trim(coalesce(p_reports_to, 'mk'))), lower(trim(p_status)),
          coalesce(nullif(trim(p_platform), ''), 'claude_project'), nullif(trim(coalesce(p_claude_project_url, '')), ''),
          nullif(trim(coalesce(p_client, '')), ''))
  on conflict (code) do update set name = excluded.name, title = excluded.title, reports_to = excluded.reports_to,
    status = excluded.status, platform = excluded.platform,
    claude_project_url = coalesce(excluded.claude_project_url, core.agents.claude_project_url),
    client = coalesce(excluded.client, core.agents.client)
  returning id into new_id;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'agent', 'agent.register', 'agent', new_id::text, jsonb_build_object('actor_type', 'agent', 'agent', c));
  return new_id;
end $$;

revoke all on function core.agent_find(text) from public, anon, authenticated;
revoke all on function core.agent_log(text, text, text, text, text, text, text, jsonb) from public, anon, authenticated;
revoke all on function core.agent_save_file(text, text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function core.agent_brief(text) from public, anon, authenticated;
revoke all on function core.agent_register(text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function core.agent_find(text), core.agent_log(text, text, text, text, text, text, text, jsonb),
  core.agent_save_file(text, text, text, text, text, text, text, text, text), core.agent_brief(text),
  core.agent_register(text, text, text, text, text, text, text, text) to service_role;

/* ---------- the team today ---------- */
insert into core.agents (code, name, title, reports_to, status) values
  ('pa', 'Pia', 'Personal assistant', 'mk', 'active'),
  ('ea', 'Sloane', 'Executive assistant', 'mk', 'active'),
  ('acct', 'Avery', 'Accounting assistant', 'ea', 'active'),
  ('tech', 'Theo', 'Technical assistant', 'ea', 'active'),
  ('relations', 'Reese', 'Relations assistant', 'ea', 'active'),
  ('creative', 'Iris', 'Creative & marketing designer (AmChar)', 'ea', 'onboarding')
on conflict (code) do nothing;
