-- 036: MKC Core — an assistant can rewrite its own item's description, in one shape.
--
-- MK, Dec 22, 2026: the assistants' task descriptions are too plain and hard to
-- act on. The office's rule "Task descriptions MK acts on" sets the shape. Until
-- now a description was written once, when the item was filed, and no call could
-- change it, so it went stale while the news piled up in comments.
--
-- core.office_describe(p_item, p_bot, p_body) replaces the description of an item
-- the office keeps. It refuses text that does not open with one bold line, that
-- shows a raw web address (a link needs a short label) or that has a paragraph
-- where bullets belong. The description it replaces is kept in the audit log.
-- Server only; no table changes.

create or replace function core.office_describe(p_item uuid, p_bot text, p_body text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  b text := core.office_bot(p_bot);
  t text := trim(both E' \n\r\t' from replace(coalesce(p_body, ''), E'\r', ''));
  bare text; was text; x text;
begin
  if not exists (select 1 from core.work_items where id = p_item and not archived) then raise exception 'office: no such item'; end if;
  if not core.office_may_change(p_item) then raise exception 'office: that item is not the office''s; propose the change on the Daily Sync'; end if;
  if split_part(t, E'\n', 1) !~ '^\*\*[^*]+\*\*$' then
    raise exception 'office: open with one bold line on its own: what MK decides or does, and by when';
  end if;
  if length(t) > 4000 then raise exception 'office: the description is % characters; keep it under 4000 and put findings in comments', length(t); end if;
  bare := regexp_replace(t, '\[[^\]]+\]\(https?://[^)\s]+\)', '', 'g');
  if bare ~* 'https?://' then raise exception 'office: give every link a short label, like [Canva brief](address)'; end if;
  foreach x in array string_to_array(bare, E'\n') loop
    if length(x) > 220 and x !~ '^\s*([-*•]|\d+[.)])\s' then raise exception 'office: use bullets, not paragraphs: "%..."', left(x, 60); end if;
  end loop;
  select body into was from core.work_items where id = p_item for update;
  if was is not distinct from t then return jsonb_build_object('id', p_item, 'already', true); end if;
  update core.work_items set body = t where id = p_item;
  insert into core.audit_log (actor_person_id, tool, action, entity, entity_id, detail)
  values (null, 'office', 'office.describe', 'work_item', p_item::text, jsonb_build_object('actor_type', 'assistant', 'bot', b, 'before', left(was, 8000)));
  return jsonb_build_object('id', p_item, 'length', length(t));
end $$;

revoke all on function core.office_describe(uuid, text, text) from public, anon, authenticated;
grant execute on function core.office_describe(uuid, text, text) to service_role;
