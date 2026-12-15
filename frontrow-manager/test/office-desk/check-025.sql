-- sql/025: the activity feed, the Needs you inbox, answers and duty items. Invented data only.
\i ../../sql/025_core_office_feed.sql
do $$
declare
  r jsonb; ea uuid; tech uuid; it uuid; it2 uuid; q uuid; ap uuid; fy uuid; legacy uuid; sync uuid; nx uuid; d timestamptz;
  n int; e text; rows jsonb;
begin
  ea := core.office_home('ea');
  tech := core.office_home('tech');
  insert into core.work_items (project_id, title, status, status_type, fields) values (tech, 'TECH · Site checks', 'to do', 'open', '{"office_bot":"tech"}') returning id into it;

  -- posting: one finding per comment, kinds, limits
  r := core.office_post(it, 'tech', 'question', 'Acme Bakery: renew the SSL certificate before Friday?', array['Expires Fri Dec 18, 11:59 PM', 'Auto-renew is off'], 'Acme Bakery', '2026-12-18');
  q := (r->>'id')::uuid;
  assert r->>'state' = 'open', r::text;
  assert (select deadline from core.work_comments where id = q) = '2026-12-18 17:00'::timestamp at time zone 'America/New_York', 'date means 5 pm NY';
  assert (select body from core.work_comments where id = q) like E'Acme Bakery: renew%\n• Expires Fri Dec 18, 11:59 PM\n• Auto-renew is off', 'body keeps the plain lines';
  r := core.office_post(it, 'tech', 'question', 'Acme Bakery: renew the SSL certificate before Friday?', array['again']);
  assert (r->>'already')::boolean and (r->>'id')::uuid = q, 'same finding twice is one comment';
  r := core.office_post(it, 'tech', 'approval', 'Zed Co: turn on daily backups for the shop site', '{}', 'Zed Co');
  ap := (r->>'id')::uuid;
  r := core.office_post(it, 'tech', 'fyi', 'Vercel: all 6 projects deployed cleanly', '{}');
  fy := (r->>'id')::uuid;
  assert (select state from core.work_comments where id = fy) is null, 'fyi has no state';
  r := core.office_post(it, 'tech', 'note', 'Supabase: 2 advisors, both low', array['- unused index', '* slow query on lists']);
  assert r->>'kind' = 'update', 'note is an update';
  assert (select bullets from core.work_comments where id = (r->>'id')::uuid) = '["unused index", "slow query on lists"]', 'bullet marks stripped';
  begin perform core.office_post(it, 'tech', 'question', 'x', array['1','2','3','4']); raise exception 'four bullets allowed';
  exception when raise_exception then get stacked diagnostics e = message_text; assert e like '%at most 3 bullets%', e; end;
  begin perform core.office_post(it, 'tech', 'fyi', repeat('long ', 40)); raise exception 'long headline allowed';
  exception when raise_exception then get stacked diagnostics e = message_text; assert e like '%under 160%', e; end;
  begin perform core.office_post(it, 'tech', 'shout', 'x'); raise exception 'bad kind allowed';
  exception when raise_exception then get stacked diagnostics e = message_text; assert e like '%update, fyi, question or approval%', e; end;
  begin perform core.office_post(it, 'tech', 'fyi', ''); raise exception 'empty headline allowed';
  exception when raise_exception then null; end;
  begin perform core.office_post(it, 'tech', 'fyi', 'x', '{}', null, 'next tuesday'); raise exception 'bad deadline allowed';
  exception when raise_exception then get stacked diagnostics e = message_text; assert e like '%not a deadline%', e; end;
  insert into core.work_projects (space_id, name) select id, 'Elsewhere' from core.work_spaces limit 1;
  insert into core.work_items (project_id, title, status) select p.id, 'MK''s own task', 'to do' from core.work_projects p where p.name = 'Elsewhere' returning id into it2;
  begin perform core.office_post(it2, 'tech', 'fyi', 'x'); raise exception 'posted on a non-office item';
  exception when raise_exception then get stacked diagnostics e = message_text; assert e like '%not the office%', e; end;

  -- the inbox: open questions and approvals, urgent first
  select count(*) into n from core.office_inbox_sync where item_id = it; assert n = 2, 'inbox ' || n;
  assert (select urgent from core.office_inbox_sync where id = q), 'deadline within 72 hours is urgent';
  assert not (select urgent from core.office_inbox_sync where id = ap), 'fresh, no deadline: not urgent';
  assert (select id from core.office_inbox_sync where item_id = it limit 1) = q, 'urgent first';
  update core.work_comments set created_at = now() - interval '50 hours' where id = ap;
  assert (select urgent from core.office_inbox_sync where id = ap), 'older than 48 hours is urgent';
  assert not exists (select 1 from core.office_inbox_sync where id = fy), 'fyi is not in the inbox';

  -- an older item still marked waiting on MK shows too, and can be answered by its id
  insert into core.work_items (project_id, title, status, tags, fields, created_at)
  values (ea, 'Jovel: agree a time to talk about the text application', 'to do', '{waiting-on-mk}', '{"office_bot":"ea"}', now() - interval '8 days')
  returning id into legacy;
  assert (select kind from core.office_inbox_sync where id = legacy) = 'waiting', 'legacy shows as waiting';

  -- answering: who, when, what, where; once only
  r := core.office_answer(q, 'Yes, renew it this week', 'duet');
  assert (r->>'ok')::boolean and r->>'state' = 'answered' and r->>'bot' = 'tech', r::text;
  assert (select answered_by || '|' || answer_source || '|' || answer from core.work_comments where id = q) = 'MK|duet|Yes, renew it this week';
  assert (select count(*) from core.work_comments where parent_id = q and kind = 'answer' and body = 'Yes, renew it this week') = 1, 'answer comment under it';
  r := core.office_answer(q, 'again', 'office');
  assert not (r->>'ok')::boolean and (r->>'already')::boolean and r->>'source' = 'duet', 'answered elsewhere: ' || r::text;
  assert not exists (select 1 from core.office_inbox_sync where id = q), 'answered leaves the inbox';
  r := core.office_answer(it, null, 'office', 'approve');   -- the item's one open ask
  assert r->>'state' = 'approved' and (r->>'id')::uuid = ap, r::text;
  begin perform core.office_answer(fy, 'x'); raise exception 'answered an fyi';
  exception when raise_exception then get stacked diagnostics e = message_text; assert e like '%not a question%', e; end;
  begin perform core.office_answer(it, '', 'office', 'answer'); raise exception 'empty answer allowed';
  exception when raise_exception then null; end;
  begin perform core.office_answer(it, 'x', 'email'); raise exception 'unknown source allowed';
  exception when raise_exception then null; end;
  r := core.office_answer(legacy, null, 'office', 'resolve');
  assert r->>'state' = 'resolved' and r->>'bot' = 'ea', r::text;
  assert not exists (select 1 from core.work_items where id = legacy and 'waiting-on-mk' = any (tags)), 'tag cleared';
  assert not exists (select 1 from core.office_inbox_sync where item_id = legacy), 'legacy gone from the inbox';
  assert (select count(*) from core.audit_log where action = 'office.answer') = 3, 'audit ' || (select count(*) from core.audit_log where action = 'office.answer');

  -- the bot hears back in office_open, acts, and acknowledges
  select jsonb_agg(x) into rows from core.office_open('tech') x where x->>'type' = 'answer';
  assert jsonb_array_length(rows) = 2, 'answers ' || rows::text;
  assert exists (select 1 from jsonb_array_elements(rows) x where x->>'answer' = 'Yes, renew it this week' and x->>'decision' = 'answered' and x->>'todo' like '%gate%'), rows::text;
  assert exists (select 1 from jsonb_array_elements(rows) x where x->>'decision' = 'approved' and x->>'todo' like '%office_ack_answer%'), rows::text;
  r := core.office_ack_answer(q, 'tech', 'Renewed for Acme Bakery');
  assert (select acted_at from core.work_comments where id = q) is not null;
  assert exists (select 1 from core.work_comments where parent_id = q and kind = 'update' and headline = 'Renewed for Acme Bakery');
  begin perform core.office_ack_answer(ap, 'relations'); raise exception 'acked another bot''s answer';
  exception when raise_exception then null; end;
  r := core.office_ack_answer(ap, 'tech');
  assert (select count(*) from core.office_open('tech') x where x->>'type' = 'answer') = 0, 'nothing left to act on';
  assert (select count(*) from core.office_open('tech') x where x->>'type' = 'item') >= 1, 'items still there';

  -- proposals are approvals on the check-in; the last answer closes the check-in
  r := core.office_propose('ea', 'Midday sweep · Tue Dec 15', 'Reply to Dana Lee about Thursday 2 PM');
  sync := (r->>'id')::uuid;
  r := core.office_propose('ea', 'Midday sweep · Tue Dec 15', 'Move the Zed Co call to Friday 10 AM');
  r := core.office_propose('ea', 'Midday sweep · Tue Dec 15', 'Move the Zed Co call to Friday 10 AM');
  assert (select count(*) from core.work_comments where item_id = sync and kind = 'approval') = 2, 'one approval per line';
  assert (select body from core.work_items where id = sync) like 'Proposals from EA%', 'short description';
  for ap in select id from core.work_comments where item_id = sync and kind = 'approval' loop
    perform core.office_answer(ap, null, 'office', 'approve');
  end loop;
  assert (select closed from core.work_items where id = sync), 'check-in closes when nothing is left open';

  -- filing: three lines at most; longer text becomes the first comment
  r := core.office_file('tech', 'report', 'Report · Short', E'Daily checks for Tue Dec 15.\nOwner: TECH');
  assert (select body from core.work_items where id = (r->>'id')::uuid) = E'Daily checks for Tue Dec 15.\nOwner: TECH';
  assert not exists (select 1 from core.work_comments where item_id = (r->>'id')::uuid);
  r := core.office_file('tech', 'report', 'Report · Long', E'# Daily checks · Tue Dec 15\n\n## Healthy\n- Vercel\n- Supabase\n## Needs attention\n- Acme Bakery SSL', '2026-12-18');
  it2 := (r->>'id')::uuid;
  assert (select body from core.work_items where id = it2) = E'Daily checks · Tue Dec 15\nOwner: TECH\nDue: Fri Dec 18, 2026', (select body from core.work_items where id = it2);
  assert (select body from core.work_comments where item_id = it2 and headline = 'Full text from TECH') like '%Acme Bakery SSL', 'full text kept';

  -- duty items: a run 3 hours late is missed and the next one is made; 25 hours late is archived
  insert into core.work_items (project_id, title, status, status_type, due_at, due_has_time, recurrence, fields)
  values (ea, 'EA · Midday sweep', 'to do', 'open', now() - interval '3 hours', true, 'daily', '{"office_bot":"ea","office_duty":"midday-sweep"}')
  returning id into it;
  insert into core.work_items (project_id, title, status, status_type, due_at, due_has_time, recurrence, fields)
  values (ea, 'EA · Morning brief', 'to do', 'open', now() - interval '25 hours', true, 'daily', '{"office_bot":"ea","office_duty":"morning-brief"}')
  returning id into it2;
  insert into core.work_items (project_id, title, status, status_type, due_at, due_has_time, recurrence, fields)
  values (ea, 'EA · Evening wrap', 'to do', 'open', now() - interval '1 hour', true, 'daily', '{"office_bot":"ea","office_duty":"evening-wrap"}');
  assert (core.office_item_json(it)->>'run_missed')::boolean, 'shows as missed before the sweep';
  assert (core.office_item_json(it)->>'duty')::boolean;
  r := core.office_sweep_duties();
  assert r = '{"missed": 2, "archived": 1}', r::text;
  assert (select fields ? 'run_missed' from core.work_items where id = it);
  assert exists (select 1 from core.work_comments where item_id = it and kind = 'system' and headline like 'Run missed:%');
  select id, due_at into nx, d from core.work_items where fields->>'repeat_of' = it::text;
  assert nx is not null and d > now(), 'next one made, in the future';
  assert not ((select fields from core.work_items where id = nx) ? 'run_missed'), 'next one carries no flag';
  assert (select archived from core.work_items where id = it2), 'archived after 24 hours';
  assert exists (select 1 from core.work_items where fields->>'repeat_of' = it2::text), 'archived one still has its next';
  assert exists (select 1 from core.work_comments where item_id = it2 and headline like 'Archived automatically%');
  r := core.office_sweep_duties();
  assert r = '{"missed": 0, "archived": 0}', 'second sweep does nothing: ' || r::text;
  select jsonb_agg(m) into rows from core.office_missed_runs() m;
  assert jsonb_array_length(rows) = 2, rows::text;
  -- the late run still closes its item, and no second next one is made
  r := core.office_update(it, 'ea', 'done', p_note => 'Ran late.');
  assert (r->>'next_id')::uuid = nx, r::text;
  assert (select count(*) from core.work_items where fields->>'repeat_of' = it::text) = 1;
  select jsonb_agg(m) into rows from core.office_missed_runs() m;
  assert jsonb_array_length(rows) = 1 and rows->0->>'state' = 'archived', 'closed late drops off: ' || rows::text;

  -- Sloane's desk carries the brief
  r := (select x from core.office_open('ea') x where x->>'type' = 'brief');
  assert r is not null, 'brief row';
  assert jsonb_array_length(r->'missed_runs') = 1, r::text;
  assert r->'needs_you_over_24h' is not null;
  assert (select count(*) from core.office_open('tech') x where x->>'type' = 'brief') = 0, 'only Sloane gets the brief';
  raise notice 'ALL OK (025)';
end $$;
set role authenticated;
do $$ begin perform core.office_answer(gen_random_uuid(), 'x'); raise exception 'authenticated could answer'; exception when insufficient_privilege then raise notice 'authenticated refused office_answer: ok'; end $$;
do $$ begin perform 1 from core.office_inbox_sync; raise exception 'authenticated could read the inbox'; exception when insufficient_privilege then raise notice 'authenticated refused the inbox: ok'; end $$;
reset role;
