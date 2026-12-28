-- 052: MKC Core — a dashboard on a project in Work.
--
-- One column on core.work_projects, `dashboard`, holds what its owner chose:
-- whether it is on, the goal, the end date and up to six numbers. Everything
-- else on the dashboard is counted from the project's own items when someone
-- opens it (lib/work-dashboard.js). Empty means off, so nothing changes for a
-- project until someone turns it on.
--
-- core.project_report is how an assistant keeps one item on a project with a
-- dashboard up to date: its status, a note, and whether a run went well.
--   select core.project_report('<code>', '<project id or name>', '<a key for the item>',
--     p_title => '…', p_status => 'built', p_note => '…', p_run => 'ok');
-- The key makes it the same item every time. It works only through the calls
-- the office already uses, with their rules:
--   * a new item: whoever may see the project's space (core.hub_sees);
--   * an item that is there: whoever may change it (core.hub_may_change), so
--     an assistant reports on its own item and not on another's;
--   * never deletes, archives, moves or renames, never sends anything, and
--     never brings back an item a person took off the project.
-- A run goes in core.agent_activity, where runs already are, marked with the
-- project it was for; the dashboard counts those.
--
-- Additive only. To undo: drop function core.project_report(text,text,text,text,text,text,text,text);
-- the column can stay, since nothing reads it without the app.

alter table core.work_projects add column if not exists dashboard jsonb;
comment on column core.work_projects.dashboard is
  'The project''s dashboard (sql/052): { on, goal, ends_on, metrics: [up to six] }. Empty: no dashboard.';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'work_projects_dashboard_check') then
    alter table core.work_projects add constraint work_projects_dashboard_check
      check (dashboard is null or (jsonb_typeof(dashboard) = 'object' and length(dashboard::text) <= 8000));
  end if;
end $$;

-- The runs of the last day, by project.
create index if not exists agent_activity_project_runs on core.agent_activity ((detail ->> 'project'), at)
  where kind = 'run' and detail ? 'project';

create or replace function core.project_report(
  p_by text, p_project text, p_ref text,
  p_title text default null, p_status text default null, p_note text default null,
  p_run text default null, p_owner text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  a record; p record; i record; own record; st jsonb; j jsonb; nid uuid; made boolean := false; n int;
  want text := trim(coalesce(p_project, ''));
  ref text := lower(trim(coalesce(p_ref, '')));
  s text := nullif(lower(trim(coalesce(p_status, ''))), '');
  note text := nullif(left(trim(coalesce(p_note, '')), 2000), '');
  run text := nullif(lower(trim(coalesce(p_run, ''))), '');
begin
  a := core.hub_actor(p_by);
  if a.is_agent and exists (select 1 from core.agents g where g.code = a.code and g.status = 'paused') then
    raise exception 'project: % is paused', a.code;
  end if;
  if ref !~ '^[a-z0-9][a-z0-9_.-]{0,59}$' then
    raise exception 'project: p_ref is a short key for the item: letters, digits, dots, dashes';
  end if;
  if run is not null and run not in ('ok', 'failed') then raise exception 'project: p_run is ok or failed'; end if;
  if run is not null and not a.is_agent then raise exception 'project: a run is reported by an assistant'; end if;

  select count(*) into n from core.work_projects w
    where not w.archived and coalesce((w.dashboard ->> 'on')::boolean, false) and (w.id::text = lower(want) or lower(w.name) = lower(want));
  if n <> 1 then
    raise exception 'project: % with a dashboard called "%"; give its id', case when n = 0 then 'there is no project' else 'more than one project' end, p_project;
  end if;
  select w.id, w.name, w.space_id, sp.slug into p from core.work_projects w join core.work_spaces sp on sp.id = w.space_id
    where not w.archived and coalesce((w.dashboard ->> 'on')::boolean, false) and (w.id::text = lower(want) or lower(w.name) = lower(want));

  if s is not null then
    select x into st from jsonb_array_elements(core.office_statuses(p.id)) x where lower(x ->> 'name') = s limit 1;
    if st is null then
      raise exception 'project: "%" is not a status there; use %', p_status,
        (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(core.office_statuses(p.id)) x);
    end if;
    if s in ('cancel', 'cancelled', 'reopen') then raise exception 'project: a person sets "%"', p_status; end if;
  end if;

  -- One at a time for the same item.
  perform pg_advisory_xact_lock(hashtextextended('hub:project:' || p.id || ':' || ref, 0));
  select w.id, w.project_id, w.title, w.status, w.archived, w.trashed_at into i from core.work_items w
    where w.came_from = 'project' and w.came_ref = p.id || ':' || ref;
  if found then
    if i.archived or i.trashed_at is not null or i.project_id <> p.id then
      raise exception 'project: "%" was taken off that project; a person can put it back', ref;
    end if;
    if not core.hub_may_change(p_by, i.id) then raise exception 'project: % may not change that item', a.code; end if;
    nid := i.id;
  else
    if not core.hub_sees(p_by, p.space_id) then raise exception 'project: % may not add items there; ask Duet to', a.code; end if;
    if nullif(trim(coalesce(p_title, '')), '') is null then raise exception 'project: a new item needs p_title'; end if;
    -- It belongs to the assistant it is about when the key is an assistant's code, else to whoever reports it.
    j := core.hub_record(p_by, 'task', p_title, p_space => p.slug, p_list => p.id::text,
      p_owner => coalesce(nullif(trim(coalesce(p_owner, '')), ''), (select g.code from core.agents g where g.code = ref and g.status <> 'retired'), p_by),
      p_source => 'project', p_ref => p.id || ':' || ref);
    nid := (j ->> 'id')::uuid;
    made := true;
  end if;

  if (s is not null and s is distinct from (select lower(w.status) from core.work_items w where w.id = nid)) or note is not null then
    perform core.hub_update(p_by, nid, p_status => case when s is distinct from (select lower(w.status) from core.work_items w where w.id = nid) then st ->> 'name' end, p_note => note);
  end if;
  if run is not null then
    perform core.agent_log(a.code, 'run',
      left((select w.title from core.work_items w where w.id = nid) || case when run = 'failed' then ': the run failed' else ': ran' end || coalesce('. ' || note, ''), 500),
      p_status => run, p_detail => jsonb_build_object('project', p.id, 'item', nid, 'ref', ref));
  end if;
  return core.hub_json(nid) || jsonb_build_object('new', made) || case when run is null then '{}'::jsonb else jsonb_build_object('run', run) end;
end $$;
comment on function core.project_report(text, text, text, text, text, text, text, text) is
  'Keeps one item on a project with a dashboard up to date: status, note, and how a run went (sql/052).';
revoke all on function core.project_report(text, text, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function core.project_report(text, text, text, text, text, text, text, text) to service_role;
