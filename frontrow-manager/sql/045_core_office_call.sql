-- 045: MKC Core — the digital team can call MK to a meeting on his phone.
--
-- MK, Dec 24, 2026: "at 8:15 AM on weekdays MK's phone says Pia and Sloane are
-- meeting, and a tap opens the office at that meeting."
--
-- core.office_call writes one notification for MK, ready at the time given. The
-- 5-minute timer (core-tick, lib/push.js release) sends it like any other, so
-- his quiet hours, private previews and the Team meetings switch in
-- My Profile > Settings all apply.
--
--   select core.office_call('pa', 'Pia and Sloane are meeting', 'Morning check-in',
--                           'https://mkp-office.mkcworkspace.com/…', '2026-12-28 08:15 America/New_York');
--
--   - only an active registered assistant (core.agents), and only to MK;
--   - the link must be to https://mkp-office.mkcworkspace.com/;
--   - at most 3 meetings a day per assistant, counted by the meeting's day in New York;
--   - the same title on the same day updates the first one. One already on his
--     phone is corrected without ringing again;
--   - from now up to 7 days ahead. A time up to an hour ago rings at once; an
--     older one is refused.
--
-- Additive only. Same permissions as the other core.office_* functions.

alter table core.notifications drop constraint if exists notifications_kind_check;
alter table core.notifications add constraint notifications_kind_check check (kind in ('input', 'work', 'due', 'meeting', 'inbox', 'requests', 'calendar', 'test'));
alter table core.notifications add column if not exists from_code text check (from_code ~ '^[a-z0-9_]{2,24}$');
alter table core.notifications add column if not exists called_for timestamptz;
comment on column core.notifications.from_code is 'The assistant that sent it (core.office_call).';
comment on column core.notifications.called_for is 'When the meeting is. ready_at moves with quiet hours; this stays.';

create or replace function core.office_call(
  p_code   text,                        -- the assistant's code, as registered: 'pa', 'ea'
  p_title  text,                        -- what the phone says, up to 120 characters
  p_body   text,                        -- a line under it, up to 300; may be empty
  p_url    text,                        -- the meeting, at https://mkp-office.mkcworkspace.com/
  p_at     timestamptz default now()    -- when to ring
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  b text := core.office_bot(p_code);
  mk uuid := core.hub_mk();
  t text := regexp_replace(trim(coalesce(p_title, '')), '\s+', ' ', 'g');
  d text := regexp_replace(trim(coalesce(p_body, '')), '\s+', ' ', 'g');
  u text := trim(coalesce(p_url, ''));
  ring timestamptz := greatest(coalesce(p_at, now()), now());
  on_day date := (greatest(coalesce(p_at, now()), now()) at time zone 'America/New_York')::date;
  had record;
  nid uuid;
begin
  if not exists (select 1 from core.agents a where a.code = b and a.status = 'active') then
    raise exception 'office: % is not an active assistant', b;
  end if;
  if mk is null then raise exception 'office: there is nobody to call'; end if;
  if t = '' then raise exception 'office: say who is meeting'; end if;
  if length(t) > 120 then raise exception 'office: the title is % characters; keep it under 120', length(t); end if;
  if length(d) > 300 then raise exception 'office: the text is % characters; keep it under 300', length(d); end if;
  if u !~ '^https://mkp-office\.mkcworkspace\.com/[^[:space:]<>"\\]*$' or length(u) > 300 then
    raise exception 'office: the link must start with https://mkp-office.mkcworkspace.com/ and be under 300 characters';
  end if;
  if p_at < now() - interval '1 hour' then raise exception 'office: that time has passed'; end if;
  if ring > now() + interval '7 days' then raise exception 'office: call a meeting up to 7 days ahead'; end if;

  -- One at a time, so two calls together can't both be the first, or pass the limit.
  perform pg_advisory_xact_lock(hashtext('core.office_call'));

  select n.id, n.sent_at, n.called_for into had from core.notifications n
   where n.person_id = mk and n.kind = 'meeting' and lower(n.title) = lower(t)
     and (n.called_for at time zone 'America/New_York')::date = on_day
   order by n.created_at limit 1;
  if found then
    update core.notifications n
       set title = t, body = d, url = u,
           ready_at = case when n.sent_at is null then ring else n.ready_at end,
           called_for = case when n.sent_at is null then ring else n.called_for end
     where n.id = had.id;
    nid := had.id;
    if had.sent_at is not null then ring := had.called_for; end if;
  else
    if (select count(*) from core.notifications n
         where n.kind = 'meeting' and n.from_code = b and (n.called_for at time zone 'America/New_York')::date = on_day) >= 3 then
      raise exception 'office: % has called 3 meetings that day already', b;
    end if;
    insert into core.notifications (person_id, kind, title, body, url, ready_at, from_code, called_for)
    values (mk, 'meeting', t, d, u, ring, b, ring)
    returning id into nid;
  end if;

  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.call', 'notification', nid::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', b, 'title', t, 'at', ring, 'updated', had.id is not null));
  return jsonb_build_object('id', nid, 'rings_at', ring, 'updated', had.id is not null, 'already_sent', had.sent_at is not null);
end $$;

revoke all on function core.office_call(text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function core.office_call(text, text, text, text, timestamptz) to service_role;
