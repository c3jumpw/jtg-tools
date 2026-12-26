-- 048: Frontrow — the digital team drafts statement items.
--
-- MK, Dec 25, 2026: "a digital team member will review builds from Claude
-- sessions etc to scan for latest activities and work with accounting … to
-- determine invoicing / pricing", and checks on a client's tools belong in the
-- same record. MK prices and publishes; the assistants only propose.
--
--   select core.office_statements('dev');
--     the open projects an assistant can draft for, with what's already listed.
--     Only accounting ('acct') also gets the money: the deal and agreed lines.
--
--   select core.office_statement_draft('dev', '<project id>', 'Booking page',
--     '2026-12-22', 'Clients pick a time and get a confirmation', 'Website',
--     'sample-repo@2026-12-22 booking', 'Shipped in version 2.4');
--     adds one draft. p_ref says where the work was found, so the same work
--     never comes in twice, and a draft someone deleted doesn't come back.
--
--   select core.office_statement_note('acct', '<item id>', 'Agreed at …, see the deal');
--     a note for the team beside a draft, such as the agreed price found and where.
--
-- What these can't do: publish, share, set or change a price, touch an item
-- the client has seen, start a project or turn statements on. A price or a link
-- in the client's words is refused. And, whoever writes to the table, an item or
-- agreed line is published only in the name of a person.
--
-- Additive only. Same permissions as the other core.office_* functions.

alter table frontrow.statement_items add column if not exists drafted_by text check (drafted_by is null or drafted_by ~ '^[a-z0-9_]{2,24}$');
alter table frontrow.statement_items add column if not exists source_ref text check (source_ref is null or char_length(source_ref) between 1 and 160);
alter table frontrow.statement_items add column if not exists team_note text check (team_note is null or char_length(team_note) <= 400);
comment on column frontrow.statement_items.drafted_by is 'The assistant that proposed it (core.agents.code); empty when a person added it.';
comment on column frontrow.statement_items.source_ref is 'Where the work was found, so it comes in once per account. Team only: never sent to the client portal.';
comment on column frontrow.statement_items.team_note is 'A note beside the item, such as the agreed price an assistant found. Team only: never sent to the client portal.';
create unique index if not exists statement_items_source_idx on frontrow.statement_items (company_id, source_ref) where source_ref is not null;

-- Publishing is a person's decision, whoever writes to the table.
create or replace function frontrow.statement_person() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.status = 'published' and new.published_by is null and (tg_op = 'INSERT' or old.status <> 'published') then
    raise exception 'statement_guard: only a person can publish to a statement' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function frontrow.statement_person() from public, anon, authenticated;
do $$
declare t text;
begin
  foreach t in array array['statement_items', 'statement_charges'] loop
    execute format('drop trigger if exists %I on frontrow.%I', t || '_person', t);
    execute format('create trigger %I before insert or update of status on frontrow.%I for each row execute function frontrow.statement_person()', t || '_person', t);
  end loop;
end $$;

create or replace function core.office_statements(p_bot text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  money boolean := b = 'acct';
begin
  if not exists (select 1 from core.agents a where a.code = b and a.status = 'active') then
    raise exception 'office: % is not an active assistant', b;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'project', p.id, 'name', p.name, 'account', c.name, 'how_money_works', p.deal_type, 'started_on', p.started_on,
        'items', coalesce((
          select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
              'id', i.id, 'title', i.title, 'done_on', i.done_on, 'status', i.status, 'money', i.billing,
              'ref', i.source_ref, 'note', i.team_note, 'amount', case when money then i.amount_cents / 100.0 end)) order by i.done_on desc, i.id)
            from frontrow.statement_items i where i.project_id = p.id), '[]'::jsonb))
        || case when money then jsonb_build_object(
          'agreed_lines', coalesce((
            select jsonb_agg(jsonb_build_object('kind', l.kind, 'label', l.label, 'amount', l.amount_cents / 100.0, 'agreed_on', l.agreed_on, 'state', l.state, 'status', l.status) order by l.sort, l.id)
              from frontrow.statement_charges l where l.project_id = p.id), '[]'::jsonb),
          'deal', (
            select jsonb_build_object('id', d.id, 'name', d.name, 'stage', d.status,
                     'amount', (select f ->> 'value' from jsonb_array_elements(case when jsonb_typeof(d.custom_fields) = 'array' then d.custom_fields else '[]'::jsonb end) f where f ->> 'name' = 'Opportunity' limit 1))
              from core.tasks d where d.id = p.deal_id and not d.gone and d.trashed_at is null)) else '{}'::jsonb end
        order by c.name, p.created_at)
      from frontrow.statement_projects p join frontrow.companies c on c.id = p.company_id
     where p.closed_on is null and c.active), '[]'::jsonb);
end $$;

