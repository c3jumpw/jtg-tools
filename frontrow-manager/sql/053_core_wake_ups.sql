-- 053: MKC Core — wake-ups: a tag in Team Chat can start a bot's run.
--
-- One sender for every bot. A wake-up carries no words from the chat and no
-- names: the bot is only told that something is waiting, and reads the chat
-- itself. It is never a go-ahead.
--
-- EVERYTHING STARTS OFF. There is one main switch and one for each bot, and a
-- bot does nothing until a super admin has saved its address and key. Those go
-- straight into Supabase Vault (core.wake_key_save) and nothing gives them back.
--
-- What wakes a bot
--   * a person tags it, or writes to it directly;
--   * another assistant tags it, at most twice in a row after a person's
--     message in that room. The third is held until a person writes;
--   * core.wake_release('duet', <message id>, <bot>): Duet passing on that MK
--     released something, by the id of MK's own message.
--   No bot wakes itself, and the same message never wakes a bot twice.
-- Limits
--   One wake-up a bot every 10 minutes: later ones in that time share the next.
--   6 a day for each bot, 20 a day in all, New York days, tests included.
-- What happened
--   200 means a run started. 429 and 5xx: up to three tries, respecting
--   Retry-After. No answer: once more to Grok with the same id, never again to
--   Claude, where each call that was taken starts another run. Anything else:
--   stop, and mark it failed. MK hears once when one fails or is held.
--
-- A wake-up can never stop a message: if anything here goes wrong, the message
-- is still posted. Additive only: four tables, functions, two triggers on
-- Team Chat's own tables and one timer. To undo it: the main switch, and
--   select cron.unschedule('core-wake');

create table if not exists core.wake_main (
  one     boolean primary key default true check (one),
  is_on   boolean not null default false,
  per_day int not null default 20 check (per_day between 0 and 20)
);
insert into core.wake_main (one) values (true) on conflict do nothing;

create table if not exists core.wake_bots (
  agent_code  text primary key references core.agents (code) on update cascade on delete cascade,
  way         text not null default 'none' check (way in ('none', 'grok', 'claude')),
  is_on       boolean not null default false,
  per_day     int not null default 6 check (per_day between 0 and 6),
  next_look   text not null default '' check (char_length(next_look) <= 60)
);
comment on table core.wake_bots is 'How each bot is woken, and its switch. Its address and key are in Supabase Vault (wake_url_<code>, wake_key_<code>), never here.';

create table if not exists core.wakes (
  id          uuid primary key default gen_random_uuid(),
  agent_code  text not null references core.agents (code) on update cascade on delete cascade,
  state       text not null check (state in ('waiting', 'sending', 'woken', 'failed')),
  test        boolean not null default false,
  tries       int not null default 0,
  request_id  bigint,
  next_at     timestamptz not null default now(),
  made_at     timestamptz not null default now(),
  sent_at     timestamptz,
  done_at     timestamptz,
  answer      int,
  why         text not null default '' check (char_length(why) <= 120)
);
create index if not exists wakes_open_idx on core.wakes (next_at) where state in ('waiting', 'sending');
create index if not exists wakes_bot_idx on core.wakes (agent_code, made_at desc);

create table if not exists core.wake_reasons (
  agent_code  text not null references core.agents (code) on update cascade on delete cascade,
  message_id  bigint not null references core.chat_messages (id) on delete cascade,
  wake_id     uuid references core.wakes (id) on delete cascade,
  skipped     text check (skipped in ('off', 'not_set_up', 'limit', 'held')),
  at          timestamptz not null default now(),
  primary key (agent_code, message_id)
);
comment on table core.wake_reasons is 'Which message woke which bot, or why it didn''t. One row for each, so a message never wakes a bot twice.';

alter table core.wake_main enable row level security;
alter table core.wake_bots enable row level security;
alter table core.wakes enable row level security;
alter table core.wake_reasons enable row level security;
revoke all on core.wake_main, core.wake_bots, core.wakes, core.wake_reasons from public, anon, authenticated;
grant select, insert, update, delete on core.wake_main, core.wake_bots, core.wakes, core.wake_reasons to service_role;

/* ---------- the address and the key ---------- */

