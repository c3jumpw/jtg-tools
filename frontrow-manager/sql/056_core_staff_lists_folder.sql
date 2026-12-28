-- 056: MKC Core — every assistant's own list sits in the Digital Team folder.
--
-- The first five "Staff · Name" lists were made inside that folder; the ones
-- made since sit loose in Super Admin and make the Work menu long. This moves
-- the loose ones in, and makes each new assistant's list there from the start.
--
-- Nothing an assistant does changes: they find their list by its key in
-- core.office_places ('home:<code>'), never by its folder, name or order. The
-- space, sharing, items, statuses and ids stay as they are.
--
-- The folder is wherever the office's Requests list sits, so renaming it is
-- fine. If that list is ever in no folder, new lists are loose, as before.
--
-- Applied only on MK's yes. To undo: the audit line below holds the ids of the
-- lists that moved; set folder_id = null on those, and put back
-- core.office_home from sql/012.

create or replace function core.office_home(p_bot text) returns uuid
language plpgsql set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  pid uuid;
  sa uuid;
begin
  select project_id into pid from core.office_places where key = 'home:' || b;
  if pid is not null then return pid; end if;
  select id into sa from core.work_spaces where slug = 'super-admin';
  insert into core.work_projects (space_id, name, kind, statuses, description, sort, folder_id)
  values (sa, 'Staff · ' || upper(b), 'tasks', '[]'::jsonb, 'Ongoing projects and open items of the assistant ' || upper(b) || '.', 120,
    (select f.id from core.office_places o
       join core.work_projects p on p.id = o.project_id
       join core.work_folders f on f.id = p.folder_id and f.space_id = sa and not f.archived
      where o.key = 'requests'))
  returning id into pid;
  update core.work_projects set statuses = core.office_statuses(pid) where id = pid;
  insert into core.office_places (key, project_id) values ('home:' || b, pid);
  return pid;
end $$;

with folder as (
  select f.id, f.space_id from core.office_places o
    join core.work_projects p on p.id = o.project_id
    join core.work_folders f on f.id = p.folder_id and not f.archived
   where o.key = 'requests'
), moved as (
  update core.work_projects p set folder_id = folder.id
    from folder, core.office_places o
   where o.project_id = p.id and o.key like 'home:%'
     and p.space_id = folder.space_id and p.folder_id is null and not p.archived
  returning p.id
)
insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
select null, 'work', 'staff_lists_folder', 'work_folder', (select id::text from folder), jsonb_build_object('moved', jsonb_agg(id), 'count', count(*))
  from moved having count(*) > 0;
