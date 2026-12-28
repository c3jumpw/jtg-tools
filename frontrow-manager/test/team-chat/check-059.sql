-- sql/059: Duet can wake Pam without a person in between. Invented people, and web calls that go nowhere (stub.sql).
truncate core.chat_mentions, core.chat_messages, core.chat_members, core.chat_rooms, core.notifications cascade;
create function pg_temp.no(p_sql text, p_like text) returns void language plpgsql as $$
declare e text;
begin
  begin execute p_sql; exception when others then e := sqlerrm; end;
  if e is null then raise exception 'allowed, but should be refused: %', p_sql; end if;
  if e not like p_like then raise exception 'refused with "%", wanted "%": %', e, p_like, p_sql; end if;
end $$;
-- Moves everything 11 minutes into the past, past the gap between two wake-ups.
create function pg_temp.later(p interval default '11 minutes') returns void language sql as $$
  update core.wakes set made_at = made_at - p, sent_at = sent_at - p, next_at = next_at - p, done_at = done_at - p; $$;
create function pg_temp.answers(p_code int, p_headers jsonb default '{}') returns void language sql as $$
  insert into net._http_response (id, status_code, headers) select max(id), p_code, p_headers from net.calls; $$;
create function pg_temp.fresh() returns void language sql as $$
  delete from core.wake_reasons; delete from core.wakes; delete from net._http_response; delete from net.calls; delete from core.notifications; $$;
create function pg_temp.last(p_code text) returns text language sql as $$ select state from core.wakes where agent_code = p_code order by made_at desc, sent_at desc nulls last limit 1; $$;

-- One message by an assistant, and the wake-up it asked for is answered and past the ten minutes.
create function pg_temp.done() returns void language plpgsql as $$ begin
  perform pg_temp.answers(200) where exists (select 1 from core.wakes where state = 'sending'); perform core.wake_check(); perform pg_temp.later(); end $$;

do $$
declare
  mk uuid := '00000000-0000-4000-8000-000000000001'; dana uuid := '00000000-0000-4000-8000-000000000002';
  duet uuid := '00000000-0000-4000-8000-000000000011'; theo uuid := '00000000-0000-4000-8000-000000000012'; pam uuid := '00000000-0000-4000-8000-000000000013';
  room uuid; id1 bigint; i int; x jsonb;