-- Only these places may ever be called.
create or replace function core.wake_address_ok(p_way text, p_url text) returns boolean
language sql immutable set search_path = '' as $$
  select case p_way
    when 'grok' then coalesce(p_url, '') ~ '^https://([a-z0-9-]+\.)*(grok\.com|x\.ai|cursor\.com|cursor\.sh)/[A-Za-z0-9/._~?=&%-]*$'
    when 'claude' then coalesce(p_url, '') ~ '^https://api\.anthropic\.com/v1/claude_code/routines/[A-Za-z0-9_-]+/fire$'
    else false end;
$$;

-- Private to this file: the two secrets of a bot. No function hands them out.
create or replace function core.wake_secret(p_code text, p_what text) returns text
language sql stable security definer set search_path = '' as $$
  select v.decrypted_secret from vault.decrypted_secrets v where v.name = 'wake_' || p_what || '_' || p_code;
$$;

create or replace function core.wake_ready(p_code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select core.wake_address_ok(b.way, core.wake_secret(b.agent_code, 'url')) and length(core.wake_secret(b.agent_code, 'key')) >= 8
                     from core.wake_bots b where b.agent_code = p_code), false);
$$;

create or replace function core.wake_key_save(p_by uuid, p_code text, p_way text, p_url text, p_key text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare c text := core.office_bot(p_code); u text := trim(coalesce(p_url, '')); k text := trim(coalesce(p_key, '')); sid uuid;
begin
  if not exists (select 1 from core.agents where code = c and status <> 'retired') then raise exception 'chat: Choose an assistant.' using errcode = 'PT404'; end if;
  if not core.wake_address_ok(p_way, u) then
    raise exception 'chat: That isn''t an address a wake-up may go to. Copy it from the %.', case when p_way = 'claude' then 'scheduled task''s API trigger' else 'routine''s webhook trigger' end using errcode = 'PT400';
  end if;
  if length(k) < 8 or k ~ '\s' then raise exception 'chat: That doesn''t look like a key.' using errcode = 'PT400'; end if;
  select id into sid from vault.secrets where name = 'wake_url_' || c;
  if sid is null then perform vault.create_secret(u, 'wake_url_' || c, 'MKC Core: where a bot is woken (sql/053)'); else perform vault.update_secret(sid, u); end if;
  sid := null;
  select id into sid from vault.secrets where name = 'wake_key_' || c;
  if sid is null then perform vault.create_secret(k, 'wake_key_' || c, 'MKC Core: the key that wakes a bot (sql/053)'); else perform vault.update_secret(sid, k); end if;
  insert into core.wake_bots (agent_code, way) values (c, p_way) on conflict (agent_code) do update set way = excluded.way;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (p_by, 'core', 'wake.key_save', 'agent', c, jsonb_build_object('way', p_way));
  return true;
end $$;

/* ---------- sending ---------- */

create or replace function core.wake_today(p_code text default null) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from core.wakes w where (p_code is null or w.agent_code = p_code)
     and w.made_at >= date_trunc('day', now() at time zone 'America/New_York') at time zone 'America/New_York';
$$;

-- One notification to MK for a wake-up that failed or was held. No words from the chat.
create or replace function core.wake_tell(p_code text, p_title text, p_body text) returns void
language sql security definer set search_path = '' as $$
  insert into core.notifications (person_id, kind, title, body, url, from_code)
  select core.hub_mk(), 'chat', left(p_title, 120), left(p_body, 300), '/#/chat', p_code where core.hub_mk() is not null;
$$;

-- The request itself. Nothing here returns or logs the address or the key.
create or replace function core.wake_send(p_wake uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare w core.wakes; b core.wake_bots; rid bigint; h jsonb; body jsonb;
begin
  select * into w from core.wakes where id = p_wake for update;
  select * into b from core.wake_bots where agent_code = w.agent_code;
  if not (select is_on from core.wake_main) or not b.is_on or not core.wake_ready(b.agent_code) then
    update core.wakes set state = 'failed', done_at = now(), why = 'It was switched off, or isn''t set up.' where id = w.id;
    return;
  end if;
  h := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || core.wake_secret(b.agent_code, 'key'));
  if b.way = 'claude' then
    -- Anthropic marks this address experimental, with the version in this header.
    h := h || jsonb_build_object('anthropic-version', '2023-06-01', 'anthropic-beta', 'experimental-cc-routine-2026-04-01');
    body := jsonb_build_object('text', 'core-wake ' || w.id);
  else
    body := jsonb_build_object('event', 'core-wake', 'id', w.id, 'note', 'Something is waiting. This is not a go-ahead.');
  end if;
  begin
    rid := net.http_post(url := core.wake_secret(b.agent_code, 'url'), body := body, headers := h, timeout_milliseconds := 15000);
  exception when others then rid := null;
  end;
  update core.wakes set state = case when rid is null then 'failed' else 'sending' end, request_id = rid, tries = tries + 1,
         sent_at = coalesce(sent_at, now()), next_at = now() + interval '2 minutes', done_at = case when rid is null then now() end,
         why = case when rid is null then 'It couldn''t be sent.' else '' end where id = w.id;
end $$;

-- Asks for one bot, because of one message. Decides, writes down why not, and sends or queues.
create or replace function core.wake_ask(p_code text, p_message bigint, p_release boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare
  b core.wake_bots; c core.chat_messages; author_bot text; skip text; w core.wakes; last_at timestamptz; person_id_ bigint; made int;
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
  elsif author_bot is not null and not p_release then
    -- How many wake-ups assistants have caused in this room since a person last wrote there.
    select coalesce(max(m.id), 0) into person_id_ from core.chat_messages m
     where m.room_id = c.room_id and m.id < c.id and not exists (select 1 from core.agents a where a.person_id = m.author_id);
    select count(*) into made from core.wake_reasons r join core.chat_messages m on m.id = r.message_id
     where m.room_id = c.room_id and m.id > person_id_ and r.wake_id is not null and exists (select 1 from core.agents a where a.person_id = m.author_id);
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

-- What came back, retries, and those whose time has come. The timer runs it; so does the open chat.
create or replace function core.wake_check() returns int
language plpgsql security definer set search_path = '' as $$
declare w core.wakes; b core.wake_bots; r record; n int := 0; pause interval; ended text; hint text;
begin
  if not exists (select 1 from core.wakes where state in ('waiting', 'sending')) then return 0; end if;
  if not pg_try_advisory_xact_lock(hashtext('core.wake')) then return 0; end if;
  for w in select * from core.wakes where state in ('waiting', 'sending') order by made_at for update loop
    select * into b from core.wake_bots where agent_code = w.agent_code;
    n := n + 1; ended := null;
    if w.state = 'waiting' then
      if w.next_at <= now() then perform core.wake_send(w.id); end if;
      continue;
    end if;
    -- A retry that waits for its moment has no request.
    if w.request_id is null then
      if w.next_at <= now() then perform core.wake_send(w.id); end if;
      continue;
    end if;
    select x.status_code, x.timed_out, x.headers into r from net._http_response x where x.id = w.request_id;
    if not found and w.next_at > now() then continue; end if;
    if found and r.status_code = 200 then
      update core.wakes set state = 'woken', answer = 200, done_at = now() where id = w.id;
      continue;
    elsif found and (r.status_code = 429 or r.status_code >= 500) then
      if w.tries >= 3 then ended := 'It answered ' || r.status_code || ' three times.';
      else
        select value into hint from jsonb_each_text(coalesce(r.headers, '{}'::jsonb)) where lower(key) = 'retry-after' limit 1;
        pause := make_interval(secs => least(greatest(case when hint ~ '^\d{1,6}$' then hint::int else 60 * w.tries end, 30), 3600));
        update core.wakes set request_id = null, answer = r.status_code, next_at = now() + pause where id = w.id;
      end if;
    elsif found and r.status_code is not null then ended := case when r.status_code in (401, 403) then 'Its key was refused.' else 'It answered ' || r.status_code || '.' end;
    elsif b.way = 'grok' and w.tries < 2 then update core.wakes set request_id = null, next_at = now() where id = w.id; perform core.wake_send(w.id);
    else ended := case when b.way = 'claude' then 'No answer came, so a run may or may not have started.' else 'No answer came.' end;
    end if;
    if ended is not null then
      update core.wakes set state = 'failed', answer = r.status_code, done_at = now(), why = ended where id = w.id;
      perform core.wake_tell(w.agent_code, (select a.name from core.agents a where a.code = w.agent_code) || ' couldn''t be woken', ended);
    end if;
  end loop;
  return n;
end $$;

/* ---------- what asks ---------- */

-- Duet passing on that MK released something: the message must be MK's own.
create or replace function core.wake_release(p_by text, p_message bigint, p_bot text) returns text
language plpgsql security definer set search_path = '' as $$
declare c core.chat_messages; code_ text := core.office_bot(p_bot);
begin
  if core.office_bot(p_by) <> 'duet' then raise exception 'chat: only Duet passes a release on' using errcode = 'PT403'; end if;
  select * into c from core.chat_messages where id = p_message and removed_at is null;
  if c.id is null or c.author_id is distinct from core.hub_mk() then raise exception 'chat: that isn''t a message MK wrote' using errcode = 'PT403'; end if;
  perform core.wake_ask(code_, p_message, true);
  return coalesce((select coalesce(r.skipped, w.state) from core.wake_reasons r left join core.wakes w on w.id = r.wake_id where r.agent_code = code_ and r.message_id = p_message), 'not set up');
end $$;

create or replace function core.wake_on_tag() returns trigger
language plpgsql security definer set search_path = '' as $$
declare code_ text;
begin
  begin
    select a.code into code_ from core.agents a where a.person_id = new.person_id;
    if code_ is not null then perform core.wake_ask(code_, new.message_id); end if;
  exception when others then raise warning 'wake-up skipped: %', sqlerrm;
  end;
  return null;
end $$;

create or replace function core.wake_on_message() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  begin
    -- A direct message wakes the bot it's for.
    for r in select a.code from core.chat_rooms k join core.chat_members m on m.room_id = k.id and m.person_id <> new.author_id join core.agents a on a.person_id = m.person_id
              where k.id = new.room_id and k.kind = 'dm' loop
      perform core.wake_ask(r.code, new.id);
    end loop;
    -- A person writing lets what was held in this room go.
    if not exists (select 1 from core.agents a where a.person_id = new.author_id) then
      for r in select h.agent_code, h.message_id from core.wake_reasons h join core.chat_messages m on m.id = h.message_id where h.skipped = 'held' and m.room_id = new.room_id order by h.message_id loop
        perform core.wake_ask(r.agent_code, r.message_id, true);
      end loop;
    end if;
  exception when others then raise warning 'wake-up skipped: %', sqlerrm;
  end;
  return null;
end $$;

drop trigger if exists chat_wake_tag on core.chat_mentions;
create trigger chat_wake_tag after insert on core.chat_mentions for each row execute function core.wake_on_tag();
drop trigger if exists chat_wake_message on core.chat_messages;
create trigger chat_wake_message after insert on core.chat_messages for each row execute function core.wake_on_message();

/* ---------- what people see ---------- */

-- Under a message that tags a bot (or is written to it): what really happened.
create or replace function core.wake_lines(p_me uuid, p_room uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare m core.chat_members := core.chat_member(p_me, p_room);
begin
  perform core.wake_check();
  return coalesce((select jsonb_agg(jsonb_build_object('message', x.message_id, 'bot', x.name, 'text', x.line) order by x.message_id) from (
    select t.message_id, a.name, case
        when k.read_id >= t.message_id and k.read_at is not null then 'Read' || case when w.state = 'woken' then ', after being woken at ' || core.wake_clock(w.done_at) else '' end
        when w.state = 'woken' then 'Woken at ' || core.wake_clock(w.done_at)
        when w.state = 'sending' then 'Waking…'
        when w.state = 'waiting' then 'Will be woken at ' || core.wake_clock(w.next_at)
        when w.state = 'failed' then 'Not woken: ' || w.why
        when r.skipped = 'limit' then 'Not woken: today''s limit is reached'
        when r.skipped = 'held' then 'Held until a person writes here'
        else 'Not woken' || case when r.skipped = 'not_set_up' then ': not set up' else '' end || '.' || case when b.next_look <> '' then ' Next look: ' || b.next_look else ' Reads this at its next run' end
      end as line
    from (select g.message_id, g.person_id from core.chat_mentions g join core.chat_messages c on c.id = g.message_id and c.room_id = p_room and c.removed_at is null
          union
          select c.id, o.person_id from core.chat_messages c join core.chat_rooms q on q.id = c.room_id and q.kind = 'dm' join core.chat_members o on o.room_id = q.id and o.person_id <> c.author_id
           where c.room_id = p_room and c.removed_at is null) t
    join core.agents a on a.person_id = t.person_id
    join core.chat_members k on k.room_id = p_room and k.person_id = t.person_id
    left join core.wake_bots b on b.agent_code = a.code
    left join core.wake_reasons r on r.agent_code = a.code and r.message_id = t.message_id
    left join core.wakes w on w.id = r.wake_id
    order by t.message_id desc limit 60) x), '[]'::jsonb);
end $$;

create or replace function core.wake_clock(p_at timestamptz) returns text
language sql stable set search_path = '' as $$ select to_char(p_at at time zone 'America/New_York', 'FMHH12:MI AM'); $$;

create or replace function core.wake_admin() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('on', (select is_on from core.wake_main), 'today', core.wake_today(), 'perDay', (select per_day from core.wake_main),
    'bots', coalesce((select jsonb_agg(jsonb_build_object('code', a.code, 'name', a.name, 'grok', a.platform = 'grok', 'way', coalesce(b.way, 'none'), 'on', coalesce(b.is_on, false),
        'set', core.wake_ready(a.code), 'nextLook', coalesce(b.next_look, ''), 'today', core.wake_today(a.code), 'perDay', coalesce(b.per_day, 6)) order by a.name)
      from core.agents a left join core.wake_bots b on b.agent_code = a.code where a.status not in ('retired', 'paused') and core.chat_on(a.person_id)), '[]'::jsonb));
$$;

create or replace function core.wake_switch(p_by uuid, p_code text, p_on boolean, p_next_look text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if p_code is null then update core.wake_main set is_on = p_on;
  else
    if p_on and not core.wake_ready(core.office_bot(p_code)) then raise exception 'chat: Save its address and key first.' using errcode = 'PT409'; end if;
    insert into core.wake_bots (agent_code, is_on, next_look) values (core.office_bot(p_code), p_on, left(coalesce(p_next_look, ''), 60))
    on conflict (agent_code) do update set is_on = excluded.is_on, next_look = coalesce(left(p_next_look, 60), core.wake_bots.next_look);
  end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (p_by, 'core', case when p_on then 'wake.switch_on' else 'wake.switch_off' end, 'agent', coalesce(p_code, 'all'), '{}'::jsonb);
  return p_on;
end $$;

-- A test counts in the day's limits like any other.
create or replace function core.wake_test(p_by uuid, p_code text) returns text
language plpgsql security definer set search_path = '' as $$
declare b core.wake_bots; w core.wakes; last_at timestamptz;
begin
  select * into b from core.wake_bots where agent_code = core.office_bot(p_code);
  if not (select is_on from core.wake_main) then raise exception 'chat: Wake-ups are switched off.' using errcode = 'PT409'; end if;
  if b.agent_code is null or not b.is_on or not core.wake_ready(b.agent_code) then raise exception 'chat: Save its address and key, and switch it on first.' using errcode = 'PT409'; end if;
  perform pg_advisory_xact_lock(hashtext('core.wake'));
  if core.wake_today(b.agent_code) >= b.per_day or core.wake_today() >= (select per_day from core.wake_main) then raise exception 'chat: Today''s limit is reached.' using errcode = 'PT429'; end if;
  select max(sent_at) into last_at from core.wakes where agent_code = b.agent_code;
  if last_at > now() - interval '10 minutes' then raise exception 'chat: It was woken less than 10 minutes ago. Wait a little.' using errcode = 'PT429'; end if;
  insert into core.wakes (agent_code, state, test) values (b.agent_code, 'waiting', true) returning * into w;
  perform core.wake_send(w.id);
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail) values (p_by, 'core', 'wake.test', 'agent', b.agent_code, '{}'::jsonb);
  return (select state from core.wakes where id = w.id);
end $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname like 'wake\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    -- The two that touch the secrets are for this file's own functions alone.
    if f::text !~ 'wake_(secret|send|tell)\(' then execute format('grant execute on function %s to service_role', f); else execute format('revoke all on function %s from service_role', f); end if;
  end loop;
end $$;

-- The timer, every 5 minutes. With no wake-up open it does nothing.
select cron.schedule('core-wake', '3-59/5 * * * *', 'select core.wake_check()');
