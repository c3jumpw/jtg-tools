-- 027: MKC Core — assistants hand work to each other, and see their office work in their brief.
--
-- MK, Dec 15–16, 2026: "This duet will be exclusively for my communication
-- with Pia, Pia then will deploy things to others connected", and "whatever it
-- takes to get the bots working, operational". The assistants already file and
-- work items through the office desk (sql/012, sql/025: core.office_*), and
-- each has an agent record (sql/011, sql/020). This joins the two:
--
--   core.office_hand(from, to, title, body, due, priority)
--     One assistant (Pia, as a rule) hands an item to another. It lands in the
--     receiver's home project (Staff · <CODE>), marked handed_by, assigned to
--     the receiver's person record, logged in the sender's activity and the
--     audit log. Filing it twice within a day answers the same item.
--
--   core.agent_brief(code) now also answers
--     office_open: the assistant's open office items (core.office_open's items), max 25;
--     answers:     MK's answers it hasn't acted on yet (core.office_answers).
--
-- Additive: no table changes. Server only (service_role), like the rest.

create or replace function core.office_hand(
  p_from text, p_to text, p_title text, p_body text default '',
  p_due date default null, p_priority text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  f text := core.office_bot(p_from);
  t text := core.office_bot(p_to);
  j jsonb;
  item uuid;
  who uuid;
begin
  if f = t then raise exception 'office: hand an item to another assistant, not to yourself'; end if;
  if not exists (select 1 from core.agents where code = t and status <> 'retired')
     and not exists (select 1 from core.office_places where key = 'home:' || t) then
    raise exception 'office: % is not an assistant on the team', t;
  end if;
  j := core.office_file(t, 'bot-project', p_title,
         trim(both from coalesce(p_body, '') || E'\n\nHanded over by ' || upper(f) || ', ' || core.office_stamp() || '.'),
         p_due, null, false, p_priority);
  item := (j ->> 'id')::uuid;
  if j ? 'already' then return j || jsonb_build_object('handed_by', f, 'to', t); end if;

  update core.work_items set fields = fields || jsonb_build_object('handed_by', f) where id = item;
  select person_id into who from core.agents where code = t;
  if who is not null then
    insert into core.work_assignees (item_id, person_id) values (item, who) on conflict do nothing;
  end if;
  if exists (select 1 from core.agents where code = f) then
    perform core.agent_log(f, 'work', left(format('Handed "%s" to %s', trim(p_title), upper(t)), 500),
                           null, null, null, 'ok', jsonb_build_object('item', item, 'to', t));
  end if;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.hand', 'work_item', item::text,
          jsonb_build_object('actor_type', 'assistant', 'bot', f, 'to', t));
  return core.office_item_json(item) || jsonb_build_object('handed_by', f, 'to', t);
end $$;

create or replace function core.agent_brief(p_code text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare a core.agents;
begin
  a := core.agent_find(p_code);
  return jsonb_build_object(
    'agent', jsonb_build_object('code', a.code, 'name', a.name, 'title', a.title, 'team', a.team,
                                'reports_to', a.reports_to, 'status', a.status, 'client', a.client),
    'office_open', coalesce((select jsonb_agg(s.x) from (
        select x from core.office_open(a.code) x where x ->> 'type' = 'item' limit 25) s), '[]'::jsonb),
    'answers', coalesce((select jsonb_agg(x) from core.office_answers(a.code) x), '[]'::jsonb),
    'assigned', coalesce((select jsonb_agg(x order by x.due_at nulls last) from (
        select i.id, i.title, i.status, i.priority, i.due_at, p.name as project
          from core.work_assignees w
          join core.work_items i on i.id = w.item_id
          join core.work_projects p on p.id = i.project_id
         where w.person_id = a.person_id and not i.closed and not i.archived
         order by i.due_at nulls last limit 25) x), '[]'::jsonb),
    'activity', coalesce((select jsonb_agg(x order by x.at desc) from (
        select at, kind, status, summary, task_clickup_id as task, client, chat_url
          from core.agent_activity where agent_id = a.id order by at desc limit 15) x), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(x order by x.updated_at desc) from (
        select f.id, f.title, f.kind, nullif(f.client, '') as client, f.current_version as version, f.updated_at
          from core.agent_files f where f.agent_id = a.id and not f.archived order by f.updated_at desc limit 40) x), '[]'::jsonb)
  );
end $$;

revoke all on function core.office_hand(text, text, text, text, date, text) from public, anon, authenticated;
revoke all on function core.agent_brief(text) from public, anon, authenticated;
grant execute on function core.office_hand(text, text, text, text, date, text), core.agent_brief(text) to service_role;
