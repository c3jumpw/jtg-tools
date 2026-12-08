-- 006: staff assignments that follow ClickUp.
--
-- Whoever is assigned to an account in ClickUp works on that client in
-- Frontrow. The sync adds those people with source 'clickup' and removes them
-- again when ClickUp unassigns them. Assignments made by hand in the Manager
-- keep source 'manual' and are never removed by a sync.

alter table frontrow.staff_company_assignments add column if not exists source text not null default 'manual';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'staff_company_assignments_source_check') then
    alter table frontrow.staff_company_assignments
      add constraint staff_company_assignments_source_check check (source in ('manual', 'clickup'));
  end if;
end $$;
