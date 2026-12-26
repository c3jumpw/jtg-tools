-- 049: Frontrow — what a client has been shown stays, also after it's taken back.
--
-- sql/047 held a published amount only while the line was published: taken back
-- to drafts, it could be changed or deleted and published again as if it had
-- always said so. From here the test is published_at, not status:
--
--   * once a line has been published, its agreed amount never changes and the
--     line is never deleted or moved to another project, whatever its status is;
--   * published_at is never emptied, so a line taken back still says it was shown;
--   * a project with a line that was shown can't be deleted either. Deleting the
--     whole account still takes everything with it.
--
-- A wrong amount is corrected in the open: a credit or an extra line beside it.
-- A line added by mistake is taken back or hidden, and Core keeps it.
-- An agreed line can still move to billed and paid, and a billed or paid one
-- still can't be taken back.
--
-- Additive only: no columns, and no rows change.

create or replace function frontrow.statement_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  v_old text := coalesce(to_jsonb(old) ->> 'billing', to_jsonb(old) ->> 'state');
  v_new text;
begin
  -- Never shown to a client: a draft like any other.
  if old.status <> 'published' and old.published_at is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    -- Removing a whole account (its project is already gone) takes its lines with it.
    if exists (select 1 from frontrow.statement_projects p where p.id = old.project_id) then
      raise exception 'statement_guard: a line the client has seen stays on record; take it back or hide it instead' using errcode = '23514';
    end if;
    return old;
  end if;

  v_new := coalesce(to_jsonb(new) ->> 'billing', to_jsonb(new) ->> 'state');
  new.published_at := coalesce(new.published_at, old.published_at);
  if new.project_id is distinct from old.project_id or new.company_id is distinct from old.company_id then
    raise exception 'statement_guard: a line the client has seen stays on its project' using errcode = '23514';
  end if;
  if v_old in ('courtesy', 'included') and v_new in ('agreed', 'billed', 'paid') then
    raise exception 'statement_guard: work shown as % can''t be charged for afterwards', v_old using errcode = '23514';
  end if;
  if v_old in ('agreed', 'billed', 'paid') then
    if new.amount_cents is distinct from old.amount_cents then
      raise exception 'statement_guard: an agreed amount the client has seen doesn''t change; add a credit or an extra instead' using errcode = '23514';
    end if;
    if old.status = 'published' and v_old <> 'agreed' and new.status <> 'published' then
      raise exception 'statement_guard: a billed or paid line stays on the statement' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function frontrow.statement_guard() from public, anon, authenticated;

-- Publishing (sql/048: only in a person's name) always leaves its day behind.
create or replace function frontrow.statement_person() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.status = 'published' then
    if new.published_by is null and (tg_op = 'INSERT' or old.status <> 'published') then
      raise exception 'statement_guard: only a person can publish to a statement' using errcode = '23514';
    end if;
    new.published_at := coalesce(new.published_at, now());
  end if;
  return new;
end $$;
revoke all on function frontrow.statement_person() from public, anon, authenticated;

create or replace function frontrow.statement_project_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists (select 1 from frontrow.companies c where c.id = old.company_id)
     and (exists (select 1 from frontrow.statement_items i where i.project_id = old.id and i.published_at is not null)
       or exists (select 1 from frontrow.statement_charges l where l.project_id = old.id and l.published_at is not null)) then
    raise exception 'statement_guard: a project with lines the client has seen stays on record; close it or stop sharing it instead' using errcode = '23514';
  end if;
  return old;
end $$;
revoke all on function frontrow.statement_project_guard() from public, anon, authenticated;
drop trigger if exists statement_projects_guard on frontrow.statement_projects;
create trigger statement_projects_guard before delete on frontrow.statement_projects for each row execute function frontrow.statement_project_guard();
