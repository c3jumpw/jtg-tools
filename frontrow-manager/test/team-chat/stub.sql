-- Stand-ins for what sql/051 needs, with invented people. Never the live project.
create schema core; create schema frontrow;
create table core.people (id uuid primary key default gen_random_uuid(), email text not null, full_name text not null, active boolean not null default true);
create table core.person_profiles (person_id uuid primary key, known_as text);
create table core.tool_access (person_id uuid not null references core.people(id), tool text not null, role text not null, created_at timestamptz not null default now(), primary key (person_id, tool));
create table core.audit_log (id bigint generated always as identity primary key, at timestamptz not null default now(), actor_person_id uuid, tool text not null, action text not null, entity text, entity_id text, detail jsonb not null default '{}');
create table core.agents (id uuid primary key default gen_random_uuid(), code text unique, name text, title text not null default '', status text not null default 'active', platform text not null default 'claude_project', person_id uuid, acts_for uuid);
create table core.work_items (id uuid primary key default gen_random_uuid(), title text, status text default 'to do');
create table core.lists (id uuid primary key default gen_random_uuid(), kind text);
create table core.tasks (id uuid primary key default gen_random_uuid(), list_id uuid, name text);
create table frontrow.companies (id uuid primary key default gen_random_uuid(), name text, demo boolean default false);
create table core.notifications (id uuid primary key default gen_random_uuid(), person_id uuid not null, kind text not null, title text not null check (char_length(title) <= 120), body text not null default '' check (char_length(body) <= 300), url text not null default '', created_at timestamptz not null default now(), shown_at timestamptz, ready_at timestamptz not null default now(), sent_at timestamptz, from_code text);
alter table core.notifications add constraint notifications_kind_check check (kind in ('input', 'work', 'due', 'meeting', 'inbox', 'requests', 'calendar', 'test'));
create function core.hub_mk() returns uuid language sql stable set search_path = '' as $$ select acts_for from core.agents where code = 'duet'; $$;
create function core.office_bot(p_bot text) returns text language plpgsql immutable set search_path = '' as $$ begin
  if p_bot is null or lower(trim(p_bot)) !~ '^[a-z0-9_]{2,24}$' then raise exception 'office: % is not an assistant code', coalesce(p_bot, 'null'); end if; return lower(trim(p_bot)); end $$;
grant usage on schema core, frontrow to service_role;

insert into core.people (id, email, full_name) values
  ('00000000-0000-4000-8000-000000000001', 'boss@example.com', 'Mo Kane'),
  ('00000000-0000-4000-8000-000000000002', 'dana@example.com', 'Dana Ortiz'),
  ('00000000-0000-4000-8000-000000000003', 'lee@example.com', 'Lee Park'),
  ('00000000-0000-4000-8000-000000000011', 'duet@assistants.mkc.invalid', 'Duet (assistant)'),
  ('00000000-0000-4000-8000-000000000012', 'tech@assistants.mkc.invalid', 'Theo (assistant)'),
  ('00000000-0000-4000-8000-000000000013', 'relay@assistants.mkc.invalid', 'Pam (assistant)'),
  ('00000000-0000-4000-8000-000000000014', 'inbox@assistants.mkc.invalid', 'Wren (assistant)');
insert into core.agents (code, name, status, platform, person_id, acts_for) values
  ('duet', 'Duet', 'active', 'duet', '00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001'),
  ('tech', 'Theo', 'active', 'claude_project', '00000000-0000-4000-8000-000000000012', null),
  ('relay', 'Pam', 'active', 'grok', '00000000-0000-4000-8000-000000000013', null),
  ('inbox', 'Wren', 'paused', 'claude_scheduled', '00000000-0000-4000-8000-000000000014', null);
insert into core.tool_access (person_id, tool, role) values
  ('00000000-0000-4000-8000-000000000001', 'frontrow', 'super_admin'), ('00000000-0000-4000-8000-000000000002', 'frontrow', 'manager');
insert into frontrow.companies (name) values ('Brightside Dental Group'), ('Small Oaks Cafe, LLC'), ('Zed');
insert into core.lists (kind) values ('crm_accounts'), ('crm_leads');
insert into core.tasks (list_id, name) select id, case kind when 'crm_accounts' then 'Le Pont Bistro' else 'Only A Lead' end from core.lists;
