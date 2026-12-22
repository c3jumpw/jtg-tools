-- 035: MKC Core — one feed of everything that changed, for Pia's and Sloane's sweeps.
--
-- MK, Dec 22, 2026: "between them all activities conducted, recorded, updated,
-- acted should all be checked and detailed in the right places through the day",
-- and both should know all that is going on in the MKC, MKP included.
--
-- core.office_changes(p_since, p_lane, p_limit) answers, for the time since the
-- last sweep: what was made, finished, changed, commented, asked and answered in
-- Work; what moved in the CRM copy; new site leads; what each space last saw; and
-- the gaps (items with no label, no due date or no owner, asks nobody answered).
-- Lane 'work' is Sloane's (every space but MKP), 'personal' is Pia's (MKP Space
-- and what her team files), 'all' is both, with personal items counted but not
-- named. Titles only, no bodies. Repeating duty items are counted, not listed.
-- Reports and Daily Sync items are records, so they need no label or due date.
-- Read only; no table changes; server only.

create or replace function core.office_changes(
  p_since timestamptz default now() - interval '24 hours', p_lane text default 'all', p_limit int default 60
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  ln text := lower(trim(coalesce(p_lane, 'all')));
  lim int := least(greatest(coalesce(p_limit, 60), 1), 200);
  since timestamptz := greatest(coalesce(p_since, now() - interval '24 hours'), now() - interval '14 days');
  out_json jsonb;
begin
  if ln not in ('work', 'personal', 'all') then raise exception 'office: the lane is work, personal or all'; end if;
  with personal_bots as (select code from core.agents where code = 'pa' or reports_to = 'pa'),
  items as (
    select i.*, s.slug, p.name as project, (i.fields ? 'office_duty') as duty,
           exists (select 1 from core.office_places o where o.project_id = p.id and o.key in ('reports', 'daily-sync')) as record,
           case when s.members_only or i.fields ->> 'office_bot' in (select code from personal_bots) or 'personal' = any (i.tags)
                then 'personal' else 'work' end as lane
      from core.work_items i join core.work_projects p on p.id = i.project_id join core.work_spaces s on s.id = p.space_id
     where not i.archived and not p.archived and not s.archived
  ),
  mine as (
    select id, slug, lane, duty, record, closed, fields, tags, due_at, created_at, updated_at, completed_at,
           case when ln = 'all' and lane = 'personal' then 'Personal' else project end as project,
           case when ln = 'all' and lane = 'personal' then 'Personal item' else title end as title
      from items where ln = 'all' or lane = ln
  ),
  feed as (
    select i.created_at as at, 'new' as what, i.slug, i.project, i.lane, coalesce(i.fields ->> 'office_bot', 'person') as who, i.id::text as id, i.title
      from mine i where i.created_at > since and not i.duty
    union all
    select i.completed_at, 'done', i.slug, i.project, i.lane, coalesce(i.fields ->> 'office_bot', 'person'), i.id::text, i.title
      from mine i where i.closed and i.completed_at > since and not i.duty
    union all
    select i.updated_at, 'changed', i.slug, i.project, i.lane, coalesce(i.fields ->> 'office_bot', 'person'), i.id::text, i.title
      from mine i where i.updated_at > since and i.created_at <= since and not (i.closed and i.completed_at > since) and not i.duty
    union all
    select c.created_at, case when c.kind in ('question', 'approval') then 'asked' when c.is_log then 'log' else 'comment' end,
           i.slug, i.project, i.lane, coalesce(c.bot, lower(substring(c.author_name from '^(.+) \(AI assistant\)$')), c.author_name, 'person'), i.id::text, left(case when ln = 'all' and i.lane = 'personal' then i.title else coalesce(c.headline, i.title) end, 160)
      from core.work_comments c join mine i on i.id = c.item_id
     where c.created_at > since and coalesce(c.kind, '') <> 'system' and not i.duty
    union all
    select c.answered_at, 'answered', i.slug, i.project, i.lane, 'mk', i.id::text, left(case when ln = 'all' and i.lane = 'personal' then i.title else coalesce(c.headline, i.title) end, 160)
      from core.work_comments c join mine i on i.id = c.item_id where c.answered_at > since
    union all
    select t.clickup_updated_at, 'crm', 'crm', l.name, 'work', 'clickup', t.clickup_id, t.name
      from core.tasks t left join core.lists l on l.id = t.list_id
     where ln <> 'personal' and t.clickup_updated_at > since and not t.gone
    union all
    select d.created_at, 'lead', 'crm', 'Site leads', 'work', 'site', d.id::text, 'New site lead'
      from public.crm_leads d where ln <> 'personal' and d.created_at > since
  ),
  gap as (
    select i.id, i.title, i.slug, i.lane, array_remove(array[
             case when i.due_at is null and not i.record then 'no due date' end,
             case when cardinality(i.tags) = 0 and not i.record then 'no label' end,
             case when not (i.fields ? 'office_bot') and not exists (select 1 from core.work_assignees w where w.item_id = i.id) then 'no owner' end], null) as missing
      from mine i where not i.closed and not i.duty and greatest(i.created_at, i.updated_at) > since
  )
  select jsonb_build_object(
    'since', core.office_stamp(since), 'to', now(), 'lane', ln,
    'counts', coalesce((select jsonb_object_agg(what, n) from (select what, count(*) n from feed group by what) x), '{}'::jsonb),
    'by_who', coalesce((select jsonb_object_agg(who, n) from (select who, count(*) n from feed group by who order by 2 desc limit 30) x), '{}'::jsonb),
    'duties', (select jsonb_build_object('done', count(*) filter (where closed and completed_at > since),
                 'missed', count(*) filter (where core.office_run_missed(closed, fields, due_at))) from mine where duty),
    'feed', coalesce((select jsonb_agg(jsonb_build_object('at', core.office_stamp(at), 'what', what, 'space', slug, 'project', project,
               'lane', lane, 'who', who, 'id', id, 'title', title) order by at desc) from (select * from feed order by at desc limit lim) x), '[]'::jsonb),
    'more', greatest((select count(*) from feed) - lim, 0),
    'gaps', jsonb_build_object('count', (select count(*) from gap where cardinality(missing) > 0),
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'space', slug, 'missing', to_jsonb(missing)))
                 from (select * from gap where cardinality(missing) > 0 order by cardinality(missing) desc limit 15) x), '[]'::jsonb)),
    'asks_open', (select count(*) from core.work_comments c join mine i on i.id = c.item_id where c.kind in ('question', 'approval') and c.state = 'open'),
    'spaces', coalesce((select jsonb_agg(jsonb_build_object('space', slug, 'last_change', to_char(last at time zone 'America/New_York', 'YYYY-MM-DD'),
                 'quiet_days', floor(extract(epoch from now() - last) / 86400)::int) order by last)
               from (select slug, max(updated_at) as last from mine group by slug) x), '[]'::jsonb)
  ) into out_json;
  return out_json;
end $$;

revoke all on function core.office_changes(timestamptz, text, int) from public, anon, authenticated;
grant execute on function core.office_changes(timestamptz, text, int) to service_role;
