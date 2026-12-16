-- 025: MKC Core — the office's activity feed, the Needs you inbox and MK's answers.
--
-- MK's ask, Dec 15 2026: updates read as activity, not as long descriptions;
-- one place for everything that needs him; answers he gives in the office or
-- in Claude Duet land in the same place; bots' duty items close themselves.
--
-- 1. Comments get a kind (sql/009's core.work_comments, new columns only):
--      update    a bot's finding, no tag
--      fyi       MK should know; no answer needed
--      question  MK answers                      state open → answered | skipped | resolved
--      approval  MK approves (or answers/denies) state open → approved | denied | answered | skipped | resolved
--      answer    MK's answer, under its question (parent_id)
--      system    MKC Core's own note (a missed run)
--    A finding has a one-line headline that names the person or company, up to
--    3 short bullets, and optionally who it is about and a deadline. body keeps
--    the same text as plain lines, so every older reader still shows it.
--
-- 2. core.office_post(item, bot, kind, headline, bullets, about, deadline)
--    posts one finding as its own comment. Bots use it instead of long
--    descriptions; core.office_file keeps a description to three lines and
--    moves longer text into the first comment; core.office_propose posts each
--    proposal as an approval on the check-in's Daily Sync item.
--
-- 3. core.office_answer(id, answer, source, action) records MK's answer:
--    who, when, what and where (office | duet | core), as a comment under the
--    question. id is the question's id, or an item's id when the item has one
--    open question, or an older item marked waiting on MK. A question already
--    answered elsewhere comes back { ok: false, already: true }, so Duet stops
--    asking. The bot that asked sees the answer in core.office_open(bot)
--    (rows with "type": "answer") and marks it acted on with
--    core.office_ack_answer(id, bot). An answer is never a gate: anything that
--    sends, pays, signs or deletes still asks at the Hanger's gate.
--
-- 4. core.office_inbox_sync — every open question and approval (and the older
--    items still marked waiting on MK), urgent first: older than 48 hours or
--    due within 72. Claude Duet's routine reads it on MKC-Admin.
--
-- 5. Duty items (fields.office_duty) are the runs' own: a run closes its item.
--    core.office_sweep_duties(), every 15 minutes by pg_cron (job
--    core-office-sweep), marks an item 2 hours past due and still open as a
--    missed run (fields.run_missed, a system comment) and makes the next one,
--    then archives it after 24 hours. core.office_missed_runs() lists them;
--    core.office_open('ea') carries a "brief" row with the missed runs and the
--    Needs you items older than 24 hours for Sloane's morning brief.
--
-- Turn the sweep off: select cron.unschedule('core-office-sweep');

-- 1. Comment kinds -------------------------------------------------------------

alter table core.work_comments add column if not exists kind text;
alter table core.work_comments add column if not exists bot text;
alter table core.work_comments add column if not exists headline text;
alter table core.work_comments add column if not exists bullets jsonb;
alter table core.work_comments add column if not exists about text;
alter table core.work_comments add column if not exists deadline timestamptz;
alter table core.work_comments add column if not exists state text;
alter table core.work_comments add column if not exists parent_id uuid;
alter table core.work_comments add column if not exists answer text;
alter table core.work_comments add column if not exists answered_by text;
alter table core.work_comments add column if not exists answered_at timestamptz;
alter table core.work_comments add column if not exists answer_source text;
alter table core.work_comments add column if not exists acted_at timestamptz;

do $$ begin
  alter table core.work_comments add constraint work_comments_kind_check
    check (kind is null or kind in ('update', 'fyi', 'question', 'approval', 'answer', 'system'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table core.work_comments add constraint work_comments_state_check
    check (state is null or state in ('open', 'answered', 'approved', 'denied', 'skipped', 'resolved'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table core.work_comments add constraint work_comments_source_check
    check (answer_source is null or answer_source in ('office', 'duet', 'core'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table core.work_comments add constraint work_comments_parent_fkey
    foreign key (parent_id) references core.work_comments (id) on delete set null;
exception when duplicate_object then null; end $$;

create index if not exists work_comments_asks_open on core.work_comments (created_at)
  where kind in ('question', 'approval') and state = 'open';
create index if not exists work_comments_answers_unacted on core.work_comments (bot)
  where kind in ('question', 'approval') and state <> 'open' and acted_at is null;

-- 2. Posting -------------------------------------------------------------------

/** A deadline as a bot writes it: a date means 5 pm New York that day. */
create or replace function core.office_deadline(p_deadline text) returns timestamptz
language plpgsql stable set search_path = '' as $$
declare d text := trim(coalesce(p_deadline, ''));
begin
  if d = '' then return null; end if;
  if d ~ '^\d{4}-\d{2}-\d{2}$' then return (d || ' 17:00')::timestamp at time zone 'America/New_York'; end if;
  return d::timestamptz;
exception when others then
  raise exception 'office: "%" is not a deadline; write YYYY-MM-DD or a full date and time', p_deadline;
end $$;

create or replace function core.office_post(
  p_item uuid, p_bot text, p_kind text, p_headline text,
  p_bullets text[] default '{}', p_about text default null, p_deadline text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  k text := lower(trim(coalesce(p_kind, '')));
  h text := regexp_replace(trim(coalesce(p_headline, '')), '\s+', ' ', 'g');
  ab text := nullif(left(regexp_replace(trim(coalesce(p_about, '')), '\s+', ' ', 'g'), 120), '');
  dl timestamptz := core.office_deadline(p_deadline);
  bl text[] := '{}';
  x text;
  cid uuid;
begin
  if k in ('', 'note', 'info', 'finding') then k := 'update'; end if;
  if k not in ('update', 'fyi', 'question', 'approval') then
    raise exception 'office: a comment is update, fyi, question or approval, not "%"', p_kind;
  end if;
  if not exists (select 1 from core.work_items where id = p_item and not archived) then
    raise exception 'office: no such item';
  end if;
  if not core.office_may_change(p_item) then
    raise exception 'office: that item is not the office''s; post on your own item or the Daily Sync';
  end if;
  if h = '' then raise exception 'office: a comment needs a one-line headline that names the person or company'; end if;
  if length(h) > 160 then
    raise exception 'office: the headline is % characters; keep it to one line under 160 and put the rest in up to 3 bullets', length(h);
  end if;
  foreach x in array coalesce(p_bullets, '{}'::text[]) loop
    x := regexp_replace(regexp_replace(trim(coalesce(x, '')), '\s+', ' ', 'g'), '^[-•*]\s*', '');
    if x <> '' then
      if length(x) > 200 then raise exception 'office: a bullet is % characters; keep each under about 15 words', length(x); end if;
      bl := array_append(bl, x);
    end if;
  end loop;
  if cardinality(bl) > 3 then
    raise exception 'office: % bullets; post one finding per comment, with at most 3 bullets', cardinality(bl);
  end if;

  -- The same finding twice in a day is one comment.
  select id into cid from core.work_comments
    where item_id = p_item and bot = b and headline = h and kind is not distinct from k and created_at > now() - interval '1 day'
    limit 1;
  if cid is not null then return jsonb_build_object('id', cid, 'item_id', p_item, 'kind', k, 'already', true); end if;

  insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets, about, deadline, state)
  values (p_item, upper(b) || ' (AI assistant)',
          h || coalesce(E'\n' || (select string_agg('• ' || y, E'\n') from unnest(bl) y), ''),
          k, b, h, to_jsonb(bl), ab, dl, case when k in ('question', 'approval') then 'open' end)
  returning id into cid;

  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.post', 'work_item', p_item::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'kind', k, 'comment', cid, 'headline', h));
  return jsonb_build_object('id', cid, 'item_id', p_item, 'kind', k, 'state', case when k in ('question', 'approval') then 'open' end);
end $$;

-- 3. Answers -------------------------------------------------------------------

create or replace function core.office_answer(
  p_id uuid, p_answer text default null, p_source text default 'office', p_action text default 'answer'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a text := lower(trim(coalesce(p_action, 'answer')));
  src text := lower(trim(coalesce(p_source, 'office')));
  txt text := nullif(left(trim(coalesce(p_answer, '')), 4000), '');
  q record;
  it record;
  n int;
  st text;
  label text;
  aid uuid;
  sync uuid;
  closer jsonb;
begin
  if a in ('approved', 'yes') then a := 'approve'; elsif a in ('denied', 'no') then a := 'deny';
  elsif a in ('skipped') then a := 'skip'; elsif a in ('resolved', 'done') then a := 'resolve'; elsif a = 'answered' then a := 'answer'; end if;
  if a not in ('answer', 'approve', 'deny', 'skip', 'resolve') then
    raise exception 'office: an answer is answer, approve, deny, skip or resolve, not "%"', p_action;
  end if;
  if src not in ('office', 'duet', 'core') then raise exception 'office: the source is office, duet or core'; end if;
  if a = 'answer' and txt is null then raise exception 'office: an answer needs its text'; end if;

  select * into q from core.work_comments where id = p_id for update;
  if not found then
    select * into it from core.work_items where id = p_id and not archived;
    if not found then raise exception 'office: % is neither an open question nor an item', p_id; end if;
    select count(*) into n from core.work_comments where item_id = p_id and kind in ('question', 'approval') and state = 'open';
    if n > 1 then
      raise exception 'office: that item has % open questions; answer each by its own id (core.office_inbox_sync)', n;
    elsif n = 1 then
      select * into q from core.work_comments where item_id = p_id and kind in ('question', 'approval') and state = 'open' for update;
    elsif 'waiting-on-mk' = any (it.tags) and not it.closed then
      -- An older item marked waiting on MK: its question is written down now, then answered like any other.
      insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets, state, created_at)
      values (it.id, coalesce(upper(it.fields ->> 'office_bot'), 'OFFICE') || ' (AI assistant)', left(it.title, 10000),
              case when (select key from core.office_places where project_id = it.project_id) = 'daily-sync' then 'approval' else 'question' end,
              it.fields ->> 'office_bot', left(it.title, 160), '[]'::jsonb, 'open', it.created_at)
      returning * into q;
      update core.work_items set tags = array_remove(tags, 'waiting-on-mk'), updated_at = now() where id = it.id;
    else
      return jsonb_build_object('ok', false, 'already', true, 'id', p_id, 'state', 'nothing open');
    end if;
  end if;

  if q.kind is null or q.kind not in ('question', 'approval') then
    raise exception 'office: that comment is not a question or an approval';
  end if;
  if q.state <> 'open' then
    return jsonb_build_object('ok', false, 'already', true, 'id', q.id, 'item_id', q.item_id, 'state', q.state,
                              'answered_at', q.answered_at, 'answered_by', q.answered_by, 'source', q.answer_source);
  end if;

  st := case a when 'answer' then 'answered' when 'approve' then 'approved' when 'deny' then 'denied' when 'skip' then 'skipped' else 'resolved' end;
  label := case a when 'approve' then 'Approved' when 'deny' then 'Denied' when 'skip' then 'Skipped' when 'resolve' then 'Resolved' else 'Answered' end;
  update core.work_comments
    set state = st, answer = coalesce(txt, label), answered_by = 'MK', answered_at = now(), answer_source = src
    where id = q.id;
  insert into core.work_comments (item_id, author_name, body, kind, bot, parent_id, state, answer, answered_by, answered_at, answer_source)
  values (q.item_id, 'MK', coalesce(txt, label), 'answer', q.bot, q.id, st, coalesce(txt, label), 'MK', now(), src)
  returning id into aid;

  -- A Daily Sync check-in with nothing left open closes itself.
  select project_id into sync from core.office_places where key = 'daily-sync';
  if sync is not null
     and exists (select 1 from core.work_items where id = q.item_id and project_id = sync and not closed)
     and not exists (select 1 from core.work_comments where item_id = q.item_id and kind in ('question', 'approval') and state = 'open') then
    select s into closer from jsonb_array_elements(core.office_statuses(sync)) s where s ->> 'type' = 'closed' limit 1;
    if closer is not null then
      update core.work_items set status = closer ->> 'name', status_type = 'closed', closed = true,
        completed_at = coalesce(completed_at, now()), tags = array_remove(tags, 'waiting-on-mk'), updated_at = now()
        where id = q.item_id;
    end if;
  end if;

  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.answer', 'work_item', q.item_id::text,
          jsonb_build_object('actor_type', 'owner', 'by', 'MK', 'source', src, 'action', a, 'state', st, 'question', q.id, 'bot', q.bot));
  return jsonb_build_object('ok', true, 'id', q.id, 'item_id', q.item_id, 'bot', q.bot, 'kind', q.kind,
                            'state', st, 'answer', coalesce(txt, label), 'answer_id', aid, 'source', src);
end $$;

/** A bot's answers from MK that it has not acted on yet, as rows it can read and act on. */
create or replace function core.office_answers(p_bot text) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'type', 'answer', 'question_id', c.id, 'item_id', c.item_id, 'item', i.title,
    'asked', c.headline, 'kind', c.kind, 'decision', c.state, 'answer', c.answer,
    'answered_at', to_char(c.answered_at at time zone 'America/New_York', 'YYYY-MM-DD HH24:MI'), 'source', c.answer_source,
    'todo', case c.state
      when 'skipped' then 'MK skipped this. Do not ask again unless something changes. Then: select core.office_ack_answer(''' || c.id || ''', ''' || c.bot || ''');'
      when 'resolved' then 'MK resolved this; nothing to do. Then: select core.office_ack_answer(''' || c.id || ''', ''' || c.bot || ''');'
      when 'denied' then 'MK said no. Do not do it. Then: select core.office_ack_answer(''' || c.id || ''', ''' || c.bot || ''');'
      else 'Act on this answer within the rules. It is not a gate: anything that sends, pays, signs or deletes still asks at the Hanger''s gate first. Then: select core.office_ack_answer(''' || c.id || ''', ''' || c.bot || ''', $q$what you did$q$);'
    end)
  from core.work_comments c join core.work_items i on i.id = c.item_id
  where c.kind in ('question', 'approval') and c.state <> 'open' and c.acted_at is null
    and c.bot = core.office_bot(p_bot)
  order by c.answered_at;
$$;

create or replace function core.office_ack_answer(p_id uuid, p_bot text, p_note text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  c record;
  note text := nullif(regexp_replace(trim(coalesce(p_note, '')), '\s+', ' ', 'g'), '');
begin
  select * into c from core.work_comments where id = p_id and kind in ('question', 'approval') for update;
  if not found or c.bot is distinct from b then raise exception 'office: no question of yours with that id'; end if;
  if c.state = 'open' then raise exception 'office: MK has not answered that yet'; end if;
  if c.acted_at is not null then return jsonb_build_object('ok', true, 'already', true, 'id', c.id); end if;
  update core.work_comments set acted_at = now() where id = c.id;
  if note is not null then
    insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets, parent_id)
    values (c.item_id, upper(b) || ' (AI assistant)', left(note, 10000), 'update', b, left(note, 160), '[]'::jsonb, c.id);
  end if;
  return jsonb_build_object('ok', true, 'id', c.id, 'item_id', c.item_id);
end $$;

-- 4. The inbox -----------------------------------------------------------------

create or replace view core.office_inbox_sync with (security_invoker = true) as
select * from (
  select c.id, c.kind, c.bot, c.item_id, i.title as item, i.project_id, p.name as project,
         c.headline as question, c.about, c.bullets, c.created_at, c.deadline,
         round((extract(epoch from now() - c.created_at) / 3600)::numeric, 1) as age_hours,
         (c.created_at < now() - interval '48 hours'
          or (c.deadline is not null and c.deadline < now() + interval '72 hours')) as urgent,
         'comment'::text as source
  from core.work_comments c
  join core.work_items i on i.id = c.item_id
  join core.work_projects p on p.id = i.project_id
  where c.kind in ('question', 'approval') and c.state = 'open' and not i.archived and not p.archived
  union all
  select i.id, 'waiting', i.fields ->> 'office_bot', i.id, i.title, i.project_id, p.name,
         i.title, null, null, i.created_at, i.due_at,
         round((extract(epoch from now() - i.created_at) / 3600)::numeric, 1),
         (i.created_at < now() - interval '48 hours'
          or (i.due_at is not null and i.due_at < now() + interval '72 hours')),
         'item'
  from core.work_items i
  join core.work_projects p on p.id = i.project_id
  where 'waiting-on-mk' = any (i.tags) and not i.closed and not i.archived and not p.archived
) x
order by urgent desc, deadline nulls last, created_at;

-- 5. Duty items ----------------------------------------------------------------

/** The next one of a repeating item, made once (fields.repeat_of), whether or not this one is closed. */
create or replace function core.office_make_next(p_item uuid) returns uuid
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
  if not found or i.recurrence is null then return null; end if;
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
          (i.fields - 'run_missed' - 'archived_missed') || jsonb_build_object('repeat_of', p_item::text),
          i.time_estimate_min, i.recurrence, i.sort, 'native', false)
  returning id into nid;
  insert into core.work_assignees (item_id, person_id) select nid, a.person_id from core.work_assignees a where a.item_id = p_item;
  insert into core.work_checklist (item_id, body, sort) select nid, c.body, c.sort from core.work_checklist c where c.item_id = p_item;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.repeat', 'work_item', nid::text, jsonb_build_object('actor_type', 'assistant', 'from', p_item, 'every', i.recurrence));
  return nid;
end $$;

/** sql/017's repeat, unchanged in what it does: only a closed, unarchived repeating item makes its next one. */
create or replace function core.office_repeat(p_item uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i record;
begin
  select closed, archived, recurrence into i from core.work_items where id = p_item;
  if not found or i.recurrence is null or not i.closed or i.archived then return null; end if;
  return core.office_make_next(p_item);
end $$;

/** Whether a duty item's run is late: open, and 2 hours past due. */
create or replace function core.office_run_missed(p_closed boolean, p_fields jsonb, p_due timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(not p_closed and p_fields ? 'office_duty' and p_due is not null and p_due < now() - interval '2 hours', false);
$$;

create or replace function core.office_sweep_duties() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  m int := 0;
  ar int := 0;
begin
  for r in
    select id, title, due_at from core.work_items
    where fields ? 'office_duty' and not closed and not archived and due_at < now() - interval '2 hours'
      and coalesce((fields ->> 'run_missed')::timestamptz, '-infinity'::timestamptz) < due_at
    for update skip locked
  loop
    update core.work_items set fields = fields || jsonb_build_object('run_missed', now()), updated_at = now() where id = r.id;
    insert into core.work_comments (item_id, author_name, body, kind, headline, bullets)
    values (r.id, 'MKC Core', 'Run missed: not closed by ' || core.office_stamp(r.due_at + interval '2 hours'), 'system',
            'Run missed: not closed by ' || core.office_stamp(r.due_at + interval '2 hours'),
            '["Sloane flags it under Team in her next run", "The next one is already made", "Archived after 24 hours if still open"]'::jsonb);
    perform core.office_make_next(r.id);
    m := m + 1;
  end loop;
  for r in
    select id from core.work_items
    where fields ? 'office_duty' and not closed and not archived and due_at < now() - interval '24 hours'
    for update skip locked
  loop
    perform core.office_make_next(r.id);
    update core.work_items
      set archived = true, updated_at = now(),
          fields = fields || jsonb_build_object('run_missed', coalesce(fields -> 'run_missed', to_jsonb(now())), 'archived_missed', now())
      where id = r.id;
    insert into core.work_comments (item_id, author_name, body, kind, headline, bullets)
    values (r.id, 'MKC Core', 'Archived automatically: the run missed it for 24 hours', 'system',
            'Archived automatically: the run missed it for 24 hours', '[]'::jsonb);
    ar := ar + 1;
  end loop;
  if m + ar > 0 then
    insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
    values (null, 'office', 'office.sweep', 'work_item', '', jsonb_build_object('actor_type', 'system', 'missed', m, 'archived', ar));
  end if;
  return jsonb_build_object('missed', m, 'archived', ar);
end $$;

/** Runs that missed their duty item in the last p_hours: still open past due, or archived by the sweep. */
create or replace function core.office_missed_runs(p_hours int default 26) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', i.id, 'title', i.title, 'bot', i.fields ->> 'office_bot',
    'due', to_char(i.due_at at time zone 'America/New_York', 'Dy Mon DD, FMHH12:MI AM'),
    'state', case when i.archived then 'archived' else 'open' end,
    'hours_late', round((extract(epoch from now() - i.due_at) / 3600)::numeric, 1))
  from core.work_items i
  where i.fields ? 'office_duty' and not i.closed and i.due_at is not null
    and i.due_at > now() - make_interval(hours => greatest(p_hours, 1) + 24)
    and ((not i.archived and i.due_at < now() - interval '2 hours')
         or (i.archived and (i.fields ->> 'archived_missed')::timestamptz > now() - make_interval(hours => greatest(p_hours, 1))))
  order by i.due_at;
$$;

/** Sloane's morning brief: Needs you items older than 24 hours, and the missed runs. */
create or replace function core.office_brief() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'type', 'brief',
    'needs_you_over_24h', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'kind', s.kind, 'bot', s.bot, 'question', s.question, 'about', s.about, 'item', s.item,
        'age_hours', s.age_hours, 'deadline', to_char(s.deadline at time zone 'America/New_York', 'Dy Mon DD, FMHH12:MI AM'), 'urgent', s.urgent))
      from core.office_inbox_sync s where s.age_hours >= 24), '[]'::jsonb),
    'missed_runs', coalesce((select jsonb_agg(m) from core.office_missed_runs(26) m), '[]'::jsonb),
    'todo', 'Morning brief: under Needs you, list every needs_you_over_24h item (and every gate ask older than 24 hours). Under Team, flag each missed run by bot and duty.');
$$;

/** An item as the office functions return it, now with its duty state and open asks. */
create or replace function core.office_item_json(p_item uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', i.id, 'title', i.title, 'status', i.status, 'closed', i.closed,
    'due', case when i.due_at is null then null else to_char(i.due_at at time zone 'America/New_York', 'YYYY-MM-DD') end,
    'priority', i.priority, 'tags', to_jsonb(i.tags),
    'project', p.name, 'space', s.slug,
    'bot', i.fields ->> 'office_bot', 'route', i.fields ->> 'office_route',
    'waiting', 'waiting-on-mk' = any (i.tags),
    'duty', i.fields ? 'office_duty',
    'run_missed', core.office_run_missed(i.closed, i.fields, i.due_at),
    'asks_open', (select count(*) from core.work_comments c where c.item_id = i.id and c.kind in ('question', 'approval') and c.state = 'open')
  )
  from core.work_items i join core.work_projects p on p.id = i.project_id join core.work_spaces s on s.id = p.space_id
  where i.id = p_item;
$$;

/** A bot's desk: its open items, MK's answers it has not acted on, and (for Sloane) the brief. */
create or replace function core.office_open(p_bot text) returns setof jsonb
language plpgsql stable security definer set search_path = '' as $$
declare b text := core.office_bot(p_bot);
begin
  return query
    select core.office_item_json(i.id) || jsonb_build_object('type', 'item')
    from core.work_items i
    where not i.closed and not i.archived
      and (i.fields ->> 'office_bot' = b
           or i.project_id = (select project_id from core.office_places where key = 'home:' || b))
    order by i.due_at nulls last, i.created_at;
  return query select a from core.office_answers(b) a;
  if b = 'ea' then return query select core.office_brief(); end if;
end $$;

/** sql/012's proposal, now an approval comment on the check-in's Daily Sync item. */
create or replace function core.office_propose(p_bot text, p_sync_title text, p_line text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  pid uuid;
  t text := left(regexp_replace(trim(coalesce(p_sync_title, '')), '\s+', ' ', 'g'), 300);
  line text := left(regexp_replace(trim(coalesce(p_line, '')), '\s+', ' ', 'g'), 500);
  h text;
  item uuid;
  st jsonb;
  cid uuid;
begin
  if t = '' or line = '' then raise exception 'office: a proposal needs the check-in''s title and a line'; end if;
  select project_id into pid from core.office_places where key = 'daily-sync';
  if pid is null then raise exception 'office: the Daily Sync project is missing (sql/012)'; end if;
  select id into item from core.work_items
    where project_id = pid and title = t and not closed and not archived and created_at > now() - interval '2 days'
    order by created_at desc limit 1;
  if item is null then
    st := core.office_statuses(pid) -> 0;
    insert into core.work_items (project_id, title, body, status, status_type, tags, fields, source)
    values (pid, t, 'Proposals from ' || upper(b) || ' for MK''s yes. Each one is a comment below.', st ->> 'name', coalesce(st ->> 'type', 'open'),
            array['sync'], jsonb_build_object('office_bot', b, 'office_route', 'proposal'), 'native')
    returning id into item;
  end if;
  h := case when length(line) <= 160 then line else left(line, 159) || '…' end;
  select id into cid from core.work_comments where item_id = item and kind = 'approval' and lower(headline) = lower(h) limit 1;
  if cid is null then
    insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets, state)
    values (item, upper(b) || ' (AI assistant)', line, 'approval', b, h, '[]'::jsonb, 'open')
    returning id into cid;
    insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
    values (null, 'office', 'office.propose', 'work_item', item::text, jsonb_build_object('actor_type', 'assistant', 'bot', b, 'line', line, 'comment', cid));
  end if;
  return core.office_item_json(item) || jsonb_build_object('line_id', cid, 'line', line);
end $$;

/** sql/012's filing, with the description kept to three lines; longer text becomes the first comment. */
create or replace function core.office_file(p_bot text, p_route text, p_title text, p_body text default '', p_due date default null,
                                            p_where text default null, p_waiting boolean default false, p_priority text default null)
returns jsonb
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

  -- A description is what it is, who owns it, when it is due: three lines at most.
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
          case when p_waiting then array['waiting-on-mk'] else '{}'::text[] end,
          jsonb_build_object('office_bot', b, 'office_route', r), 'native')
  returning id into item;

  if full_text <> '' then
    insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets)
    values (item, upper(b) || ' (AI assistant)', full_text, 'update', b, 'Full text from ' || upper(b), '[]'::jsonb);
  end if;

  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.file', 'work_item', item::text, jsonb_build_object('actor_type', 'assistant', 'bot', b, 'route', r, 'title', t));
  return core.office_item_json(item);
end $$;

-- Grants: only the service role (the office door, Claude's SQL) calls these. ------

revoke all on core.office_inbox_sync from public, anon, authenticated;
grant select on core.office_inbox_sync to service_role;
do $$
declare f text;
begin
  foreach f in array array[
    'core.office_deadline(text)',
    'core.office_post(uuid, text, text, text, text[], text, text)',
    'core.office_answer(uuid, text, text, text)',
    'core.office_answers(text)',
    'core.office_ack_answer(uuid, text, text)',
    'core.office_make_next(uuid)',
    'core.office_repeat(uuid)',
    'core.office_run_missed(boolean, jsonb, timestamptz)',
    'core.office_sweep_duties()',
    'core.office_missed_runs(int)',
    'core.office_brief()',
    'core.office_item_json(uuid)',
    'core.office_open(text)',
    'core.office_propose(text, text, text)',
    'core.office_file(text, text, text, text, date, text, boolean, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- Proposals still open as Daily Sync lines become approvals, once. ----------------

insert into core.work_comments (item_id, author_name, body, kind, bot, headline, bullets, state, created_at)
select l.item_id, coalesce(upper(i.fields ->> 'office_bot'), 'OFFICE') || ' (AI assistant)', l.body, 'approval',
       i.fields ->> 'office_bot', case when length(l.body) <= 160 then l.body else left(l.body, 159) || '…' end, '[]'::jsonb, 'open',
       coalesce(i.created_at, now())
from core.work_checklist l
join core.work_items i on i.id = l.item_id
join core.office_places p on p.project_id = i.project_id and p.key = 'daily-sync'
where not l.done and not i.closed and not i.archived and length(trim(l.body)) > 0
  and not exists (select 1 from core.work_comments c where c.item_id = l.item_id and c.kind = 'approval'
                  and lower(c.headline) = lower(case when length(l.body) <= 160 then l.body else left(l.body, 159) || '…' end));

-- The sweep: every 15 minutes, where pg_cron is installed (MKC-Admin has it, sql/023). --

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('core-office-sweep', '*/15 * * * *', 'select core.office_sweep_duties()');
  end if;
end $$;

select core.office_sweep_duties();
