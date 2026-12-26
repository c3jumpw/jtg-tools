-- 050: MKC Core — an assistant can keep one project's items up to date.
--
-- The office's assistants may change only what the office filed itself
-- (core.office_may_change). Everything else was imported or made by people, so
-- it's refused. This gives one named assistant a small key to one project:
--
--   * the item's status, and a note (a comment under the item);
--   * nothing else: not the title, text, date, tags or owner, and no delete or
--     archive. The text a person wrote is never replaced;
--   * only through core.office_update, as before:
--       select core.office_update('<item id>', '<code>', 'extracted', p_note => 'What was found');
--   * only while the assistant is registered and not paused or retired.
--
-- core.office_may_change is as it was, so every other assistant and every other
-- function stays shut. Who has a key is in core.agent_projects: data, added in
-- the database and not in this file. Taking the row out takes the key back.
--
-- It also closes a gap in core.hub_may_change (sql/033). For an item nobody
-- recorded through Core it answered "unknown" (null) instead of no, and the
-- calls that ask it (core.hub_update, hub_ask, hub_attach, hub_entry) let that
-- through. Now it's a plain no.
--
-- Additive only.

create table if not exists core.agent_projects (
  agent_code  text not null references core.agents (code) on update cascade on delete cascade,
  project_id  uuid not null references core.work_projects (id) on delete cascade,
  note        text not null default '' check (char_length(note) <= 300),
  granted_at  timestamptz not null default now(),
  primary key (agent_code, project_id)
);
comment on table core.agent_projects is
  'Projects whose items an assistant may keep up to date though the office didn''t file them: status and notes only (core.office_update).';
alter table core.agent_projects enable row level security;
revoke all on core.agent_projects from public, anon, authenticated;
grant select on core.agent_projects to service_role;

-- May this assistant change the status of that item and add a note to it?
create or replace function core.office_may_note(p_bot text, p_item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from core.work_items i
    join core.agent_projects g on g.project_id = i.project_id and g.agent_code = lower(trim(p_bot))
    join core.agents a on a.code = g.agent_code and a.status not in ('paused', 'retired')
    where i.id = p_item and not i.archived and i.trashed_at is null
  );
$$;
revoke all on function core.office_may_note(text, uuid) from public, anon, authenticated;
grant execute on function core.office_may_note(text, uuid) to service_role;

do $$
declare d text; was text;
begin
  d := pg_get_functiondef('core.office_update(uuid,text,text,date,boolean,boolean,text)'::regprocedure);
  if position('office_may_note' in d) = 0 then
    was := 'if not core.office_may_change(p_item) then';
    if position(was in d) = 0 then raise exception '050: core.office_update is not the one expected'; end if;
    d := replace(d, was, 'if core.office_may_note(b, p_item) and not core.office_may_change(p_item) then
    if p_due is not null or coalesce(p_clear_due, false) or p_waiting is not null then
      raise exception ''office: % may change the status there and add a note, nothing else'', b;
    end if;
  elsif not core.office_may_change(p_item) then');
    execute d;
  end if;

  d := pg_get_functiondef('core.hub_may_change(text,uuid)'::regprocedure);
  was := 'return i.recorded_by = a.code or exists (select 1 from core.work_assignees w where w.item_id = p_id and w.person_id = a.person_id);';
  if position(was in d) > 0 then
    execute replace(d, was, 'return coalesce(i.recorded_by = a.code, false) or exists (select 1 from core.work_assignees w where w.item_id = p_id and w.person_id = a.person_id);');
  elsif position('coalesce(i.recorded_by = a.code, false)' in d) = 0 then
    raise exception '050: core.hub_may_change is not the one expected';
  end if;
end $$;
