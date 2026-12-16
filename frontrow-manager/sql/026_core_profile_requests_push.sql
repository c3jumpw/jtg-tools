-- 026: MKC Core — profile change requests, push notifications, sending email as yourself.
--
-- MK, Dec 15, 2026: "Changing information in profile should send a request
-- to super admins for approval in Teams menu", "enable push notifications",
-- time zone settings. Additive only.
--
-- core.profile_requests: what a manager or team member asked to change on
-- their own profile (work phone, personal details, booking links, sending
-- address…). Super admins approve or decline it in Team; nothing changes on
-- the profile until they approve. One open request per person: asking again
-- adds to it. Preferences (theme, time zone, notifications) still save at once.
--
-- core.push_subscriptions: each browser or phone a person turned push
-- notifications on for (the endpoint their browser gave, and its keys).
-- core.push_keys: MKC Core's own VAPID key pair, made by the server the first
-- time push is used; the private half never leaves the server.
-- core.notifications: what each person was told (Inbox, change requests…):
-- the push carries no text, the phone asks for these, so nothing readable
-- passes through Apple's or Google's push service.
--
-- core.person_profiles.notify: which kinds of push each person wants.
-- core.person_profiles.send_from_email: the address Message emails go out as
-- (their own, like the CRM's MKC Public Email), when one of MKC's Resend
-- accounts can send from its domain.

create table if not exists core.profile_requests (
  id            uuid primary key default gen_random_uuid(),
  person_id     uuid not null references core.people (id) on delete cascade,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  changes       jsonb not null default '{}'::jsonb,
  diff          jsonb not null default '[]'::jsonb,
  note          text check (note is null or char_length(note) <= 500),
  requested_at  timestamptz not null default now(),
  decided_by    uuid references core.people (id) on delete set null,
  decided_at    timestamptz
);
create unique index if not exists profile_requests_one_open on core.profile_requests (person_id) where status = 'pending';
create index if not exists profile_requests_status_idx on core.profile_requests (status, requested_at desc);
alter table core.profile_requests enable row level security;
revoke all on core.profile_requests from public, anon, authenticated;
grant select, insert, update, delete on core.profile_requests to service_role;

create table if not exists core.push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  person_id     uuid not null references core.people (id) on delete cascade,
  endpoint      text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh        text not null check (char_length(p256dh) <= 200),
  auth          text not null check (char_length(auth) <= 100),
  label         text not null default '' check (char_length(label) <= 120),
  created_at    timestamptz not null default now(),
  last_sent_at  timestamptz,
  failures      integer not null default 0
);
create index if not exists push_subscriptions_person_idx on core.push_subscriptions (person_id);
alter table core.push_subscriptions enable row level security;
revoke all on core.push_subscriptions from public, anon, authenticated;
grant select, insert, update, delete on core.push_subscriptions to service_role;

create table if not exists core.push_keys (
  id           text primary key check (id = 'vapid'),
  public_key   text not null,
  private_jwk  jsonb not null,
  created_at   timestamptz not null default now()
);
comment on table core.push_keys is 'MKC Core''s VAPID key pair for web push, made by the server. Service role only; the private key is never sent anywhere.';
alter table core.push_keys enable row level security;
revoke all on core.push_keys from public, anon, authenticated;
grant select, insert, update, delete on core.push_keys to service_role;

create table if not exists core.notifications (
  id          uuid primary key default gen_random_uuid(),
  person_id   uuid not null references core.people (id) on delete cascade,
  kind        text not null check (kind in ('inbox', 'requests', 'work', 'test')),
  title       text not null check (char_length(title) <= 120),
  body        text not null default '' check (char_length(body) <= 300),
  url         text not null default '' check (char_length(url) <= 300),
  created_at  timestamptz not null default now(),
  shown_at    timestamptz,
  read_at     timestamptz
);
create index if not exists notifications_person_idx on core.notifications (person_id, created_at desc);
alter table core.notifications enable row level security;
revoke all on core.notifications from public, anon, authenticated;
grant select, insert, update, delete on core.notifications to service_role;

alter table core.person_profiles add column if not exists notify jsonb not null default '{}'::jsonb;
alter table core.person_profiles add column if not exists send_from_email text check (send_from_email is null or (char_length(send_from_email) <= 200 and send_from_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
