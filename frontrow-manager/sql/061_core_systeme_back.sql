-- 061: MKC Core — what happens in our Systeme.io accounts comes back here.
--
-- MKC Core already sends people to Systeme.io (lib/systeme.js). This is the way
-- back: Systeme.io calls /api/systeme-webhook when someone signs up, buys or
-- cancels, and MKC Core keeps each call once, then works on it.
--
--   core.systeme_hooks    one row per connected account: the door it knocks on
--   core.systeme_events   every accepted delivery, once
--   core.funnels          our funnels: whose they are and how to recognise them
--   core.funnel_signups   one row per email and brand
--   core.funnel_sales     one row per order in an account
--
-- Whose event it is comes from the address Systeme.io calls, never from what it
-- says. The address holds a long random part (kept only as a fingerprint) and
-- each delivery is signed with a secret. Both are made here, and the secret is
-- kept in Supabase Vault, like the office gate's key (sql/055).
--
-- The CRM lists aren't touched: this works while they still live in ClickUp.
-- Nothing here writes to Systeme.io, and nothing here contacts a customer.
--
-- Additive only. Row level security on, service role only.

create table if not exists core.systeme_hooks (
  workspace       text primary key check (workspace ~ '^[A-Z]{2,20}$'),
  webhook_id      text check (char_length(webhook_id) <= 80),
  door            text check (door ~ '^[0-9a-f]{64}$'),
  how             text not null default 'api' check (how in ('api', 'hand')),
  signed          boolean not null default false,
  connected_at    timestamptz not null default now(),
  connected_by    uuid references core.people (id) on delete set null,
  disconnected_at timestamptz,
  last_event_at   timestamptz,
  checked_at      timestamptz,
  check_note      text not null default '' check (char_length(check_note) <= 600),
  funnels         jsonb not null default '[]'::jsonb
);
comment on table core.systeme_hooks is
  'Our Systeme.io accounts connected to MKC Core (JTG, UNYWEBS, MAMBAYCO, MAIN, or an id from core.systeme_accounts). door: the SHA-256 of the random part of the address. signed: a signed delivery has arrived, so an unsigned one is refused from then on. funnels: the names Systeme.io gave at the last nightly check. The signing secret is in the vault (systeme_hook_<workspace>).';

create table if not exists core.funnels (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (char_length(name) between 1 and 120),
  brand             text check (brand ~ '^[A-Z0-9]{2,20}$'),
  workspace         text not null check (workspace ~ '^[A-Z]{2,20}$'),
  systeme_funnel_id text check (systeme_funnel_id ~ '^[0-9]{1,18}$'),
  systeme_name      text check (char_length(systeme_name) <= 200),
  sign_up_tag       text check (char_length(sign_up_tag) between 1 and 120),
  page_address      text check (char_length(page_address) <= 300),
  pages             text[] not null default '{}',
  state             text not null default 'writing' check (state in ('writing', 'building', 'testing', 'live', 'paused', 'dropped')),
  live_at           timestamptz,
  owner_person_id   uuid references core.people (id) on delete set null,
  work_item_id      uuid references core.work_items (id) on delete set null,
  created_at        timestamptz not null default now(),
  created_by        uuid references core.people (id) on delete set null,
  updated_at        timestamptz not null default now()
);
create unique index if not exists funnels_one_id on core.funnels (workspace, systeme_funnel_id) where systeme_funnel_id is not null;
create unique index if not exists funnels_one_tag on core.funnels (workspace, lower(sign_up_tag)) where sign_up_tag is not null;
comment on table core.funnels is
  'Our funnels. brand: a key in lib/forms-catalog.js; while empty, its sign-ups wait for a super admin to say. A sign-up is recognised by the page it came from (page_address, and pages: other addresses of the same funnel, without https:// or what follows a ?), a sale by systeme_funnel_id.';

