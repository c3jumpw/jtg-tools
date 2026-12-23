-- 040 · "I'll do it", put off, and reminders (MK, Dec 23: "when i say i'll do something as a response,
-- what then happens? does it appear as a task for me? and who all sees it? does another assistant try
-- to help me perform the task or set a reminder for me?").
--
--   * core.ask_take: answers a question by taking it on. It makes a task for whoever takes it, on the
--     list the question is on (so whoever sees that sees this), and links the two.
--     core.office_answer(id, words, source, 'mine') does the same for MK from the office or Duet.
--   * core.office_answers tells the assistant: it's theirs, don't do it for them, get it ready if asked;
--     and once more when it's done, so the assistant carries on. A person who asked is told by push.
--   * Taking an answer back also takes the task away, unless it's done already.
--   * core.work_comments.snoozed_until: a question put off until a day.
--   * core.remind_due, run by the 5-minute timer: reminders at their time, and each morning at 8 in the
--     person's own time zone one push with what is due. Its own kind in Settings: 'due'.

alter table core.work_comments add column if not exists taken_item_id uuid references core.work_items (id) on delete set null;
alter table core.work_comments add column if not exists taken_prep boolean;
alter table core.work_comments add column if not exists taken_told_at timestamptz;
alter table core.work_comments add column if not exists snoozed_until timestamptz;
comment on column core.work_comments.taken_item_id is 'The task made when someone answered "I''ll do it".';
comment on column core.work_comments.taken_prep is 'Whether they asked the assistant to get it ready for them.';
comment on column core.work_comments.taken_told_at is 'When the assistant that asked picked up that the task is done.';
comment on column core.work_comments.snoozed_until is 'An open question put off until then by the person it waits on.';
create index if not exists work_comments_taken on core.work_comments (taken_item_id) where taken_item_id is not null;

alter table core.work_items add column if not exists reminded_at timestamptz;
alter table core.events add column if not exists reminded_at timestamptz;
create index if not exists work_items_remind on core.work_items (remind_at) where remind_at is not null and not closed and not archived;

alter table core.notifications drop constraint if exists notifications_kind_check;
alter table core.notifications add constraint notifications_kind_check check (kind in ('input', 'work', 'due', 'inbox', 'requests', 'calendar', 'test'));

-- ── Taking it on ────────────────────────────────────────────────────────

create or replace function core.ask_take(
  p_id      uuid,                       -- the question (or an older item marked waiting-on-mk)
  p_title   text default null,          -- the task's name; the question when left out
  p_due     date default null,
  p_note    text default null,          -- anything they said with it
  p_prep    boolean default true,       -- the assistant that asked gets it ready
  p_name    text default 'MK',
  p_person  uuid default null,          -- who takes it; MK when nobody is given
  p_source  text default 'core'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  who uuid := coalesce(p_person, core.hub_mk());
  today date := (now() at time zone 'America/New_York')::date;
  note text := nullif(left(trim(coalesce(p_note, '')), 2000), '');
  code text; prep boolean; said text; r jsonb; q record; it record; st jsonb; nid uuid;
begin
  if who is null then raise exception 'office: there is nobody to give it to'; end if;
  if p_due < today then raise exception 'office: that day has passed'; end if;
  select c.bot into code from core.work_comments c where c.id = p_id;
  if not found then select i.fields ->> 'office_bot' into code from core.work_items i where i.id = p_id; end if;
  prep := coalesce(p_prep, true) and code is not null;
  said := 'I’ll do this myself' || case when p_due is null then '' when p_due = today then ' today' else ' by ' || to_char(p_due, 'FMDy, FMMon FMDD') end || '.'
          || case when prep then ' Please get it ready for me.' else '' end || coalesce(E'\n' || note, '');
  r := core.ask_answer(p_id, said, p_source, 'answer', p_name, p_person);
  if not coalesce((r ->> 'ok')::boolean, false) then return r; end if;

  select * into q from core.work_comments where id = (r ->> 'id')::uuid;
  select * into it from core.work_items where id = q.item_id;
  select x into st from jsonb_array_elements(core.office_statuses(it.project_id)) x where x ->> 'type' = 'open' limit 1;
  if st is null then st := core.office_statuses(it.project_id) -> 0; end if;
  insert into core.work_items (project_id, parent_id, title, body, status, status_type, closed, priority, due_at, due_has_time, remind_at, sort, source, created_by, came_from, recorded_by)
  values (it.project_id, case when it.closed then null else coalesce(it.parent_id, it.id) end,
          left(coalesce(nullif(trim(coalesce(p_title, '')), ''), nullif(trim(coalesce(q.headline, '')), ''), it.title), 300),
          left('Taken on from a question: ' || coalesce(nullif(trim(coalesce(q.headline, '')), ''), it.title)
               || coalesce((select string_agg(E'\n• ' || b, '') from jsonb_array_elements_text(case when jsonb_typeof(q.bullets) = 'array' then q.bullets else '[]'::jsonb end) b), '')
               || coalesce(E'\n\n' || note, ''), 20000),
          st ->> 'name', coalesce(st ->> 'type', 'open'), false, it.priority,
          case when p_due is null then null else (p_due::text || 'T12:00:00Z')::timestamptz end, false,
          -- Said this morning for today: the morning push has gone, so it is brought up at 4.
          case when p_due = today and (now() at time zone 'America/New_York')::time < '15:00' then (today + time '16:00') at time zone 'America/New_York' end,
          extract(epoch from clock_timestamp()) * 1000, 'native', who, 'ask',
          -- So the assistant may add what it got ready.
          case when prep then code end)
  returning id into nid;
  insert into core.work_assignees (item_id, person_id) values (nid, who) on conflict do nothing;
  update core.work_comments set taken_item_id = nid, taken_prep = prep, snoozed_until = null where id = q.id;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (p_person, 'office', 'office.take', 'work_item', nid::text, jsonb_build_object('actor_type', case when p_person is null then 'owner' else 'person' end, 'by', p_name, 'question', q.id, 'due', p_due, 'prep', prep));
  return r || jsonb_build_object('task', nid, 'due', p_due, 'prep', prep);
end $$;

-- The office's and Duet's call, with one more action: 'mine' (p_answer is then a note, or empty).
create or replace function core.office_answer(p_id uuid, p_answer text default null, p_source text default 'office', p_action text default 'answer') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare src text := case when lower(trim(coalesce(p_source, 'office'))) = 'link' then 'not a source' else p_source end;
begin
  if lower(trim(coalesce(p_action, ''))) in ('mine', 'take', 'i''ll do it') then
    return core.ask_take(p_id, null, null, p_answer, true, 'MK', null, src);
  end if;
  return core.ask_answer(p_id, p_answer, src, p_action, 'MK', null);
end $$;

-- An assistant's answers it has not acted on; and what someone took on and has since done.
create or replace function core.office_answers(p_bot text) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'type', case when c.acted_at is null then 'answer' else 'taken_done' end, 'question_id', c.id, 'item_id', c.item_id, 'item', i.title,
    'asked', c.headline, 'kind', c.kind, 'decision', case when c.taken_item_id is null then c.state else 'taken' end, 'answer', c.answer,
    'answered_at', to_char(c.answered_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'), 'source', c.answer_source, 'answered_by', c.answered_by,
    'todo', case
      when c.taken_item_id is not null and (t.closed or t.archived) then coalesce(c.answered_by, 'MK') || case when t.closed then ' did this: "' || t.title || '" is done. Carry on with your part.' else ' called this off. Leave it.' end || ' Then: ' || ack.sql
      when c.taken_item_id is not null then coalesce(c.answered_by, 'MK') || ' is doing this themselves: task ' || c.taken_item_id || ', "' || t.title || '"'
        || case when t.due_at is null then '' else ', due ' || to_char(core.hub_due_day(t.due_at, t.due_has_time), 'YYYY-MM-DD') end || '. Do not do it for them and do not ask again.'
        || case when c.taken_prep then ' Get it ready first: put what they need on that task (the draft, the link, the figures, a short checklist) with core.hub_update(''' || c.bot || ''', ''' || c.taken_item_id || ''', null, $q$what is ready$q$).' else '' end
        || ' You are told here again once it is done. Then: ' || ack.sql
      when c.state = 'skipped' then 'MK skipped this. Do not ask again unless something changes. Then: ' || ack.sql
      when c.state = 'resolved' then 'MK resolved this; nothing to do. Then: ' || ack.sql
      when c.state = 'denied' then 'MK said no. Do not do it. Then: ' || ack.sql
      else 'Act on this answer within the rules. It is not a gate: anything that sends, pays, signs or deletes still asks at the Hanger''s gate first. Then: select core.office_ack_answer(''' || c.id || ''', ''' || c.bot || ''', $q$what you did$q$);'
    end)
  from core.work_comments c join core.work_items i on i.id = c.item_id
  left join core.work_items t on t.id = c.taken_item_id
  cross join lateral (select 'select core.office_ack_answer(''' || c.id || ''', ''' || c.bot || ''');' as sql) ack
  where c.kind in ('question', 'approval') and c.state <> 'open' and c.bot = core.office_bot(p_bot)
    and (c.acted_at is null or (c.taken_item_id is not null and c.taken_told_at is null and (t.closed or t.archived)))
  order by c.answered_at;
$$;

create or replace function core.office_ack_answer(p_id uuid, p_bot text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  c record;
  note text := nullif(regexp_replace(trim(coalesce(p_note, '')), '\s+', ' ', 'g'), '');
  over boolean;
begin
  select * into c from core.work_comments where id = p_id and kind in ('question', 'approval') for update;
  if not found or c.bot is distinct from b then raise exception 'office: no question of yours with that id'; end if;
  if c.state = 'open' then raise exception 'office: MK has not answered that yet'; end if;
  over := c.taken_item_id is not null and c.taken_told_at is null and exists (select 1 from core.work_items t where t.id = c.taken_item_id and (t.closed or t.archived));
  if c.acted_at is not null and not over then return jsonb_build_object('ok', true, 'already', true, 'id', c.id); end if;
  update core.work_comments set acted_at = coalesce(acted_at, now()), taken_told_at = case when over then now() else taken_told_at end where id = c.id;
  if note is not null then
    insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets, parent_id)
    values (c.item_id, upper(b) || ' (AI assistant)', left(note, 10000), 'update', b, left(note, 160), '[]'::jsonb, c.id);
  end if;
  return jsonb_build_object('ok', true, 'id', c.id, 'item_id', c.item_id);
end $$;

-- Taking the answer back takes its task away too, unless it's done.
do $$
declare d text; was text;
begin
  d := pg_get_functiondef('core.ask_reopen(uuid,text,uuid)'::regprocedure);
  if position('taken_item_id' in d) = 0 then
    was := 'delete from core.work_comments where parent_id = q.id and kind = ''answer'';';
    if position(was in d) = 0 then raise exception '040: core.ask_reopen is not the one expected'; end if;
    execute replace(d, was, 'update core.work_items set archived = true, updated_at = now() where id = q.taken_item_id and not closed;
  update core.work_comments set taken_item_id = null, taken_prep = null, taken_told_at = null, snoozed_until = null where id = q.id;
  ' || was);
  end if;
  -- A question put off is not in the brief until its day.
  d := pg_get_functiondef('core.hub_brief(text,text,integer,integer)'::regprocedure);
  if position('snoozed_until' in d) = 0 then
    was := 'c.ask_person_id is null and c.ask_name is null';
    if position(was in d) = 0 then raise exception '040: core.hub_brief is not the one expected'; end if;
    execute replace(d, was, was || ' and (c.snoozed_until is null or c.snoozed_until <= now())');
  end if;
end $$;

-- A person who asked hears that it's done.
create or replace function core.ask_taken_done() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into core.notifications (person_id, kind, title, body, url)
    select c.author_person_id, 'work', left('Done: ' || new.title, 120), left(coalesce(c.answered_by, 'They') || ' finished what you asked about.', 300), '/#/work/i/' || c.item_id
      from core.work_comments c where c.taken_item_id = new.id and c.bot is null and c.author_person_id is not null
       and not exists (select 1 from core.work_assignees a where a.item_id = new.id and a.person_id = c.author_person_id);
  return null;
exception when others then
  raise warning 'ask_taken_done: %', sqlerrm;
  return null;
end $$;
drop trigger if exists ask_taken_done on core.work_items;
create trigger ask_taken_done after update of closed on core.work_items for each row when (new.closed and not old.closed) execute function core.ask_taken_done();

-- ── Reminders ───────────────────────────────────────────────────────────

-- Writes down what to remind people of; the timer then wakes their devices (quiet hours and their choices apply).
create or replace function core.remind_due(p_now timestamptz default now()) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  today date := (p_now at time zone 'America/New_York')::date;
  n_at int := 0; n_ev int := 0; n_day int := 0; p record; d record;
begin
  -- At their time: a task's reminder (its own, or the time of something recorded as a reminder).
  with ready as (
    select i.id, i.title, coalesce(i.remind_at, i.due_at) as at from core.work_items i
      join core.work_projects l on l.id = i.project_id join core.work_spaces s on s.id = l.space_id
     where not i.closed and not i.archived and not l.archived and not s.archived
       and (i.remind_at is not null or (i.due_has_time and i.fields ->> 'hub_type' = 'reminder'))
       and coalesce(i.remind_at, i.due_at) between p_now - interval '12 hours' and p_now
       and (i.reminded_at is null or i.reminded_at < coalesce(i.remind_at, i.due_at))
  ), said as (
    insert into core.notifications (person_id, kind, title, body, url)
      select a.person_id, 'due', left('Reminder: ' || r.title, 120), '', '/#/work/i/' || r.id
        from ready r join core.work_assignees a on a.item_id = r.id join core.people x on x.id = a.person_id and x.active and x.email not like '%@assistants.mkc.invalid'
    returning 1
  ), marked as (update core.work_items i set reminded_at = p_now from ready r where i.id = r.id returning 1)
  select count(*) into n_at from said;

  with ready as (
    select e.id, e.title, e.starts_at, e.all_day, e.owner_person_id from core.events e
     where e.status = 'on' and e.owner_person_id is not null and e.remind_at between p_now - interval '12 hours' and p_now
       and (e.reminded_at is null or e.reminded_at < e.remind_at)
  ), said as (
    insert into core.notifications (person_id, kind, title, body, url)
      select r.owner_person_id, 'due', left('Coming up: ' || r.title, 120),
             to_char(r.starts_at at time zone 'America/New_York', case when r.all_day then 'FMDay, FMMonth FMDD' else 'FMDay, FMMonth FMDD, FMHH12:MI AM' end), '/#/work/t/calendar'
        from ready r
    returning 1
  ), marked as (update core.events e set reminded_at = p_now from ready r where e.id = r.id returning 1)
  select count(*) into n_ev from said;

  -- Each morning at 8, theirs: one line for the day. Only people with a device that would show it.
  for p in select x.id, coalesce(f.timezone, 'America/New_York') as zone from core.people x left join core.person_profiles f on f.person_id = x.id
            where x.active and exists (select 1 from core.push_subscriptions s where s.person_id = x.id) loop
    begin
      if extract(hour from p_now at time zone p.zone) <> 8 then continue; end if;
    exception when invalid_parameter_value then
      if extract(hour from p_now at time zone 'America/New_York') <> 8 then continue; end if;
    end;
    if exists (select 1 from core.notifications n where n.person_id = p.id and n.kind = 'due' and n.url = '/#/work' and n.created_at > p_now - interval '20 hours') then continue; end if;
    select count(*) filter (where day = today)::int as now_due, count(*) filter (where day < today)::int as late,
           (array_agg(title order by (day = today) desc, (came_from is not distinct from 'ask') desc, rank, day desc))[1:3] as names
      into d
      from (select i.title, i.came_from, core.hub_due_day(i.due_at, i.due_has_time) as day, array_position(array['urgent', 'high', 'normal', 'low'], i.priority) as rank
              from core.work_items i join core.work_assignees a on a.item_id = i.id and a.person_id = p.id
              join core.work_projects l on l.id = i.project_id join core.work_spaces s on s.id = l.space_id
             where not i.closed and not i.archived and i.someday_at is null and i.due_at < p_now + interval '2 days' and not l.archived and not s.archived and l.kind <> 'ideas'
               and (not s.members_only or exists (select 1 from core.work_space_members m where m.space_id = s.id and m.person_id = p.id))) t
     where day <= today;
    -- Late ones alone are no news every morning: only with something due today, or on Mondays.
    if d.now_due = 0 and (d.late = 0 or extract(isodow from today) <> 1) then continue; end if;
    insert into core.notifications (person_id, kind, title, body, url)
      values (p.id, 'due', case when d.now_due > 0 then d.now_due || ' due today' || case when d.late > 0 then ', ' || d.late || ' overdue' else '' end else d.late || ' overdue' end,
              left(array_to_string(d.names, ' · '), 300), '/#/work');
    n_day := n_day + 1;
  end loop;
  return jsonb_build_object('reminders', n_at, 'events', n_ev, 'mornings', n_day);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'core' and p.proname in ('ask_take', 'ask_reopen', 'office_answer', 'office_answers', 'office_ack_answer', 'hub_brief', 'ask_taken_done', 'remind_due') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
