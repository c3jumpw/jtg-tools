-- 042 · Google Calendar, both ways (MK, Dec 22 and 23, 2026).
--
-- MK: "personal on MKP personal, professional items on MKP professional, CRM related items: MKC CRM",
-- and "all items end up in MKC admin and the EA & PA should always be aware of my personal".
--
-- A person connects their Google account once (My Profile → Settings → Calendars), looks over which
-- calendars take part, and starts it. Every 5 minutes lib/calendar-sync.js goes over each calendar:
--   out  their events and trips, and Work items of theirs with a time or a reminder
--   in   what Google has from a week back to four months ahead
-- core.calendar_links (sql/033) says which is which. Each side is compared with what it looked like when
-- they last agreed (core_hash, google_hash). If only one side changed, the other follows. If both did,
-- Core wins and Google's version is kept in core.audit_log. Guests and meeting links always come from
-- Google. An event deleted in Google is cancelled here, never deleted; a task only leaves the calendar.
--
-- The Google key (a refresh token) is in Supabase's vault; core.google_accounts only names it.

create table if not exists core.google_accounts (
  id             uuid primary key default gen_random_uuid(),
  person_id      uuid not null references core.people (id) on delete cascade,
  email          text not null,
  secret_name    text not null unique,
  scopes         text not null default '',
  connected_at   timestamptz not null default now(),
  -- Nothing moves until the person has looked over the calendars and started it.
  started_at     timestamptz,
  -- One run at a time: held by the run that is on, until it ends or this passes.
  syncing_until  timestamptz,
  last_sync_at   timestamptz,
  last_counts    jsonb,
  last_error     text,
  revoked_at     timestamptz
);
create unique index if not exists google_accounts_live on core.google_accounts (person_id) where revoked_at is null;
comment on table core.google_accounts is 'Google accounts connected for Calendar, one a person. The key itself is in the vault, under secret_name.';

create table if not exists core.calendars (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references core.google_accounts (id) on delete cascade,
  person_id     uuid not null references core.people (id) on delete cascade,
  google_id     text not null,
  name          text not null,
  color         text,
  -- What Google lets this person do there: owner, writer, reader or freeBusyReader.
  role          text not null default 'reader',
  is_primary    boolean not null default false,
  mode          text not null default 'off' check (mode in ('both', 'in', 'off')),
  -- Where its events are kept in Core, which decides who sees them.
  space_id      uuid not null references core.work_spaces (id) on delete restrict,
  last_sync_at  timestamptz,
  last_error    text,
  created_at    timestamptz not null default now(),
  unique (account_id, google_id)
);
create index if not exists calendars_person on core.calendars (person_id);
comment on table core.calendars is 'The Google calendars of a connected account: both ways, into Core only, or off, and the space their events are kept in.';

-- Which calendar something new in Core goes to. The first that fits: its label, its list, its space, a client, everything else.
create table if not exists core.calendar_routes (
  person_id    uuid not null references core.people (id) on delete cascade,
  kind         text not null check (kind in ('tag', 'list', 'space', 'client', 'else')),
  key          text not null default '',
  calendar_id  uuid not null references core.calendars (id) on delete cascade,
  primary key (person_id, kind, key)
);
comment on table core.calendar_routes is 'Which Google calendar a person''s new events in Core go to, by label, list, space, client, or everything else.';

-- Whose sync looks after it. A calendar two people share is only ever kept in step once.
alter table core.calendar_links add column if not exists person_id uuid references core.people (id) on delete set null;
alter table core.calendar_links add column if not exists core_hash text;
alter table core.calendar_links add column if not exists google_hash text;
alter table core.calendar_links add column if not exists ical_uid text;
alter table core.calendar_links add column if not exists html_link text;
alter table core.calendar_links add column if not exists meet_link text;
alter table core.calendar_links add column if not exists locked boolean not null default false;
comment on column core.calendar_links.core_hash is 'What the Core side looked like when the two last agreed.';
comment on column core.calendar_links.google_hash is 'What the Google side looked like when the two last agreed.';
comment on column core.calendar_links.meet_link is 'The meeting link Google has for it, so it is never sent back as a place.';
comment on column core.calendar_links.locked is 'Only Google may change it: someone else''s meeting, or a calendar that only comes in.';

