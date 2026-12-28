-- sql/053: wake-ups. Invented people, and web calls that go nowhere (stub.sql).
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

do $$
declare
  mk uuid := '00000000-0000-4000-8000-000000000001'; dana uuid := '00000000-0000-4000-8000-000000000002';
  duet uuid := '00000000-0000-4000-8000-000000000011'; theo uuid := '00000000-0000-4000-8000-000000000012'; pam uuid := '00000000-0000-4000-8000-000000000013';
  room uuid; dm uuid; id1 bigint; c record; w record; u text;
begin
  update core.agents set status = 'active' where code = 'tech';
  perform core.chat_switch(mk, x, true) from unnest(array[mk, dana, duet, theo, pam]) x;
  room := core.chat_room_save(mk, null, 'Desk', '', true);
  perform core.chat_member_set(mk, room, x, true) from unnest(array[mk, dana, duet, theo, pam]) x;

  -- everything starts off, and a message is posted all the same
  assert not (select is_on from core.wake_main), 'main switch off';
  perform core.chat_send(mk, room, '@Pam hello');
  assert not exists (select 1 from net.calls) and not exists (select 1 from core.wake_reasons), 'nothing';
  perform pg_temp.no(format('select core.wake_switch(%L, ''relay'', true)', mk), '%address and key first%');

  -- only these addresses, for each way
  foreach u in array array['http://grok.com/x', 'https://evil.com/grok.com', 'https://grok.com.evil.com/x', 'https://x@evil.com/', 'https://grok.com@evil.com/', 'https://api.anthropic.com/v1/messages', 'https://evil.com#.grok.com/', 'https://grok.com:444/x', 'https://GROK.com/x', ''] loop
    if core.wake_address_ok('grok', u) then raise exception 'allowed: %', u; end if;
  end loop;
  assert core.wake_address_ok('grok', 'https://api2.cursor.sh/a/b') and core.wake_address_ok('grok', 'https://grok.com/rest/hooks/1') and core.wake_address_ok('claude', 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire'), 'these are right';
  assert not core.wake_address_ok('claude', 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire/../x') and not core.wake_address_ok('claude', 'https://grok.com/x') and not core.wake_address_ok('none', 'https://grok.com/x'), 'these are not';
  perform pg_temp.no(format('select core.wake_key_save(%L, ''relay'', ''grok'', ''https://evil.com/x'', ''sample-key-1'')', mk), '%isn''t an address%');
  perform pg_temp.no(format('select core.wake_key_save(%L, ''relay'', ''grok'', ''https://grok.com/hook/1'', ''a b'')', mk), '%look like a key%');
  perform core.wake_key_save(mk, 'relay', 'grok', 'https://grok.com/hook/1', 'sample-key-1');
  perform core.wake_key_save(mk, 'tech', 'claude', 'https://api.anthropic.com/v1/claude_code/routines/trig_1/fire', 'sample-key-2');
  assert not exists (select 1 from core.audit_log where detail::text like '%sample-key%' or detail::text like '%hook/1%'), 'not in the log';

  -- the bot's own switch, then the main one
  perform core.wake_switch(mk, 'relay', true);
  perform core.chat_send(mk, room, '@Pam still off');
  assert not exists (select 1 from net.calls) and (select skipped from core.wake_reasons order by message_id desc limit 1) = 'off', 'main is off';
  perform core.wake_switch(mk, null, true);
  perform core.wake_switch(mk, 'relay', false, '1 PM');
  perform core.chat_send(mk, room, '@Pam off');
  assert not exists (select 1 from net.calls), 'its own is off';
  assert (select x->>'text' from jsonb_array_elements(core.wake_lines(mk, room)) x order by (x->>'message')::bigint desc limit 1) = 'Not woken. Next look: 1 PM', 'says so';
  perform core.wake_switch(mk, 'relay', true); perform core.wake_switch(mk, 'tech', true);
  assert (select next_look from core.wake_bots where agent_code = 'relay') = '1 PM', 'kept';

  -- a person's tag wakes it, once, with nothing but these fields
  perform pg_temp.fresh();
  id1 := (core.chat_send(mk, room, 'Secret words, @Pam')->'message'->>'id')::bigint;
  select * into c from net.calls; select * into w from core.wakes;
  assert (select count(*) from net.calls) = 1 and c.url = 'https://grok.com/hook/1', 'one call';
  assert c.body = jsonb_build_object('event', 'core-wake', 'id', w.id, 'note', 'Something is waiting. This is not a go-ahead.'), c.body::text;
  assert c.headers = '{"Content-Type": "application/json", "Authorization": "Bearer sample-key-1"}', 'its key in the header';
  perform core.wake_ask('relay', id1);
  assert (select count(*) from net.calls) = 1, 'the same message never wakes it twice';
  perform core.chat_change(mk, id1, 'Changed, @Pam');
  assert (select count(*) from net.calls) = 1, 'nor when it is changed';
  assert (select x->>'text' from jsonb_array_elements(core.wake_lines(mk, room)) x where (x->>'message')::bigint = id1) = 'Waking…', 'waking';
  perform pg_temp.answers(200);
  assert (select x->>'text' from jsonb_array_elements(core.wake_lines(mk, room)) x where (x->>'message')::bigint = id1) like 'Woken at %M', 'woken';
  perform core.chat_seen(pam, room);
  assert (select x->>'text' from jsonb_array_elements(core.wake_lines(mk, room)) x where (x->>'message')::bigint = id1) like 'Read, after being woken%', 'read';

  -- within ten minutes: one more, later, shared by all that ask
  perform core.chat_send(mk, room, '@Pam two'); perform core.chat_send(dana, room, '@Pam three');
  assert (select count(*) from net.calls) = 1 and (select count(*) from core.wakes where state = 'waiting') = 1, 'waits, and shared';
  perform core.wake_check(); assert (select count(*) from net.calls) = 1, 'not yet';
  perform pg_temp.later(); perform core.wake_check();
  assert (select count(*) from net.calls) = 2, 'now'; perform pg_temp.answers(200); perform core.wake_check();

  -- a day's limit for each bot: six
  perform pg_temp.fresh();
  for i in 1..7 loop perform core.chat_send(mk, room, '@Pam n' || i); perform pg_temp.answers(200) where not exists (select 1 from net._http_response where id = (select max(id) from net.calls)); perform core.wake_check(); update core.wakes set sent_at = sent_at - interval '11 minutes'; end loop;
  assert (select count(*) from net.calls) = 6, 'six, not ' || (select count(*) from net.calls);
  assert (select x->>'text' from jsonb_array_elements(core.wake_lines(mk, room)) x order by (x->>'message')::bigint desc limit 1) = 'Not woken: today''s limit is reached', 'says so';
  perform pg_temp.no(format('select core.wake_test(%L, ''relay'')', mk), '%limit is reached%');
  -- and twenty for all together
  insert into core.wakes (agent_code, state) select 'tech', 'woken' from generate_series(1, 14);
  update core.wake_bots set per_day = 6;
  delete from core.wakes where agent_code = 'relay'; insert into core.wakes (agent_code, state, sent_at) select 'duet', 'woken', now() - interval '1 hour' from generate_series(1, 6);
  perform core.chat_send(mk, room, '@Pam one more');
  assert (select skipped from core.wake_reasons where agent_code = 'relay' order by message_id desc limit 1) = 'limit', 'twenty in all';

  -- assistants: twice in a row after a person, then held until a person writes; never themselves
  perform pg_temp.fresh();
  perform core.chat_send(mk, room, 'Go on then');
  perform core.chat_send(theo, room, '@Pam a');
  assert pg_temp.last('relay') = 'sending', 'first'; perform pg_temp.answers(200); perform core.wake_check();
  perform core.chat_send(pam, room, '@Theo b');
  assert pg_temp.last('tech') = 'sending' and (select body from net.calls order by id desc limit 1) = jsonb_build_object('text', 'core-wake ' || (select id from core.wakes where agent_code = 'tech')), 'second, to Claude';
  assert (select headers ? 'anthropic-version' and headers ? 'anthropic-beta' from net.calls order by id desc limit 1), 'its headers';
  perform pg_temp.answers(200); perform core.wake_check(); perform pg_temp.later();
  id1 := (core.chat_send(theo, room, '@Pam c')->'message'->>'id')::bigint;
  assert (select skipped from core.wake_reasons where message_id = id1) = 'held' and (select count(*) from net.calls) = 2, 'third is held';
  assert (select count(*) from core.notifications where title = 'A wake-up is held') = 1, 'and MK hears once';
  assert (select x->>'text' from jsonb_array_elements(core.wake_lines(mk, room)) x where (x->>'message')::bigint = id1) = 'Held until a person writes here', 'says so';
  perform core.chat_send(dana, room, 'fine, carry on');
  assert (select wake_id is not null from core.wake_reasons where message_id = id1) and (select count(*) from net.calls) = 3, 'let go';
  perform core.chat_send(theo, room, 'note to self @tech');
  assert not exists (select 1 from core.wake_reasons r join core.chat_messages m on m.id = r.message_id where r.agent_code = 'tech' and m.author_id = theo), 'not itself';

  -- a direct message wakes the bot it is for, without a tag
  perform pg_temp.fresh();
  dm := core.chat_dm(mk, pam); perform core.chat_send(mk, dm, 'just you');
  assert (select count(*) from net.calls) = 1, 'direct';

  -- Duet passing on a release: only Duet, only MK's own message
  perform pg_temp.fresh();
  id1 := (core.chat_send(dana, room, 'urgent')->'message'->>'id')::bigint;
  perform pg_temp.no(format('select core.wake_release(''duet'', %s, ''relay'')', id1), '%isn''t a message MK wrote%');
  id1 := (core.chat_send(mk, room, 'urgent')->'message'->>'id')::bigint;
  perform pg_temp.no(format('select core.wake_release(''tech'', %s, ''relay'')', id1), '%only Duet%');
  assert core.wake_release('duet', id1, 'relay') = 'sending', 'released';

  -- 401: stop, say so once, and never the key or the address
  perform pg_temp.answers(401); perform core.wake_check(); perform core.wake_check();
  assert pg_temp.last('relay') = 'failed' and (select count(*) from net.calls) = 1, 'no second try';
  assert (select count(*) from core.notifications) = 1 and (select title || ' ' || body from core.notifications) = 'Pam couldn''t be woken Its key was refused.', 'told once';
  -- 500, then 200
  perform pg_temp.fresh(); perform core.chat_send(mk, room, '@Pam x'); perform pg_temp.answers(500); perform core.wake_check(); perform core.wake_check();
  assert (select count(*) from net.calls) = 1, 'waits a little'; perform pg_temp.later('2 minutes'); perform core.wake_check(); assert (select count(*) from net.calls) = 2, 'tries again';
  perform pg_temp.answers(200); perform core.wake_check(); assert pg_temp.last('relay') = 'woken' and not exists (select 1 from core.notifications), 'woken';
  -- 429 respects Retry-After, and three is the end
  perform pg_temp.fresh(); perform core.chat_send(mk, room, '@Pam y'); perform pg_temp.answers(429, '{"Retry-After": "600"}'); perform core.wake_check();
  perform pg_temp.later('9 minutes'); perform core.wake_check(); assert (select count(*) from net.calls) = 1, 'too soon';
  perform pg_temp.later('2 minutes'); perform core.wake_check(); assert (select count(*) from net.calls) = 2, 'after ten';
  perform pg_temp.answers(503); perform core.wake_check(); perform pg_temp.later('5 minutes'); perform core.wake_check(); perform pg_temp.answers(503); perform core.wake_check(); perform pg_temp.later('9 minutes'); perform core.wake_check();
  assert (select count(*) from net.calls) = 3 and pg_temp.last('relay') = 'failed', 'three in all';
  -- no answer: once more to Grok with the same id, never again to Claude
  perform pg_temp.fresh(); perform core.chat_send(mk, room, '@Pam z'); perform pg_temp.later('3 minutes'); perform core.wake_check();
  assert (select count(*) from net.calls) = 2 and (select count(distinct body->>'id') from net.calls) = 1, 'the same id';
  perform pg_temp.later('3 minutes'); perform core.wake_check(); perform core.wake_check(); assert (select count(*) from net.calls) = 2 and pg_temp.last('relay') = 'failed', 'then stops';
  perform pg_temp.fresh(); perform core.chat_send(mk, room, '@Theo z'); perform pg_temp.later('3 minutes'); perform core.wake_check();
  assert (select count(*) from net.calls) = 1 and pg_temp.last('tech') = 'failed', 'not to Claude';

  -- a key taken out of the vault, and a bad address put in by hand: refused at the call
  perform pg_temp.fresh(); delete from vault.secrets where name = 'wake_key_relay';
  perform core.chat_send(mk, room, '@Pam no key'); assert (select skipped from core.wake_reasons where agent_code = 'relay' order by message_id desc limit 1) = 'not_set_up', 'not set up';
  perform core.wake_key_save(mk, 'relay', 'grok', 'https://grok.com/hook/1', 'sample-key-1'); update vault.secrets set secret = 'https://evil.com/x' where name = 'wake_url_relay';
  perform core.chat_send(mk, room, '@Pam bad address'); assert not exists (select 1 from net.calls), 'refused';
  assert core.wake_admin()::text not like '%sample-key%' and core.wake_admin()::text not like '%evil%' and core.wake_admin()::text not like '%grok.com%', 'the page never shows them';

  -- if a wake-up breaks, the message is still posted
  alter table core.wakes rename to wakes_gone; alter table core.wake_bots rename to wake_bots_gone;
  assert (core.chat_send(mk, room, '@Pam still here')->'message'->>'text') = '@Pam still here', 'posted';
  alter table core.wakes_gone rename to wakes; alter table core.wake_bots_gone rename to wake_bots;
end $$;
do $$
declare x text;
begin
  select string_agg(p.proname, ', ') into x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname like 'wake\_%' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  assert x is null, 'open: ' || x;
  assert not has_function_privilege('service_role', 'core.wake_secret(text,text)', 'execute') and not has_function_privilege('service_role', 'core.wake_send(uuid)', 'execute'), 'the secrets stay in';
end $$;
\echo WAKE-UPS OK
