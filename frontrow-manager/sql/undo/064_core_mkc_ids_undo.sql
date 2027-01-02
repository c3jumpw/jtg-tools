-- Undoes sql/064_core_mkc_ids.sql. Run as one transaction (psql needs -1).
--
-- Put the app back to the version before MKC IDs first: that version tells a
-- record made here by its long "core:" id, and this gives those records one.
--
-- Every other record is left exactly as it was before 064. The register,
-- core.mkc_ids, stays, unused, so an ID someone has written down is never
-- given to another record; running 064 again brings the same IDs back.

set local lock_timeout = '10s';

do $$
declare t text; f text;
begin
  foreach t in array array['tasks', 'work_items', 'work_projects', 'notebooks', 'notebook_pages', 'events'] loop
    foreach f in array array['a_mkc_id_give', 'a_mkc_id_register', 'z_mkc_id_hold'] loop execute format('drop trigger if exists %I on core.%I', f, t); end loop;
  end loop;
end $$;
drop trigger if exists outbox_keep_here on core.outbox;

-- Records made here since 064 get a long id again, everywhere they're pointed at.
create temp table back on commit drop as
  select id, clickup_id as short, 'core:' || replace(id::text, '-', '') as long from core.tasks where made_in = 'core' and clickup_id not like 'core:%';
alter table core.tasks disable trigger user;
update core.tasks t set custom_fields = (select coalesce(jsonb_agg(
    case when f -> 'value' is null then f
         when jsonb_typeof(f -> 'value') = 'array' then jsonb_set(f, '{value}', (select coalesce(jsonb_agg(coalesce((select to_jsonb(b.long) from back b where to_jsonb(b.short) = v), v) order by n), '[]'::jsonb) from jsonb_array_elements(f -> 'value') with ordinality x(v, n)))
         else jsonb_set(f, '{value}', coalesce((select to_jsonb(b.long) from back b where to_jsonb(b.short) = f -> 'value'), f -> 'value')) end order by k), '[]'::jsonb)
  from jsonb_array_elements(t.custom_fields) with ordinality y(f, k))
  where exists (select 1 from back b where t.custom_fields::text like '%"' || b.short || '"%');
update core.tasks t set parent_clickup_id = b.long from back b where t.parent_clickup_id = b.short;
update core.tasks t set clickup_id = b.long from back b where t.id = b.id;
alter table core.tasks enable trigger user;
update core.task_links x set to_clickup_id = b.long from back b where x.to_clickup_id = b.short;
update core.trash x set ref = b.long from back b where x.ref = b.short;
update core.inbox_items x set clickup_id = b.long from back b where x.clickup_id = b.short;
update core.messages x set clickup_id = b.long from back b where x.clickup_id = b.short;
update core.agent_activity x set task_clickup_id = b.long from back b where x.task_clickup_id = b.short;
update frontrow.companies x set clickup_account_id = b.long from back b where x.clickup_account_id = b.short;
update frontrow.contacts x set clickup_contact_id = b.long from back b where x.clickup_contact_id = b.short;
update frontrow.access_requests x set clickup_task_id = b.long from back b where x.clickup_task_id = b.short;
update frontrow.requests x set clickup_task_id = b.long from back b where x.clickup_task_id = b.short;
-- The register only changes here, and stays closed to everything else.
alter table core.mkc_ids disable trigger mkc_ids_keep;
update core.mkc_ids m set was = b.long from back b where m.task_id = b.id;
alter table core.mkc_ids enable trigger mkc_ids_keep;

alter table core.tasks drop column if exists mkc_id, drop column if exists made_in;
alter table core.work_items drop column if exists mkc_id;
alter table core.work_projects drop column if exists mkc_id;
alter table core.notebooks drop column if exists mkc_id;
alter table core.notebook_pages drop column if exists mkc_id;
alter table core.events drop column if exists mkc_id;
drop function if exists core.mkc_id_give(), core.mkc_id_register(), core.mkc_id_hold(), core.outbox_keep_here(), core.new_mkc_id();
