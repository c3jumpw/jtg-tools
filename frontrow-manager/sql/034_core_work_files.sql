-- 034 · Pictures and PDFs inside Work descriptions (MK, Dec 22).
--
-- A description shows a stored file as ![caption](file:<id>). The file itself is in the private
-- bucket work-files; MKC Core signs an hour-long link for whoever may see the item (lib/work-files.js).
--   * The team adds one from the page: MKC Core makes the row, the browser uploads straight to Storage.
--   * An assistant can't carry a picture through SQL. core.hub_attach reserves the file and hands back
--     the line to put in the description and a one-time code, good for 30 minutes, to send the picture
--     to POST /api/attach. Only the code's fingerprint is kept.
-- Additive. Nothing existing changes.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('work-files', 'work-files', false, 26214400, array['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create table if not exists core.work_files (
  id            uuid primary key default gen_random_uuid(),
  item_id       uuid not null references core.work_items (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 200),
  type          text,
  size_bytes    bigint,
  path          text unique,
  created_by    uuid references core.people (id) on delete set null,
  recorded_by   text,
  code_hash     text unique,
  code_expires  timestamptz,
  uploaded_at   timestamptz,
  created_at    timestamptz not null default now()
);
comment on table core.work_files is 'Pictures and PDFs in Work descriptions (bucket work-files). Not uploaded yet while uploaded_at is empty.';
create index if not exists work_files_item on core.work_files (item_id);
alter table core.work_files enable row level security;
revoke all on core.work_files from public, anon, authenticated;
grant select, insert, update, delete on core.work_files to service_role;

-- An assistant asks for a place to put a picture on an item it may change.
create or replace function core.hub_attach(p_by text, p_item uuid, p_caption text default 'Picture') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  a record; fid uuid; code text;
  cap text := left(regexp_replace(translate(trim(coalesce(p_caption, '')), '[]', '()'), '\s+', ' ', 'g'), 200);
begin
  a := core.hub_actor(p_by);
  if cap = '' then cap := 'Picture'; end if;
  if not exists (select 1 from core.work_items where id = p_item and not archived) then raise exception 'hub: no task % (events don''t take pictures)', p_item; end if;
  if not core.hub_may_change(p_by, p_item) then raise exception 'hub: % may not change that one', a.code; end if;
  if (select count(*) from core.work_files where item_id = p_item) >= 200 then raise exception 'hub: that task has 200 files already'; end if;
  -- Places nobody used.
  delete from core.work_files where uploaded_at is null and created_at < now() - interval '2 days';
  code := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into core.work_files (item_id, name, recorded_by, created_by, code_hash, code_expires)
  values (p_item, cap, a.code, case when a.is_agent then null else a.person_id end,
          encode(sha256(convert_to(code, 'UTF8')), 'hex'), now() + interval '30 minutes')
  returning id into fid;
  perform core.hub_audit(p_by, 'hub.attach', 'work_item', p_item, jsonb_build_object('file', fid));
  return jsonb_build_object(
    'file', fid,
    'markdown', '![' || cap || '](file:' || fid || ')',
    'upload', 'curl -sS -X POST https://core.mkcworkspace.com/api/attach -H "X-Upload-Code: ' || code || '" --data-binary @picture.png',
    'expires', 'in 30 minutes, one use',
    'takes', 'PNG, JPG, GIF, WebP or PDF, up to 4 MB'
  );
end $$;
revoke all on function core.hub_attach(text, uuid, text) from public, anon, authenticated;
grant execute on function core.hub_attach(text, uuid, text) to service_role;
