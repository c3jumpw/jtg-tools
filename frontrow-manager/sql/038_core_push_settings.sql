-- 038 · Settings on My Profile, sign-in codes, and push notifications for clients
-- (MK, Dec 23: "enabling push notifications on the profile settings, in addition to other
-- standardized settings"; "Push notifications should also be for the client front row users as well").
--
--   * core.person_profiles.prefs: which page opens first, 12- or 24-hour times, the week's first day.
--     Notification choices stay in the notify column, now with quiet hours and private previews.
--     The theme can follow the device ('auto').
--   * core.notifications: questions waiting on you are their own kind ('input'), and one that arrives in
--     quiet hours waits until they end (ready_at; the 5-minute timer sends it then). Each device keeps
--     its own place (push_subscriptions.last_shown_at), so a phone and a computer both show it.
--   * core.ask_tell: an assistant's question is written down for the person it waits on, so it reaches
--     their phone too. The timer sends it.
--   * core.sessions.last_seen_at: when each signed-in device last opened MKC Core.
--   * core.signin_codes: a code in the sign-in email, beside the link. An app on an iPhone's Home Screen
--     keeps its own sign-in and an emailed link opens Safari instead, so it needs something to type.
--   * frontrow.push_subscriptions and frontrow.notifications: the same for clients in their portal.

alter table core.person_profiles add column if not exists prefs jsonb not null default '{}'::jsonb;
comment on column core.person_profiles.prefs is 'Settings: start (page opened first), clock (12 or 24), week (sun or mon).';
alter table core.person_profiles drop constraint if exists person_profiles_theme_check;
alter table core.person_profiles add constraint person_profiles_theme_check check (theme in ('sky', 'midnight', 'sand', 'auto'));

alter table core.notifications add column if not exists ready_at timestamptz not null default now();
alter table core.notifications add column if not exists sent_at timestamptz;
comment on column core.notifications.ready_at is 'When it may be shown: at once, or when the person''s quiet hours end.';
comment on column core.notifications.sent_at is 'When their devices were woken for it. Empty: the timer still has to.';
-- What is there already is not news.
update core.notifications set ready_at = created_at, sent_at = created_at where sent_at is null;
alter table core.push_subscriptions add column if not exists last_shown_at timestamptz not null default now();
alter table core.notifications drop constraint if exists notifications_kind_check;
alter table core.notifications add constraint notifications_kind_check check (kind in ('input', 'work', 'inbox', 'requests', 'calendar', 'test'));
create index if not exists notifications_to_send on core.notifications (ready_at) where sent_at is null;

-- An assistant asks: written down for whoever it waits on (MK when nobody is named). People's own
-- questions are told by the app itself. Never stops the question from being saved.
create or replace function core.ask_tell() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who uuid; asker text;
begin
  if new.kind not in ('question', 'approval') or new.state is distinct from 'open' or new.ask_name is not null
     or new.created_at < now() - interval '1 hour'
     or not (new.bot is not null or coalesce(new.author_name, '') like '%(AI assistant)') then return null; end if;
  who := coalesce(new.ask_person_id, core.hub_mk());
  if who is null then return null; end if;
  select a.name into asker from core.agents a where a.code = coalesce(new.bot, lower(split_part(new.author_name, ' (', 1)));
  insert into core.notifications (person_id, kind, title, body, url)
    values (who, 'input', left(coalesce(asker, 'An assistant') || case when new.kind = 'approval' then ' needs your OK' else ' needs your input' end, 120),
            left(coalesce(nullif(trim(new.headline), ''), 'A question is waiting on you.'), 300), '/#/work/i/' || new.item_id);
  return null;
exception when others then
  raise warning 'ask_tell: %', sqlerrm;
  return null;
end $$;
revoke all on function core.ask_tell() from public, anon, authenticated;
drop trigger if exists ask_tell on core.work_comments;
create trigger ask_tell after insert on core.work_comments for each row execute function core.ask_tell();

alter table core.sessions add column if not exists last_seen_at timestamptz;

create table if not exists core.signin_codes (
  id           uuid primary key default gen_random_uuid(),
  email        text not null,
  code_hash    text not null,
  link_hash    text not null,
  attempts     integer not null default 0,
  ip           text,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '15 minutes',
  used_at      timestamptz
);
comment on table core.signin_codes is 'The code in a sign-in email, kept only as a keyed fingerprint. Five tries, 15 minutes, and spending the code or its link ends both.';
create index if not exists signin_codes_email on core.signin_codes (email, created_at desc);
create index if not exists signin_codes_link on core.signin_codes (link_hash);
alter table core.signin_codes enable row level security;
revoke all on core.signin_codes from public, anon, authenticated;
grant select, insert, update, delete on core.signin_codes to service_role;

-- Made with the first build (sql/001) and never used until now: what it still needed.
alter table frontrow.push_subscriptions add column if not exists label text not null default '';
alter table frontrow.push_subscriptions add column if not exists last_sent_at timestamptz;
alter table frontrow.push_subscriptions add column if not exists last_shown_at timestamptz not null default now();
alter table frontrow.push_subscriptions add column if not exists failures integer not null default 0;
alter table frontrow.push_subscriptions drop constraint if exists fr_push_sizes;
alter table frontrow.push_subscriptions add constraint fr_push_sizes check (endpoint ~ '^https://' and char_length(endpoint) <= 1000 and char_length(p256dh) <= 200 and char_length(auth) <= 100 and char_length(label) <= 120);
comment on table frontrow.push_subscriptions is 'Phones and computers where a client turned on notifications from their portal.';
create index if not exists fr_push_contact on frontrow.push_subscriptions (contact_id);

create table if not exists frontrow.notifications (
  id              uuid primary key default gen_random_uuid(),
  contact_id      uuid not null references frontrow.contacts (id) on delete cascade,
  organization_id uuid references frontrow.organizations (id) on delete cascade,
  kind            text not null check (kind in ('updates', 'replies', 'portfolio', 'test')),
  title           text not null check (char_length(title) <= 120),
  body            text not null default '' check (char_length(body) <= 300),
  url             text not null default '' check (char_length(url) <= 300),
  created_at      timestamptz not null default now(),
  ready_at        timestamptz not null default now(),
  sent_at         timestamptz,
  shown_at        timestamptz,
  read_at         timestamptz
);
comment on table frontrow.notifications is 'What a client''s devices are told. The push itself carries no text: the device asks the portal, with the client''s sign-in.';
create index if not exists fr_notifications_contact on frontrow.notifications (contact_id, created_at desc);
create index if not exists fr_notifications_to_send on frontrow.notifications (ready_at) where sent_at is null;
alter table frontrow.notifications enable row level security;
revoke all on frontrow.notifications from public, anon, authenticated;
grant select, insert, update, delete on frontrow.notifications to service_role;

alter table frontrow.notification_prefs add column if not exists push jsonb not null default '{}'::jsonb;
comment on column frontrow.notification_prefs.push is 'Notification choices: a kind set to false is off; quiet hours; details false keeps the words off the lock screen.';