-- The Google calendar someone picked for an event, over the routes above.
alter table core.events add column if not exists calendar_id uuid references core.calendars (id) on delete set null;
create index if not exists calendar_links_calendar on core.calendar_links (google_calendar);

alter table core.google_accounts enable row level security;
alter table core.calendars enable row level security;
alter table core.calendar_routes enable row level security;
revoke all on core.google_accounts, core.calendars, core.calendar_routes from public, anon, authenticated;
grant select, insert, update, delete on core.google_accounts, core.calendars, core.calendar_routes to service_role;

-- The Google key, kept in and read from the vault by the server only.
create or replace function core.google_key_save(p_person uuid, p_email text, p_key text, p_scopes text default '') returns uuid
language plpgsql security definer set search_path = '' as $$
declare a record; aid uuid; nm text; sid uuid;
begin
  if nullif(trim(coalesce(p_key, '')), '') is null then raise exception 'google: no key to save'; end if;
  select * into a from core.google_accounts where person_id = p_person and revoked_at is null;
  if found and lower(a.email) <> lower(trim(p_email)) then raise exception 'google: another Google account is connected'; end if;
  if found then
    select id into sid from vault.secrets where name = a.secret_name;
    if sid is null then perform vault.create_secret(p_key, a.secret_name, 'MKC Core: Google Calendar key (sql/042)');
    else perform vault.update_secret(sid, p_key); end if;
    update core.google_accounts set scopes = coalesce(p_scopes, ''), connected_at = now(), last_error = null where id = a.id;
    return a.id;
  end if;
  nm := 'google_calendar_' || replace(gen_random_uuid()::text, '-', '');
  perform vault.create_secret(p_key, nm, 'MKC Core: Google Calendar key (sql/042)');
  insert into core.google_accounts (person_id, email, secret_name, scopes) values (p_person, lower(trim(p_email)), nm, coalesce(p_scopes, '')) returning id into aid;
  return aid;
end $$;

create or replace function core.google_key(p_account uuid) returns text
language sql stable security definer set search_path = '' as $$
  select v.decrypted_secret from core.google_accounts a join vault.decrypted_secrets v on v.name = a.secret_name
   where a.id = p_account and a.revoked_at is null;
$$;

-- Disconnecting takes the key out of the vault. Events stay in Core and in Google; the links stay too, so connecting again picks up without doubles.
create or replace function core.google_key_drop(p_account uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from vault.secrets where name = (select secret_name from core.google_accounts where id = p_account);
  update core.calendar_links set person_id = null where person_id = (select person_id from core.google_accounts where id = p_account);
  delete from core.calendars where account_id = p_account;
  update core.google_accounts set revoked_at = now(), started_at = null, syncing_until = null where id = p_account and revoked_at is null;
end $$;

-- A person's own space, where their calendars are kept unless they choose another: MK's is MKP Space.
create or replace function core.calendar_home(p_person uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare sid uuid;
begin
  if p_person = core.hub_mk() then
    select h.space_id into sid from core.hub_places h join core.work_spaces s on s.id = h.space_id where h.key = 'personal' and s.members_only and not s.archived;
  end if;
  return coalesce(sid, core.hub_private(p_person));
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'core' and p.proname in ('google_key_save', 'google_key', 'google_key_drop', 'calendar_home') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- Every 5 minutes, two minutes after the other timer, with the same key (sql/023). Until someone connects and starts it, a run does nothing.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net') then
    perform cron.schedule('core-calendar', '2-59/5 * * * *', $job$
      select net.http_post(
        url := 'https://core.mkcworkspace.com/api/google?op=tick',
        headers := jsonb_build_object('Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'core_tick_key')),
        body := '{}'::jsonb, timeout_milliseconds := 55000);
    $job$);
  end if;
end $$;
