-- 019: MKC Core — a private calendar link for each person's My Work.
--
-- Applied with the calendar feed build (Dec 15, 2026), on MK's go-ahead for
-- the whole build. Additive only: one new table.
--
-- Someone makes their link in My Work → Calendar link. MKC Core shows it once
-- and keeps only its SHA-256 hash. Google, Apple or Outlook Calendar fetch
-- /api/calendar?t=<link's secret> and get that person's open My Work items
-- with a due date, as all-day events. One live link per person: making a new
-- one stops the old one. Whether the person still has MKC Core access is
-- checked on every fetch.

create table if not exists core.calendar_feeds (
  id            uuid primary key default gen_random_uuid(),
  person_id     uuid not null references core.people (id) on delete cascade,
  token_hash    text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  token_hint    text not null default '' check (char_length(token_hint) <= 8),
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);
create unique index if not exists calendar_feeds_one_live on core.calendar_feeds (person_id) where revoked_at is null;
comment on table core.calendar_feeds is
  'Private calendar links to each person''s My Work (only their SHA-256 hash is kept). One live link per person.';

alter table core.calendar_feeds enable row level security;
revoke all on core.calendar_feeds from public, anon, authenticated;
grant select, insert, update, delete on core.calendar_feeds to service_role;
