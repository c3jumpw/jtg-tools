-- 046: MKC Core — at most five questions a day reach MK from the assistants.
--
-- The digital team's rule since Dec 24, 2026 is "Five questions a day". This
-- holds it here, so it doesn't rely on each assistant counting.
--
--   * What counts: questions and approvals from any assistant (Duet too) that
--     wait on MK, however they were asked, since midnight in New York. Answered
--     and skipped ones count as well: they reached him.
--   * What doesn't: questions for someone else on the team or outside, people's
--     own questions, and the same question asked again while it is still open.
--   * Past the five, one whose deadline is that same day in New York still goes,
--     at most two a day from all of them together (MK, Dec 24, 2026). Those are
--     marked core.work_comments.past_limit.
--   * core.hub_ask refuses any other, and says to add it to the list on the task.
--     So does core.office_post for a question or an approval, the older way to
--     ask; its updates and FYIs go on as before.
--   * core.office_propose (lines for the Daily Sync) is counted, never refused.
--   * core.hub_ask also says how many are left: left_today and extras_left.
--     select core.hub_ask_room(); says the same without asking anything.
--
-- To change the numbers, change core.hub_ask_limits(). Additive only.

alter table core.work_comments add column if not exists past_limit boolean not null default false;
comment on column core.work_comments.past_limit is 'A question to MK that went past the day''s five because it was due that day (sql/046).';

create or replace function core.hub_ask_limits(out a_day integer, out extras integer)
language sql immutable set search_path = '' as $$ select 5, 2 $$;
comment on function core.hub_ask_limits() is 'Questions and approvals the assistants together may send MK in a day, and how many more when due that day.';

-- What is left today: { left_today, extras_left }. Only looks.
create or replace function core.hub_ask_room() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'left_today', greatest(l.a_day - count(c.id) filter (where not c.past_limit), 0),
    'extras_left', greatest(l.extras - count(c.id) filter (where c.past_limit), 0))
  from core.hub_ask_limits() l
  left join core.work_comments c on c.kind in ('question', 'approval') and c.bot is not null
    and c.ask_name is null and (c.ask_person_id is null or c.ask_person_id = core.hub_mk())
    and c.created_at >= date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York'
  group by l.a_day, l.extras;
$$;

-- Takes one of today's places, or refuses. Says what is left after it, and whether it is an extra.
create or replace function core.hub_ask_use(p_deadline timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  room jsonb; five integer; more integer;
begin
  -- One at a time, so two assistants asking at once can't both take the last place.
  perform pg_advisory_xact_lock(hashtext('core.hub_ask_use'));
  room := core.hub_ask_room();
  five := (room ->> 'left_today')::integer;
  more := (room ->> 'extras_left')::integer;
  if five > 0 then return jsonb_build_object('left_today', five - 1, 'extras_left', more, 'extra', false); end if;
  if more > 0 and (p_deadline at time zone 'America/New_York')::date = (now() at time zone 'America/New_York')::date then
    return jsonb_build_object('left_today', 0, 'extras_left', more - 1, 'extra', true);
  end if;
  raise exception 'hub: MK has had his % questions from assistants today, so this one was not sent. Add it to the list on the task (core.hub_update, p_notes: read the task first, it replaces the whole description) and ask it another day if he still has to decide', (core.hub_ask_limits()).a_day;
end $$;

do $$
declare f text;
begin
  foreach f in array array['core.hub_ask_limits()', 'core.hub_ask_room()', 'core.hub_ask_use(timestamptz)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;

do $$
declare
  d text; was text;
  mark constant text := '
  if (room ->> ''extra'')::boolean then update core.work_comments set past_limit = true where id = cid; end if;';
begin
  d := pg_get_functiondef('core.hub_ask(text,uuid,text,text[],text[],text,text,text,text)'::regprocedure);
  if position('hub_ask_use' in d) = 0 then
    was := 'cid uuid; x text;';
    if position(was in d) = 0 then raise exception '046: core.hub_ask is not the one expected (1)'; end if;
    d := replace(d, was, was || ' room jsonb;');
    was := 'if cid is not null then return jsonb_build_object(''id'', cid, ''item_id'', p_item, ''already'', true); end if;';
    if position(was in d) = 0 then raise exception '046: core.hub_ask is not the one expected (2)'; end if;
    d := replace(d, was, was || '
  -- At most five a day reach MK from the assistants together, and two more if they are due that day.
  if a.is_agent and outside is null and person is null then room := core.hub_ask_use(w.at); end if;');
    was := 'returning id into cid;';
    if position(was in d) = 0 then raise exception '046: core.hub_ask is not the one expected (3)'; end if;
    d := replace(d, was, was || mark);
    was := '''answered_in'', ''https://core.mkcworkspace.com/#/work/t/input'');';
    if position(was in d) = 0 then raise exception '046: core.hub_ask is not the one expected (4)'; end if;
    d := replace(d, was, '''answered_in'', ''https://core.mkcworkspace.com/#/work/t/input'') || coalesce(room - ''extra'', ''{}''::jsonb);');
    execute d;
  end if;

  d := pg_get_functiondef('core.office_post(uuid,text,text,text,text[],text,text)'::regprocedure);
  if position('hub_ask_use' in d) = 0 then
    was := 'cid uuid;';
    if position(was in d) = 0 then raise exception '046: core.office_post is not the one expected (1)'; end if;
    d := replace(d, was, was || ' room jsonb;');
    was := 'if cid is not null then return jsonb_build_object(''id'', cid, ''item_id'', p_item, ''kind'', k, ''already'', true); end if;';
    if position(was in d) = 0 then raise exception '046: core.office_post is not the one expected (2)'; end if;
    d := replace(d, was, was || '
  if k in (''question'', ''approval'') then room := core.hub_ask_use(dl); end if;');
    was := 'returning id into cid;';
    if position(was in d) = 0 then raise exception '046: core.office_post is not the one expected (3)'; end if;
    execute replace(d, was, was || mark);
  end if;
end $$;
