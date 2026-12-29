-- 060: MKC Core — what counts as a big project, written once, and a safe way to suggest one.
--
-- MK, Dec 28: Core and Duet judge a big project by "the same framework", also
-- for work that isn't in Core yet, and MK says yes or no.
--
--   select core.big_test();
--     The test, in words and numbers. Core's Big Projects page reads it
--     (lib/work-big.js) and so does an assistant, so there is one copy.
--
--   select core.big_suggest('duet', '<a short key that never changes>', '<name>',
--     '<the goal it serves, in a sentence>', <weeks it has gone on>, <open tasks that belong to it>,
--     p_waiting => '<who or what waits for it, if anyone>');
--     Puts one suggestion on the Big Projects page, where a person says yes or
--     no. Nothing becomes a big project by this call. It refuses what fails the
--     test, and gives back what is there when the same key or name was already
--     suggested, turned down, or is on the page, so nothing is asked twice.
--
-- A suggestion is an ordinary item in Super Admin with the label
-- big-project-idea, made by core.hub_record with its rules. The big projects
-- themselves need no change: they are kept in core.work_projects.dashboard (sql/052).
--
-- Additive only. To undo: drop function core.big_suggest(text,text,text,text,int,int,text); drop function core.big_test();

create or replace function core.big_test() returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'weeks', 3, 'tasks', 5, 'quiet_days', 21,
    'words', jsonb_build_array(
      'It has gone on for 3 weeks or more, and something moved in the last 3 weeks.',
      '5 or more open tasks belong to it, and they belong together: a list of odd jobs doesn’t count.',
      'It serves a goal you can say in one sentence.',
      'If someone, or other work, waits for it, it comes first.'));
$$;
comment on function core.big_test() is 'What counts as a big project, for Core and the assistants alike (sql/060).';

create or replace function core.big_suggest(
  p_by text, p_key text, p_name text, p_goal text, p_weeks int, p_tasks int, p_waiting text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  a record; i record; j jsonb; nid uuid;
  test jsonb := core.big_test();
  k text := lower(trim(coalesce(p_key, '')));
  nm text := left(regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g'), 60);
  goal text := left(regexp_replace(trim(coalesce(p_goal, '')), '\s+', ' ', 'g'), 500);
begin
  a := core.hub_actor(p_by);
  if a.is_agent and exists (select 1 from core.agents g where g.code = a.code and g.status = 'paused') then
    raise exception 'big: % is paused', a.code;
  end if;
  if k !~ '^[a-z0-9][a-z0-9-]{2,59}$' then raise exception 'big: p_key is a short key that never changes: letters, digits, dashes'; end if;
  if nm = '' then raise exception 'big: it needs a name'; end if;

  -- One at a time, so two runs can't both add it.
  perform pg_advisory_xact_lock(hashtextextended('hub:big-project', 0));

  -- On the page already, or a list someone said no to. Only the answer is given, not where it is.
  select (w.dashboard ->> 'big')::boolean is true and (w.dashboard ->> 'on')::boolean is true as on_page into i
    from core.work_projects w
    where not w.archived and w.dashboard is not null
      and lower(nm) in (lower(w.name), lower(coalesce(w.dashboard ->> 'title', '')))
      and (((w.dashboard ->> 'big')::boolean is true and (w.dashboard ->> 'on')::boolean is true) or (w.dashboard ->> 'not_big')::boolean is true)
    order by 1 desc limit 1;
  if found then return jsonb_build_object('added', false, 'why', case when i.on_page then 'on the page' else 'turned down' end); end if;

  -- Suggested before, by its key or its name, whatever became of it.
  select w.id, w.closed or w.archived as answered into i from core.work_items w
    where w.came_from = 'big-project' and (w.came_ref = k or lower(w.fields -> 'big' ->> 'name') = lower(nm))
    order by 2, w.created_at limit 1;
  if found then return jsonb_build_object('added', false, 'why', case when i.answered then 'answered before' else 'waiting for an answer' end, 'item', i.id); end if;

  if goal = '' then raise exception 'big: say the goal it serves in one sentence'; end if;
  if coalesce(p_weeks, 0) < (test ->> 'weeks')::int then raise exception 'big: not yet: it has gone on for % weeks and the test is %', coalesce(p_weeks, 0), test ->> 'weeks'; end if;
  if coalesce(p_tasks, 0) < (test ->> 'tasks')::int then raise exception 'big: not yet: % open tasks belong to it and the test is %', coalesce(p_tasks, 0), test ->> 'tasks'; end if;

  j := core.hub_record(p_by, 'task', 'Big project? ' || nm, p_space => 'mkc', p_notes => goal,
    p_source => 'big-project', p_ref => k, p_tags => array['big-project-idea']);
  nid := (j ->> 'id')::uuid;
  update core.work_items w set fields = coalesce(w.fields, '{}'::jsonb) || jsonb_build_object('big',
      jsonb_strip_nulls(jsonb_build_object('name', nm, 'goal', goal, 'weeks', p_weeks, 'tasks', p_tasks, 'waiting', nullif(left(trim(coalesce(p_waiting, '')), 120), ''))))
    where w.id = nid;
  return jsonb_build_object('added', true, 'item', nid);
end $$;
comment on function core.big_suggest(text, text, text, text, int, int, text) is
  'Suggests a big project, once, for a person to say yes or no to on the Big Projects page (sql/060).';

revoke all on function core.big_test() from public, anon, authenticated;
revoke all on function core.big_suggest(text, text, text, text, int, int, text) from public, anon, authenticated;
grant execute on function core.big_test() to service_role;
grant execute on function core.big_suggest(text, text, text, text, int, int, text) to service_role;
