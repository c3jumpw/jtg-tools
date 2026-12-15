-- 018: MKC Core — Sales can change a record's name, details and any field.
--
-- Applied with the Sales edit build (Dec 15, 2026), on MK's go-ahead for the
-- whole build. One change: the Sales queue (core.outbox, sql/010) accepts
-- three more kinds of change, which lib/outbox.js sends to ClickUp while a
-- list lives there (and keeps, sql/015, once it lives in MKC Core):
--   name         { value }                         the record's name
--   description  { value }                         its details
--   field        { field_id, name, type, value }   one custom field, as MKC Core shows it (null clears it)

alter table core.outbox drop constraint if exists outbox_change_check;
alter table core.outbox add constraint outbox_change_check
  check (change in ('status', 'priority', 'due', 'next_action', 'note', 'name', 'description', 'field'));
