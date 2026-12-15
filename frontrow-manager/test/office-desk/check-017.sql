-- sql/017: repeating items repeat when an assistant closes them. Invented data only.
\i ../../sql/017_core_office_repeat.sql
do $$
declare r jsonb; pid uuid; it uuid; nx uuid; n int; d timestamptz; e text;
begin
  -- dates
  assert core.work_next_date('2026-12-18T22:40Z', 'weekdays', true) = '2026-12-21T22:40Z', 'fri to mon';
  assert core.work_next_date('2027-03-13T12:40Z', 'daily', true) = '2027-03-14T11:40Z', 'ny clock in march';
  assert core.work_next_date('2027-11-06T12:40Z', 'daily', true) = '2027-11-07T13:40Z', 'ny clock in november';
  assert core.work_next_date('2027-03-13T12:00Z', 'daily') = '2027-03-14T12:00Z', 'day-only on utc';
  assert core.work_next_date('2027-01-31T12:00Z', 'monthly') = '2027-02-28T12:00Z', 'month end';
  assert core.work_next_date('2028-02-29T12:00Z', 'yearly') = '2029-02-28T12:00Z', 'leap day';
  assert core.work_next_date(null, 'daily') is null;
  -- weekdays allowed, nonsense refused
  begin
    insert into core.work_items (project_id, title, status, recurrence) select project_id, 'x', 'to do', 'fortnightly' from core.office_places where key = 'home:tech';
    raise exception 'fortnightly was allowed';
  exception when check_violation then null;
  end;
  -- a missed duty: due two weeks ago, weekdays, with a checklist line and the waiting tag
  select project_id into pid from core.office_places where key = 'home:tech';
  insert into core.work_items (project_id, title, status, status_type, due_at, due_has_time, recurrence, tags, fields)
  values (pid, 'TECH · Daily checks', 'to do', 'open', now() - interval '14 days', true, 'weekdays', '{office-duty,waiting-on-mk}', '{"office_bot":"tech","office_duty":"daily-checks"}')
  returning id into it;
  insert into core.work_checklist (item_id, body, done) values (it, 'Vercel errors', true);
  r := core.office_update(it, 'tech', 'in progress');
  assert r->'next_id' is null, 'not closed yet: ' || r::text;
  r := core.office_update(it, 'tech', 'done', p_note => 'All green.');
  assert r->'changed' ? 'repeated', r::text;
  nx := (r->>'next_id')::uuid;
  select due_at into d from core.work_items where id = nx;
  assert d > now(), 'skips the missed runs: ' || d;
  assert extract(isodow from d at time zone 'America/New_York') <= 5, 'a weekday';
  assert (select status from core.work_items where id = nx) = 'to do';
  assert (select tags from core.work_items where id = nx) = '{office-duty}', 'waiting tag dropped';
  assert (select fields->>'repeat_of' from core.work_items where id = nx) = it::text;
  assert (select done from core.work_checklist where item_id = nx) = false, 'checklist unticked';
  -- closing again makes nothing new; calling office_repeat again answers the same one
  r := core.office_update(it, 'tech', 'done');
  assert not (r->'changed' ? 'repeated'), r::text;
  assert core.office_repeat(it) = nx;
  select count(*) into n from core.work_items where title = 'TECH · Daily checks'; assert n = 2, 'items ' || n;
  -- a repeating item that is not a duty moves on one step only
  insert into core.work_items (project_id, title, status, status_type, due_at, due_has_time, recurrence, fields)
  values (pid, 'TECH · Weekly backups', 'to do', 'open', '2026-11-02T13:10Z', true, 'weekly', '{"office_bot":"tech"}') returning id into it;
  r := core.office_update(it, 'tech', 'done');
  assert (select due_at from core.work_items where id = (r->>'next_id')::uuid) = '2026-11-09T13:10Z', r::text;
  -- an item that does not repeat makes nothing
  r := core.office_file('tech', 'report', 'Report · One-off');
  r := core.office_update((r->>'id')::uuid, 'tech', 'completed');
  assert r->'next_id' is null, r::text;
  raise notice 'ALL OK (017)';
end $$;
set role authenticated;
do $$ begin perform core.office_repeat(gen_random_uuid()); raise exception 'authenticated could run it'; exception when insufficient_privilege then raise notice 'authenticated refused office_repeat: ok'; end $$;
reset role;
