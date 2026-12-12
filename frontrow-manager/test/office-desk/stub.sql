create schema core; create schema frontrow;
create table core.teams (id uuid primary key default gen_random_uuid(), slug text, name text);
create table core.people (id uuid primary key default gen_random_uuid(), email text, full_name text);
create table core.audit_log (id bigint generated always as identity primary key, at timestamptz not null default now(), actor_person_id uuid, tool text not null, action text not null, entity text, entity_id text, detail jsonb not null default '{}');
create table frontrow.companies (id uuid primary key default gen_random_uuid());
create function core.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
grant usage on schema core, frontrow to service_role;
