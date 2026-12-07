-- Frontrow 1.6 (Dec 7, 2026): update rhythm, review before publishing,
-- read receipts, client replies, task completion, client emails, digests,
-- monthly report drafts and team settings. Applied to MKC-Admin
-- (symbmscaajjmgywbifhv) on Dec 7, 2026. Additive only.

-- How often a client should hear from us; whether an account manager's
-- updates need a manager's approval; whether a report draft is started for
-- them each month; when the assigned team was last reminded.
alter table frontrow.companies add column if not exists cadence text not null default 'none';
alter table frontrow.companies add column if not exists requires_review boolean not null default false;
alter table frontrow.companies add column if not exists monthly_report boolean not null default false;
alter table frontrow.companies add column if not exists reminded_at timestamptz;
alter table frontrow.companies drop constraint if exists companies_cadence_check;
alter table frontrow.companies add constraint companies_cadence_check check (cadence in ('none', 'weekly', 'biweekly', 'monthly'));

-- Review: an update can wait for approval. Publishing can email the
-- client's people, with a short message from the team. A task can be
-- marked done by the client.
alter table frontrow.updates drop constraint if exists updates_status_check;
alter table frontrow.updates add constraint updates_status_check check (status in ('draft', 'in_review', 'published', 'archived'));
alter table frontrow.updates add column if not exists submitted_by uuid references core.people (id) on delete set null;
alter table frontrow.updates add column if not exists submitted_at timestamptz;
alter table frontrow.updates add column if not exists reviewed_by uuid references core.people (id) on delete set null;
alter table frontrow.updates add column if not exists reviewed_at timestamptz;
alter table frontrow.updates add column if not exists review_note text not null default '';
alter table frontrow.updates add column if not exists client_message text not null default '';
alter table frontrow.updates add column if not exists notified_at timestamptz;
alter table frontrow.updates add column if not exists notified_count integer not null default 0;
alter table frontrow.updates add column if not exists task_done_at timestamptz;
alter table frontrow.updates add column if not exists task_done_by uuid references frontrow.contacts (id) on delete set null;
alter table frontrow.updates add column if not exists auto_created text not null default '';
create index if not exists updates_review_idx on frontrow.updates (status) where status = 'in_review';

-- Who opened which update, and how often.
create table if not exists frontrow.update_reads (
  update_id       uuid not null references frontrow.updates (id) on delete cascade,
  contact_id      uuid not null references frontrow.contacts (id) on delete cascade,
  first_viewed_at timestamptz not null default now(),
  last_viewed_at  timestamptz not null default now(),
  views           integer not null default 1,
  primary key (update_id, contact_id)
);

-- One conversation per update: a client's replies and the team's answers.
create table if not exists frontrow.update_replies (
  id          uuid primary key default gen_random_uuid(),
  update_id   uuid not null references frontrow.updates (id) on delete cascade,
  company_id  uuid not null references frontrow.companies (id) on delete cascade,
  contact_id  uuid references frontrow.contacts (id) on delete set null,
  person_id   uuid references core.people (id) on delete set null,
  body        text not null check (length(btrim(body)) between 1 and 5000),
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists update_replies_update_idx on frontrow.update_replies (update_id, created_at);
create index if not exists update_replies_unread_idx on frontrow.update_replies (company_id) where read_at is null and contact_id is not null;

-- Team-wide settings, edited by super admins in Settings.
create table if not exists frontrow.settings (
  key        text primary key check (key ~ '^[a-z_]{1,40}$'),
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references core.people (id) on delete set null
);

-- Each client person chooses: an email for every update, a weekly summary,
-- or none. last_digest_at stops a summary repeating.
alter table frontrow.notification_prefs add column if not exists email_mode text not null default 'each';
alter table frontrow.notification_prefs add column if not exists last_digest_at timestamptz;
alter table frontrow.notification_prefs drop constraint if exists notification_prefs_email_mode_check;
alter table frontrow.notification_prefs add constraint notification_prefs_email_mode_check check (email_mode in ('each', 'weekly', 'off'));

do $$
declare t text;
begin
  foreach t in array array['update_reads', 'update_replies', 'settings'] loop
    execute format('alter table frontrow.%I enable row level security', t);
    execute format('revoke all on frontrow.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on frontrow.%I to service_role', t);
  end loop;
end $$;
