-- 034: MKC Core — Google Calendar, both ways (needs sql/033).
--
-- MK, Dec 22, 2026: anything in Core with a time or a reminder goes to the
-- right Google calendar, and events made in Google come back into Core.
--
-- A person connects their Google account once (Settings › Calendars). Every 5
-- minutes the timer has lib/google-calendar.js go over each connected calendar:
--   out  events and trips, and Work items with a time or a reminder, that are
--        that person's: made, changed or cancelled in Google
--   in   what changed in Google since the last pass (its sync token): made,
--        changed or cancelled in Core, in the calendar's space
-- core.calendar_links (sql/033) says which is which, so neither is made twice.
--
-- When both changed since the last pass, Core wins; the Google version is kept
-- in core.audit_log and noted on the entry. Guests' answers and the meeting
-- link always come from Google. Nothing is deleted in Core: an event deleted in
-- Google is cancelled here.
--
-- The Google key (a refresh token) is in Supabase's vault; this table only
-- names it. Additive: three new tables and two functions.

create table if not exists core.google_accounts (
  id            uuid primary key default gen_random_uuid(),
  person_id     uuid not null references core.people (id) on delete cascade,
  email         text not null,
  secret_name   text not null unique,
  scopes        text not null default '',
  connected_at  timestamptz not null default now(),
  revoked_at    timestamptz,
  last_error    text
);
create unique index if not exists google_accounts_live on core.google_accounts (person_id, lower(email)) where revoked_at is null;
comment on table core.google_accounts is 'Google accounts connected to Core for Calendar. The key itself is in the vault, under secret_name.';

create table if not exists core.calendars (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references core.google_accounts (id) on delete cascade,
  google_id     text not null unique,
  name          text not null,
  person_id     uuid not null references core.people (id) on delete cascade,
  -- Where an event made in Google is recorded in Core.
  space_id      uuid not null references core.work_spaces (id) on delete restrict,
  comes_in      boolean not null default true,
  goes_out      boolean not null default true,
  sync_token    text,
  last_sync_at  timestamptz,
  last_counts   jsonb,
  last_error    text,
  created_at    timestamptz not null default now()
);
comment on table core.calendars is 'The Google calendars Core keeps in step, and the space each one''s own events belong in.';

-- Which calendar a person's entries go to, by the space they are in. A space with no row goes nowhere.
create table if not exists core.calendar_routes (
  person_id    uuid not null references core.people (id) on delete cascade,
  space_id     uuid not null references core.work_spaces (id) on delete cascade,
  calendar_id  uuid not null references core.calendars (id) on delete cascade,
  primary key (person_id, space_id)
);
comment on table core.calendar_routes is 'Which Google calendar a person''s entries in a space go to.';

alter table core.google_accounts enable row level security;
alter table core.calendars enable row level security;
alter table core.calendar_routes enable row level security;
revoke all on core.google_accounts, core.calendars, core.calendar_routes from public, anon, authenticated;
grant select, insert, update, delete on core.google_accounts, core.calendars, core.calendar_routes to service_role;

-- The Google key, kept in and read from the vault by the server only.
create or replace function core.google_key_save(p_person uuid, p_email text, p_key text, p_scopes text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare aid uuid; nm text; sid uuid;
begin
  if nullif(trim(coalesce(p_key, '')), '') is null then raise exception 'google: no key to save'; end if;
  select id, secret_name into aid, nm from core.google_accounts where person_id = p_person and lower(email) = lower(trim(p_email)) and revoked_at is null;
  if aid is null then
    nm := 'google_calendar_' || replace(gen_random_uuid()::text, '-', '');
    perform vault.create_secret(p_key, nm, 'MKC Core: Google Calendar key (sql/034)');
    insert into core.google_accounts (person_id, email, secret_name, scopes) values (p_person, lower(trim(p_email)), nm, coalesce(p_scopes, '')) returning id into aid;
  else
    select id into sid from vault.secrets where name = nm;
    perform vault.update_secret(sid, p_key);
    update core.google_accounts set scopes = coalesce(p_scopes, ''), connected_at = now(), last_error = null where id = aid;
  end if;
  return aid;
end $$;

create or replace function core.google_key(p_account uuid) returns text
language sql stable security definer set search_path = '' as $$
  select v.decrypted_secret from core.google_accounts a join vault.decrypted_secrets v on v.name = a.secret_name
   where a.id = p_account and a.revoked_at is null;
$$;

revoke all on function core.google_key_save(uuid, text, text, text) from public, anon, authenticated;
revoke all on function core.google_key(uuid) from public, anon, authenticated;
grant execute on function core.google_key_save(uuid, text, text, text), core.google_key(uuid) to service_role;

-- The timer (every 5 minutes, with the core-tick key of sql/023) is switched on
-- once the sync is live and an account is connected:
--   select cron.schedule('core-calendar', '2-59/5 * * * *', …/api/calendar?op=sync…);
