// MKC Core: one assistant may keep one project's items up to date, status and notes only, and
// core.hub_may_change says a plain no (sql/050). The functions were run on a real Postgres; here
// the file is checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SQL = file('../sql/050_core_office_notes.sql');

test('A key to a project: status and notes only, for the assistant named and nobody else', () => {
  assert.match(SQL, /g\.project_id = i\.project_id and g\.agent_code = lower\(trim\(p_bot\)\)/, 'by assistant and project');
  assert.match(SQL, /a\.status not in \('paused', 'retired'\)/);
  assert.match(SQL, /not i\.archived and i\.trashed_at is null/);
  assert.match(SQL, /if p_due is not null or coalesce\(p_clear_due, false\) or p_waiting is not null then/, 'no dates, no waiting tag');
  assert.doesNotMatch(SQL, /function core\.office_may_change/, 'the check every other call uses is left as it was');
  assert.doesNotMatch(SQL, /insert into core\.agent_projects/, 'who has a key is data, not in this public file');
  assert.ok(file('../sql/017_core_office_repeat.sql').includes('if not core.office_may_change(p_item) then'), 'what it changes is still there');
});

test('A key to a project: only the server reads who has one, and nobody writes it from an app', () => {
  assert.match(SQL, /alter table core\.agent_projects enable row level security;/);
  assert.match(SQL, /revoke all on core\.agent_projects from public, anon, authenticated;/);
  assert.match(SQL, /grant select on core\.agent_projects to service_role;/);
  assert.match(SQL, /revoke all on function core\.office_may_note\(text, uuid\) from public, anon, authenticated;/);
});

test('An item nobody recorded through Core is a no, not an unknown', () => {
  assert.match(SQL, /return coalesce\(i\.recorded_by = a\.code, false\) or exists \(select 1 from core\.work_assignees/);
  assert.ok(file('../sql/033_core_hub.sql').includes('return i.recorded_by = a.code or exists (select 1 from core.work_assignees w where w.item_id = p_id and w.person_id = a.person_id);'));
});
