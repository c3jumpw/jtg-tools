-- 059: MKC Core — Duet can wake Pam without a person in between.
--
-- Since sql/053 one assistant can wake another at most twice in a row, and the
-- third waits until a person writes in the room. That stops two bots from
-- calling each other for ever, but MK asked for Duet and Pam to work without
-- MK in the middle. So a bot can now be marked "Duet can wake it": a tag or a
-- direct message by Duet then isn't held.
--
-- Only Pam is marked. It can't run in circles: nothing in Core can wake Duet.
-- Every other limit stays: the main switch and Pam's own, both off until a
-- super admin turns them on; one wake-up every 10 minutes, and later ones in
-- that time share the next; 20 a day in all. Pam's own limit goes from 6 a day
-- to 8, tests included. A wake-up still carries no words from the chat and is
-- never a go-ahead.
--
-- Additive: one column, one wider limit, and two functions from 053 with this
-- rule added. It sends nothing and switches nothing on. It may be run again.
--
-- UNDO: update core.wake_bots set duet_direct = false, per_day = 6 where agent_code = 'relay';
-- That alone brings the old rule back. The functions may stay.

alter table core.wake_bots add column if not exists duet_direct boolean not null default false;
comment on column core.wake_bots.duet_direct is 'Duet may wake this bot any number of times in a row, up to its daily limit (sql/059).';
alter table core.wake_bots drop constraint if exists wake_bots_per_day_check;
alter table core.wake_bots add constraint wake_bots_per_day_check check (per_day between 0 and 8);

-- Pam, still not set up and still off. A row that is there keeps its address, switch and next look.
insert into core.wake_bots (agent_code, per_day, duet_direct)
select a.code, 8, true from core.agents a where a.code = 'relay'
on conflict (agent_code) do update set per_day = 8, duet_direct = true;

-- As in 053, but a bot marked for Duet isn't held after Duet's messages.
create or replace function core.wake_ask(p_code text, p_message bigint, p_release boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  b core.wake_bots; c core.chat_messages; author_bot text; skip text; w core.wakes; last_at timestamptz; person_id_ bigint; made int;
  duet uuid := (select a.person_id from core.agents a where a.code = 'duet');
begin
  select * into b from core.wake_bots where agent_code = p_code;
  if b.agent_code is null or b.way = 'none' then return; end if;
  select * into c from core.chat_messages where id = p_message;
  if c.id is null or c.removed_at is not null then return; end if;
  select a.code into author_bot from core.agents a where a.person_id = c.author_id;
  if author_bot = p_code then return; end if;
  -- One at a time, so two tags together can't pass a limit or make two calls.
  perform pg_advisory_xact_lock(hashtext('core.wake'));
  if exists (select 1 from core.wake_reasons where agent_code = p_code and message_id = p_message and (skipped is distinct from 'held')) then return; end if;

  if not (select is_on from core.wake_main) or not b.is_on then skip := 'off';
  elsif not core.wake_ready(p_code) then skip := 'not_set_up';
  elsif author_bot is not null and not p_release and not (b.duet_direct and author_bot = 'duet') then
    -- How many wake-ups assistants have caused in this room since a person last wrote there.
    -- Duet's own to a bot that takes them don't count.
    select coalesce(max(m.id), 0) into person_id_ from core.chat_messages m
     where m.room_id = c.room_id and m.id < c.id and not exists (select 1 from core.agents a where a.person_id = m.author_id);
    select count(*) into made from core.wake_reasons r join core.chat_messages m on m.id = r.message_id
     where m.room_id = c.room_id and m.id > person_id_ and r.wake_id is not null and exists (select 1 from core.agents a where a.person_id = m.author_id)
       and not (m.author_id is not distinct from duet and exists (select 1 from core.wake_bots d where d.agent_code = r.agent_code and d.duet_direct));
    if made >= 2 then skip := 'held'; end if;
  end if;

  if skip is null then
    select * into w from core.wakes where agent_code = p_code and state = 'waiting' order by made_at desc limit 1;
    if w.id is null then
      if core.wake_today(p_code) >= b.per_day or core.wake_today() >= (select per_day from core.wake_main) then skip := 'limit';
      else
        select max(sent_at) into last_at from core.wakes where agent_code = p_code;
        insert into core.wakes (agent_code, state, next_at) values (p_code, 'waiting', greatest(now(), coalesce(last_at + interval '10 minutes', now()))) returning * into w;
      end if;
    end if;
  end if;
  insert into core.wake_reasons (agent_code, message_id, wake_id, skipped) values (p_code, p_message, w.id, skip)
  on conflict (agent_code, message_id) do update set wake_id = excluded.wake_id, skipped = excluded.skipped, at = now();
  if skip = 'held' then
    perform core.wake_tell(p_code, 'A wake-up is held', 'Assistants have been waking each other in Team Chat. The next one waits until a person writes there.');
  elsif skip is null and w.state = 'waiting' and w.next_at <= now() then perform core.wake_send(w.id);
  end if;
end $$;

-- As in 053, and whether Duet can wake it any time.
create or replace function core.wake_admin() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', (select is_on from core.wake_main), 'today', core.wake_today(), 'perDay', (select per_day from core.wake_main),
    'bots', coalesce((select jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'grok', a.platform = 'grok', 'way', coalesce(b.way, 'none'), 'on', coalesce(b.is_on, false),
        'set', core.wake_ready(a.code), 'nextLook', coalesce(b.next_look, ''), 'today', core.wake_today(a.code), 'perDay', coalesce(b.per_day, 6), 'duet', coalesce(b.duet_direct, false)) order by a.name)
      from core.agents a left join core.wake_bots b on b.agent_code = a.code where a.status not in ('retired', 'paused') and core.chat_on(a.person_id)), '[]'::jsonb));
$$;

-- Same rights as before: replacing a function keeps them. Said again, so this file stands alone.
revoke all on function core.wake_ask(text, bigint, boolean), core.wake_admin() from public, anon, authenticated;
grant execute on function core.wake_ask(text, bigint, boolean), core.wake_admin() to service_role;
