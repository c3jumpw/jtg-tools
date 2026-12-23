-- 039 · Email from each brand's own address (MK, Dec 23, 2026: "Core to send CRM email through the
-- Resend API from each brand's own domain, so a client sees mail from that brand's sender").
--
--   * core.brand_senders: each brand's sender name, sending address, where replies go and the mailing
--     address marketing email has to carry. A brand is an organization, one of its branches, or neither.
--     The Resend account that sends for the address's domain is found by lib/senders.js (sql/027).
--   * core.email_consents: who said yes or no to marketing, for one brand or all. A no always wins.
--   * core.messages: which brand it went from, personal or marketing, who wrote it, who approved it.
--     An email an assistant writes is a 'draft' until MK approves it in Needs Input.
--   * core.hub_email / core.hub_emails: how an assistant drafts one, and sees what became of its drafts.
--     Nothing in the database sends: only the app does, after the OK.

create table if not exists core.brand_senders (
  slug            text primary key check (slug ~ '^[a-z0-9-]{2,24}$'),
  name            text not null check (char_length(name) between 1 and 80),
  organization_id uuid references frontrow.organizations (id) on delete set null,
  branch_id       uuid references frontrow.branches (id) on delete set null,
  from_name       text not null check (char_length(from_name) between 1 and 80),
  from_email      text not null check (from_email ~ '^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$' and char_length(from_email) <= 200),
  reply_to        text check (reply_to is null or (reply_to ~ '^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$' and char_length(reply_to) <= 200)),
  mailing_address text not null default '' check (char_length(mailing_address) <= 200),
  is_default      boolean not null default false,
  active          boolean not null default true,
  updated_at      timestamptz not null default now(),
  updated_by      uuid references core.people (id) on delete set null
);
comment on table core.brand_senders is 'Who a client sees email from, brand by brand. Edited in Admin Console, Keys & Domains.';
create unique index if not exists brand_senders_branch on core.brand_senders (branch_id) where branch_id is not null;
create unique index if not exists brand_senders_org on core.brand_senders (organization_id) where branch_id is null and organization_id is not null;
create unique index if not exists brand_senders_default on core.brand_senders ((true)) where is_default;
alter table core.brand_senders enable row level security;
revoke all on core.brand_senders from public, anon, authenticated;
grant select, insert, update, delete on core.brand_senders to service_role;

create table if not exists core.email_consents (
  id          uuid primary key default gen_random_uuid(),
  email       text not null check (email = lower(email) and char_length(email) <= 200),
  brand       text not null default 'all' check (char_length(brand) <= 24),
  state       text not null check (state in ('yes', 'no')),
  how         text not null default '' check (char_length(how) <= 200),
  recorded_by uuid references core.people (id) on delete set null,
  recorded_at timestamptz not null default now()
);
comment on table core.email_consents is 'Marketing email: a yes and how it was given, or a no. brand is a brand_senders slug, or all.';
create unique index if not exists email_consents_one on core.email_consents (email, brand);
alter table core.email_consents enable row level security;
revoke all on core.email_consents from public, anon, authenticated;
grant select, insert, update, delete on core.email_consents to service_role;

alter table core.messages alter column clickup_id drop not null;
alter table core.messages add column if not exists brand text;
alter table core.messages add column if not exists reply_to text;
alter table core.messages add column if not exists purpose text not null default 'personal';
alter table core.messages add column if not exists drafted_by text;
alter table core.messages add column if not exists about text;
alter table core.messages add column if not exists approved_by uuid references core.people (id) on delete set null;
alter table core.messages add column if not exists approved_at timestamptz;
alter table core.messages add column if not exists provider_id text;
alter table core.messages add column if not exists unsub_hash text;
alter table core.messages drop constraint if exists messages_purpose_check;
alter table core.messages add constraint messages_purpose_check check (purpose in ('personal', 'marketing'));
alter table core.messages drop constraint if exists messages_status_check;
alter table core.messages add constraint messages_status_check check (status in ('draft', 'scheduled', 'sending', 'sent', 'failed', 'cancelled', 'declined'));
alter table core.messages drop constraint if exists messages_body_check;
alter table core.messages add constraint messages_body_check check (char_length(body) between 1 and 6000);
create index if not exists messages_drafts on core.messages (created_at) where status = 'draft';
create unique index if not exists messages_unsub on core.messages (unsub_hash) where unsub_hash is not null;

-- The brand a client's mail comes from: its branch's, its organization's, or the default.
create or replace function core.brand_of(p_org uuid, p_branch uuid) returns text
language sql stable set search_path = '' as $$
  select slug from core.brand_senders
  where active and ((p_branch is not null and branch_id = p_branch) or (branch_id is null and organization_id is not null and organization_id = p_org) or is_default)
  order by (branch_id is not null and branch_id = p_branch) desc nulls last, (organization_id = p_org and branch_id is null) desc nulls last limit 1;
