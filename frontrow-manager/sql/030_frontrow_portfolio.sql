-- 030: Frontrow — every account's portfolio.
--
-- MK, Dec 21, 2026: a page in Frontrow for every account with a visual
-- portfolio of the work: duties performed and deliverables created each
-- month, seen by the client and the account manager, refreshed weekly.
-- "Ensure every account has a front row page even if it's not yet assigned
-- to a client account."
--
--   portfolio_items    one piece of work, of any kind: a strategy or plan, a
--                      design, an email, a setup or automation, a report…
--                      or one duty done (kind 'duty'). MK, Dec 21: "not all
--                      work for clients is design… cleverly position even
--                      things like strategies, so that it can be
--                      comprehensive of value of work": every piece has an
--                      impact line (what it did for the client), and pieces
--                      with no picture get a designed cover. Drafts come in as work
--                      finishes: from Work lists or items linked to the
--                      account, from a GitHub folder of the account's media,
--                      or added by hand. The account's team publishes them
--                      (weekly, or automatically with portfolio_auto). On an
--                      account that needs review (companies.requires_review),
--                      account managers send pieces for approval (in_review)
--                      and managers or super admins approve, as with updates.
--                      The client sees published ones only, and is emailed
--                      only while the account is active.
--   portfolio_sources  where drafts come from besides Work: a GitHub folder
--                      (repo, branch, path, folders to leave out).
--   portfolio_recaps   each month's summary per account, kept up to date
--                      for the first week of the next month, then frozen.
--
-- Files uploaded by hand go to the private Storage bucket "portfolio" and
-- are shown through short signed links. Files from a public GitHub folder
-- are linked, pinned to the commit they were found in.
--
-- Additive only.

alter table frontrow.companies add column if not exists portfolio_auto boolean not null default false;
comment on column frontrow.companies.portfolio_auto is
  'Publish the portfolio''s drafts automatically each Monday, instead of waiting for the account''s team.';

-- A Work list can belong to one account: what finishes there becomes that account's portfolio draft.
alter table core.work_projects add column if not exists client_company_id uuid references frontrow.companies (id) on delete set null;
create index if not exists work_projects_client_idx on core.work_projects (client_company_id) where client_company_id is not null;

create table if not exists frontrow.portfolio_items (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references frontrow.companies (id) on delete cascade,
  kind            text not null default 'design' check (kind in (
                    'strategy', 'plan', 'research',
                    'design', 'print', 'web', 'video',
                    'campaign', 'email', 'social', 'copy',
                    'setup', 'training',
                    'report', 'meeting', 'document', 'other',
                    'duty')),
  title           text not null check (char_length(title) between 1 and 160),
  impact          text check (impact is null or char_length(impact) <= 300),
  note            text check (note is null or char_length(note) <= 1000),
  done_on         date not null,
  status          text not null default 'draft' check (status in ('draft', 'in_review', 'published', 'hidden')),
  image_path      text check (image_path is null or image_path ~ '^companies/[0-9a-f-]{36}/'),
  file_path       text check (file_path is null or file_path ~ '^companies/[0-9a-f-]{36}/'),
  file_type       text check (file_type is null or file_type in ('image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'video/mp4', 'text/html')),
  image_url       text check (image_url is null or (image_url ~ '^https://' and char_length(image_url) <= 1000)),
  file_url        text check (file_url is null or (file_url ~ '^https://' and char_length(file_url) <= 1000)),
  link_url        text check (link_url is null or (link_url ~ '^https://' and char_length(link_url) <= 1000)),
  source          text not null default 'manual' check (source in ('manual', 'work', 'github', 'office', 'assistant')),
  source_ref      text check (source_ref is null or char_length(source_ref) <= 600),
  part_of         uuid references frontrow.portfolio_items (id) on delete set null,
  work_item_id    uuid references core.work_items (id) on delete set null,
  sort            integer not null default 0,
  created_by      uuid references core.people (id) on delete set null,
  submitted_at    timestamptz,
  submitted_by    uuid references core.people (id) on delete set null,
  published_at    timestamptz,
  published_by    uuid references core.people (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists portfolio_items_ref_idx on frontrow.portfolio_items (company_id, source, source_ref) where source_ref is not null;
create index if not exists portfolio_items_company_idx on frontrow.portfolio_items (company_id, status, done_on desc);
comment on table frontrow.portfolio_items is
  'Each account''s portfolio: deliverables and duties, as drafts until the account''s team publishes them. Clients see published ones.';
comment on column frontrow.portfolio_items.impact is
  'What the piece did for the client, in one line: shown with it, and how a strategy or a setup shows its value.';
comment on column frontrow.portfolio_items.part_of is
  'An image used inside another deliverable (a product shot inside an email): kept off the gallery, shown with that deliverable.';

create table if not exists frontrow.portfolio_sources (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null references frontrow.companies (id) on delete cascade,
  kind          text not null default 'github' check (kind = 'github'),
  repo          text not null check (repo ~ '^[A-Za-z0-9_.-]{1,39}/[A-Za-z0-9_.-]{1,100}$'),
  branch        text not null default 'main' check (branch ~ '^[A-Za-z0-9_./-]{1,100}$'),
  path          text not null default '' check (char_length(path) <= 300),
  skip          text[] not null default '{}',
  last_run_at   timestamptz,
  last_sha      text,
  last_counts   jsonb not null default '{}'::jsonb,
  last_error    text,
  created_by    uuid references core.people (id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (company_id, repo, path)
);
comment on table frontrow.portfolio_sources is
  'Where an account''s portfolio drafts come from besides Work: a public GitHub folder of its media.';

create table if not exists frontrow.portfolio_recaps (
  company_id  uuid not null references frontrow.companies (id) on delete cascade,
  month       date not null check (extract(day from month) = 1),
  counts      jsonb not null default '{}'::jsonb,
  items       integer not null default 0,
  duties      integer not null default 0,
  updates     integer not null default 0,
  note        text check (note is null or char_length(note) <= 1000),
  frozen_at   timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (company_id, month)
);
comment on table frontrow.portfolio_recaps is
  'Each account''s month in numbers: deliverables by kind, duties done and updates posted. Frozen once the next month''s first week is over.';

do $$
declare t text;
begin
  foreach t in array array['portfolio_items', 'portfolio_sources', 'portfolio_recaps'] loop
    execute format('alter table frontrow.%I enable row level security', t);
    execute format('revoke all on frontrow.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on frontrow.%I to service_role', t);
    execute format('drop trigger if exists %I on frontrow.%I', t || '_updated_at', t);
    execute format('create trigger %I before update on frontrow.%I for each row execute function core.set_updated_at()', t || '_updated_at', t);
  end loop;
end $$;

-- The private file store for portfolio uploads (50 MB a file).
insert into storage.buckets (id, name, public, file_size_limit)
values ('portfolio', 'portfolio', false, 52428800)
on conflict (id) do nothing;