create table if not exists core.systeme_events (
  id           uuid primary key default gen_random_uuid(),
  workspace    text not null check (workspace ~ '^[A-Z]{2,20}$'),
  kind         text not null check (kind in ('opt-in', 'sale', 'canceled', 'tag', 'tag-removed', 'created', 'other')),
  message_key  text not null check (char_length(message_key) between 4 and 200),
  happened_at  timestamptz not null default now(),
  received_at  timestamptz not null default now(),
  status       text not null default 'new' check (status in ('new', 'done', 'noted', 'question', 'waiting', 'aside', 'failed')),
  reason       text not null default '' check (char_length(reason) <= 300),
  place        text check (char_length(place) <= 340),
  place_name   text check (char_length(place_name) <= 200),
  order_ref    text check (char_length(order_ref) <= 60),
  tries        integer not null default 0,
  lease_until  timestamptz,
  done_at      timestamptz,
  body         text
);
create unique index if not exists systeme_events_once on core.systeme_events (workspace, message_key);
create index if not exists systeme_events_open_idx on core.systeme_events (status, received_at) where status in ('new', 'question', 'waiting', 'failed');
create index if not exists systeme_events_body_idx on core.systeme_events (received_at) where body is not null;
comment on table core.systeme_events is
  'Every delivery Systeme.io made and MKC Core accepted, once. message_key: Systeme.io''s own id for it, else a hash of the account and the body. status: question (which brand is this?), waiting (a cancellation before its sale), aside (set apart, reason says why), noted (kept, nothing to do). body is cleared after 90 days.';

create table if not exists core.funnel_signups (
  id             uuid primary key default gen_random_uuid(),
  email          text not null check (email = lower(email) and char_length(email) <= 200),
  brand          text not null check (brand ~ '^[A-Z0-9]{2,20}$'),
  funnel_id      uuid references core.funnels (id) on delete set null,
  funnels        jsonb not null default '{}'::jsonb,
  first_at       timestamptz not null,
  latest_at      timestamptz not null,
  times          integer not null default 1,
  counted        uuid[] not null default '{}',
  via            text not null default 'opt-in' check (via in ('opt-in', 'tag', 'check')),
  status         text not null default 'active' check (status in ('active', 'unsubscribed', 'suspect')),
  why            text not null default '' check (char_length(why) <= 300),
  nameless       boolean not null default false,
  asked_again_at timestamptz,
  person_task_id uuid references core.tasks (id) on delete set null,
  version        integer not null default 1,
  updated_at     timestamptz not null default now()
);
create unique index if not exists funnel_signups_one on core.funnel_signups (email, brand);
create index if not exists funnel_signups_latest_idx on core.funnel_signups (latest_at desc);
comment on table core.funnel_signups is
  'Who signed up, one row per email and brand. funnel_id: the first funnel; funnels: each one they came through, with first and latest dates. via tag or check: seen by its tag or by the nightly check, with no opt-in, so no yes was recorded. suspect: looks like a form robot; not counted, no consent. asked_again_at: they said no before and signed up again, for a super admin to decide.';

create table if not exists core.funnel_sales (
  id                uuid primary key default gen_random_uuid(),
  workspace         text not null check (workspace ~ '^[A-Z]{2,20}$'),
  order_ref         text not null check (char_length(order_ref) between 1 and 60),
  email             text check (char_length(email) <= 200),
  product           text not null default '' check (char_length(product) <= 300),
  amount_minor      bigint,
  currency          text check (currency ~ '^[A-Z]{3}$'),
  status            text not null default 'paid' check (status in ('paid', 'part refunded', 'refunded', 'canceled')),
  sold_at           timestamptz,
  changed_at        timestamptz,
  items             jsonb not null default '{}'::jsonb,
  funnel_id         uuid references core.funnels (id) on delete set null,
  systeme_funnel_id text,
  person_task_id    uuid references core.tasks (id) on delete set null,
  version           integer not null default 1,
  updated_at        timestamptz not null default now()
);
create unique index if not exists funnel_sales_one on core.funnel_sales (workspace, order_ref);
create index if not exists funnel_sales_sold_idx on core.funnel_sales (sold_at desc);
comment on table core.funnel_sales is
  'One row per order in a Systeme.io account. items: each thing in the order, by Systeme.io''s id for it, with when it sold and when it was canceled. amount_minor: in cents, as Systeme.io sends it. A refund or cancellation changes the row and never adds one.';

do $$
declare t text;
begin
  foreach t in array array['systeme_hooks', 'systeme_events', 'funnels', 'funnel_signups', 'funnel_sales'] loop
    execute format('alter table core.%I enable row level security', t);
    execute format('revoke all on core.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on core.%I to service_role', t);
  end loop;
end $$;

