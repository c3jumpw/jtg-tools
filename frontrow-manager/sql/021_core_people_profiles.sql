-- 021: MKC Core — team profiles, organizations per person, and themes.
--
-- Applied with the profiles build (Dec 15, 2026), on MK's go-ahead for the
-- whole build. Additive only: two new tables, nothing existing changes.
--
-- core.person_profiles: one row per team member, beside core.people (which
-- keeps the name, sign-in email and work phone). Super admins edit every
-- field from Team; each person edits a few of their own from My Profile.
-- HR fields (personal contact, birthday, emergency contact, HR notes) are
-- only ever sent to super admins and to the person themselves; HR notes only
-- to super admins.
--
-- frontrow.staff_org_assignments: the organizations a person is part of,
-- set by super admins. It decides My Organizations, the templates they get
-- and their main organization; which client accounts they see is still
-- decided by frontrow.staff_company_assignments alone.

create table if not exists core.person_profiles (
  person_id          uuid primary key references core.people (id) on delete cascade,
  known_as           text check (known_as is null or char_length(known_as) <= 60),
  position           text check (position is null or char_length(position) <= 80),
  department         text check (department is null or char_length(department) <= 60),
  employment_type    text check (employment_type is null or employment_type in ('full_time', 'part_time', 'contractor', 'intern', 'volunteer')),
  status             text not null default 'active' check (status in ('active', 'on_leave', 'former')),
  start_date         date,
  end_date           date,
  reports_to         uuid references core.people (id) on delete set null,
  main_org_id        uuid references frontrow.organizations (id) on delete set null,
  quo_line           text check (quo_line is null or quo_line ~ '^\+[1-9][0-9]{7,14}$'),
  personal_email     text check (personal_email is null or char_length(personal_email) <= 200),
  personal_phone     text check (personal_phone is null or char_length(personal_phone) <= 30),
  birthday           text check (birthday is null or birthday ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  timezone           text check (timezone is null or char_length(timezone) <= 60),
  emergency_name     text check (emergency_name is null or char_length(emergency_name) <= 120),
  emergency_phone    text check (emergency_phone is null or char_length(emergency_phone) <= 30),
  emergency_relation text check (emergency_relation is null or char_length(emergency_relation) <= 40),
  hr_notes           text check (hr_notes is null or char_length(hr_notes) <= 4000),
  theme              text not null default 'sky' check (theme in ('sky', 'midnight', 'sand')),
  updated_at         timestamptz not null default now(),
  updated_by         uuid references core.people (id) on delete set null
);
comment on table core.person_profiles is
  'MKC Core team profiles: position, HR details, main organization, Quo line and theme. HR fields go only to super admins and the person; hr_notes only to super admins.';

alter table core.person_profiles enable row level security;
revoke all on core.person_profiles from public, anon, authenticated;
grant select, insert, update, delete on core.person_profiles to service_role;

create table if not exists frontrow.staff_org_assignments (
  person_id        uuid not null references core.people (id) on delete cascade,
  organization_id  uuid not null references frontrow.organizations (id) on delete cascade,
  created_at       timestamptz not null default now(),
  primary key (person_id, organization_id)
);
create index if not exists staff_org_assignments_org_idx on frontrow.staff_org_assignments (organization_id);
comment on table frontrow.staff_org_assignments is
  'The organizations each team member is part of (set by super admins in Team). Account visibility is still staff_company_assignments.';

alter table frontrow.staff_org_assignments enable row level security;
revoke all on frontrow.staff_org_assignments from public, anon, authenticated;
grant select, insert, update, delete on frontrow.staff_org_assignments to service_role;
