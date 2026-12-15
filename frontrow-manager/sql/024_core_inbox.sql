-- 024: MKC Core — Inbox: Quo calls and texts, matched to Sales records, seen by person.
--
-- Applied with the Inbox build (Dec 15, 2026), on MK's go-ahead to retire the
-- MKC CRM (its Activity Inbox and Smart Triage fold in here). Additive only.
--
-- Who sees what (MK, Dec 15): each person sees the lines that are theirs (the
-- Quo line on their profile) or shared with them (core.inbox_line_people), and
-- anything matched to a record they're assigned to. Super admins see every line.
--
-- core.inbox_lines        the Quo account's numbers (synced from Quo when connected)
-- core.inbox_line_people  who else sees a line (a shared or main office number)
-- core.inbox_items        one row per text, call or voicemail; matched to a record by phone
-- core.inbox_settings     the Quo webhook Core created and its signing key (service role only)

create table if not exists core.inbox_lines (
  number      text primary key check (number ~ '^\+[1-9][0-9]{7,14}$'),
  quo_id      text unique,
  name        text not null default '' check (char_length(name) <= 80),
  active      boolean not null default true,
  synced_at   timestamptz not null default now()
);
alter table core.inbox_lines enable row level security;
revoke all on core.inbox_lines from public, anon, authenticated;
grant select, insert, update, delete on core.inbox_lines to service_role;

create table if not exists core.inbox_line_people (
  number      text not null references core.inbox_lines (number) on delete cascade,
  person_id   uuid not null references core.people (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (number, person_id)
);
alter table core.inbox_line_people enable row level security;
revoke all on core.inbox_line_people from public, anon, authenticated;
grant select, insert, update, delete on core.inbox_line_people to service_role;

create table if not exists core.inbox_items (
  id           uuid primary key default gen_random_uuid(),
  quo_id       text not null unique,
  kind         text not null check (kind in ('text', 'call', 'voicemail')),
  direction    text not null check (direction in ('in', 'out')),
  line         text not null,
  contact      text not null,
  body         text not null default '' check (char_length(body) <= 4000),
  call_status  text,
  duration     integer,
  summary      text check (summary is null or char_length(summary) <= 4000),
  occurred_at  timestamptz not null default now(),
  task_id      uuid references core.tasks (id) on delete set null,
  clickup_id   text,
  matched_by   text check (matched_by is null or matched_by in ('phone', 'person')),
  state        text not null default 'new' check (state in ('new', 'done', 'archived')),
  logged_at    timestamptz,
  handled_by   uuid references core.people (id) on delete set null,
  handled_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index if not exists inbox_items_thread_idx on core.inbox_items (line, contact, occurred_at desc);
create index if not exists inbox_items_state_idx on core.inbox_items (state, occurred_at desc);
create index if not exists inbox_items_record_idx on core.inbox_items (clickup_id);
comment on table core.inbox_items is
  'MKC Core Inbox: Quo texts, calls and voicemails, matched to Sales records by phone. Seen by the line''s people, the record''s assignees and super admins.';
alter table core.inbox_items enable row level security;
revoke all on core.inbox_items from public, anon, authenticated;
grant select, insert, update, delete on core.inbox_items to service_role;

create table if not exists core.inbox_settings (
  id            text primary key check (id = 'quo'),
  webhook_id    text,
  signing_key   text,
  connected_at  timestamptz,
  connected_by  uuid references core.people (id) on delete set null,
  last_event_at timestamptz
);
comment on table core.inbox_settings is
  'The Quo webhook MKC Core created (Inbox) and its signing key. Service role only; never sent to a browser.';
alter table core.inbox_settings enable row level security;
revoke all on core.inbox_settings from public, anon, authenticated;
grant select, insert, update, delete on core.inbox_settings to service_role;
