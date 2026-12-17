-- 027: MKC Core — MKC's Resend accounts and their sending domains.
--
-- MK, Dec 17, 2026: each Resend account (A, B, C…) has its own verified MKC
-- domains; keep which is which "organized so we can easily add new domains".
-- One row per account. Its key is the Vercel setting RESEND_API_KEY_<letter>
-- on mkc-core (never stored here); its domains are edited by super admins in
-- Admin Console → Keys & Domains. Message sends a person's email through the
-- account that has their sending address's domain (lib/senders.js).
-- Seeded from the MKC CRM's own list (api/_lib/senders.ts). Additive only.

create table if not exists core.email_senders (
  letter      text primary key check (letter ~ '^[A-Z]$'),
  label       text not null default '' check (char_length(label) <= 80),
  domains     text[] not null default '{}',
  notes       text check (notes is null or char_length(notes) <= 500),
  updated_at  timestamptz not null default now(),
  updated_by  uuid references core.people (id) on delete set null
);
comment on table core.email_senders is
  'MKC''s Resend accounts: the sending domains verified in each. Keys are Vercel settings RESEND_API_KEY_<letter>, never here.';
alter table core.email_senders enable row level security;
revoke all on core.email_senders from public, anon, authenticated;
grant select, insert, update, delete on core.email_senders to service_role;

insert into core.email_senders (letter, domains) values
  ('A', '{mkcworkspace.com,befortune5.com,buildmystart-up.com}'),
  ('B', '{mkholdinco.com,j-tgroup.com,wearepartydesigners.com}'),
  ('C', '{bcm.mambaykanu.com,apply1234.com,mambaykanu.com}'),
  ('D', '{go-unybase.unywebs.com,unywebs.com}'),
  ('E', '{fortune5ceo.com}')
on conflict (letter) do nothing;
