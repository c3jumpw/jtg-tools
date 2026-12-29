-- What sql/007 to 033 need that Supabase, the CRM and Frontrow's own tables give them. Invented people.
create schema storage; create schema cron; create schema vault;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid, bucket_id text, name text);
create function cron.schedule(text, text, text) returns bigint language sql as 'select 1::bigint';
create function cron.unschedule(text) returns boolean language sql as 'select true';
create table vault.secrets (name text); create table vault.decrypted_secrets (name text, decrypted_secret text);
create table public.crm_leads (id uuid, created_at timestamptz default now(), status text, stage text);
alter table core.people add column active boolean not null default true, add column phone text, add column created_at timestamptz default now(), add column updated_at timestamptz default now();
create unique index on core.people (lower(email));
create table core.tool_access (person_id uuid, tool text, role text, created_at timestamptz default now(), primary key (person_id, tool));
create table frontrow.organizations (id uuid primary key default gen_random_uuid(), slug text unique, name text);
alter table frontrow.companies add column organization_id uuid, add column name text, add column status text;
insert into core.people (id, email, full_name) values ('b0000000-0000-4000-8000-000000000001', 'boss@example.com', 'Bea Boss');
