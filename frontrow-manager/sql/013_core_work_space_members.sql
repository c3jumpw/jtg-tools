-- 013: MKC Core — who outside the managers sees a Work space.
--
-- NOT applied yet: it waits on MK's yes. Additive only: one new table, no
-- change to any existing row. Until it is applied, the app treats every
-- account manager and supervisor as a member of no space, so merging the
-- code first changes nothing for anyone.
--
-- Super admins see every space, and managers every shared (not private)
-- space, as before. An account manager or supervisor sees a shared space only
-- when a super admin has added them to it here. Nobody but a super admin ever
-- sees the private Super Admin space, whatever this table says.

create table if not exists core.work_space_members (
  space_id    uuid not null references core.work_spaces (id) on delete cascade,
  person_id   uuid not null references core.people (id) on delete cascade,
  added_by    uuid references core.people (id) on delete set null,
  added_at    timestamptz not null default now(),
  primary key (space_id, person_id)
);
create index if not exists work_space_members_person_idx on core.work_space_members (person_id);

alter table core.work_space_members enable row level security;
revoke all on core.work_space_members from public, anon, authenticated;
grant select, insert, update, delete on core.work_space_members to service_role;