$$;

-- An assistant writes an email. It waits for MK's OK in Needs Input; nothing is sent from here.
create or replace function core.hub_email(p_by text, p_to text, p_subject text, p_body text, p_client text default null, p_brand text default null, p_purpose text default 'personal', p_why text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_variable
declare
  a record; b core.brand_senders; c frontrow.companies; cid uuid; mid uuid; mk uuid; who text;
  addr text := lower(trim(coalesce(p_to, '')));
  subj text := regexp_replace(trim(coalesce(p_subject, '')), '\s+', ' ', 'g');
  txt text := trim(coalesce(p_body, ''));
  purpose text := lower(trim(coalesce(p_purpose, 'personal')));
begin
  a := core.hub_actor(p_by);
  if not a.is_agent then raise exception 'hub: people send from the Message button; this is for assistants'; end if;
  if addr !~ '^[^\s@<>"'',;]+@[^\s@<>"'',;]+\.[a-z]{2,}$' or length(addr) > 200 then raise exception 'hub: "%" is not an email address', left(p_to, 80); end if;
  if subj = '' or length(subj) > 200 then raise exception 'hub: the subject is one line of up to 200 characters'; end if;
  if txt = '' or length(txt) > 6000 then raise exception 'hub: the message is up to 6000 characters (this one has %)', length(txt); end if;
  if purpose not in ('personal', 'marketing') then raise exception 'hub: p_purpose is personal or marketing'; end if;
  if nullif(trim(coalesce(p_client, '')), '') is not null then
    cid := core.hub_client(p_client);
    select * into c from frontrow.companies where id = cid;
  end if;
  if nullif(trim(coalesce(p_brand, '')), '') is not null then
    select * into b from core.brand_senders where active and (slug = lower(trim(p_brand)) or lower(name) = lower(trim(p_brand)));
    if b.slug is null then raise exception 'hub: no brand called "%". Brands: %', left(p_brand, 40), (select string_agg(slug, ', ' order by slug) from core.brand_senders where active); end if;
  else
    select * into b from core.brand_senders where slug = core.brand_of(c.organization_id, c.branch_id);
    if b.slug is null then raise exception 'hub: no brand sender is set up yet (Admin Console, Keys & Domains)'; end if;
  end if;
  if purpose = 'marketing' then
    if exists (select 1 from core.email_consents where email = addr and state = 'no' and brand in ('all', b.slug)) then raise exception 'hub: % said no to marketing email', addr; end if;
    if not exists (select 1 from core.email_consents where email = addr and state = 'yes' and brand in ('all', b.slug)) then raise exception 'hub: no recorded yes to marketing email from %. Record it first, or write to them personally', addr; end if;
  end if;
  select id into mid from core.messages where status = 'draft' and to_addr = addr and subject = subj limit 1;
  if mid is not null then return jsonb_build_object('id', mid, 'status', 'draft', 'already', true); end if;
  insert into core.messages (clickup_id, person_id, sender_name, channel, to_addr, from_addr, reply_to, subject, body, label, status, brand, purpose, drafted_by, about)
  values (c.clickup_account_id, null, b.from_name, 'email', addr, b.from_email, b.reply_to, subj, txt, 'Written by an assistant', 'draft', b.slug, purpose, a.code, nullif(left(trim(coalesce(p_why, '')), 300), ''))
  returning id into mid;
  perform core.hub_audit(p_by, 'hub.email', 'message', mid, jsonb_build_object('brand', b.slug, 'purpose', purpose));
  mk := core.hub_mk();
  if mk is not null then
    select name into who from core.agents where code = a.code;
    insert into core.notifications (person_id, kind, title, body, url) values (mk, 'input', left(coalesce(who, 'An assistant') || ' wrote an email for your OK', 120), left('To ' || coalesce(c.name, addr) || ': ' || subj, 300), '/#/work/t/input');
  end if;
  return jsonb_build_object('id', mid, 'status', 'draft', 'from', b.from_name || ' <' || b.from_email || '>', 'to', addr, 'waits_on', 'MK', 'answered_in', 'https://core.mkcworkspace.com/#/work/t/input');
end $$;

-- What became of an assistant's emails lately.
create or replace function core.hub_emails(p_by text, p_days int default 14) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare a record;
begin
  a := core.hub_actor(p_by);
  return coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'to', m.to_addr, 'subject', m.subject, 'brand', m.brand, 'status', case m.status when 'draft' then 'waiting for OK' else m.status end,
      'note', m.error, 'written_at', m.created_at, 'sent_at', m.sent_at) order by m.created_at desc)
    from core.messages m where m.drafted_by = a.code and m.created_at > now() - make_interval(days => least(greatest(coalesce(p_days, 14), 1), 90))), '[]'::jsonb);
end $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'core' and p.proname in ('brand_of', 'hub_email', 'hub_emails') loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