-- The three to start with (MK, Dec 29, 2026). The Revenue Readiness Test has no
-- brand yet: its sign-ups wait until a super admin says which.
insert into core.funnels (name, brand, workspace, sign_up_tag, state) values
  ('Fortune 5 CEO community', 'F5CEO', 'JTG', 'F5CEO-Subscriber', 'building'),
  ('Brand Craftsman newsletter', 'CRAFT', 'MAMBAYCO', 'BCN-Subscriber', 'building'),
  ('Revenue Readiness Test', null, 'MAMBAYCO', 'RRT-Registered', 'building')
on conflict do nothing;

-- Opens a door for one account: makes the random part of its address and its
-- signing secret, keeps the fingerprint of one and the other in the vault, and
-- hands both to MKC Core's server, this once. Refused while it's connected.
create or replace function core.systeme_hook_open(p_workspace text, p_by uuid default null, p_how text default 'api') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w text := upper(trim(coalesce(p_workspace, '')));
  knock text := encode(extensions.gen_random_bytes(32), 'hex');
  key text := encode(extensions.gen_random_bytes(32), 'hex');
  sid uuid;
begin
  if w !~ '^[A-Z]{2,20}$' then raise exception 'systeme: which account?'; end if;
  perform pg_advisory_xact_lock(hashtext('core.systeme_hook_' || w));
  if exists (select 1 from core.systeme_hooks h where h.workspace = w and h.disconnected_at is null) then
    raise exception 'systeme: % is connected already', w;
  end if;
  select s.id into sid from vault.secrets s where s.name = 'systeme_hook_' || w;
  if sid is null then perform vault.create_secret(key, 'systeme_hook_' || w, 'MKC Core: checks what Systeme.io sends (sql/061)');
  else perform vault.update_secret(sid, key); end if;
  insert into core.systeme_hooks as h (workspace, door, how, connected_at, connected_by)
  values (w, encode(sha256(convert_to(knock, 'UTF8')), 'hex'), case when p_how = 'hand' then 'hand' else 'api' end, now(), p_by)
  on conflict (workspace) do update set door = excluded.door, how = excluded.how, connected_at = excluded.connected_at, connected_by = excluded.connected_by,
    webhook_id = null, signed = false, disconnected_at = null, checked_at = null, check_note = '';
  return jsonb_build_object('knock', knock, 'secret', key);
end $$;

-- The secret deliveries are signed with; null once the account is disconnected.
create or replace function core.systeme_hook_secret(p_workspace text) returns text
language sql stable security definer set search_path = '' as $$
  select v.decrypted_secret from vault.decrypted_secrets v
   where v.name = 'systeme_hook_' || upper(trim(p_workspace))
     and exists (select 1 from core.systeme_hooks h where h.workspace = upper(trim(p_workspace)) and h.disconnected_at is null);
$$;

-- Shuts the door. What came in before stays.
create or replace function core.systeme_hook_close(p_workspace text) returns void
language plpgsql security definer set search_path = '' as $$
declare w text := upper(trim(coalesce(p_workspace, '')));
begin
  update core.systeme_hooks set disconnected_at = now(), door = null, webhook_id = null where workspace = w and disconnected_at is null;
  delete from vault.secrets where name = 'systeme_hook_' || w;
end $$;

do $$
declare f text;
begin
  foreach f in array array['core.systeme_hook_open(text,uuid,text)', 'core.systeme_hook_secret(text)', 'core.systeme_hook_close(text)'] loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;

-- The timer: what a delivery left undone, the nightly check, and bodies past 90
-- days. Quiet while no account is connected and nothing waits.
select cron.schedule(
  'core-systeme',
  '4-59/5 * * * *',
  $job$
  select net.http_post(
    url := 'https://core.mkcworkspace.com/api/funnels?op=tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'core_tick_key')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  )
  where exists (select 1 from core.systeme_events where (status = 'new' and received_at < now() - interval '1 minute')
        or (status = 'failed' and tries < 8 and (lease_until is null or lease_until < now())))
     or exists (select 1 from core.systeme_events where body is not null and received_at < now() - interval '90 days')
     or (extract(hour from now() at time zone 'America/New_York') between 2 and 5
         and exists (select 1 from core.systeme_hooks where disconnected_at is null and (checked_at is null or checked_at < now() - interval '20 hours')));
  $job$
);
