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
--   * core.hub_ask refuses the sixth, and says to add it to the list on the task.
--     So does core.office_post for a question or an approval, the older way to
--     ask; its updates and FYIs go on as before.
--   * core.office_propose (lines for the Daily Sync) is counted, never refused.
--   * core.hub_ask also says how many are left: left_today.
--
-- To change the number, change core.hub_ask_limit(). Additive only.

create or replace function core.hub_ask_limit() returns integer
language sql immutable set search_path = '' as $$ select 5 $$;
comment on function core.hub_ask_limit() is 'How many questions and approvals the assistants together may send MK in a day.';

-- Room for one more? Returns how many are left after it, or refuses.
create or replace function core.hub_ask_room() returns integer
language plpgsql security definer set search_path = '' as $$
declare
  most integer := core.hub_ask_limit();
  since timestamptz := date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York';
  sent integer;
begin
  -- One at a time, so two assistants asking at once can't both be the fifth.
  perform pg_advisory_xact_lock(hashtext('core.hub_ask_room'));
  select count(*) into sent from core.work_comments c
   where c.kind in ('question', 'approval') and c.bot is not null
     and c.ask_name is null and (c.ask_person_id is null or c.ask_person_id = core.hub_mk())
     and c.created_at >= since;
  if sent >= most then
    raise exception 'hub: MK has had his % questions from assistants today, so this one was not sent. Add it to the list on the task (core.hub_update, p_notes: read the task first, it replaces the whole description) and ask it another day if he still has to decide', most;
  end if;
  return most - sent - 1;
end $$;

revoke all on function core.hub_ask_limit() from public, anon, authenticated;
revoke all on function core.hub_ask_room() from public, anon, authenticated;
grant execute on function core.hub_ask_limit() to service_role;
grant execute on function core.hub_ask_room() to service_role;

do $$
declare d text; was text;
begin
  d := pg_get_functiondef('core.hub_ask(text,uuid,text,text[],text[],text,text,text,text)'::regprocedure);
  if position('hub_ask_room' in d) = 0 then
    was := 'cid uuid; x text;';
    if position(was in d) = 0 then raise exception '046: core.hub_ask is not the one expected (1)'; end if;
    d := replace(d, was, was || ' room integer;');
    was := 'if cid is not null then return jsonb_build_object(''id'', cid, ''item_id'', p_item, ''already'', true); end if;';
    if position(was in d) = 0 then raise exception '046: core.hub_ask is not the one expected (2)'; end if;
    d := replace(d, was, was || '
  -- At most five a day reach MK from the assistants together.
  if a.is_agent and outside is null and person is null then room := core.hub_ask_room(); end if;');
    was := '''answered_in'', ''https://core.mkcworkspace.com/#/work/t/input'');';
    if position(was in d) = 0 then raise exception '046: core.hub_ask is not the one expected (3)'; end if;
    d := replace(d, was, '''answered_in'', ''https://core.mkcworkspace.com/#/work/t/input'')
    || case when room is null then ''{}''::jsonb else jsonb_build_object(''left_today'', room) end;');
    execute d;
  end if;

  d := pg_get_functiondef('core.office_post(uuid,text,text,text,text[],text,text)'::regprocedure);
  if position('hub_ask_room' in d) = 0 then
    was := 'if cid is not null then return jsonb_build_object(''id'', cid, ''item_id'', p_item, ''kind'', k, ''already'', true); end if;';
    if position(was in d) = 0 then raise exception '046: core.office_post is not the one expected'; end if;
    execute replace(d, was, was || '
  if k in (''question'', ''approval'') then perform core.hub_ask_room(); end if;');
  end if;
end $$;
