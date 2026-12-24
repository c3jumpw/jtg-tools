// MKC Core: at most five questions a day reach MK from the assistants (sql/046). The functions
// were run on a real Postgres, twelve asking at once included; here the file is checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SQL = file('../sql/046_core_ask_limit.sql');

test('Five questions a day: what counts, and the day in New York', () => {
  assert.match(SQL, /function core\.hub_ask_limit\(\) returns integer\s+language sql immutable set search_path = '' as \$\$ select 5 \$\$;/);
  assert.match(SQL, /c\.kind in \('question', 'approval'\) and c\.bot is not null/, 'assistants’ only');
  assert.match(SQL, /c\.ask_name is null and \(c\.ask_person_id is null or c\.ask_person_id = core\.hub_mk\(\)\)/, 'MK’s only');
  assert.match(SQL, /date_trunc\('day', now\(\) at time zone 'America\/New_York'\) at time zone 'America\/New_York'/);
  assert.match(SQL, /pg_advisory_xact_lock/, 'two at once can’t both be the fifth');
  assert.match(SQL, /Add it to the list on the task/);
});

test('Five questions a day: both ways to ask hold it, and only for assistants asking MK', () => {
  assert.match(SQL, /if a\.is_agent and outside is null and person is null then room := core\.hub_ask_room\(\); end if;/);
  assert.match(SQL, /if k in \(''question'', ''approval''\) then perform core\.hub_ask_room\(\); end if;/);
  // What it changes is still in the files it changes; a newer version of either would need this again.
  for (const [f, was] of [['037_core_asks', "cid uuid; x text;"], ['037_core_asks', "'answered_in', 'https://core.mkcworkspace.com/#/work/t/input');"], ['025_core_office_feed', "'kind', k, 'already', true); end if;"]]) assert.ok(file(`../sql/${f}.sql`).includes(was), `${f}: ${was}`);
});

test('Five questions a day: only the server may call it', () => {
  for (const f of ['hub_ask_limit', 'hub_ask_room']) {
    assert.ok(SQL.includes(`revoke all on function core.${f}() from public, anon, authenticated;`));
    assert.ok(SQL.includes(`grant execute on function core.${f}() to service_role;`));
  }
});
