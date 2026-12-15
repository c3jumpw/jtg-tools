-- 020_core_agent_people.sql — MKC Core: the assistants can be assigned work.
--
-- Applied to MKC-Admin on 2026-12-15 on MK's "Make them assignable". Adds only: one column on
-- core.agents and one core.people row per assistant. No existing row changes.
--
-- The Work space (009) assigns work to core.people rows, so each assistant gets one:
--   email     <code>@assistants.mkc.invalid  (.invalid never takes mail; lib/mail.js skips it)
--   full_name "<Name> (assistant)"
--   no core.tool_access row, so it can never sign in to any tool.
-- It then shows in the Work space's assignee picker like anyone on the team.
--
-- core.agent_register now makes and links that row for any new assistant, and keeps it
-- active unless the assistant is retired. core.agent_brief now also lists the open Work
-- items assigned to the assistant, so it sees its work at the start of each chat.
-- VERSION HISTORY
--   v1  2026-12-15  Initial version.

alter table core.agents add column if not exists person_id uuid unique references core.people(id) on delete set null;

insert into core.people (email, full_name, active)
select a.code || '@assistants.mkc.invalid', a.name || ' (assistant)', a.status <> 'retired'
  from core.agents a
 where a.person_id is null
on conflict do nothing;

update core.agents a set person_id = p.id
  from core.people p
 where a.person_id is null and lower(p.email) = a.code || '@assistants.mkc.invalid';

create or replace function core.agent_register(
  p_code text, p_name text, p_title text default '', p_reports_to text default 'mk',
  p_status text default 'onboarding', p_platform text default 'claude_project',
  p_claude_project_url text default null, p_client text default null
) returns uuid
language plpgsql set search_path = '' as $$
declare new_id uuid; pid uuid; c text := lower(trim(p_code)); st text := lower(trim(p_status));
begin
  insert into core.agents (code, name, title, reports_to, status, platform, claude_project_url, client)
  values (c, trim(p_name), coalesce(trim(p_title), ''), lower(trim(coalesce(p_reports_to, 'mk'))), st,
          coalesce(nullif(trim(p_platform), ''), 'claude_project'), nullif(trim(coalesce(p_claude_project_url, '')), ''),
          nullif(trim(coalesce(p_client, '')), ''))
  on conflict (code) do update set name = excluded.name, title = excluded.title, reports_to = excluded.reports_to,
    status = excluded.status, platform = excluded.platform,
    claude_project_url = coalesce(excluded.claude_project_url, core.agents.claude_project_url),
    client = coalesce(excluded.client, core.agents.client)
  returning id, person_id into new_id, pid;
  if pid is null then
    select id into pid from core.people where lower(email) = c || '@assistants.mkc.invalid';
    if pid is null then
      insert into core.people (email, full_name, active)
      values (c || '@assistants.mkc.invalid', trim(p_name) || ' (assistant)', st <> 'retired')
      returning id into pid;
    end if;
    update core.agents set person_id = pid where id = new_id;
  else
    update core.people set full_name = trim(p_name) || ' (assistant)', active = (st <> 'retired') where id = pid;
  end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'agent', 'agent.register', 'agent', new_id::text, jsonb_build_object('actor_type', 'agent', 'agent', c));
  return new_id;
end $$;

create or replace function core.agent_brief(p_code text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare a core.agents;
begin
  a := core.agent_find(p_code);
  return jsonb_build_object(
    'agent', jsonb_build_object('code', a.code, 'name', a.name, 'title', a.title, 'team', a.team,
                                'reports_to', a.reports_to, 'status', a.status, 'client', a.client),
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
          from core.agent_files f where f.agent_id = a.id and not f.archived order by f.updated_at desc limit 40) x), '[]'::jsonb)
  );
end $$;

revoke all on function core.agent_register(text, text, text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function core.agent_brief(text) from public, anon, authenticated;
grant execute on function core.agent_register(text, text, text, text, text, text, text, text), core.agent_brief(text) to service_role;
