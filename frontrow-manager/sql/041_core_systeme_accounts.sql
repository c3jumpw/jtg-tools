-- 041 · Systeme.io sub-accounts added on the Set Up page (MK, Dec 23: "a wizard / set up menu for new
-- MKC domains and resend accounts, Systeme IO accounts, etc.").
--
-- The three that exist (Jump Tech Group, Unywebs, Mambay Co) stay in lib/systeme.js. A row here is a new
-- one: its name, and the brands whose form and booking contacts go to it. Its key is the Vercel setting
-- SYSTEME_API_KEY_<ID> on mkc-core, never stored here. Resend's side needs no table: domains and what is
-- still missing come from Resend and the domain's own DNS each time (lib/setup.js).

create table if not exists core.systeme_accounts (
  id          text primary key check (id ~ '^[A-Z]{2,20}$'),
  name        text not null check (char_length(name) between 1 and 80),
  brands      text[] not null default '{}',
  notes       text not null default '' check (char_length(notes) <= 500),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references core.people (id) on delete set null
);
comment on table core.systeme_accounts is 'Systeme.io sub-accounts added on the Set Up page, and the brands sent to each. Keys are Vercel settings SYSTEME_API_KEY_<ID>, never here.';
alter table core.systeme_accounts enable row level security;
revoke all on core.systeme_accounts from public, anon, authenticated;
grant select, insert, update, delete on core.systeme_accounts to service_role;
