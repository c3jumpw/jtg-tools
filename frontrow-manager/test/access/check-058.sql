-- sql/058 on a throwaway database with every MKC Core function in it, and made-up people. Never the live project.
-- Each line raises if it isn't so.
create function pg_temp.ok(p boolean, what text) returns void language plpgsql as $$ begin if p is not true then raise exception 'NOT SO: %', what; end if; end $$;
create function pg_temp.refused(q text, needle text) returns void language plpgsql as $$
begin execute q; raise exception 'WAS LET IN: %', q;
exception when others then if sqlerrm like 'WAS LET IN%' or position(needle in sqlerrm) = 0 then raise exception '% (wanted: %)', sqlerrm, needle; end if; end $$;

-- Everyone as they were.
select pg_temp.ok((select tasks and crm and clients and gemini from core.access_parts where person_id = '00000000-0000-4000-8000-000000000002'), 'a manager keeps everything');
select pg_temp.ok((select tasks and crm and clients and not gemini from core.access_parts s join core.agents a using (person_id) where a.code = 'tech'), 'an assistant keeps what it uses');
select pg_temp.ok(not exists (select 1 from core.access_parts s join core.agents a using (person_id) where a.code = 'relay'), 'a bot with a key gets no row');
select pg_temp.ok(not exists (select 1 from core.access_parts where person_id = '00000000-0000-4000-8000-000000000003'), 'someone with no role gets no row');

-- With everything on, the assistants' functions work as before.
select pg_temp.ok((core.hub_record('ea', 'task', 'Order paper', p_space => 'jtg', p_client => 'Small Oaks Cafe') ->> 'title') = 'Order paper', 'hub_record');
select pg_temp.ok((core.office_statements('tech')) = '[]'::jsonb, 'office_statements');
select pg_temp.ok((core.agent_brief('ea')) ? 'hub', 'agent_brief has the hub');
select pg_temp.ok((core.hub_brief('mk', 'ea') -> 'waiting_on_you') ? 'client_updates', 'hub_brief has client updates');
select core.office_open('ea');
insert into core.work_items (project_id, title, status, fields) select p.id, 'Desk item', 'to do', '{"office_bot":"tech"}' from core.work_projects p limit 1;
select pg_temp.ok(jsonb_array_length(core.agent_brief('tech') -> 'office_open') = 1, 'its items are in its brief');

select core.hub_page_write('ea', (select id::text from core.work_items where title = 'Order paper'), 'Notes', 'Blue paper');

-- Clients off: tasks go on, clients don't.
update core.access_parts s set clients = false from core.agents a where a.person_id = s.person_id and a.code in ('ea', 'tech');
select pg_temp.refused($$select core.office_statements('tech')$$, 'Clients isn''t switched on for tech');
select pg_temp.refused($$select core.hub_record('ea', 'task', 'Call them', p_space => 'jtg', p_client => 'Small Oaks Cafe')$$, 'Clients isn''t switched on for ea');
select pg_temp.ok((core.hub_record('ea', 'task', 'Buy stamps', p_space => 'jtg') ->> 'title') = 'Buy stamps', 'a task with no client');
select pg_temp.ok(not ((core.hub_brief('mk', 'ea') -> 'waiting_on_you') ? 'client_updates'), 'no client updates in the day');

-- CRM off.
update core.access_parts s set crm = false from core.agents a where a.person_id = s.person_id and a.code in ('ea', 'tech');
select pg_temp.refused($$select core.office_log_client('Small Oaks Cafe', 'tech', 'Called')$$, 'Crm isn''t switched on for tech');
select pg_temp.refused($$select core.hub_email('ea', 'pat@example.com', 'Hi', 'Hello')$$, 'Crm isn''t switched on for ea');
select pg_temp.refused($$select core.hub_emails('ea')$$, 'Crm isn''t switched on for ea');