create or replace function core.office_statement_draft(
  p_bot     text,                       -- the assistant's code: 'dev', 'tech', 'acct'
  p_project uuid,                       -- an open project, from core.office_statements
  p_title   text,                       -- what the client reads, up to 160 characters
  p_done_on date,                       -- the day it was finished
  p_detail  text default null,          -- what it covers, up to 600
  p_section text default null,          -- a heading on the statement, up to 80
  p_ref     text default null,          -- where the work was found; needed
  p_note    text default null           -- for the team, up to 400
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  b text := core.office_bot(p_bot);
  t text := regexp_replace(trim(coalesce(p_title, '')), '\s+', ' ', 'g');
  d text := nullif(regexp_replace(trim(coalesce(p_detail, '')), '\s+', ' ', 'g'), '');
  s text := regexp_replace(trim(coalesce(p_section, '')), '\s+', ' ', 'g');
  r text := regexp_replace(trim(coalesce(p_ref, '')), '\s+', ' ', 'g');
  n text := nullif(trim(coalesce(p_note, '')), '');
  today date := (now() at time zone 'America/New_York')::date;
  pr record;
  had record;
  nid uuid;
begin
  if not exists (select 1 from core.agents a where a.code = b and a.status = 'active') then
    raise exception 'office: % is not an active assistant', b;
  end if;
  select p.id, p.company_id, p.name, p.deal_type, p.closed_on, c.name as account, c.active into pr
    from frontrow.statement_projects p join frontrow.companies c on c.id = p.company_id where p.id = p_project;
  if not found then raise exception 'office: no such project; a new one is MK''s to start'; end if;
  if pr.closed_on is not null or not pr.active then raise exception 'office: that project is closed'; end if;
  if t = '' then raise exception 'office: say what was finished'; end if;
  if length(t) > 160 then raise exception 'office: the item is % characters; keep it under 160', length(t); end if;
  if length(d) > 600 then raise exception 'office: the details are % characters; keep them under 600', length(d); end if;
  if length(s) > 80 then raise exception 'office: the section is % characters; keep it under 80', length(s); end if;
  if length(n) > 400 then raise exception 'office: the note is % characters; keep it under 400', length(n); end if;
  if r = '' or length(r) > 160 then raise exception 'office: say where the work was found (p_ref), in under 160 characters'; end if;
  if p_done_on is null or p_done_on > today then raise exception 'office: give the day it was finished; only finished work goes on a statement'; end if;
  if concat_ws(' ', t, d, s) ~* '([$€£]\s*[0-9]|[0-9]\s*(usd|dollars?)\y|https?://|www\.|[^\s@]+@[^\s@]+\.[a-z]{2,})' then
    raise exception 'office: the client reads this, so no price, link or email address; put those in the note';
  end if;

  -- One at a time, so the same work can't come in twice or pass the limit.
  perform pg_advisory_xact_lock(hashtext('core.office_statement_draft'));

  select i.id, i.status into had from frontrow.statement_items i where i.company_id = pr.company_id and i.source_ref = r;
  if found then return jsonb_build_object('id', had.id, 'already', true, 'status', had.status); end if;
  if exists (select 1 from core.audit_log a where a.action = 'statement.item_draft' and a.detail ->> 'company_id' = pr.company_id::text and a.detail ->> 'ref' = r) then
    return jsonb_build_object('id', null, 'already', true, 'status', 'deleted', 'why', 'someone deleted this draft, so it stays off');
  end if;
  if (select count(*) from core.audit_log a where a.action = 'statement.item_draft' and a.detail ->> 'bot' = b and (a.at at time zone 'America/New_York')::date = today) >= 25 then
    raise exception 'office: % has added 25 drafts today; group small changes into one item', b;
  end if;

  insert into frontrow.statement_items (project_id, company_id, section, title, detail, done_on, billing, status, sort, drafted_by, source_ref, team_note)
  values (pr.id, pr.company_id, s, t, d, p_done_on,
          case pr.deal_type when 'courtesy' then 'courtesy' when 'as_you_go' then 'unpriced' else 'included' end, 'draft',
          coalesce((select max(i.sort) + 1 from frontrow.statement_items i where i.project_id = pr.id), 0), b, r, n)
  returning id into nid;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'statement.item_draft', 'statement', pr.id::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'company_id', pr.company_id, 'project', pr.id, 'id', nid, 'ref', r));
  return jsonb_build_object('id', nid, 'status', 'draft', 'account', pr.account, 'project', pr.name);
end $$;

create or replace function core.office_statement_note(p_bot text, p_item uuid, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  b text := core.office_bot(p_bot);
  n text := nullif(trim(coalesce(p_note, '')), '');
  it record;
begin
  if not exists (select 1 from core.agents a where a.code = b and a.status = 'active') then
    raise exception 'office: % is not an active assistant', b;
  end if;
  if length(n) > 400 then raise exception 'office: the note is % characters; keep it under 400', length(n); end if;
  update frontrow.statement_items i set team_note = n
   where i.id = p_item and i.status in ('draft', 'in_review') returning i.id, i.project_id, i.company_id into it;
  if not found then raise exception 'office: that isn''t a draft on a statement'; end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'statement.item_note', 'statement', it.project_id::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'company_id', it.company_id, 'project', it.project_id, 'id', it.id));
  return jsonb_build_object('id', it.id, 'noted', n is not null);
end $$;

revoke all on function core.office_statements(text) from public, anon, authenticated;
revoke all on function core.office_statement_draft(text, uuid, text, date, text, text, text, text) from public, anon, authenticated;
revoke all on function core.office_statement_note(text, uuid, text) from public, anon, authenticated;
grant execute on function core.office_statements(text) to service_role;
grant execute on function core.office_statement_draft(text, uuid, text, date, text, text, text, text) to service_role;
grant execute on function core.office_statement_note(text, uuid, text) to service_role;
