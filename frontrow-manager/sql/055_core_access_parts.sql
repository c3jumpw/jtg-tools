-- MKC Core: access switches, one for each part of MKC Core (MK, Dec 27, 2026).
--
-- Which parts of MKC Core someone may open: Tasks, CRM, Clients, Gemini. The
-- role in core.tool_access still decides what they may do there, and both have
-- to say yes. Team Chat keeps its own switch (sql/051). Read by lib/parts.js,
-- changed by super admins on the Team page (lib/switches.js).
--
--   * Closed by default. No row, or false: that part is off for them.
--   * Super admins open everything, whatever their row says.
--   * Nobody loses anything today: everyone with a role gets a row with all
--     of it on, and so does every assistant that works here now (Gemini
--     aside, which they never use in MKC Core). A bot outside Claude has a
--     key instead, and the key says what it opens, so it gets no row.
--
-- The assistants' own functions ask too: the office and hub functions need
-- Tasks, the CRM's (a line on an account, an email) CRM, and statements and
-- naming a client Clients. They reach the database with full rights, so for
-- them a switch is a rule their functions keep, not a lock.
--
-- Additive: one table, two functions, and a check put into functions that are
-- there already. Their own words don't change: each is read from the database,
-- one line is swapped, and it is saved back, so a function changed since keeps
-- its changes. The whole file stops, changing nothing, if a line isn't found.
--
-- To undo: run the last block below ("UNDO"), then put the version before
-- this one of MKC Core live. Without the table every switch counts as on.

create table if not exists core.access_parts (
  person_id uuid primary key references core.people (id) on delete cascade,
  tasks boolean not null default false,
  crm boolean not null default false,
  clients boolean not null default false,
  gemini boolean not null default false,
  set_by uuid references core.people (id) on delete set null,
  set_at timestamptz not null default now()
);
comment on table core.access_parts is
  'Which parts of MKC Core a person or an assistant opens (sql/055). No row means none. Super admins open everything. Team Chat''s switch is in core.tool_access.';
alter table core.access_parts enable row level security;
revoke all on core.access_parts from public, anon, authenticated;
grant select, insert, update, delete on core.access_parts to service_role;

-- Everyone as they are today.
insert into core.access_parts (person_id, tasks, crm, clients, gemini)
select person_id, true, true, true, true from core.tool_access where tool = 'frontrow'
on conflict (person_id) do nothing;
insert into core.access_parts (person_id, tasks, crm, clients)
select person_id, true, true, true from core.agents where person_id is not null and status <> 'retired' and platform <> 'grok'
on conflict (person_id) do nothing;

/* Whether a part is on for an assistant. */
create or replace function core.agent_opens(p_code text, p_part text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select case lower(p_part) when 'tasks' then s.tasks when 'crm' then s.crm when 'clients' then s.clients when 'gemini' then s.gemini end
    from core.agents a join core.access_parts s on s.person_id = a.person_id where a.code = lower(trim(p_code))), false);
$$;

