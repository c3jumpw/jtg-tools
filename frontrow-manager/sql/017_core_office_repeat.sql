-- MKC Core: repeating items repeat however they are closed.
--
-- Until now only the Work space (lib/work.js) made the next one of a
-- repeating item when it was closed. The assistants close their items with
-- core.office_update (sql/012), which did not, so a repeating duty stopped
-- after its first run. This file:
--   1. adds the repeat "weekdays" (Monday to Friday);
--   2. adds core.work_next_date, the same date steps as nextDate in lib/work.js:
--      an item with a time of day keeps New York's clock time across the
--      change to and from summer time; a day-only item (stored at noon UTC)
--      moves on UTC's calendar; a month on keeps to the month's last day;
--   3. adds core.office_repeat, which makes the next one of a closed repeating
--      item: first status of its project, dates moved on (an office duty,
--      fields.office_duty, skips the runs already missed), the waiting-on-mk
--      tag dropped, assignees kept, checklist unticked, and fields.repeat_of
--      naming the one it follows, so a second call makes nothing new;
--   4. replaces core.office_update so closing a repeating item calls it.
--
-- Safe to run again. Same security model as sql/012: the server only.

-- ── 1. The weekdays repeat ──────────────────────────────────────────────

do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'core.work_items'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%recurrence%'
  loop
    execute format('alter table core.work_items drop constraint %I', c);
  end loop;
  alter table core.work_items add constraint work_items_recurrence_check
    check (recurrence in ('daily', 'weekdays', 'weekly', 'monthly', 'yearly'));
end $$;

-- ── 2. The next date ────────────────────────────────────────────────────

create or replace function core.work_next_date(p_at timestamptz, p_every text, p_has_time boolean default false)
returns timestamptz
language plpgsql stable set search_path = '' as $$
declare
  tz text := case when p_has_time then 'America/New_York' else 'UTC' end;
  l timestamp;
begin
  if p_at is null then return null; end if;
  l := p_at at time zone tz;
  if p_every = 'daily' then
    l := l + interval '1 day';
  elsif p_every = 'weekdays' then
    l := l + interval '1 day';
    while extract(isodow from l) > 5 loop l := l + interval '1 day'; end loop;
  elsif p_every = 'weekly' then
    l := l + interval '7 days';
  elsif p_every = 'monthly' then
    l := l + interval '1 month';
  elsif p_every = 'yearly' then
    l := l + interval '1 year';
  else
    return p_at;
  end if;
  return l at time zone tz;
end $$;

-- ── 3. The next one ─────────────────────────────────────────────────────

create or replace function core.office_repeat(p_item uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  i record;
  st jsonb;
  nid uuid;
  due timestamptz;
  strt timestamptz;
  k int := 0;
begin
  select * into i from core.work_items where id = p_item;
  if not found or i.recurrence is null or not i.closed or i.archived then return null; end if;
  select id into nid from core.work_items where fields ->> 'repeat_of' = p_item::text limit 1;
  if nid is not null then return nid; end if;
  due := core.work_next_date(i.due_at, i.recurrence, i.due_has_time);
  strt := core.work_next_date(i.start_at, i.recurrence, i.due_has_time);
  if i.fields ? 'office_duty' then
    while due is not null and due <= now() and k < 400 loop
      due := core.work_next_date(due, i.recurrence, i.due_has_time);
      strt := core.work_next_date(strt, i.recurrence, i.due_has_time);
      k := k + 1;
    end loop;
  end if;
  st := core.office_statuses(i.project_id) -> 0;
  insert into core.work_items (project_id, parent_id, title, body, status, status_type, closed, completed_at, priority,
                               due_at, due_has_time, start_at, tags, fields, time_estimate_min, recurrence, sort, source, archived)
  values (i.project_id, i.parent_id, i.title, i.body, st ->> 'name', st ->> 'type', (st ->> 'type') = 'closed', null, i.priority,
          due, i.due_has_time, strt, array_remove(i.tags, 'waiting-on-mk'),
          i.fields || jsonb_build_object('repeat_of', p_item::text), i.time_estimate_min, i.recurrence, i.sort, 'native', false)
  returning id into nid;
  insert into core.work_assignees (item_id, person_id) select nid, a.person_id from core.work_assignees a where a.item_id = p_item;
  insert into core.work_checklist (item_id, body, sort) select nid, c.body, c.sort from core.work_checklist c where c.item_id = p_item;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.repeat', 'work_item', nid::text, jsonb_build_object('actor_type', 'assistant', 'from', p_item, 'every', i.recurrence));
  return nid;
end $$;

-- ── 4. office_update, now repeating ─────────────────────────────────────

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
  nid uuid;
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
  -- A repeating item closed here makes its next one, as it does in the Work space.
  if st is not null and (st ->> 'type') = 'closed' and not i.closed and i.recurrence is not null then
    nid := core.office_repeat(p_item);
    if nid is not null then changed := array_append(changed, 'repeated'); end if;
  end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.update', 'work_item', p_item::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'changed', to_jsonb(changed), 'status', p_status, 'due', p_due, 'waiting', p_waiting, 'next_id', nid));
  return core.office_item_json(p_item) || jsonb_build_object('changed', to_jsonb(changed))
    || case when nid is null then '{}'::jsonb else jsonb_build_object('next_id', nid) end;
end $$;

-- ── Who may run them: the server only ───────────────────────────────────

do $$
declare f text;
begin
  foreach f in array array[
    'core.work_next_date(timestamptz,text,boolean)', 'core.office_repeat(uuid)',
    'core.office_update(uuid,text,text,date,boolean,boolean,text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