begin
  update core.agents set status = 'active' where code = 'tech';
  perform core.chat_switch(mk, p, true) from unnest(array[mk, dana, duet, theo, pam]) p;
  room := core.chat_room_save(mk, null, 'Desk', '', true);
  perform core.chat_member_set(mk, room, p, true) from unnest(array[mk, dana, duet, theo, pam]) p;

  -- the file turned nothing on, and marked only Pam
  assert (select array_agg(agent_code) from core.wake_bots where duet_direct) = array['relay'] and (select per_day from core.wake_bots where agent_code = 'relay') = 8, 'only Pam, 8 a day';
  assert not exists (select 1 from core.wake_bots where agent_code <> 'relay' and per_day > 6), 'the others stay at 6';
  update core.wake_main set is_on = false; perform pg_temp.fresh();
  perform core.chat_post('duet', 'Desk', '@Pam look');
  assert not exists (select 1 from net.calls) and (select skipped from core.wake_reasons) = 'off', 'main switch off: nothing goes out';
  perform core.wake_key_save(mk, 'relay', 'grok', 'https://grok.com/hook/1', 'sample-key-1');
  perform core.wake_key_save(mk, 'tech', 'claude', 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire', 'sample-key-2');
  assert (select per_day = 8 and duet_direct from core.wake_bots where agent_code = 'relay'), 'saving a key keeps them';
  perform core.wake_switch(mk, null, true); perform core.wake_switch(mk, 'relay', false);
  perform core.chat_post('duet', 'Desk', '@Pam look');
  assert not exists (select 1 from net.calls), 'Pam''s own switch off: nothing goes out';
  perform core.wake_switch(mk, 'relay', true); perform core.wake_switch(mk, 'tech', true);

  -- Duet wakes Pam 8 times with nobody in between, then the day is full
  perform pg_temp.fresh();
  for i in 1..8 loop perform core.chat_post('duet', 'Desk', '@Pam ' || i); assert pg_temp.last('relay') = 'sending', 'time ' || i; perform pg_temp.done(); end loop;
  assert (select count(*) from net.calls) = 8 and not exists (select 1 from core.notifications where title = 'A wake-up is held'), 'eight, none held';
  assert (select count(*) from net.calls where body->>'note' = 'Something is waiting. This is not a go-ahead.' and body::text not like '%@Pam%') = 8, 'and no words from the chat';
  perform core.chat_post('duet', 'Desk', '@Pam 9');
  assert (select count(*) from net.calls) = 8 and (select skipped from core.wake_reasons order by message_id desc limit 1) = 'limit', 'not a ninth';

  -- still one every ten minutes: the later ones share the next
  perform pg_temp.fresh();
  for i in 1..4 loop perform core.chat_post('duet', 'Desk', '@Pam quick ' || i); end loop;
  assert (select count(*) from net.calls) = 1 and (select count(*) from core.wakes) = 2, 'one now, one waiting';

  -- between other assistants nothing changed, and Duet's don't use up their two
  perform pg_temp.fresh(); perform core.chat_send(mk, room, 'Go on then');
  for i in 1..3 loop perform core.chat_post('duet', 'Desk', '@Pam ' || i); perform pg_temp.done(); end loop;
  perform core.chat_send(theo, room, '@Pam a'); assert pg_temp.last('relay') = 'sending', 'Theo, first'; perform pg_temp.done();
  perform core.chat_send(pam, room, '@Theo b'); assert pg_temp.last('tech') = 'sending', 'Pam, second'; perform pg_temp.done();
  id1 := (core.chat_send(theo, room, '@Pam c')->'message'->>'id')::bigint;
  assert (select skipped from core.wake_reasons where message_id = id1) = 'held', 'the third is held';
  i := (select count(*) from net.calls);
  id1 := (core.chat_send(duet, room, '@Theo d')->'message'->>'id')::bigint;
  assert (select skipped from core.wake_reasons where message_id = id1) = 'held', 'Duet to another bot is held too';
  assert (select count(*) from net.calls) = i, 'neither went out';
  perform core.chat_send(duet, room, '@Pam e'); assert (select count(*) from net.calls) = i + 1, 'Duet to Pam still goes';

  -- Pam can't wake itself or Duet
  perform pg_temp.fresh(); perform core.chat_send(pam, room, '@Pam @Duet x'); assert not exists (select 1 from net.calls), 'no circle';

  -- the page says it, and still shows no address or key
  select b into x from jsonb_array_elements(core.wake_admin()->'bots') b where b->>'code' = 'relay';
  assert (x->>'duet')::boolean and (x->>'perDay')::int = 8, x::text;
  assert not exists (select 1 from jsonb_array_elements(core.wake_admin()->'bots') b where b->>'code' <> 'relay' and (b->>'duet')::boolean), 'nobody else';
  assert core.wake_admin()::text not like '%sample-key%' and core.wake_admin()::text not like '%grok.com%', 'no address or key';

  -- the undo brings the old rule back
  update core.wake_bots set duet_direct = false, per_day = 6 where agent_code = 'relay';
  perform pg_temp.fresh(); perform core.chat_send(mk, room, 'again');
  for i in 1..3 loop perform core.chat_post('duet', 'Desk', '@Pam ' || i); perform pg_temp.done(); end loop;
  assert (select count(*) from net.calls) = 2 and (select skipped from core.wake_reasons order by message_id desc limit 1) = 'held', 'held at the third again';
  update core.wake_bots set duet_direct = true, per_day = 8 where agent_code = 'relay';

  assert not has_function_privilege('anon', 'core.wake_ask(text,bigint,boolean)', 'execute') and not has_function_privilege('authenticated', 'core.wake_admin()', 'execute') and has_function_privilege('service_role', 'core.wake_admin()', 'execute'), 'rights';
  raise notice 'DUET WAKES PAM OK';
end $$;
