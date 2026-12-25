-- 047: Frontrow — project statements.
--
-- An optional page in a client's portal, one per project: the work finished
-- so far, line by line, with what was agreed, billed and paid. It is a
-- statement, not an invoice: nothing here bills anyone or takes a payment.
-- The real invoice stays in the tool that sends it; a line only carries its
-- number and link.
--
--   companies.statements_on  off for every account until a manager turns it on
--   statement_projects  one project of an account, and how its money works:
--                         lump_sum    an agreed total; items are included in it
--                         as_you_go   each item has its own price, agreed first
--                         monthly     a fee a month; items show what it covered
--                         courtesy    no charge; items can show what they're worth
--                       deal_id is the CRM deal it came from (core.tasks), for
--                       the team only: the client never sees a deal.
--   statement_items     one finished piece of work. amount_cents is its price,
--                       or on courtesy work its value.
--   statement_charges   agreed money that isn't one finished item: a project
--                       price, deposit, milestone, month or extra, and credits
--                       (negative) for work taken out of scope.
--
-- What is owed only ever comes from an agreed amount: an item or charge that
-- is agreed, billed or paid. Finished work without an agreed price never
-- counts. The guard below keeps what a client has already been shown honest,
-- whoever writes to these tables (the app, or an assistant's connector):
--   * work shown as courtesy or included is never charged for afterwards;
--   * an agreed amount the client can see doesn't change: add a dated line;
--   * a billed or paid line can't be hidden or deleted.
--
-- Additive only.

alter table frontrow.companies add column if not exists statements_on boolean not null default false;
comment on column frontrow.companies.statements_on is
  'Whether this account''s clients see project statements in their portal. Off until a manager turns it on.';

create table if not exists frontrow.statement_projects (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references frontrow.companies (id) on delete cascade,
  deal_id       uuid references core.tasks (id) on delete set null,
  name          text not null check (char_length(name) between 1 and 120),
  intro         text check (intro is null or char_length(intro) <= 600),
  deal_type     text not null check (deal_type in ('lump_sum', 'as_you_go', 'monthly', 'courtesy')),
  started_on    date,
  closed_on     date,
  published_at  timestamptz,
  published_by  uuid references core.people (id) on delete set null,
  created_by    uuid references core.people (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (id, company_id)
);
create index if not exists statement_projects_company_idx on frontrow.statement_projects (company_id, created_at desc);
create index if not exists statement_projects_deal_idx on frontrow.statement_projects (deal_id) where deal_id is not null;
comment on table frontrow.statement_projects is
  'Project statements: one per client project. Clients see it once it is published and the account has statements on; closed ones stay readable.';
comment on column frontrow.statement_projects.deal_id is
  'The CRM deal behind the project. Team only: never sent to the client portal.';

create table if not exists frontrow.statement_items (
  id                 uuid primary key default gen_random_uuid(),
  project_id         uuid not null,
  company_id         uuid not null,
  section            text not null default '' check (char_length(section) <= 80),
  title              text not null check (char_length(title) between 1 and 160),
  detail             text check (detail is null or char_length(detail) <= 600),
  done_on            date not null,
  billing            text not null default 'unpriced' check (billing in ('unpriced', 'included', 'courtesy', 'agreed', 'billed', 'paid')),
  amount_cents       bigint check (amount_cents is null or amount_cents between 1 and 10000000000),
  agreed_on          date,
  billed_on          date,
  paid_on            date,
  invoice_ref        text check (invoice_ref is null or char_length(invoice_ref) <= 80),
  invoice_url        text check (invoice_url is null or (invoice_url ~ '^https://' and char_length(invoice_url) <= 1000)),
  status             text not null default 'draft' check (status in ('draft', 'in_review', 'published', 'hidden')),
  portfolio_item_id  uuid references frontrow.portfolio_items (id) on delete set null,
  sort               integer not null default 0,
  created_by         uuid references core.people (id) on delete set null,
  submitted_at       timestamptz,
  submitted_by       uuid references core.people (id) on delete set null,
  published_at       timestamptz,
  published_by       uuid references core.people (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  -- An item always belongs to the same account as its project.
  foreign key (project_id, company_id) references frontrow.statement_projects (id, company_id) on delete cascade,
  -- A price counts only with the day the client agreed to it.
  check (billing not in ('agreed', 'billed', 'paid') or (amount_cents is not null and agreed_on is not null)),
  check (billing <> 'unpriced' or amount_cents is null)
);
create index if not exists statement_items_project_idx on frontrow.statement_items (project_id, status, done_on desc);
create unique index if not exists statement_items_piece_idx on frontrow.statement_items (project_id, portfolio_item_id) where portfolio_item_id is not null;
comment on table frontrow.statement_items is
  'Finished work on a project statement. Drafts until a manager publishes them; clients see published ones.';
comment on column frontrow.statement_items.amount_cents is
  'The agreed price; on courtesy work, what it is worth (shown with a matching credit); on included work, a note for the team (never sent to the client).';

create table if not exists frontrow.statement_charges (
  id            uuid primary key default gen_random_uuid(),
  project_id    uuid not null,
  company_id    uuid not null,
  kind          text not null check (kind in ('price', 'deposit', 'milestone', 'final', 'monthly', 'extra', 'credit')),
  label         text not null check (char_length(label) between 1 and 120),
  note          text check (note is null or char_length(note) <= 300),
  month         date check (month is null or extract(day from month) = 1),
  amount_cents  bigint not null check (amount_cents between -10000000000 and 10000000000 and amount_cents <> 0),
  agreed_on     date,
  due_on        date,
  state         text not null default 'agreed' check (state in ('agreed', 'billed', 'paid')),
  billed_on     date,
  paid_on       date,
  invoice_ref   text check (invoice_ref is null or char_length(invoice_ref) <= 80),
  invoice_url   text check (invoice_url is null or (invoice_url ~ '^https://' and char_length(invoice_url) <= 1000)),
  status        text not null default 'draft' check (status in ('draft', 'published')),
  sort          integer not null default 0,
  created_by    uuid references core.people (id) on delete set null,
  published_at  timestamptz,
  published_by  uuid references core.people (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  foreign key (project_id, company_id) references frontrow.statement_projects (id, company_id) on delete cascade,
  check ((kind = 'credit') = (amount_cents < 0)),
  check ((kind = 'monthly') = (month is not null)),
  check (status = 'draft' or agreed_on is not null)
);
create index if not exists statement_charges_project_idx on frontrow.statement_charges (project_id, status, sort);
create unique index if not exists statement_charges_month_idx on frontrow.statement_charges (project_id, month) where month is not null;
comment on table frontrow.statement_charges is
  'Agreed money on a project statement that is not one finished item: a price, deposit, milestone, month, extra or credit.';

-- What a client has been shown stays true. Items name their money state
-- "billing", charges "state"; both go through here.
create or replace function frontrow.statement_guard() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  v_old text := coalesce(to_jsonb(old) ->> 'billing', to_jsonb(old) ->> 'state');
begin
  -- Once shown to the client, even if it was taken back to drafts since.
  if tg_op = 'UPDATE' and (old.status = 'published' or old.published_at is not null) and v_old in ('courtesy', 'included')
     and coalesce(to_jsonb(new) ->> 'billing', to_jsonb(new) ->> 'state') in ('agreed', 'billed', 'paid') then
    raise exception 'statement_guard: work shown as % can''t be charged for afterwards', v_old using errcode = '23514';
  end if;
  if old.status <> 'published' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    -- Removing a whole project or account (its row is already gone) takes its lines with it.
    if v_old in ('billed', 'paid') and exists (select 1 from frontrow.statement_projects p where p.id = old.project_id) then
      raise exception 'statement_guard: a billed or paid line stays on the statement' using errcode = '23514';
    end if;
    return old;
  end if;
  if v_old in ('agreed', 'billed', 'paid') then
    if new.amount_cents is distinct from old.amount_cents then
      raise exception 'statement_guard: an agreed amount the client can see doesn''t change; add a line instead' using errcode = '23514';
    end if;
    if v_old <> 'agreed' and new.status <> 'published' then
      raise exception 'statement_guard: a billed or paid line stays on the statement' using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function frontrow.statement_guard() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['statement_projects', 'statement_items', 'statement_charges'] loop
    execute format('alter table frontrow.%I enable row level security', t);
    execute format('revoke all on frontrow.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on frontrow.%I to service_role', t);
    execute format('drop trigger if exists %I on frontrow.%I', t || '_updated_at', t);
    execute format('create trigger %I before update on frontrow.%I for each row execute function core.set_updated_at()', t || '_updated_at', t);
  end loop;
  foreach t in array array['statement_items', 'statement_charges'] loop
    execute format('drop trigger if exists %I on frontrow.%I', t || '_guard', t);
    execute format('create trigger %I before update or delete on frontrow.%I for each row execute function frontrow.statement_guard()', t || '_guard', t);
  end loop;
end $$;
