-- 054: MKC Core — Team Chat: one cheap look for an assistant's run.
--
-- core.chat_for_me('<code>') lists only what is meant for that assistant and
-- not read yet: messages that tag it, answer one of its own, or are sent to it
-- directly. Nothing waiting is a very short answer, and an assistant without
-- the chat gets that same answer instead of an error, so the office rule that
-- calls it on every run can never stop a run.
--
-- It changes nothing: core.chat_mark_read says something was read. Additive:
-- one function. To undo: switch the office rule off, and leave this here.

create or replace function core.chat_for_me(p_bot text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me uuid; is_grok boolean; n int; msgs jsonb;
begin
  begin me := core.chat_bot(p_bot); exception when others then return jsonb_build_object('waiting', 0); end;
  select w.grok into is_grok from core.chat_who(me) w;
  with mine as (
    select c.id, r.id as room_id, case when r.kind = 'room' then r.name else 'Direct message' end as room, core.chat_for_bot(c, me, r.shared, m.from_id) as msg
      from core.chat_members m
      join core.chat_rooms r on r.id = m.room_id and r.archived_at is null and (r.shared or not is_grok)
      join core.chat_messages c on c.room_id = r.id and c.id > greatest(m.read_id, m.from_id) and c.author_id <> me and c.removed_at is null
     where m.person_id = me
       and (r.kind = 'dm'
            or exists (select 1 from core.chat_mentions t where t.message_id = c.id and t.person_id = me)
            or exists (select 1 from core.chat_messages o where o.id = c.reply_to and o.author_id = me)))
  select count(*), (select jsonb_agg(jsonb_build_object('room', x.room, 'room_id', x.room_id) || x.msg order by x.id) from (select * from mine order by id limit 10) x)
    into n, msgs from mine;
  if n = 0 then return jsonb_build_object('waiting', 0); end if;
  return jsonb_build_object('waiting', n, 'note', core.chat_note(), 'messages', msgs);
end $$;

revoke all on function core.chat_for_me(text) from public, anon, authenticated;
grant execute on function core.chat_for_me(text) to service_role;
