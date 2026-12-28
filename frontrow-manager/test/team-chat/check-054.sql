-- sql/054: the one cheap look for an assistant's run. Invented people.
truncate core.chat_mentions, core.chat_messages, core.chat_members, core.chat_rooms, core.notifications cascade;
do $$
declare
  mk uuid := '00000000-0000-4000-8000-000000000001'; dana uuid := '00000000-0000-4000-8000-000000000002';
  theo uuid := '00000000-0000-4000-8000-000000000012'; pam uuid := '00000000-0000-4000-8000-000000000013';
  room uuid; private_room uuid; dm uuid; a bigint; b bigint; d jsonb; nothing jsonb := '{"waiting": 0}';
begin
  update core.agents set status = 'active' where code in ('tech', 'relay');
  perform core.chat_switch(mk, x, true) from unnest(array[mk, dana, theo, pam]) x;
  room := core.chat_room_save(mk, null, 'Desk', '', true); private_room := core.chat_room_save(mk, null, 'Inside', '', false);
  perform core.chat_member_set(mk, room, x, true) from unnest(array[mk, dana, theo, pam]) x;
  perform core.chat_member_set(mk, private_room, x, true) from unnest(array[mk, dana, theo]) x;
  -- talk that isn't for it costs nothing
  perform core.chat_send(mk, room, 'Morning all'); perform core.chat_send(dana, room, '@Pam only you');
  assert core.chat_for_me('tech') = nothing, core.chat_for_me('tech')::text;
  -- a tag, an answer to its own message, and a direct one
  a := (core.chat_send(mk, private_room, '@Theo is the site up?')->'message'->>'id')::bigint;
  d := core.chat_for_me('tech');
  assert (d->>'waiting')::int = 1 and d->'messages'->0->>'room' = 'Inside' and (d->'messages'->0->>'id')::bigint = a and d->'messages'->0->>'mentions_you' = 'true' and d->>'note' like '%never a yes%', d::text;
  b := (core.chat_post('tech', d->'messages'->0->>'room_id', 'Yes', p_reply => a)->>'id')::bigint;
  perform core.chat_mark_read('tech', d->'messages'->0->>'room_id', a);
  assert core.chat_for_me('tech') = nothing, 'dealt with';
  perform core.chat_send(dana, private_room, 'Thanks. And the shop?', '', '', b);
  dm := core.chat_dm(mk, theo); perform core.chat_send(mk, dm, 'Call me');
  d := core.chat_for_me('tech');
  assert (d->>'waiting')::int = 2 and d->'messages'->1->>'room' = 'Direct message', d::text;
  -- looking marks nothing read
  assert core.chat_for_me('tech') = d, 'the same again';
  -- at most ten at once, and the real count
  for i in 1..12 loop perform core.chat_send(mk, private_room, '@Theo ' || i); end loop;
  d := core.chat_for_me('tech'); assert (d->>'waiting')::int = 14 and jsonb_array_length(d->'messages') = 10, 'ten of fourteen';
  -- never an error for one without the chat
  assert core.chat_for_me('nobody_here') = nothing and core.chat_for_me('') = nothing and core.chat_for_me(null) = nothing, 'unknown';
  perform core.chat_switch(mk, theo, false); assert core.chat_for_me('tech') = nothing, 'switched off';
  assert (core.chat_for_me('relay')->>'waiting')::int = 1, 'its own only';
  assert not has_function_privilege('anon', 'core.chat_for_me(text)', 'execute') and not has_function_privilege('authenticated', 'core.chat_for_me(text)', 'execute'), 'closed';
end $$;
\echo ONE LOOK OK
