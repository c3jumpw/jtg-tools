-- 029: MKC Core — assistants hand work to each other, dispatch labels as tags, and the State of the MKC.
--
-- MK, Dec 15–19, 2026 (MKC office 3.0): "This duet will be exclusively for my
-- communication with Pia, Pia then will deploy things to others connected",
-- every dispatched item carries its label, and one report is the heartbeat:
-- every assistant writes to MKC Core, the report reads MKC Core, Duet reads the
-- report. Three things, all additive (no table changes):
--
-- 1. core.office_file(..., p_tags) and core.office_tag(item, bot, tags)
--    An item can carry dispatch labels (lead-nurture, client, content ...) as
--    tags from the moment it is filed, or get them later. A label is lower
--    case letters, digits and dashes; at most 8 on an item. 'waiting-on-mk'
--    stays p_waiting's job. The eight-argument office_file is replaced by the
--    nine-argument one; every earlier call still works, since p_tags is last
--    and optional.
--
-- 2. core.office_hand(from, to, title, body, due, priority, tags)
--    (written and tested Dec 16 as sql/027 on branch claude/agent-handoff-027,
--    never merged; that number has since been taken.) One assistant (Pia or
--    Sloane, as a rule) hands an item to another. It lands in the receiver's
--    home project (Staff · <CODE>), marked handed_by, assigned to the
--    receiver's person record, logged in the sender's activity and the audit
--    log. Filing it twice within a day answers the same item.
--    core.agent_brief(code) now also answers office_open (the assistant's open
--    office items, max 25) and answers (MK's answers it hasn't acted on yet).
--
-- 3. core.office_state(p_private)
--    The State of the MKC, as numbers: what waits on MK, each space's open,
--    overdue and finished work, what the assistants filed and handed over,
--    who was active, new leads, and the label counts on open items. Sloane and
--    Pia read it at Daily Sync B and write the report from it. Personal work
--    (private or members-only spaces, and Pia's team's asks) is counted but
--    never named unless p_private is true (Pia's own read).
--
-- Server only (service_role), like the rest of the office desk.

-- ---------------------------------------------------------------- 1. labels
create or replace function core.office_labels(p_tags text[]) returns text[]
language plpgsql immutable set search_path = '' as $$
declare out_tags text[] := '{}'; t text;
begin
  if p_tags is null then return '{}'; end if;
  foreach t in array p_tags loop
    t := lower(trim(coalesce(t, '')));
    if t = '' then continue; end if;
    if t !~ '^[a-z0-9][a-z0-9-]{1,39}$' then
      raise exception 'office: "%" is not a label; use lower case letters, digits and dashes', t;
    end if;
    if t = 'waiting-on-mk' then
      raise exception 'office: mark an item as waiting on MK with p_waiting, not with a label';
    end if;
    if not (t = any (out_tags)) then out_tags := array_append(out_tags, t); end if;
  end loop;
  if cardinality(out_tags) > 8 then raise exception 'office: at most 8 labels on an item'; end if;
  return out_tags;
end $$;

drop function if exists core.office_file(text, text, text, text, date, text, boolean, text);

create or replace function core.office_file(
  p_bot text, p_route text, p_title text, p_body text default '', p_due date default null,
  p_where text default null, p_waiting boolean default false, p_priority text default null,
  p_tags text[] default null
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
  full_text text := left(coalesce(p_body, ''), 10000);
  lines text[];
  descr text;
  first_line text;
  labels text[] := core.office_labels(p_tags);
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

  select id into item from core.work_items
    where project_id = pid and title = t and not closed and not archived and created_at > now() - interval '1 day'
    order by created_at desc limit 1;
  if item is not null then
    return core.office_item_json(item) || jsonb_build_object('already', true);
  end if;

  lines := array(select x from regexp_split_to_table(full_text, E'\\n') x where trim(x) <> '');
  if cardinality(lines) <= 3 and length(full_text) <= 400 then
    descr := trim(full_text);
    full_text := '';
  else
    first_line := left(trim(regexp_replace(lines[1], '^[#>*\-\s]+', '')), 200);
    descr := first_line || E'\nOwner: ' || upper(b)
          || E'\nDue: ' || coalesce(to_char(p_due, 'Dy Mon DD, YYYY'), 'no date');
  end if;

  st := core.office_statuses(pid) -> 0;
  insert into core.work_items (project_id, title, body, status, status_type, closed, priority, due_at, due_has_time, tags, fields, source)
  values (pid, t, descr, st ->> 'name', coalesce(st ->> 'type', 'open'), false, p_priority,
          case when p_due is null then null else (p_due::text || 'T12:00:00Z')::timestamptz end, false,
          case when p_waiting then array['waiting-on-mk'] else '{}'::text[] end || labels,
          jsonb_build_object('office_bot', b, 'office_route', r), 'native')
  returning id into item;

  if full_text <> '' then
    insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets)
    values (item, upper(b) || ' (AI assistant)', full_text, 'update', b, 'Full text from ' || upper(b), '[]'::jsonb);
  end if;

  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.file', 'work_item', item::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'route', r, 'title', t) ||
          case when cardinality(labels) > 0 then jsonb_build_object('labels', to_jsonb(labels)) else '{}'::jsonb end);
  return core.office_item_json(item);
