-- idempotent re-run
\i ../../sql/012_core_office_desk.sql
-- seed CRM account copy + a brand project
insert into core.lists (clickup_list_id, name, kind) values ('901710481777','Companies & Accounts','crm_accounts');
insert into core.tasks (clickup_id, list_id, name, tags) select 'acc1', id, 'Acme Plumbing', '{}' from core.lists where kind='crm_accounts';
insert into core.lists (clickup_list_id, name, kind) values ('1600400000011903x','Requests','office_requests');
insert into core.tasks (clickup_id, list_id, name, tags) select 'cu9', id, 'Old ClickUp waiting item', '{waiting-on-mk}' from core.lists where kind='office_requests';
insert into core.work_projects (space_id, name, kind, statuses, clickup_list_id) select id, 'Admin Tasks & Projects', 'tasks', '[{"name":"to do","type":"open"},{"name":"in progress","type":"active"},{"name":"done","type":"closed"}]', '901702157771' from core.work_spaces where slug='unywebs';
do $$
declare r jsonb; r2 jsonb; n int; id1 uuid; e text;
begin
  select count(*) into n from core.office_places; assert n = 9, 'places '||n;
  select count(*) into n from core.work_projects p join core.work_spaces s on s.id=p.space_id where s.slug='super-admin'; assert n = 9, 'sa projects '||n;
  -- request
  r := core.office_file('COS', 'request', 'Draft the Q1 plan', 'body', '2026-12-19', null, true);
  assert r->>'title' = 'COS · Draft the Q1 plan', r::text;
  assert r->>'status' = 'not started' and (r->>'waiting')::boolean and r->>'due' = '2026-12-19', r::text;
  assert r->>'project' = 'Digital Team · Requests', r::text;
  id1 := (r->>'id')::uuid;
  -- retry returns same
  r2 := core.office_file('cos', 'request', 'COS · Draft the Q1 plan');
  assert r2->>'id' = r->>'id' and (r2->>'already')::boolean, r2::text;
  -- report, cleanup, other
  assert core.office_file('tech','report','Report · Weekly traffic')->>'project' = 'Digital Team · Reports';
  assert core.office_file('tech','cleanup','Old DNS records')->>'project' = 'Digital Team · Clean-up Projects';
  assert core.office_file('tech','other','Odd one')->>'project' = 'Digital Team · Requests';
  -- bot-project: existing home and lazily made home
  assert core.office_file('cos','bot-project','Hiring plan')->>'project' = 'Staff · Rowan (COS)';
  r := core.office_file('day','bot-project','Morning routine');
  assert r->>'project' = 'Staff · DAY' and r->>'status' = 'to do', r::text;
  assert exists (select 1 from core.office_places where key='home:day');
  -- entity work by ClickUp list id and by space
  assert core.office_file('ea','entity-work','Fix site footer','',null,'901702157771')->>'space' = 'unywebs';
  assert core.office_file('ea','entity-work','Fix site header','',null,'unywebs')->>'project' = 'Admin Tasks & Projects';
  begin perform core.office_file('ea','entity-work','x','',null,'nope'); assert false; exception when raise_exception then e := sqlerrm; end;
  assert e like '%no Work space project%', e;
  -- wrong routes
  begin perform core.office_file('ea','proposal','x'); assert false; exception when raise_exception then e := sqlerrm; end; assert e like '%office_propose%';
  begin perform core.office_file('ea','run-log','x'); assert false; exception when raise_exception then e := sqlerrm; end; assert e like '%makes no item%';
  begin perform core.office_file('Bad Code!','request','x'); assert false; exception when raise_exception then e := sqlerrm; end; assert e like '%not an assistant code%';
  -- update: status, due, waiting off, note
  r := core.office_update(id1, 'cos', p_status => 'In Progress', p_waiting => false, p_note => 'Started');
  assert r->>'status' = 'in progress' and not (r->>'waiting')::boolean, r::text;
  begin perform core.office_update(id1, 'cos', p_status => 'blocked'); assert false; exception when raise_exception then e := sqlerrm; end; assert e like '%not a status there%', e;
  r := core.office_update(id1, 'cos', p_status => 'completed');
  assert (r->>'closed')::boolean; assert (select completed_at is not null from core.work_items where id=id1);
  assert (select count(*) from core.work_comments where item_id=id1 and author_name='COS (AI assistant)') = 1;
  -- may not change someone else's item
  insert into core.work_items (project_id, title, status) select id, 'MK own item', 'to do' from core.work_projects where clickup_list_id='901702157771' returning id into id1;
  begin perform core.office_note(id1, 'cos', 'hi'); assert false; exception when raise_exception then e := sqlerrm; end; assert e like '%not the office%', e;
  -- proposal
  r := core.office_propose('cos', 'Midday sweep · Sat Dec 12', 'Move the dentist to Tuesday');
  r2 := core.office_propose('ea', 'Midday sweep · Sat Dec 12', 'move the dentist to tuesday');
  assert r->>'id' = r2->>'id' and r->>'line_id' = r2->>'line_id', 'dedupe';
  perform core.office_propose('ea', 'Midday sweep · Sat Dec 12', 'Reply to Pat');
  assert (select count(*) from core.work_checklist where item_id=(r->>'id')::uuid) = 2;
  -- client log
  r := core.office_log_client('Acme Plumbing', 'relations', 'Sent the | renewal — quote');
  assert r->>'line' like '[LOG] Sent the renewal quote — RELATIONS (AI assistant) | __/__/2026 | %', r::text;
  assert (select count(*) from core.outbox where change='note' and state='pending') = 1;
  assert (select count(*) from core.task_comments where clickup_comment_id like 'core:%' and is_log and log_ai) = 1;
  begin perform core.office_log_client('Nobody Inc', 'relations', 'x'); assert false; exception when raise_exception then e := sqlerrm; end; assert e like '%proposal MK approves%';
  -- waiting
  perform core.office_file('pa','request','Pick a gym','',null,null,true);
  select count(*) into n from core.office_waiting(); assert n = 2, 'waiting '||n;
  assert exists (select 1 from core.office_waiting() w where w->>'source'='clickup' and w->>'id'='cu9');
  -- open for a bot
  select count(*) into n from core.office_open('cos'); assert n = 2, 'open cos '||n;  -- Hiring plan + the Daily Sync item it started
  -- audit
  select count(*) into n from core.audit_log where tool='office'; assert n >= 12, 'audit '||n;
  raise notice 'ALL OK (audit %)', n;
end $$;
-- grants
set role authenticated;
do $$ begin perform core.office_waiting(); raise exception 'authenticated could run it'; exception when insufficient_privilege then raise notice 'authenticated refused: ok'; end $$;
reset role;
set role service_role;
select count(*) as service_role_can_read from core.office_waiting();
reset role;
