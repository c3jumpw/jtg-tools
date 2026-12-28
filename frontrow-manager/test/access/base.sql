-- Stand-ins for what Supabase and MKC Admin bring, so every sql/ file runs on an empty throwaway Postgres.
-- Made-up people only. Nothing leaves this computer: web calls are written to net.calls, timers to cron.job.
create extension if not exists pgcrypto;
create schema core;
create table core.people (id uuid primary key default gen_random_uuid(), auth_user_id uuid, email text not null unique, full_name text not null default '', phone text, active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table core.tool_access (person_id uuid not null references core.people(id) on delete cascade, tool text not null, role text not null, created_at timestamptz not null default now(), primary key (person_id, tool));
create table core.audit_log (id bigint generated always as identity primary key, at timestamptz not null default now(), actor_person_id uuid, tool text not null, action text not null, entity text, entity_id text, detail jsonb not null default '{}');
create table core.sessions (token_hash text primary key, email text, person_id uuid, created_at timestamptz default now(), expires_at timestamptz, ip text, user_agent text);
create table core.magic_links (token_hash text primary key, email text, created_at timestamptz default now(), expires_at timestamptz, used_at timestamptz, ip text);
create schema net; create schema vault; create schema cron; create schema storage; create schema extensions; create schema auth;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
create table net._http_response (id bigint primary key, status_code int, content_type text, headers jsonb, content text, timed_out boolean, error_msg text, created timestamptz not null default now());
create table net.calls (id bigint generated always as identity primary key, url text, body jsonb, headers jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000) returns bigint language sql as $$ insert into net.calls (url, body, headers) values (url, body, headers) returning id; $$;
create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, secret text, description text);
create view vault.decrypted_secrets as select id, name, secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid language sql as $$ insert into vault.secrets (name, secret, description) values (new_name, new_secret, new_description) returning id; $$;
create function vault.update_secret(secret_id uuid, new_secret text default null, new_name text default null, new_description text default null, new_key_id uuid default null) returns void language sql as $$ update vault.secrets set secret = new_secret where id = secret_id; $$;
create table cron.job (jobid bigint generated always as identity, jobname text, schedule text, command text, active boolean default true);
create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ insert into cron.job (jobname, schedule, command) values (a,b,c) returning jobid; $$;
create function cron.unschedule(a text) returns boolean language sql as $$ delete from cron.job where jobname=a; select true; $$;
create function core.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at := now(); return new; end $$;
create table core.teams (id uuid primary key default gen_random_uuid(), name text, slug text);
insert into core.people (id, email, full_name) values ('00000000-0000-4000-8000-000000000001', 'boss@example.com', 'Mo Kane');
create function extensions.gen_random_bytes(n int) returns bytea language sql as $$ select public.gen_random_bytes(n) $$;
create function extensions.digest(a text, b text) returns bytea language sql as $$ select public.digest(a, b) $$;
create function extensions.digest(a bytea, b text) returns bytea language sql as $$ select public.digest(a, b) $$;
create table public.crm_leads (id uuid default gen_random_uuid(), stage text, source_ref text, clickup_id text, name text, email text, phone text, status text, created_at timestamptz default now(), updated_at timestamptz default now());
