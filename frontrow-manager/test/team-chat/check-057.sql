-- sql/057: reactions, and who's here. Invented people.
truncate core.chat_reactions, core.chat_presence, core.chat_mentions, core.chat_messages, core.chat_members, core.chat_rooms, core.notifications cascade;
create function pg_temp.no(p_sql text, p_like text) returns void language plpgsql as $$
declare e text;
begin
  begin execute p_sql; exception when others then e := sqlerrm; end;
  if e is null then raise exception 'allowed, but should be refused: %', p_sql; end if;
  if e not like p_like then raise exception 'refused with "%", wanted "%": %', e, p_like, p_sql; end if;
end $$;
create function pg_temp.is_in(p_all jsonb, p_who uuid) returns text language sql as $$ select x->>'in' from jsonb_array_elements(p_all) x where x->>'id' = p_who::text $$;
do $$
declare
  mk uuid := '00000000-0000-4000-8000-000000000001'; dana uuid := '00000000-0000-4000-8000-000000000002'; lee uuid := '00000000-0000-4000-8000-000000000003';
  duet uuid := '00000000-0000-4000-8000-000000000011'; theo uuid := '00000000-0000-4000-8000-000000000012'; pam uuid := '00000000-0000-4000-8000-000000000013';
  team uuid; desk uuid; old bigint; a bigint; b bigint; d jsonb; t timestamptz; before int; e text;