end $$;

-- Add dispatch labels to an item the office may change. Labels already there stay; none is removed.
create or replace function core.office_tag(p_item uuid, p_bot text, p_tags text[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  labels text[] := core.office_labels(p_tags);
  merged text[];
begin
  if not exists (select 1 from core.work_items where id = p_item and not archived) then
    raise exception 'office: no such item';
  end if;
  if not core.office_may_change(p_item) then
    raise exception 'office: that item is not the office''s; propose the change on the Daily Sync instead';
  end if;
  select array(select distinct x from unnest(tags || labels) x order by x) into merged from core.work_items where id = p_item;
  if cardinality(merged) > 12 then raise exception 'office: that item would carry more than 12 tags'; end if;
  update core.work_items set tags = merged where id = p_item;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.tag', 'work_item', p_item::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'labels', to_jsonb(labels)));
  return core.office_item_json(p_item);
end $$;

-- ------------------------------------------------------------- 2. hand-off
drop function if exists core.office_hand(text, text, text, text, date, text);

create or replace function core.office_hand(
  p_from text, p_to text, p_title text, p_body text default '',
  p_due date default null, p_priority text default null, p_tags text[] default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  f text := core.office_bot(p_from);
  t text := core.office_bot(p_to);
  j jsonb;
  item uuid;
  who uuid;
begin
  if f = t then raise exception 'office: hand an item to another assistant, not to yourself'; end if;
  if not exists (select 1 from core.agents where code = t and status not in ('retired', 'paused'))
     and not exists (select 1 from core.office_places where key = 'home:' || t) then
    raise exception 'office: % is not an assistant on the team (or is paused)', t;
  end if;
  j := core.office_file(t, 'bot-project', p_title,
         trim(both from coalesce(p_body, '') || E'\n\nHanded over by ' || upper(f) || ', ' || core.office_stamp() || '.'),
         p_due, null, false, p_priority, p_tags);
  item := (j ->> 'id')::uuid;
  if j ? 'already' then return j || jsonb_build_object('handed_by', f, 'to', t); end if;

  update core.work_items set fields = fields || jsonb_build_object('handed_by', f) where id = item;
  select person_id into who from core.agents where code = t;
  if who is not null then
    insert into core.work_assignees (item_id, person_id) values (item, who) on conflict do nothing;
  end if;
  if exists (select 1 from core.agents where code = f) then
    perform core.agent_log(f, 'work', left(format('Handed "%s" to %s', trim(p_title), upper(t)), 500),
                           null, null, null, 'ok', jsonb_build_object('item', item, 'to', t));
  end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.hand', 'work_item', item::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', f, 'to', t));
  return core.office_item_json(item) || jsonb_build_object('handed_by', f, 'to', t);
end $$;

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
          from core.agent_files f where f.agent_id = a.id and not f.archived order by f.updated_at desc limit 40) x), '[]'::jsonb)
  );
end $$;

