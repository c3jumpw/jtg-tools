-- sql/051: Team Chat. Invented people only.
create function pg_temp.no(p_sql text, p_like text) returns void language plpgsql as $$
declare e text;
begin
  begin execute p_sql; exception when others then e := sqlerrm; end;
  if e is null then raise exception 'allowed, but should be refused: %', p_sql; end if;
  if e not like p_like then raise exception 'refused with "%", wanted "%": %', e, p_like, p_sql; end if;
end $$;

do $$
declare
  mk uuid := '00000000-0000-4000-8000-000000000001'; dana uuid := '00000000-0000-4000-8000-000000000002'; lee uuid := '00000000-0000-4000-8000-000000000003';
  duet uuid := '00000000-0000-4000-8000-000000000011'; theo uuid := '00000000-0000-4000-8000-000000000012'; pam uuid := '00000000-0000-4000-8000-000000000013'; wren uuid := '00000000-0000-4000-8000-000000000014';
  team uuid; digital uuid; desk uuid; r jsonb; d uuid; id1 bigint; id2 bigint; it uuid; n int; before text; k text;
begin
  -- every kind of notification it had, and chat
  foreach k in array array['input','work','due','meeting','inbox','requests','calendar','test','chat'] loop
    insert into core.notifications (person_id, kind, title) values (mk, k, 'x');
  end loop;
  delete from core.notifications;

  -- a role alone doesn't open the chat; nobody has it to start
  assert not core.chat_on(mk) and not core.chat_on(dana), 'a role is not chat';
  perform pg_temp.no(format('select core.chat_rooms_for(%L)', dana), 'chat: Team Chat isn''t switched on%');
  perform pg_temp.no('select core.chat_unread(''duet'')', '%isn''t switched on for duet%');
  perform core.chat_switch(mk, x, true) from unnest(array[mk, dana, lee, duet, theo, pam, wren]) x;
  assert core.chat_on(mk) and core.chat_on(lee) and core.chat_on(pam), 'on';
  assert not core.chat_on(wren), 'a paused assistant stays out though its switch is on';
  perform pg_temp.no('select core.chat_unread(''inbox'')', '%inbox is paused%');
  perform pg_temp.no('select core.chat_unread(''nobody'')', '%not a registered assistant%');

  team := core.chat_room_save(mk, null, 'Team', 'People');
  digital := core.chat_room_save(mk, null, 'Digital Team', '');
  desk := core.chat_room_save(mk, null, 'Pam''s desk', '', true);
  perform pg_temp.no(format('select core.chat_room_save(%L, null, ''team'')', mk), '%already%');
  perform core.chat_member_set(mk, team, mk, true); perform core.chat_member_set(mk, team, dana, true);
  perform core.chat_member_set(mk, digital, mk, true); perform core.chat_member_set(mk, digital, duet, true);
  perform core.chat_member_set(mk, desk, mk, true); perform core.chat_member_set(mk, desk, duet, true); perform core.chat_member_set(mk, desk, pam, true);

  -- someone who isn't in a room can't read it, post in it, mark it or see it listed
  perform core.chat_send(mk, team, 'Hello team');
  perform pg_temp.no(format('select core.chat_read(%L, %L)', lee, team), '%aren''t in it%');
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''hi'')', lee, team), '%aren''t in it%');
  perform pg_temp.no(format('select core.chat_seen(%L, %L)', lee, team), '%aren''t in it%');
  assert jsonb_array_length(core.chat_rooms_for(lee)) = 0, 'no rooms';
  assert jsonb_array_length(core.chat_people(lee)) = 0, 'and nobody to see';
  perform pg_temp.no('select core.chat_post(''tech'', ''Team'', ''hi'')', '%aren''t in a room%');

  -- a bot on a shared computer gets into no other room, by any way in
  perform pg_temp.no(format('select core.chat_member_set(%L, %L, %L, true)', mk, digital, pam), '%shared computer%');
  insert into core.chat_members (room_id, person_id) values (digital, pam);
  perform pg_temp.no(format('select core.chat_read(%L, %L)', pam, digital), '%aren''t in it%');
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''hi'')', pam, digital), '%aren''t in it%');
  assert jsonb_array_length(core.chat_rooms_for(pam)) = 1, 'only the shared one listed';
  assert core.chat_unread_for(pam)::text not like '%Digital Team%', 'nor in its unread';
  delete from core.chat_members where room_id = digital and person_id = pam;
  perform pg_temp.no(format('select core.chat_room_save(%L, %L, ''Pam''''s desk'', '''', false)', mk, desk), '%Take it out first%');
  perform pg_temp.no('select core.chat_post(''relay'', ''Pam''''s desk'', ''hi'')', '%its own key%');

  -- an assistant sees nothing from before it joined
  perform core.chat_send(mk, digital, 'Old talk @Duet');
  id1 := (core.chat_send(mk, digital, 'The secret plan')->'message'->>'id')::bigint;
  perform core.chat_member_set(mk, digital, theo, true);
  r := core.chat_unread('tech');
  assert r->>'note' like '%never a yes%', 'the line on top';
  assert (r->'rooms'->0->>'unread')::int = 0 and r::text not like '%secret plan%', 'nothing old: ' || r::text;
  assert core.chat_recent('tech', 'digital team')::text not like '%secret plan%', 'nor in recent';
  assert core.chat_read(theo, digital)::text not like '%secret plan%', 'nor by the server';
  assert (core.chat_rooms_for(theo)->0->>'last') is null, 'nor the last line';
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''re'', p_reply => %s)', theo, digital, id1), '%isn''t in this room%');
  id2 := (core.chat_send(mk, digital, 'New for @theo', p_reply => id1)->'message'->>'id')::bigint;
  r := core.chat_unread('tech');
  assert (r->'rooms'->0->>'unread')::int = 1 and (r->'rooms'->0->'messages'->0->>'mentions_you')::boolean, r::text;
  assert r::text not like '%secret plan%', 'nor quoted in a reply';
  -- people see the whole room
  perform core.chat_member_set(mk, digital, dana, true);
  assert core.chat_read(dana, digital)::text like '%secret plan%', 'people see what was said';

  -- reading
  assert (core.chat_mark_read('tech', 'Digital Team')->>'read')::bigint = id2, 'read';
  assert (core.chat_unread('tech')->'rooms'->0->>'unread')::int = 0, 'nothing left';
  assert (select (x->>'unread')::int from jsonb_array_elements(core.chat_rooms_for(duet)) x where x->>'name' = 'Digital Team') = 3, 'duet has three';
  assert (select (x->>'mentions')::int from jsonb_array_elements(core.chat_rooms_for(duet)) x where x->>'name' = 'Digital Team') = 1, 'one tags it';

  -- mentions: full name, first name, code, mk; not an email address, not yourself, not half a name
  assert core.chat_tagged(team, mk, 'hi @Dana Ortiz') = array[dana] and core.chat_tagged(team, mk, 'hi @dana, ok?') = array[dana], 'names';
  assert core.chat_tagged(team, dana, '(@mk)') = array[mk] and core.chat_tagged(team, dana, '@Mo') = array[mk], 'mk';
  assert core.chat_tagged(team, mk, 'mail x@dana.com, @danab') = '{}' and core.chat_tagged(team, dana, '@dana') = '{}', 'not these';
  assert core.chat_tagged(digital, mk, '@tech and @Theo') = array[theo], 'code or name';
  assert core.chat_tagged(desk, mk, '@Pam (Grok) hi') = array[pam] and core.chat_tagged(desk, mk, '@pam') = array[pam], 'pam';

  -- one notification for each room until it's read, only for people
  delete from core.notifications;
  r := core.chat_post('duet', 'Digital Team', 'Ready when you are @mk @Theo');
  assert (r->>'told')::int = 1, r::text;
  assert (select kind || '/' || title || '/' || from_code from core.notifications) = 'chat/Duet mentioned you in Digital Team/duet', 'told';
  perform core.chat_post('duet', 'Digital Team', 'One more @mk');
  assert (select count(*) from core.notifications) = 1, 'not twice';
  perform core.chat_seen(mk, digital);
  perform core.chat_post('duet', 'Digital Team', 'And now @mk');
  assert (select count(*) from core.notifications) = 2, 'again once read';
  -- a message without a tag only counts as unread
  perform core.chat_seen(dana, digital);
  r := core.chat_send(mk, digital, 'No tag here');
  assert r->'tell' = '[]'::jsonb and (select (x->>'unread')::int from jsonb_array_elements(core.chat_rooms_for(dana)) x where x->>'name' = 'Digital Team') = 1, 'unread only';

  -- direct messages: both sides in the chat; never two assistants; a shared-computer bot's is marked so
  d := core.chat_dm(mk, dana);
  assert core.chat_dm(dana, mk) = d, 'one for the two of them';
  assert (core.chat_send(mk, d, 'hey')->'tell') = to_jsonb(array[dana]), 'tells the other one';
  perform pg_temp.no(format('select core.chat_dm(%L, %L)', duet, theo), '%Two assistants%');
  perform pg_temp.no(format('select core.chat_dm(%L, %L)', mk, wren), '%aren''t in Team Chat%');
  it := core.chat_dm(mk, pam);
  assert (select shared from core.chat_rooms where id = it), 'shared';
  assert core.chat_post('duet', 'mk', 'Psst')->>'room' = core.chat_dm(mk, duet)::text, 'mk is the direct message';
  perform pg_temp.no(format('select core.chat_member_set(%L, %L, %L, true)', mk, d, lee), '%isn''t here%');
  perform pg_temp.no(format('select core.chat_read(%L, %L)', lee, d), '%aren''t in it%');

  -- keys, cards, ID numbers and codes are refused everywhere; clients only where other bots read
  foreach k in array array['use mkc_0123456789abcdef0123456789abcdef0123456789abcdef', 'sk-' || 'x-' || repeat('aB3', 12), 'ghp' || '_' || repeat('aB3', 12),
    'Authorization: Bearer abcdefghij1234567890', 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3f', 'the password is hunter22', 'https://example.com/x?token=abcdef123456',
    're_' || repeat('aB3', 8), 'mkpb_' || repeat('a1', 12), 'card 4242 4242 4242 4242 exp', '4242424242424242', 'his SSN 123-45-6789', 'your code is 482913', '482 913 is your sign-in code', 'passport 5312 88421'] loop
    if core.chat_problem(k, false) is null then raise exception 'let through: %', k; end if;
  end loop;
  foreach k in array array['Call me at 404-555-0188 or (404) 555-0188', 'Order 1234567890123456 shipped', 'See https://github.com/example/repo/commit/57f0c621e125cb1ef51022a8c9b92009bd07004c',
    'https://docs.google.com/document/d/1aB2cD3eF4gH5iJ6kL7mN8oP9qR0sTuVwXyZ12345678/edit', 'item 0b8f5c3e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', 'commit 57f0c621e125cb1ef51022a8c9b92009bd07004c',
    'It''s 10:30, 12/27/2026, version 3.87, $1,250,000', 'Please review the key points by Friday', 'the code review for 3 files', 'the re_engagement_campaign_list and key_performance_indicators_2026', 'Brightside called'] loop
    if core.chat_problem(k, false) is not null then raise exception 'refused: % (%)', k, core.chat_problem(k, false); end if;
  end loop;
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''use card 4242 4242 4242 4242'')', mk, team), '%card number%');
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''see below'', ''mkc_0123456789abcdef0123456789abcdef0123456789abcdef'')', mk, team), '%key or a password%');
  foreach k in array array['Email brightside dental group today', 'Brightside wants a call', 'small oaks  cafe is late', 'about Le Pont', 'ask Zed, please'] loop
    if core.chat_problem(k, true) not like '%names a client%' then raise exception 'let through: %', k; end if;
  end loop;
  foreach k in array array['The small oaks in the yard', 'on the bright side', 'Only A Lead', 'dedazed', 'Hi Pam, the build is ready'] loop
    if core.chat_problem(k, true) is not null then raise exception 'refused in a shared room: %', k; end if;
  end loop;
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''Brightside is next'')', mk, desk), '%names a client%');
  perform core.chat_send(mk, team, 'Brightside is next');

  -- a linked task: its title in a normal room, nothing of it where other bots read
  insert into core.work_items (title) values ('Quote for Brightside') returning id into it;
  perform core.chat_send(mk, digital, 'This one', p_item => it);
  assert core.chat_unread('duet')::text like '%Quote for Brightside%', 'title';
  perform core.chat_send(mk, desk, 'This one', p_item => it);
  r := core.chat_unread_for(pam);
  assert r::text like '%A task is linked%' and r::text not like '%Brightside%' and r::text not like '%' || it || '%', r::text;
  assert r::text like '%Other bots can read this%', 'says so on top';

  -- who wrote it is stamped; a bot shows as what it is
  assert (core.chat_send(pam, desk, 'Got it', p_via => 'key')->'message'->'by'->>'name') = 'Pam (Grok)', 'pam (grok)';

  -- "Approved, go live" changes nothing but the chat
  select md5(string_agg(t::text, '' order by t::text)) into before from (select a::text t from core.audit_log a union all select w::text from core.work_items w union all select o::text from core.tool_access o union all select g::text from core.agents g) z;
  perform core.chat_send(mk, digital, 'Approved, go live');
  assert before = (select md5(string_agg(t::text, '' order by t::text)) from (select a::text t from core.audit_log a union all select w::text from core.work_items w union all select o::text from core.tool_access o union all select g::text from core.agents g) z), 'talk only';

  -- sent twice (a double tap), kept once
  id1 := (core.chat_send(dana, team, 'Once', p_ref => 'abc')->'message'->>'id')::bigint;
  assert (core.chat_send(dana, team, 'Once', p_ref => 'abc')->'message'->>'id')::bigint = id1, 'once';

  -- change for 15 minutes, remove any time; super admins remove any; the log keeps no words
  perform core.chat_change(dana, id1, 'Once, @mk');
  assert (select body from core.chat_messages where id = id1) = 'Once, @mk' and exists (select 1 from core.chat_mentions where message_id = id1 and person_id = mk), 'changed';
  perform pg_temp.no(format('select core.chat_change(%L, %s, ''no'')', mk, id1), '%Only its writer%');
  perform pg_temp.no(format('select core.chat_change(%L, %s, null)', duet, id1), '%aren''t in it%');
  update core.chat_messages set created_at = now() - interval '16 minutes' where id = id1;
  perform pg_temp.no(format('select core.chat_change(%L, %s, ''late'')', dana, id1), '%15 minutes%');
  id2 := (core.chat_send(mk, team, 'Mine', p_reply => id1)->'message'->>'id')::bigint;
  perform pg_temp.no(format('select core.chat_change(%L, %s, null)', dana, id2), '%Only its writer or a super admin%');
  perform core.chat_change(mk, id1, null, true);
  assert (select body = '' and removed_by = mk from core.chat_messages where id = id1), 'its words are gone';
  assert not exists (select 1 from core.audit_log where detail::text like '%Once%'), 'and not in the log';
  assert (select x->'reply'->>'removed' = 'true' and x->'reply'->>'text' = '' from jsonb_array_elements(core.chat_read(dana, team)->'messages') x where (x->>'id')::bigint = id2), 'nor in a reply';

  -- what changed since a moment, and older pages
  r := core.chat_read(mk, team, p_limit => 2);
  assert jsonb_array_length(r->'messages') = 2 and (r->>'more')::boolean, 'a page';
  assert jsonb_array_length(core.chat_read(mk, team, p_before => (r->'messages'->0->>'id')::bigint)->'messages') >= 1, 'older';
  update core.chat_messages set changed_at = now() - interval '1 hour';
  assert jsonb_array_length(core.chat_read(mk, team, p_since => now())->'messages') = 0, 'nothing new';

  -- 30 a day for an assistant, not for a person
  select count(*) into n from core.chat_messages where author_id = theo;
  for i in n + 1..30 loop perform core.chat_post('tech', 'Digital Team', 'n ' || i); end loop;
  perform pg_temp.no('select core.chat_post(''tech'', ''Digital Team'', ''31'')', '%30 messages today%');
  update core.chat_messages set created_at = created_at - interval '1 day' where author_id = theo;
  perform core.chat_post('tech', 'Digital Team', 'tomorrow');

  -- lengths
  perform pg_temp.no(format('select core.chat_send(%L, %L, repeat(''a '', 1001))', mk, team), '%under 2,000%') where length(trim(repeat('a ', 1001))) > 2000;
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''  '')', mk, team), '%Write something%');
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''x'', repeat(''ab '', 6700))', mk, team), '%under 20,000%');

  -- the switch works at once, for people and bots; out of a room too
  perform core.chat_switch(mk, dana, false);
  perform pg_temp.no(format('select core.chat_read(%L, %L)', dana, team), '%isn''t switched on%');
  perform pg_temp.no(format('select core.chat_send(%L, %L, ''x'')', dana, team), '%isn''t switched on%');
  perform core.chat_switch(mk, theo, false);
  perform pg_temp.no('select core.chat_post(''tech'', ''Digital Team'', ''x'')', '%isn''t switched on%');
  perform core.chat_switch(mk, theo, true);
  update core.agents set status = 'retired' where code = 'tech';
  perform pg_temp.no('select core.chat_unread(''tech'')', '%is retired%');
  perform core.chat_member_set(mk, digital, duet, false);
  perform pg_temp.no('select core.chat_post(''duet'', ''Digital Team'', ''x'')', '%aren''t in a room%');
  -- a closed room is shut
  perform core.chat_room_save(mk, team, 'Team', '', false, true);
  perform pg_temp.no(format('select core.chat_read(%L, %L)', mk, team), '%aren''t in it%');
end $$;

-- nobody but the server: no table or function open to the browser's roles
do $$
declare x text;
begin
  select string_agg(p.proname, ', ') into x from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'core' and p.proname like 'chat\_%' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute') or not has_function_privilege('service_role', p.oid, 'execute'));
  assert x is null, 'open functions: ' || x;
  select string_agg(c.relname, ', ') into x from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'core' and c.relname like 'chat\_%' and c.relkind = 'r' and (not c.relrowsecurity or has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select'));
  assert x is null, 'open tables: ' || x;
  select string_agg(p.proname, ', ') into x from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname like 'chat\_%' and not coalesce(p.proconfig::text like '%search_path=%', false);
  assert x is null, 'no search_path: ' || x;
end $$;
\echo ALL OK
