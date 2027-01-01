-- MKC Core: one short MKC ID for every record (MK, Jan 1, 2027).
--
-- "every record in MKC Core needs one short MKC ID of its own, whatever kind it
-- is: lead, deal, contact, account, task, project, notebook, notebook page,
-- event."
--
--   core.mkc_ids        every MKC ID ever given, and the record it belongs to.
--                       Nothing is ever taken out, so an ID from a deleted
--                       record is never used again.
--   <table>.mkc_id      the same ID on the record itself, in core.tasks (leads,
--                       deals, contacts, accounts, CRM tasks), core.work_items,
--                       core.work_projects, core.notebooks, core.notebook_pages
--                       and core.events.
--   core.tasks.made_in  'clickup' or 'core': where the record was made. This is
--                       what tells the two apart, never the look of an ID.
--
-- The IDs
--   * From ClickUp: the record keeps its ClickUp ID, letter for letter.
--   * Made here: "mkc" and 8 random characters, out of 32 (0-9 and a-z without
--     i, l, o and u). Over a trillion of them, and no order to guess from.
--   * A ClickUp task copied into both core.tasks and core.work_items is one
--     item, so the two share its ID. Nothing else may share one.
--
-- The database gives the ID as a record is made, whoever makes it: a screen, a
-- bot, an import, the client portal or SQL. What a caller sends is ignored.
--
-- Records made here before this had a long id ("core:" and 32 characters) in
-- core.tasks.clickup_id, which links and the portal point at. It stays as it
-- is, so they all keep working, and the record gets a short MKC ID beside it.
-- From now on a record made here has its MKC ID in both places.
--
-- An MKC ID is a label, not a key: it opens nothing by itself. Who may read a
-- record is checked as before, and only the service role can read this table.
--
-- Run as one transaction (Supabase's migrations are; psql needs -1). It checks
-- itself at the end: if a count is off, or any existing ID would change, it
-- stops and nothing is kept. Safe to run twice.
-- To undo: sql/undo/064_core_mkc_ids_undo.sql

set local lock_timeout = '10s';

-- ---------- the register ----------

create table if not exists core.mkc_ids (
  id          text primary key check (id ~ '^[A-Za-z0-9_-]{4,32}$'),
  origin      text not null check (origin in ('clickup', 'core')),
  was         text unique check (was ~ '^core:[0-9a-f]{32}$'),
  task_id     uuid unique,
  item_id     uuid unique,
  project_id  uuid unique,
  notebook_id uuid unique,
  page_id     uuid unique,
  event_id    uuid unique,
  made_at     timestamptz not null default now(),
  constraint mkc_ids_one_record check (
    num_nonnulls(task_id, item_id, project_id, notebook_id, page_id, event_id) = 1
    or (origin = 'clickup' and task_id is not null and item_id is not null
        and num_nonnulls(project_id, notebook_id, page_id, event_id) = 0)),
  constraint mkc_ids_made_here check (origin <> 'core' or id ~ '^mkc[0-9a-hjkmnp-tv-z]{8}$')
);
comment on table core.mkc_ids is
  'Every MKC ID ever given (sql/064). One row per ID; a row is never removed and never given to another record. was: the long id a record made here had before. The record columns are plain uuids on purpose: a deleted record keeps its row.';
alter table core.mkc_ids enable row level security;
revoke all on core.mkc_ids from public, anon, authenticated, service_role;
grant select on core.mkc_ids to service_role;

create or replace function core.mkc_ids_keep() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.id = old.id and new.origin = old.origin and new.was is not distinct from old.was and new.made_at = old.made_at then return new; end if;
  raise exception 'core.mkc_ids: an MKC ID is never changed or removed';
end $$;
create or replace trigger mkc_ids_keep before update or delete on core.mkc_ids for each row execute function core.mkc_ids_keep();
create or replace trigger mkc_ids_no_truncate before truncate on core.mkc_ids for each statement execute function core.mkc_ids_keep();

/* A new MKC ID that has never been used. The random part is the random bytes of a v4 uuid (Postgres's strong generator). */
create or replace function core.new_mkc_id() returns text
language plpgsql volatile security definer set search_path = '' as $$
declare
  letters constant text := '0123456789abcdefghjkmnpqrstvwxyz';
  b bytea; v text; n int;
begin
  for attempt in 1..50 loop
    b := uuid_send(gen_random_uuid());
    v := 'mkc';
    -- Bytes 6 and 8 of a v4 uuid aren't fully random, so they're left out.
    foreach n in array array[0, 1, 2, 3, 4, 5, 10, 11] loop v := v || substr(letters, 1 + (get_byte(b, n) & 31), 1); end loop;
    if not exists (select 1 from core.mkc_ids where id = v) then return v; end if;
  end loop;
  raise exception 'core.new_mkc_id: no free MKC ID found';
end $$;

-- ---------- the columns ----------

alter table core.tasks add column if not exists mkc_id text, add column if not exists made_in text;
alter table core.work_items add column if not exists mkc_id text;
alter table core.work_projects add column if not exists mkc_id text;
alter table core.notebooks add column if not exists mkc_id text;
alter table core.notebook_pages add column if not exists mkc_id text;
alter table core.events add column if not exists mkc_id text;

-- ---------- the records there are now ----------

-- What the IDs were, to compare at the end.
create temp table mkc_before on commit drop as
  select 'task' k, id, clickup_id cid, updated_at from core.tasks
  union all select 'item', id, clickup_id, updated_at from core.work_items
  union all select 'project', id, clickup_list_id, updated_at from core.work_projects
  union all select 'notebook', id, null, updated_at from core.notebooks
  union all select 'page', id, null, updated_at from core.notebook_pages
  union all select 'event', id, null, updated_at from core.events;

-- Giving a record its ID isn't a change to the record: no "updated" time moves, nothing is announced.
alter table core.tasks disable trigger user;
alter table core.work_items disable trigger user;
alter table core.work_projects disable trigger user;
alter table core.notebooks disable trigger user;
alter table core.notebook_pages disable trigger user;
alter table core.events disable trigger user;

-- An ID given before an undo comes back to the same record.
update core.tasks t set
  made_in = case when clickup_id like 'core:%' or exists (select 1 from core.mkc_ids m where m.task_id = t.id and m.origin = 'core') then 'core' else 'clickup' end
  where made_in is null;
update core.tasks t set mkc_id = coalesce((select m.id from core.mkc_ids m where m.task_id = t.id), case when made_in = 'clickup' then clickup_id else core.new_mkc_id() end) where mkc_id is null;
update core.work_items t set mkc_id = coalesce((select m.id from core.mkc_ids m where m.item_id = t.id), clickup_id, core.new_mkc_id()) where mkc_id is null;
update core.work_projects t set mkc_id = coalesce((select m.id from core.mkc_ids m where m.project_id = t.id), clickup_list_id, core.new_mkc_id()) where mkc_id is null;
update core.notebooks t set mkc_id = coalesce((select m.id from core.mkc_ids m where m.notebook_id = t.id), core.new_mkc_id()) where mkc_id is null;
update core.notebook_pages t set mkc_id = coalesce((select m.id from core.mkc_ids m where m.page_id = t.id), core.new_mkc_id()) where mkc_id is null;
update core.events t set mkc_id = coalesce((select m.id from core.mkc_ids m where m.event_id = t.id), core.new_mkc_id()) where mkc_id is null;

alter table core.tasks enable trigger user;
alter table core.work_items enable trigger user;
alter table core.work_projects enable trigger user;
alter table core.notebooks enable trigger user;
alter table core.notebook_pages enable trigger user;
alter table core.events enable trigger user;

insert into core.mkc_ids (id, origin, was, task_id, item_id)
  select coalesce(t.mkc_id, i.mkc_id), case when t.made_in = 'core' or (t.id is null and i.clickup_id is null) then 'core' else 'clickup' end,
         case when t.clickup_id like 'core:%' then t.clickup_id end, t.id, i.id
    from core.tasks t full join core.work_items i on i.mkc_id = t.mkc_id
  on conflict (id) do nothing;
insert into core.mkc_ids (id, origin, project_id) select mkc_id, case when clickup_list_id is null then 'core' else 'clickup' end, id from core.work_projects on conflict (id) do nothing;
insert into core.mkc_ids (id, origin, notebook_id) select mkc_id, 'core', id from core.notebooks on conflict (id) do nothing;
insert into core.mkc_ids (id, origin, page_id) select mkc_id, 'core', id from core.notebook_pages on conflict (id) do nothing;
insert into core.mkc_ids (id, origin, event_id) select mkc_id, 'core', id from core.events on conflict (id) do nothing;

-- ---------- from now on ----------

/* Before a record is saved: its ID. tg_argv[0]: its column in the register; tg_argv[1]: the column with its ClickUp id, if it can have one.
 * Nothing is written here, because a copy from ClickUp that updates a record it already has passes through this too. */
create or replace function core.mkc_id_give() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  kept text;
  theirs text := case when tg_nargs > 1 then nullif(to_jsonb(new) ->> tg_argv[1], '') end;
begin
  execute format('select id from core.mkc_ids where %I = $1', tg_argv[0]) into kept using new.id;
  if tg_argv[0] = 'task_id' then
    -- Made here: it says so, or it came with no id. (The app before sql/064 sent a long "core:" id.)
    if new.made_in = 'core' or theirs is null or theirs like 'core:%' then
      new.made_in := 'core';
      new.mkc_id := coalesce(kept, core.new_mkc_id());
      if theirs is null or theirs not like 'core:%' then new.clickup_id := new.mkc_id; end if;
    else
      new.made_in := 'clickup';
      new.mkc_id := theirs;
    end if;
  else
    new.mkc_id := coalesce(theirs, kept, core.new_mkc_id());
  end if;
  return new;
end $$;

/* Once it is saved: into the register. Fails, and the record with it, if the ID belongs to another record. */
create or replace function core.mkc_id_register() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  theirs text := case when tg_nargs > 1 then nullif(to_jsonb(new) ->> tg_argv[1], '') end;
  from_clickup boolean := theirs is not null and theirs = new.mkc_id and coalesce(to_jsonb(new) ->> 'made_in', 'clickup') = 'clickup';
  done int;
begin
  -- The same record again (brought back from a copy), its ClickUp twin in the other table, or a
  -- ClickUp record that was deleted here and copied in again. Nothing else may take a used ID.
  execute format($q$
    insert into core.mkc_ids as m (id, origin, was, %1$I) values ($1, $2, $3, $4)
    on conflict (id) do update set %1$I = excluded.%1$I
      where m.%1$I = excluded.%1$I
         or (m.origin = 'clickup' and excluded.origin = 'clickup' and (m.%1$I is null or not exists (select 1 from %2$I.%3$I r where r.id = m.%1$I)))
    $q$, tg_argv[0], tg_table_schema, tg_table_name)
    using new.mkc_id, case when from_clickup then 'clickup' else 'core' end, case when theirs like 'core:%' then theirs end, new.id;
  get diagnostics done = row_count;
  if done <> 1 then raise exception 'MKC ID % already belongs to another record', new.mkc_id using errcode = 'unique_violation'; end if;
  return null;
end $$;

/* An ID never changes. Nothing made here can be marked gone by the copy from ClickUp: only the Trash does that. */
create or replace function core.mkc_id_hold() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.mkc_id is distinct from old.mkc_id then raise exception 'An MKC ID never changes (%)', old.mkc_id; end if;
  if tg_table_name = 'tasks' then
    if new.clickup_id is distinct from old.clickup_id or new.made_in is distinct from old.made_in then raise exception 'A record’s ID never changes (%)', old.mkc_id; end if;
    if new.made_in = 'core' and new.gone and not old.gone and new.trashed_at is null then new.gone := false; end if;
  end if;
  return new;
end $$;

/* A change to a record made here is kept, never queued for ClickUp. */
create or replace function core.outbox_keep_here() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.state = 'pending' and exists (select 1 from core.tasks t where t.id = new.task_id and t.made_in = 'core') then new.state := 'kept'; end if;
  return new;
end $$;
create or replace trigger outbox_keep_here before insert or update of state on core.outbox for each row execute function core.outbox_keep_here();

do $$
declare r record;
begin
  for r in select * from (values
    ('tasks', 'task_id', 'clickup_id'), ('work_items', 'item_id', 'clickup_id'), ('work_projects', 'project_id', 'clickup_list_id'),
    ('notebooks', 'notebook_id', null), ('notebook_pages', 'page_id', null), ('events', 'event_id', null)) v(tbl, col, theirs)
  loop
    execute format('create or replace trigger a_mkc_id_give before insert on core.%I for each row execute function core.mkc_id_give(%s)', r.tbl, concat_ws(', ', quote_literal(r.col), quote_literal(r.theirs)));
    execute format('create or replace trigger a_mkc_id_register after insert on core.%I for each row execute function core.mkc_id_register(%s)', r.tbl, concat_ws(', ', quote_literal(r.col), quote_literal(r.theirs)));
    execute format('create or replace trigger z_mkc_id_hold before update on core.%I for each row execute function core.mkc_id_hold()', r.tbl);
    execute format('alter table core.%I alter column mkc_id set not null', r.tbl);
    execute format('create unique index if not exists %I on core.%I (mkc_id)', r.tbl || '_mkc_id_key', r.tbl);
    execute format('comment on column core.%I.mkc_id is %L', r.tbl, 'Its MKC ID (sql/064): given by the database, never changed. A label, never a key.');
  end loop;
end $$;
alter table core.tasks alter column made_in set not null;
alter table core.tasks drop constraint if exists tasks_made_in_check;
alter table core.tasks add constraint tasks_made_in_check check (made_in in ('clickup', 'core'));
comment on column core.tasks.made_in is 'Where the record was made: clickup or core (sql/064). Decides what may be sent to ClickUp or marked gone by the copy; the look of an ID never does.';

revoke all on function core.mkc_ids_keep(), core.new_mkc_id(), core.mkc_id_give(), core.mkc_id_register(), core.mkc_id_hold(), core.outbox_keep_here() from public, anon, authenticated;

-- ---------- the check ----------

do $$
declare n int; total int;
begin
  create temp table mkc_after on commit drop as
    select 'task' k, id, clickup_id cid, updated_at, mkc_id from core.tasks
    union all select 'item', id, clickup_id, updated_at, mkc_id from core.work_items
    union all select 'project', id, clickup_list_id, updated_at, mkc_id from core.work_projects
    union all select 'notebook', id, null, updated_at, mkc_id from core.notebooks
    union all select 'page', id, null, updated_at, mkc_id from core.notebook_pages
    union all select 'event', id, null, updated_at, mkc_id from core.events;
  select count(*) into total from mkc_before;
  select count(*) into n from mkc_before b join mkc_after a on a.k = b.k and a.id = b.id and a.cid is not distinct from b.cid and a.updated_at is not distinct from b.updated_at and a.mkc_id is not null;
  if n <> total then raise exception 'mkc ids: % of % records came through unchanged', n, total; end if;
  select count(*) into n from mkc_after where cid is not null and cid not like 'core:%' and cid <> mkc_id;
  if n > 0 then raise exception 'mkc ids: % records from ClickUp would lose their ID', n; end if;
  select count(*) into n from mkc_after a left join core.mkc_ids m on m.id = a.mkc_id and a.id = case a.k when 'task' then m.task_id when 'item' then m.item_id when 'project' then m.project_id when 'notebook' then m.notebook_id when 'page' then m.page_id else m.event_id end where m.id is null;
  if n > 0 then raise exception 'mkc ids: % records aren’t in the register', n; end if;
  select count(*) into n from (select mkc_id from mkc_after group by mkc_id having count(*) > 1 and not (count(*) = 2 and count(distinct cid) = 1 and bool_or(k = 'task') and bool_or(k = 'item'))) x;
  if n > 0 then raise exception 'mkc ids: % IDs are shared by two records', n; end if;
end $$;

