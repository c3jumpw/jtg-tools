-- 037 · Questions that need someone's input (MK, Dec 22: "items requiring input need to be more
-- easily fed to the external party (we have to be objective with this tool)").
--
-- A question or approval is still a comment on a Work item (sql/025). What is new:
--   * who it waits on: MK when nothing is said, a person on the team, or someone outside.
--   * choices to tap, and answers recorded under the name of whoever gave them.
--   * an answer can be taken back until it has been acted on.
--   * a private link for someone outside. They see only the words written for them, never the item.
--     What they send is kept as a reply for the team to use or not: it never answers an assistant's
--     question by itself, because text from outside is information, not an instruction.
-- The office's own calls (core.office_post, office_answer, office_answers) work as before.

alter table core.work_comments add column if not exists options jsonb;
alter table core.work_comments add column if not exists ask_person_id uuid references core.people (id) on delete set null;
alter table core.work_comments add column if not exists ask_name text;
comment on column core.work_comments.options is 'Choices for a question, as a list of short texts.';
comment on column core.work_comments.ask_person_id is 'Who on the team the question waits on. Empty with ask_name empty: MK.';
comment on column core.work_comments.ask_name is 'Someone outside the team the question waits on.';
create index if not exists work_comments_open_asks on core.work_comments (ask_person_id, created_at) where state = 'open';

alter table core.work_comments drop constraint if exists work_comments_source_check;
alter table core.work_comments add constraint work_comments_source_check
  check (answer_source is null or answer_source in ('office', 'duet', 'core', 'link'));

create table if not exists core.ask_links (
  id           uuid primary key default gen_random_uuid(),
  comment_id   uuid not null references core.work_comments (id) on delete cascade,
  to_name      text not null check (char_length(to_name) between 1 and 80),
  question     text not null check (char_length(question) between 1 and 300),
  details      text not null default '' check (char_length(details) <= 4000),
  options      jsonb not null default '[]'::jsonb,
  from_name    text not null default '',
  token_hash   text not null unique,
  created_by   uuid references core.people (id) on delete set null,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  opened_at    timestamptz,
  replied_at   timestamptz,
  reply        text check (char_length(reply) <= 4000),
  revoked_at   timestamptz
);
comment on table core.ask_links is 'A question passed to someone outside by private link: the words they see, and their reply. Only the link''s fingerprint is kept.';
create index if not exists ask_links_comment on core.ask_links (comment_id, created_at);
alter table core.ask_links enable row level security;
revoke all on core.ask_links from public, anon, authenticated;
grant select, insert, update, delete on core.ask_links to service_role;