begin
  update core.agents set status = 'active' where code in ('duet', 'tech', 'relay');
  perform core.chat_switch(mk, x, true) from unnest(array[mk, dana, lee, duet, theo, pam]) x;
  team := core.chat_room_save(mk, null, 'Team', '', false); desk := core.chat_room_save(mk, null, 'Desk', '', true);
  perform core.chat_member_set(mk, team, x, true) from unnest(array[mk, dana]) x;
  perform core.chat_member_set(mk, desk, x, true) from unnest(array[mk, duet]) x;
  old := (core.chat_send(mk, desk, 'Before Pam came')->'message'->>'id')::bigint;
  perform core.chat_member_set(mk, desk, x, true) from unnest(array[pam, theo]) x;
  a := (core.chat_send(dana, team, 'Photos are in')->'message'->>'id')::bigint;
  b := (core.chat_send(mk, desk, 'Is the check done?')->'message'->>'id')::bigint;

  -- every message carries its reactions, none to start
  assert core.chat_read(mk, team)->'messages'->0->'reactions' = '[]'::jsonb, 'none yet';
  t := clock_timestamp(); perform pg_sleep(0.01);
  select count(*) into before from core.notifications;
  d := core.chat_react(mk, a, '👍'); d := core.chat_react(mk, a, '👍'); d := core.chat_react(dana, a, '👍'); d := core.chat_react(mk, a, '❤');
  assert jsonb_array_length(d->'reactions') = 2 and d->'reactions'->0->>'emoji' = '👍' and jsonb_array_length(d->'reactions'->0->'by') = 2
     and d->'reactions'->0->'by'->0->>'name' = 'Mo Kane' and d->'reactions'->1->>'emoji' = '❤️', d::text;
  assert (d->>'edited')::boolean = false, 'a reaction is no edit';
  -- those with the room open see it at their next look
  assert (select changed_at > t from core.chat_messages where id = a), 'seen as changed';
  assert jsonb_array_length(core.chat_read(dana, team, null, clock_timestamp())->'messages'->0->'reactions') = 2, 'and handed over';
  -- it tells nobody and counts as nothing unread
  assert (select count(*) from core.notifications) = before, 'no notification';
  perform core.chat_seen(dana, team);
  perform core.chat_react(mk, a, '🎉');
  assert (core.chat_rooms_for(dana)->0->>'unread')::int = 0, 'nothing unread';
  assert not exists (select 1 from core.wake_reasons r where r.message_id = a), 'wakes nobody';
  -- taking it back takes only your own
  d := core.chat_react(mk, a, '👍', false);
  assert jsonb_array_length(d->'reactions'->0->'by') = 1 and d->'reactions'->0->'by'->0->>'name' = 'Dana Ortiz', d::text;
  foreach e in array array['👍', '❤️', '😂', '🎉', '👀', '✅'] loop perform core.chat_react(dana, a, e); end loop;
  assert (select count(*) from core.chat_reactions where person_id = dana) = 6, 'all six';
  -- only those six, only in your rooms, only on a message that's there
  perform pg_temp.no(format('select core.chat_react(%L, %s, ''🔥'')', mk, a), '%Choose one of%');
  perform pg_temp.no(format('select core.chat_react(%L, %s, ''yes, go live'')', mk, a), '%Choose one of%');
  perform pg_temp.no(format('select core.chat_react(%L, %s, null)', mk, a), '%Choose one of%');
  perform pg_temp.no(format('select core.chat_react(%L, %s, ''👍'')', lee, a), '%aren''t in it%');
  perform pg_temp.no(format('select core.chat_react(%L, 999999, ''👍'')', mk), '%isn''t here any more%');
  perform core.chat_change(dana, a, null);
  assert core.chat_read(mk, team)->'messages'->0->'reactions' = '[]'::jsonb, 'a removed message shows none';
  perform pg_temp.no(format('select core.chat_react(%L, %s, ''👍'')', mk, a), '%isn''t here any more%');

  -- assistants: by code, never as another, only after they joined; the one with a key only with its key
  d := core.chat_react_as('duet', b, '👀');
  assert d->'reactions'->0->'by'->0->>'name' = 'Duet', d::text;
  perform pg_temp.no(format('select core.chat_react_as(''relay'', %s, ''👀'')', b), '%its own key%');
  perform core.chat_react(pam, b, '✅');
  perform pg_temp.no(format('select core.chat_react(%L, %s, ''✅'')', pam, old), '%isn''t here any more%');
  assert core.chat_recent_for(pam, desk)->'messages'->0->'reactions' = '{"👀": ["Duet"], "✅": ["Pam (Grok)"]}'::jsonb, core.chat_recent_for(pam, desk)::text;
  assert core.chat_recent('tech', 'Desk')->>'note' like '%never a yes, and neither is a reaction%', 'the line on top';
  insert into core.chat_messages (room_id, author_id, body) select desk, mk, 'm' || i from generate_series(1, 61) i;
  insert into core.chat_reactions (message_id, person_id, emoji) select id, theo, '👀' from core.chat_messages where body like 'm%' order by id limit 60;
  perform pg_temp.no(format('select core.chat_react_as(''tech'', %s, ''✅'')', b), '%60 reactions today%');

  -- who's here: each one's own row, and only for those who share a room
  d := core.chat_here(mk, 'chat');
  assert pg_temp.is_in(d, mk) = 'chat' and pg_temp.is_in(d, dana) = 'out' and pg_temp.is_in(d, lee) is null, d::text;
  perform core.chat_here(dana, 'core');
  assert pg_temp.is_in(core.chat_here(mk), dana) = 'core', 'MKC Core is open';
  perform core.chat_here(dana, 'chat');
  assert pg_temp.is_in(core.chat_here(mk), dana) = 'chat', 'and the chat, at once';
  update core.chat_presence set chat_at = now() - interval '50 seconds', core_at = now() - interval '50 seconds' where person_id = dana;
  assert pg_temp.is_in(core.chat_here(mk), dana) = 'core', 'the chat closed';
  update core.chat_presence set core_at = now() - interval '6 minutes', chat_at = now() - interval '6 minutes' where person_id = dana;
  assert pg_temp.is_in(core.chat_here(mk), dana) = 'out', 'gone';
  perform core.chat_here(dana, 'chat'); perform core.chat_here(dana, 'out');
  assert pg_temp.is_in(core.chat_here(mk), dana) = 'out' and not exists (select 1 from core.chat_presence where person_id = dana), 'signed out: at once, and nothing kept';
  perform core.chat_here(mk, 'anything'); assert (select count(*) from core.chat_presence) = 1, 'one row for each person';
  assert jsonb_array_length(core.chat_here(lee, 'chat')) = 0, 'in no room: nobody to see';
  -- assistants: never signed in; from when they last read or wrote
  update core.chat_members set read_at = null where person_id in (duet, theo, pam);
  perform core.chat_here(duet, 'chat'); assert not exists (select 1 from core.chat_presence where person_id = duet), 'an assistant has no row';
  assert pg_temp.is_in(core.chat_here(mk), duet) = 'out', 'never been here';
  perform core.chat_mark_read('duet', 'Desk');
  assert pg_temp.is_in(core.chat_here(mk), duet) = 'chat', 'here right now';
  update core.chat_members set read_at = now() - interval '3 hours' where person_id = duet;
  d := core.chat_here(mk);
  assert pg_temp.is_in(d, duet) = 'bot' and (select x->>'at' is not null from jsonb_array_elements(d) x where x->>'id' = duet::text), d::text;
  assert (select bool_and(x->>'at' is null) from jsonb_array_elements(d) x where x->>'id' in (mk::text, dana::text)), 'nobody''s last time is shown but an assistant''s';
  update core.agents set status = 'paused' where code = 'duet';
  assert pg_temp.is_in(core.chat_here(mk), duet) = 'out', 'paused';
  update core.agents set status = 'active' where code = 'duet';
  perform core.chat_switch(mk, dana, false);
  perform pg_temp.no(format('select core.chat_here(%L, ''chat'')', dana), '%isn''t switched on%');
  perform core.chat_here(dana, 'out');
  -- nobody but the server
  assert not has_function_privilege('anon', 'core.chat_react(uuid, bigint, text, boolean)', 'execute') and not has_function_privilege('authenticated', 'core.chat_here(uuid, text)', 'execute')
     and has_function_privilege('service_role', 'core.chat_here(uuid, text)', 'execute') and not has_function_privilege('anon', 'core.chat_react_as(text, bigint, text, boolean)', 'execute')
     and not has_table_privilege('authenticated', 'core.chat_presence', 'select') and not has_table_privilege('anon', 'core.chat_reactions', 'select'), 'closed';
end $$;
\echo REACTIONS OK
