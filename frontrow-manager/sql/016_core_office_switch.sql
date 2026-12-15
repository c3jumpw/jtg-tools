-- 016: MKC Core — the office moves onto MKC Core's desk (sql/012).
--
-- Applied 2026-12-14 on MK's yes, together with the switch of the office's
-- routing map (office_routes in Office MKP) to its MKC Core rows.
--
-- core.office_carry_over()
--   Brings the open items of the office's ClickUp lists (as MKC Core copies
--   them) onto the desk, as the Work space import's mapping does (lib/work.js
--   itemFromClickUp): same title, details, due date, priority and tags (the
--   waiting-on-mk marker included), the status of the same name or else the
--   first of the same kind, and the ClickUp id, so nothing is carried twice
--   and both sides can be matched. A line at the end of the details links the
--   ClickUp task. Repeatable: run it again and it carries only what is new.
--     Requests → requests, Daily Sync → daily-sync, Reports → reports,
--     Clean-up Projects → cleanup, Staff · Name (CODE) → home:code
--     (Rowan's COS list → home:ea: Rowan was merged into Sloane, Dec 2026).
--   The Run Log stays behind (runs go to core.agent_log now), and so do the
--   Playbook list and closed items. ClickUp itself is not touched.
--
-- core.office_waiting()
--   Now leaves out a ClickUp copy once its item is on the desk, so a carried
--   item that waits on MK is listed once.

create or replace function core.office_carry_over() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  t record;
  place text;
  pid uuid;
  st jsonb;
  bot text;
  carried int := 0;
  by_place jsonb := '{}'::jsonb;
  prio text;
begin
  for t in
    select tk.*, l.kind as list_kind, l.name as list_name, l.staff_code
    from core.tasks tk join core.lists l on l.id = tk.list_id
    where not tk.closed and not tk.gone and not coalesce(tk.archived, false) and l.active
      and l.kind in ('office_requests', 'office_daily_sync', 'office_reports', 'office_cleanup', 'staff_home')
      and not exists (select 1 from core.work_items w where w.clickup_id = tk.clickup_id)
    order by tk.clickup_created_at nulls last
  loop
    bot := lower(coalesce(nullif(t.staff_code, ''), substring(t.list_name from '\(([A-Za-z0-9_]+)\)\s*$'), ''));
    if bot = 'cos' then bot := 'ea'; end if;
    place := case t.list_kind
      when 'office_requests' then 'requests'
      when 'office_daily_sync' then 'daily-sync'
      when 'office_reports' then 'reports'
      when 'office_cleanup' then 'cleanup'
      else 'home:' || bot end;
    if place = 'home:' then continue; end if;
    select project_id into pid from core.office_places where key = place;
    if pid is null and place like 'home:%' then pid := core.office_home(bot); end if;
    if pid is null then continue; end if;

    -- The status of the same name, else the first of the same kind (ClickUp's "custom" is active).
    select s into st from jsonb_array_elements(core.office_statuses(pid)) s where lower(s->>'name') = lower(t.status) limit 1;
    if st is null then
      select s into st from jsonb_array_elements(core.office_statuses(pid)) s
      where s->>'type' = case t.status_type when 'custom' then 'active' when 'done' then 'done' when 'closed' then 'closed' else 'open' end limit 1;
    end if;
    if st is null then select s into st from jsonb_array_elements(core.office_statuses(pid)) s limit 1; end if;

    -- Who filed it: the "CODE · " in front of the name, else the home list's code.
    bot := coalesce(lower(substring(t.name from '^([A-Za-z0-9_]{2,24}) · ')), nullif(bot, ''));
    if bot = 'cos' then bot := 'ea'; end if;
    prio := case when t.priority in ('urgent', 'high', 'normal', 'low') then t.priority else null end;

    insert into core.work_items (project_id, title, body, status, status_type, closed, priority, due_at, due_has_time, start_at, tags, fields, sort, source, clickup_id)
    values (
      pid, left(coalesce(nullif(btrim(t.name), ''), '(untitled)'), 300),
      left(btrim(coalesce(t.description, '') || E'\n\n' || 'Carried over from ClickUp (' || t.list_name || ') on '
        || to_char(now() at time zone 'America/New_York', 'Mon DD, YYYY') || coalesce(': ' || t.url, '') || '.'), 20000),
      st->>'name', st->>'type', false, prio, t.due_at, coalesce(t.due_has_time, false), t.start_at,
      coalesce(t.tags, '{}'),
      case when bot is null then '{}'::jsonb else jsonb_build_object('office_bot', bot) end,
      0, 'clickup', t.clickup_id
    );
    carried := carried + 1;
    by_place := jsonb_set(by_place, array[place], to_jsonb(coalesce((by_place->>place)::int, 0) + 1));
  end loop;

  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'core', 'office.carry_over', 'office', null, jsonb_build_object('carried', carried, 'by_place', by_place));
  return jsonb_build_object('carried', carried, 'by_place', by_place);
end $$;

revoke all on function core.office_carry_over() from public, anon, authenticated;
grant execute on function core.office_carry_over() to service_role;

-- Everything open marked as waiting on MK: Work space items, and copied ClickUp
-- items still carrying the tag that haven't been carried onto the desk.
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
  where p_tag = any (t.tags) and not t.closed and not t.gone and not t.archived
    and not exists (select 1 from core.work_items w where w.clickup_id = t.clickup_id and not w.archived);
$$;