-- Answers a question, an approval, or an older item marked as waiting on MK: under the name of whoever answered.
create or replace function core.ask_answer(p_id uuid, p_answer text, p_source text, p_action text, p_name text, p_person uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a text := lower(trim(coalesce(p_action, 'answer')));
  src text := lower(trim(coalesce(p_source, 'office')));
  who text := coalesce(nullif(left(trim(coalesce(p_name, '')), 80), ''), 'MK');
  txt text := nullif(left(trim(coalesce(p_answer, '')), 4000), '');
  q record; it record; n int; st text; label text; aid uuid; sync uuid; closer jsonb;
begin
  if a in ('approved', 'yes') then a := 'approve'; elsif a in ('denied', 'no') then a := 'deny';
  elsif a in ('skipped') then a := 'skip'; elsif a in ('resolved', 'done') then a := 'resolve'; elsif a = 'answered' then a := 'answer'; end if;
  if a not in ('answer', 'approve', 'deny', 'skip', 'resolve') then
    raise exception 'office: an answer is answer, approve, deny, skip or resolve, not "%"', p_action;
  end if;
  if src not in ('office', 'duet', 'core', 'link') then raise exception 'office: the source is office, duet or core'; end if;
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
    set state = st, answer = coalesce(txt, label), answered_by = who, answered_at = now(), answer_source = src
    where id = q.id;
  insert into core.work_comments (item_id, author_person_id, author_name, body, kind, bot, parent_id, state, answer, answered_by, answered_at, answer_source)
  values (q.item_id, p_person, who, coalesce(txt, label), 'answer', q.bot, q.id, st, coalesce(txt, label), who, now(), src)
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
  values (p_person, 'office', 'office.answer', 'work_item', q.item_id::text,
          jsonb_build_object('actor_type', case when p_person is null then 'owner' else 'person' end, 'by', who, 'source', src, 'action', a, 'state', st, 'question', q.id, 'bot', q.bot));
  return jsonb_build_object('ok', true, 'id', q.id, 'item_id', q.item_id, 'bot', q.bot, 'kind', q.kind,
                            'state', st, 'answer', coalesce(txt, label), 'answer_id', aid, 'source', src);
end $$;

-- The office's and Duet's call, unchanged for them: MK's answer.
create or replace function core.office_answer(p_id uuid, p_answer text default null, p_source text default 'office', p_action text default 'answer') returns jsonb
language sql security definer set search_path = '' as $$
  select core.ask_answer(p_id, p_answer, case when lower(trim(coalesce(p_source, 'office'))) = 'link' then 'not a source' else p_source end, p_action, 'MK', null);
$$;

-- Takes an answer back, until someone has acted on it: the question is open again.
create or replace function core.ask_reopen(p_id uuid, p_name text, p_person uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare q record; it record; st jsonb;
begin
  select * into q from core.work_comments where id = p_id and kind in ('question', 'approval') for update;
  if not found then raise exception 'office: that is not a question'; end if;
  if q.state = 'open' then return jsonb_build_object('ok', true, 'id', q.id, 'state', 'open'); end if;
  if q.acted_at is not null then raise exception 'office: that answer has been acted on already; write a comment instead'; end if;
  if q.answered_at < now() - interval '7 days' then raise exception 'office: that answer is over a week old; write a comment instead'; end if;
  delete from core.work_comments where parent_id = q.id and kind = 'answer';
  update core.work_comments set state = 'open', answer = null, answered_by = null, answered_at = null, answer_source = null where id = q.id;
  select * into it from core.work_items where id = q.item_id for update;
  if it.closed and it.completed_at >= q.answered_at - interval '1 minute' and it.project_id = (select project_id from core.office_places where key = 'daily-sync') then
    select s into st from jsonb_array_elements(core.office_statuses(it.project_id)) s where s ->> 'type' = 'open' limit 1;
    if st is not null then
      update core.work_items set status = st ->> 'name', status_type = 'open', closed = false, completed_at = null, updated_at = now() where id = it.id;
    end if;
  end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (p_person, 'office', 'office.answer_taken_back', 'work_item', q.item_id::text,
          jsonb_build_object('actor_type', 'person', 'by', p_name, 'question', q.id, 'was', q.state, 'answer', q.answer));
  return jsonb_build_object('ok', true, 'id', q.id, 'item_id', q.item_id, 'state', 'open');
end $$;

-- An assistant asks for input: one question, choices to tap, and who it is for.
create or replace function core.hub_ask(
  p_by        text,                    -- the assistant's code (or a person's email)
  p_item      uuid,                    -- the Work item it is about
  p_question  text,                    -- one line: what the person has to decide
  p_options   text[] default null,     -- up to 6 choices to tap; leave out for a yes/no or a free answer
  p_why       text[] default null,     -- up to 3 short lines: what they need to know to decide
  p_kind      text default 'question', -- question | approval (a yes or a no)
  p_from      text default 'mk',       -- mk, an email or a name on the team, or 'outside: Jane Doe'
  p_deadline  text default null,       -- 2027-01-06, or 2027-01-06 09:00 (New York)
  p_about     text default null        -- the person, client or thing it is about
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  a record; o record; w record;
  k text := lower(trim(coalesce(p_kind, 'question')));
  h text := regexp_replace(trim(coalesce(p_question, '')), '\s+', ' ', 'g');
  outside text := nullif(left(trim(substring(coalesce(p_from, '') from '^\s*outside\s*:\s*(.+)$')), 80), '');
  person uuid; opts jsonb; why jsonb; cid uuid; x text;
begin
  a := core.hub_actor(p_by);
  if k not in ('question', 'approval') then raise exception 'hub: ask a question or an approval'; end if;
  if h = '' or length(h) > 160 then raise exception 'hub: the question is one line of up to 160 characters (this one has %)', length(h); end if;
  if not exists (select 1 from core.work_items where id = p_item and not archived) then raise exception 'hub: no task %', p_item; end if;
  if not core.hub_may_change(p_by, p_item) then raise exception 'hub: % may not ask on that one; use your own task', a.code; end if;
  select coalesce(jsonb_agg(left(trim(y), 80)), '[]'::jsonb) into opts from unnest(p_options) y where trim(coalesce(y, '')) <> '';
  if jsonb_array_length(opts) > 6 then raise exception 'hub: up to 6 choices'; end if;
  if jsonb_array_length(opts) = 1 then raise exception 'hub: one choice is no choice; give at least two, or none'; end if;
  foreach x in array coalesce(p_why, '{}'::text[]) loop
    if length(trim(x)) > 200 then raise exception 'hub: keep each line of p_why under 200 characters'; end if;
  end loop;
  select coalesce(jsonb_agg(regexp_replace(trim(y), '^[-•*]\s*', '')), '[]'::jsonb) into why from unnest(p_why) y where trim(coalesce(y, '')) <> '';
  if jsonb_array_length(why) > 3 then raise exception 'hub: up to 3 lines in p_why; the rest belongs in the description'; end if;
  if outside is null then
    o := core.hub_owner(p_from);
    if o.agent is not null then raise exception 'hub: hand an assistant a task instead (core.hub_record, handoff)'; end if;
    if o.person_id is distinct from core.hub_mk() then person := o.person_id; end if;
  end if;
  w := core.hub_time(p_deadline);
  -- The same question while it is still open is the same question.
  select id into cid from core.work_comments where item_id = p_item and headline = h and state = 'open' limit 1;
  if cid is not null then return jsonb_build_object('id', cid, 'item_id', p_item, 'already', true); end if;
  insert into core.work_comments (item_id, author_person_id, author_name, body, kind, bot, headline, bullets, about, deadline, state, options, ask_person_id, ask_name)
  values (p_item, case when a.is_agent then null else a.person_id end,
          case when a.is_agent then upper(a.code) || ' (AI assistant)' else (select full_name from core.people where id = a.person_id) end,
          h || coalesce(E'\n' || (select string_agg('• ' || y, E'\n') from jsonb_array_elements_text(why) y), ''),
          k, case when a.is_agent then a.code end, h, why, nullif(left(trim(coalesce(p_about, '')), 120), ''),
          case when w.at is null then null when w.has_time then w.at else w.at + interval '17 hours' end, 'open',
          nullif(opts, '[]'::jsonb), person, outside)
  returning id into cid;
  perform core.hub_audit(p_by, 'hub.ask', 'work_item', p_item, jsonb_build_object('question', cid, 'kind', k));
  return jsonb_build_object('id', cid, 'item_id', p_item, 'kind', k, 'state', 'open',
    'waits_on', coalesce(outside, (select full_name from core.people where id = person), 'MK'),
    'answered_in', 'https://core.mkcworkspace.com/#/work/t/input');
end $$;

-- What waits on MK leaves out what waits on someone else.
do $$
declare d text; was text; k text;
begin
  d := pg_get_viewdef('core.office_inbox_sync'::regclass, true);
  if position('ask_person_id' in d) = 0 then
    was := 'c.state = ''open''::text AND NOT i.archived';
    if position(was in d) = 0 then raise exception '037: core.office_inbox_sync is not the one expected'; end if;
    d := replace(d, was, 'c.state = ''open''::text AND c.ask_person_id IS NULL AND c.ask_name IS NULL AND NOT i.archived');
    execute 'create or replace view core.office_inbox_sync with (security_invoker = true) as ' || d;
  end if;
  d := pg_get_functiondef('core.hub_brief(text,text,int,int)'::regprocedure);
  if position('ask_person_id' in d) = 0 then
    was := 'where c.kind in (''question'', ''approval'') and c.state = ''open'' and not i.archived';
    if position(was in d) = 0 then raise exception '037: core.hub_brief is not the one expected'; end if;
    execute replace(d, was, was || ' and c.ask_person_id is null and c.ask_name is null');
  end if;
  -- An assistant is told who answered, and that words from outside are information.
  d := pg_get_functiondef('core.office_answers(text)'::regprocedure);
  if position('answered_by' in d) = 0 then
    was := '''source'', c.answer_source,';
    if position(was in d) = 0 then raise exception '037: core.office_answers is not the one expected'; end if;
    execute replace(d, was, was || ' ''answered_by'', c.answered_by,');
  end if;
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'core' and p.proname in ('ask_answer', 'ask_reopen', 'hub_ask', 'office_answer', 'hub_brief', 'office_answers') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
revoke all on core.office_inbox_sync from public, anon, authenticated;
grant select on core.office_inbox_sync to service_role;
