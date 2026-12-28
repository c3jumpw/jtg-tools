-- 055: MKC Core — MK answers the office's go-live asks here.
--
-- Bots ask at the office's gate before anything is hard to undo: a release, a
-- change of access, a database change. Those asks live in the office's own
-- database (Supabase project mkp-tools, table office_gates). With this, MKC
-- Core shows them in Needs Input next to every other question, to MK only, and
-- writes MK's yes or no back there. Nothing about an ask is kept here except a
-- line in core.audit_log.
--
-- The key between the two is made here, inside Supabase Vault, and no person
-- ever sees it. The office keeps only its SHA-256 fingerprint:
--   1. apply this file;
--   2. select core.office_gate_print();
--   3. in the office's database, after its migration office_gate_core, put that
--      fingerprint in public.office_core_door.
-- To change the key: delete the vault secret, apply this file again, repeat 2
-- and 3. Without the key or the fingerprint, MKC Core shows no asks and
-- everything else works as before.
--
-- Additive only: one vault secret and two functions.

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'office_gate_key') then
    perform vault.create_secret('mkcg_' || encode(extensions.gen_random_bytes(32), 'hex'), 'office_gate_key', 'MKC Core: reads and answers the office gate as MK (sql/055)');
  end if;
end $$;

-- For MKC Core's server only (lib/office-gate.js).
create or replace function core.office_gate_key() returns text
language sql stable security definer set search_path = '' as $$
  select v.decrypted_secret from vault.decrypted_secrets v where v.name = 'office_gate_key';
$$;
revoke all on function core.office_gate_key() from public, anon, authenticated;
grant execute on function core.office_gate_key() to service_role;

-- The key's fingerprint, safe to show: it opens nothing.
create or replace function core.office_gate_print() returns text
language sql stable security definer set search_path = '' as $$
  select encode(sha256(convert_to(core.office_gate_key(), 'UTF8')), 'hex');
$$;
revoke all on function core.office_gate_print() from public, anon, authenticated;
grant execute on function core.office_gate_print() to service_role;
