-- Run by load.sh. Invented data; every check raises when it fails.
do $$
declare
  j jsonb; first uuid; n int; sa uuid := (select space_id from core.hub_places where key = 'mkc');
  sug text := 'select core.big_suggest(%L, %L, %L, %L, %s, %s)';
  procedure_ok boolean;
begin
  assert (core.big_test() ->> 'weeks')::int = 3 and jsonb_array_length(core.big_test() -> 'words') = 4, 'the test';

  -- One suggestion, as an ordinary item with its facts.
  j := core.big_suggest('duet', 'spring-fair', '  Spring   fair ', 'Fill the hall', 6, 9, 'The venue');
  assert (j ->> 'added')::boolean, 'added';
  first := (j ->> 'item')::uuid;
  assert (select i.title = 'Big project? Spring fair' and 'big-project-idea' = any (i.tags) and not i.closed and i.fields -> 'big' = '{"name": "Spring fair", "goal": "Fill the hall", "weeks": 6, "tasks": 9, "waiting": "The venue"}'
            and i.recorded_by = 'duet' and p.space_id = sa from core.work_items i join core.work_projects p on p.id = i.project_id where i.id = first), 'the item and its facts';

  -- Never twice: the same key, the same name with another key, and after an answer.
  j := core.big_suggest('duet', 'spring-fair', 'Another name', 'x', 6, 9);
  assert not (j ->> 'added')::boolean and j ->> 'why' = 'waiting for an answer' and (j ->> 'item')::uuid = first, 'same key';
  j := core.big_suggest('duet', 'fair-2027', 'SPRING FAIR', 'x', 6, 9);
  assert j ->> 'why' = 'waiting for an answer', 'same name';
  update core.work_items set closed = true where id = first;
  j := core.big_suggest('duet', 'spring-fair', 'Spring fair', 'x', 6, 9);
  assert j ->> 'why' = 'answered before', 'answered';
  select count(*) into n from core.work_items where came_from = 'big-project';
  assert n = 1, 'one item';

  -- On the page, by the list's name or the name it has there; and one turned down.
  insert into core.work_projects (space_id, name, kind, statuses, dashboard) values
    (sa, 'Bots 1.0', 'tasks', '[{"name":"to do","type":"open"}]', '{"on": true, "big": true, "title": "The digital team"}'),
    (sa, 'Old list', 'tasks', '[{"name":"to do","type":"open"}]', '{"on": false, "not_big": true}'),
    (sa, 'Plain dashboard', 'tasks', '[{"name":"to do","type":"open"}]', '{"on": true}');
  assert core.big_suggest('duet', 'digital-team', 'the digital team', 'x', 6, 9) = '{"added": false, "why": "on the page"}', 'on the page';
  assert core.big_suggest('duet', 'bots', 'bots 1.0', 'x', 6, 9) ->> 'why' = 'on the page', 'by its list';
  assert core.big_suggest('duet', 'old-list', 'Old list', 'x', 6, 9) ->> 'why' = 'turned down', 'turned down';
  assert (core.big_suggest('duet', 'plain-dash', 'Plain dashboard', 'Finish it', 6, 9) ->> 'added')::boolean, 'a plain dashboard may be suggested';

  -- What fails the test, or isn't a suggestion, is refused and leaves nothing.
  select count(*) into n from core.work_items;
  for j in select jsonb_array_elements(jsonb_build_array(
      jsonb_build_array('duet', 'too-new', 'A', 'g', 2, 9), jsonb_build_array('duet', 'too-small', 'B', 'g', 6, 4), jsonb_build_array('duet', 'no-goal', 'C', ' ', 6, 9),
      jsonb_build_array('duet', 'Bad Key!', 'D', 'g', 6, 9), jsonb_build_array('duet', 'no-name', ' ', 'g', 6, 9), jsonb_build_array('nobody', 'who-is-it', 'E', 'g', 6, 9))) loop
    begin
      execute format(sug, j ->> 0, j ->> 1, j ->> 2, j ->> 3, j ->> 4, j ->> 5);
      procedure_ok := true;
    exception when raise_exception then procedure_ok := false; end;
    assert not procedure_ok, 'refused: ' || (j ->> 1);
  end loop;
  assert (select count(*) from core.work_items) = n, 'nothing left behind';
  assert not has_function_privilege('anon', 'core.big_suggest(text,text,text,text,int,int,text)', 'execute') and not has_function_privilege('authenticated', 'core.big_test()', 'execute'), 'closed to the outside';
  raise warning 'ALL OK: sql/060';
end $$;