-- Tasks off: chat and its own record are all that's left.
update core.access_parts s set tasks = false from core.agents a where a.person_id = s.person_id and a.code in ('ea', 'tech');
do $$ declare q text; begin
  foreach q in array array[
    $q$core.office_open('tech')$q$, $q$core.office_home('tech')$q$, $q$core.office_file('tech', 'bot-project', 'X')$q$, $q$core.office_propose('tech', 'X', 'Y')$q$,
    $q$core.office_hand('tech', 'ea', 'X')$q$, $q$core.office_post((select id from core.work_items limit 1), 'tech', 'update', 'X')$q$,
    $q$core.office_update((select id from core.work_items limit 1), 'tech', 'done')$q$, $q$core.office_tag((select id from core.work_items limit 1), 'tech', array['x'])$q$,
    $q$core.office_ack_answer(gen_random_uuid(), 'tech')$q$, $q$core.office_call('tech', 'X', 'Y', 'https://mkp-office.mkcworkspace.com/x')$q$,
    $q$core.hub_brief('mk', 'ea')$q$, $q$core.hub_find('ea', 'paper')$q$, $q$core.hub_record('ea', 'task', 'X')$q$, $q$core.hub_update('ea', (select id from core.work_items limit 1), 'done')$q$,
    $q$core.hub_ask('ea', (select id from core.work_items limit 1), 'X?')$q$, $q$core.hub_attach('ea', (select id from core.work_items limit 1), 'x')$q$,
    $q$core.hub_notebook('ea', (select id::text from core.work_items limit 1))$q$, $q$core.hub_page('ea', (select id from core.notebook_pages where title = 'Notes' limit 1))$q$, $q$core.hub_page_write('ea', (select id::text from core.work_items limit 1), 'T', 'B')$q$, $q$core.project_report('ea', 'x', 'x')$q$,
    $q$core.hub_link_google('ea', gen_random_uuid(), 'a', 'b')$q$]
  loop perform pg_temp.refused('select ' || q, 'Tasks isn''t switched on for '); end loop;
end $$;
select pg_temp.ok((select count(*) from core.office_answers('tech')) = 0, 'no answers to read');
select pg_temp.ok((core.agent_brief('tech') -> 'office_open') = '[]'::jsonb and (core.agent_brief('tech') -> 'answers') = '[]'::jsonb and (core.agent_brief('tech') -> 'assigned') = '[]'::jsonb and (core.agent_brief('tech') -> 'hub') = 'null'::jsonb, 'a brief with no tasks in it');
select pg_temp.ok(core.agent_log('tech', 'run', 'Ran') is not null, 'it still logs its run');
select core.chat_switch('00000000-0000-4000-8000-000000000001', (select person_id from core.agents where code = 'tech'), true);
select pg_temp.ok((core.chat_for_me('tech') ->> 'waiting') = '0', 'the chat has its own switch');

-- A key's bot and a code nobody registered get nowhere; MK and people by email are not assistants.
select pg_temp.refused($$select core.office_open('relay')$$, 'Tasks isn''t switched on for relay');
select pg_temp.refused($$select core.office_open('nobody')$$, 'Tasks isn''t switched on for nobody');
select pg_temp.ok((core.hub_brief('mk', 'mk') ->> 'who') = 'mk', 'MK''s own');

-- Nobody else reads or changes the switches.
select pg_temp.ok(not has_table_privilege('anon', 'core.access_parts', 'select') and not has_table_privilege('authenticated', 'core.access_parts', 'select,insert,update,delete'), 'the table is closed');
select pg_temp.ok(not has_function_privilege('anon', 'core.agent_opens(text,text)', 'execute') and not has_function_privilege('authenticated', 'core.agent_gate(text,text)', 'execute'), 'the functions are closed');
select pg_temp.ok((select relrowsecurity from pg_class where oid = 'core.access_parts'::regclass), 'row security is on');
\echo 'ACCESS SWITCHES OK'