/* The assistant's code, as core.office_bot gives it, if this part is on for it. */
create or replace function core.agent_gate(p_code text, p_part text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare b text := core.office_bot(p_code);
begin
  if not core.agent_opens(b, p_part) then
    raise exception 'access: % isn''t switched on for %. A super admin can switch it on in MKC Core, Team.', initcap(p_part), b using errcode = 'PT403';
  end if;
  return b;
end $$;
revoke all on function core.agent_opens(text, text), core.agent_gate(text, text) from public, anon, authenticated;
grant execute on function core.agent_opens(text, text), core.agent_gate(text, text) to service_role;

/* The check, put into the functions the assistants use. */
do $$
declare t record; f oid; def text; done text;
begin
  for t in select * from (values
    -- function, the line to find, the line it becomes
    ('office_home',            'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_file',            'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_call',            'core.office_bot(p_code)', 'core.agent_gate(p_code, ''tasks'')'),
    ('office_post',            'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_open',            'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_update',          'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_ack_answer',      'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_answers',         'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_propose',         'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_tag',             'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''tasks'')'),
    ('office_hand',            'core.office_bot(p_from)', 'core.agent_gate(p_from, ''tasks'')'),
    ('office_log_client',      'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''crm'')'),
    ('office_statements',      'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''clients'')'),
    ('office_statement_draft', 'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''clients'')'),
    ('office_statement_note',  'core.office_bot(p_bot)',  'core.agent_gate(p_bot, ''clients'')'),
    -- Every hub function finds out who is asking here.
    ('hub_actor',  '    a := core.agent_find(v);', '    a := core.agent_find(v); perform core.agent_gate(a.code, ''tasks'');'),
    ('hub_email',  '  a := core.hub_actor(p_by);', '  a := core.hub_actor(p_by); if a.is_agent then perform core.agent_gate(a.code, ''crm''); end if;'),
    ('hub_emails', '  a := core.hub_actor(p_by);', '  a := core.hub_actor(p_by); if a.is_agent then perform core.agent_gate(a.code, ''crm''); end if;'),
    ('hub_email',  '    cid := core.hub_client(p_client);', '    if a.is_agent then perform core.agent_gate(a.code, ''clients''); end if; cid := core.hub_client(p_client);'),
    ('hub_record', '  company := core.hub_client(p_client);', '  if a.is_agent and nullif(trim(coalesce(p_client, '''')), '''') is not null then perform core.agent_gate(a.code, ''clients''); end if; company := core.hub_client(p_client);'),
    -- A CRM record by its id, for a notebook on it.
    ('hub_entry',  '  kind := ''record'';', '  if a.is_agent then perform core.agent_gate(a.code, ''crm''); end if; kind := ''record'';'),
    -- The day's picture leaves out the parts that are off.
    ('hub_brief',  '  if o.agent is null and (me.acts_for', '  if (not me.is_agent or core.agent_opens(me.code, ''crm'')) and o.agent is null and (me.acts_for'),
    ('hub_brief',  E'  return out;\nend', E'  if me.is_agent and not core.agent_opens(me.code, ''clients'') then out := out #- ''{waiting_on_you,client_updates}'' #- ''{waiting_on_you,portfolio}''; end if;\n  return out;\nend'),
    -- An assistant can always start its run and see its own files and log; its tasks only with Tasks on.
    ('agent_brief', 'select x from core.office_open(a.code) x', 'select x from (select a.code as c where core.agent_opens(a.code, ''tasks'')) ok cross join lateral core.office_open(ok.c) x'),
    ('agent_brief', 'from core.office_answers(a.code) x)', 'from (select a.code as c where core.agent_opens(a.code, ''tasks'')) ok cross join lateral core.office_answers(ok.c) x)'),
    ('agent_brief', 'where w.person_id = a.person_id and not i.closed', 'where core.agent_opens(a.code, ''tasks'') and w.person_id = a.person_id and not i.closed'),
    ('agent_brief', '''hub'', case when a.reports_to', '''hub'', case when not core.agent_opens(a.code, ''tasks'') then null when a.reports_to')
  ) v (fn, was, now)
  loop
    select p.oid into strict f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname = t.fn;
    def := pg_get_functiondef(f);
    continue when position(t.now in def) > 0;
    if (length(def) - length(replace(def, t.was, ''))) / length(t.was) <> 1 then
      raise exception 'access switches: core.% isn''t as expected; nothing was changed. Looked for: %', t.fn, t.was;
    end if;
    execute replace(def, t.was, t.now);
  end loop;
end $$;

-- UNDO, to run by hand if ever needed. It takes the checks out again, the same way they went in:
--
--   do $undo$ declare f record; def text; begin
--     for f in select p.oid, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--       where n.nspname = 'core' and p.prokind = 'f' and p.prosrc ~ 'core\.agent_(gate|opens)\(' and p.proname not in ('agent_gate', 'agent_opens') loop
--       def := f.d;
--       def := regexp_replace(def, 'if a\.is_agent (and nullif\(trim\(coalesce\(p_client, ''''\)\), ''''\) is not null )?then perform core\.agent_gate\(a\.code, ''\w+''\); end if; ', '', 'g');
--       def := regexp_replace(def, ' if a\.is_agent then perform core\.agent_gate\(a\.code, ''\w+''\); end if;', '', 'g');
--       def := replace(def, ' perform core.agent_gate(a.code, ''tasks'');', '');
--       def := regexp_replace(def, 'core\.agent_gate\((\w+), ''\w+''\)', 'core.office_bot(\1)', 'g');
--       def := replace(def, '(not me.is_agent or core.agent_opens(me.code, ''crm'')) and ', '');
--       def := regexp_replace(def, '  if me\.is_agent and not core\.agent_opens\(me\.code, ''clients''\) then [^\n]*\n', '');
--       def := replace(replace(def, '(select a.code as c where core.agent_opens(a.code, ''tasks'')) ok cross join lateral ', ''), '(ok.c)', '(a.code)');
--       def := replace(def, 'core.agent_opens(a.code, ''tasks'') and ', '');
--       def := replace(def, 'not core.agent_opens(a.code, ''tasks'') then null when ', '');
--       execute def;
--     end loop;
--   end $undo$;
--   drop function core.agent_gate(text, text);
--   drop function core.agent_opens(text, text);
--   drop table core.access_parts;
