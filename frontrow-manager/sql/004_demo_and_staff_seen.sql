-- Frontrow: a demo client for testing, and what each team member has seen
-- (Dec 7, 2026). Applied to MKC-Admin (symbmscaajjmgywbifhv) on Dec 7, 2026.
--
-- companies.demo marks the sample client that super admins set up from
-- Settings → Demo and testing. It is a manual company, so the ClickUp sync
-- never touches it, and its contact uses a reserved .invalid address, so no
-- email ever goes out for it.
--
-- staff_seen keeps, per team member, which tour they have finished and the
-- newest change-log entry they have been shown in What's new.

alter table frontrow.companies add column if not exists demo boolean not null default false;

create table if not exists frontrow.staff_seen (
  person_id  uuid primary key references core.people (id) on delete cascade,
  tour       text not null default '',
  changes    text not null default '',
  updated_at timestamptz not null default now()
);

alter table frontrow.staff_seen enable row level security;
revoke all on frontrow.staff_seen from public, anon, authenticated;
grant select, insert, update, delete on frontrow.staff_seen to service_role;