-- ------------------------------------------------- 3. the State of the MKC
create or replace function core.office_state(p_private boolean default false) returns jsonb
language sql stable security definer set search_path = '' as $$
  with personal_bots as (
    select code from core.agents where code = 'pa' or reports_to = 'pa'
  ),
  asks as (
    select c.id, c.kind, c.bot, c.headline, c.deadline, c.created_at,
           (c.bot in (select code from personal_bots)) as personal
      from core.work_comments c join core.work_items i on i.id = c.item_id
     where c.kind in ('question', 'approval') and c.state = 'open' and not i.archived
  ),
  items as (
    select i.id, i.closed, i.due_at, i.completed_at, i.created_at, i.tags, i.fields,
           s.slug, s.name as space, (s.private or s.members_only) as personal
      from core.work_items i
      join core.work_projects p on p.id = i.project_id
      join core.work_spaces s on s.id = p.space_id
     where not i.archived and not p.archived and not s.archived
  )
  select jsonb_build_object(
    'at', core.office_stamp(),
    'needs_you', jsonb_build_object(
      'open', (select count(*) from asks),
      'over_24h', (select count(*) from asks where created_at < now() - interval '24 hours'),
      'oldest_days', (select coalesce(floor(extract(epoch from now() - min(created_at)) / 86400), 0)::int from asks),
      'answered_7d', (select count(*) from core.work_comments where kind in ('question', 'approval') and answered_at > now() - interval '7 days'),
      'by_bot', coalesce((select jsonb_object_agg(bot, n) from (select coalesce(bot, 'office') as bot, count(*) n from asks group by 1) x), '{}'::jsonb),
      'oldest', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'bot', bot, 'kind', kind,
                   'headline', case when personal and not p_private then '(personal)' else headline end,
                   'days', floor(extract(epoch from now() - created_at) / 86400)::int) order by created_at)
                 from (select * from asks order by created_at limit 8) x), '[]'::jsonb)),
    'spaces', coalesce((select jsonb_agg(jsonb_build_object('space', slug,
                 'open', n_open, 'overdue', n_overdue, 'due_7d', n_due, 'done_7d', n_done, 'new_7d', n_new) order by slug)
               from (select slug,
                       count(*) filter (where not closed) n_open,
                       count(*) filter (where not closed and due_at < now()) n_overdue,
                       count(*) filter (where not closed and due_at >= now() and due_at < now() + interval '7 days') n_due,
                       count(*) filter (where closed and completed_at > now() - interval '7 days') n_done,
                       count(*) filter (where created_at > now() - interval '7 days') n_new
                     from items group by slug) x), '[]'::jsonb),
    'office', jsonb_build_object(
      'filed_24h', (select count(*) from items where fields ? 'office_bot' and created_at > now() - interval '24 hours'),
      'filed_by_bot_24h', coalesce((select jsonb_object_agg(bot, n) from (
          select fields ->> 'office_bot' as bot, count(*) n from items
           where fields ? 'office_bot' and created_at > now() - interval '24 hours' group by 1) x), '{}'::jsonb),
      'handed_open', (select count(*) from items where fields ? 'handed_by' and not closed),
      'closed_24h', (select count(*) from items where fields ? 'office_bot' and closed and completed_at > now() - interval '24 hours'),
      'waiting_on_mk', (select count(*) from items where 'waiting-on-mk' = any (tags) and not closed)),
    'labels_open', coalesce((select jsonb_object_agg(tag, n) from (
        select tag, count(*) n from items, unnest(tags) tag
         where not closed and tag <> 'waiting-on-mk' and fields ? 'office_bot' group by tag order by n desc limit 30) x), '{}'::jsonb),
    'assistants', coalesce((select jsonb_agg(jsonb_build_object('code', a.code, 'status', a.status,
                     'last', (select max(at) from core.agent_activity v where v.agent_id = a.id),
                     'acts_24h', (select count(*) from core.agent_activity v where v.agent_id = a.id and v.at > now() - interval '24 hours'),
                     'open', (select count(*) from items i where i.fields ->> 'office_bot' = a.code and not i.closed)) order by a.code)
                   from core.agents a where a.status <> 'retired'), '[]'::jsonb),
    'leads', jsonb_build_object(
      'new_7d', (select count(*) from public.crm_leads where created_at > now() - interval '7 days'),
      'total', (select count(*) from public.crm_leads),
      'by_stage', coalesce((select jsonb_object_agg(stage, n) from (select coalesce(stage, 'none') stage, count(*) n from public.crm_leads group by 1) x), '{}'::jsonb))
  );
$$;

revoke all on function core.office_labels(text[]) from public, anon, authenticated;
revoke all on function core.office_file(text, text, text, text, date, text, boolean, text, text[]) from public, anon, authenticated;
revoke all on function core.office_tag(uuid, text, text[]) from public, anon, authenticated;
revoke all on function core.office_hand(text, text, text, text, date, text, text[]) from public, anon, authenticated;
revoke all on function core.agent_brief(text) from public, anon, authenticated;
revoke all on function core.office_state(boolean) from public, anon, authenticated;
grant execute on function core.office_labels(text[]), core.office_file(text, text, text, text, date, text, boolean, text, text[]),
  core.office_tag(uuid, text, text[]), core.office_hand(text, text, text, text, date, text, text[]),
  core.agent_brief(text), core.office_state(boolean) to service_role;
