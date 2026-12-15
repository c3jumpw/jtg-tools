-- 017: MKC Core — keys other MKC services use to call MKC Core.
--
-- Applied with the CRM intake build (Dec 15, 2026), on MK's go-ahead for the
-- whole build. Additive only: one new table.
--
-- A super admin makes a key in Admin Console → MKC Core → Connections. MKC
-- Core shows it once, in the browser, and keeps only its SHA-256 hash, so the
-- key never passes through a chat or a log. The service that uses it (first:
-- the CRM's web-form intake, purpose 'crm-intake') sends it as a Bearer
-- token. One live key per purpose: making a new one stops the old one.

create table if not exists core.api_keys (
  id            uuid primary key default gen_random_uuid(),
  purpose       text not null check (purpose ~ '^[a-z][a-z-]{2,39}$'),
  label         text not null default '' check (char_length(label) <= 120),
  key_hash      text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  key_hint      text not null default '' check (char_length(key_hint) <= 8),
  created_by    uuid references core.people (id) on delete set null,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz,
  revoked_by    uuid references core.people (id) on delete set null
);
create index if not exists api_keys_purpose_idx on core.api_keys (purpose) where revoked_at is null;
comment on table core.api_keys is
  'Keys other MKC services use to call MKC Core (only their SHA-256 hash is kept). One live key per purpose.';

alter table core.api_keys enable row level security;
revoke all on core.api_keys from public, anon, authenticated;
grant select, insert, update, delete on core.api_keys to service_role;
