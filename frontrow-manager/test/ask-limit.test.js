// MKC Core: at most five questions a day reach MK from the assistants, and two more due that day
// (sql/046). The functions were run on a real Postgres, fourteen asking at once included; here the
// file is checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const file = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const SQL = file('../sql/046_core_ask_limit.sql');

test('Five questions a day: what counts, the day in New York, and two more when due that day', () => {
  assert.match(SQL, /hub_ask_limits\(out a_day integer, out extras integer\)\s+language sql immutable set search_path = '' as \$\$ select 5, 2 \$\$;/);
  assert.match(SQL, /c\.kind in \('question', 'approval'\) and c\.bot is not null/, 'assistants’ only');
  assert.match(SQL, /c\.ask_name is null and \(c\.ask_person_id is null or c\.ask_person_id = core\.hub_mk\(\)\)/, 'MK’s only');
  assert.match(SQL, /date_trunc\('day', now\(\) at time zone 'America\/New_York'\) at time zone 'America\/New_York'/);
  assert.match(SQL, /\(p_deadline at time zone 'America\/New_York'\)::date = \(now\(\) at time zone 'America\/New_York'\)::date/, 'due today, in New York');
  assert.match(SQL, /pg_advisory_xact_lock/, 'two at once can’t both take the last place');
  assert.equal(SQL.match(/raise exception 'hub: MK has had his/g).length, 1, 'one error for both');
});

test('Five questions a day: both ways to ask hold it, and only for assistants asking MK', () => {
  assert.match(SQL, /if a\.is_agent and outside is null and person is null then room := core\.hub_ask_use\(w\.at\); end if;/);
  assert.match(SQL, /if k in \(''question'', ''approval''\) then room := core\.hub_ask_use\(dl\); end if;/);
  assert.match(SQL, /coalesce\(room - ''extra'', ''\{\}''::jsonb\)/, 'left_today and extras_left are in the reply');
  // What it changes is still in the files it changes; a newer version of either would need this again.
  for (const [f, was] of [['037_core_asks', 'cid uuid; x text;'], ['037_core_asks', 'returning id into cid;'], ['037_core_asks', "'answered_in', 'https://core.mkcworkspace.com/#/work/t/input');"], ['025_core_office_feed', "'kind', k, 'already', true); end if;"]]) assert.ok(file(`../sql/${f}.sql`).includes(was), `${f}: ${was}`);
});

test('Five questions a day: only the server may call it', () => {
  for (const f of ['core.hub_ask_limits()', 'core.hub_ask_room()', 'core.hub_ask_use(timestamptz)']) assert.ok(SQL.includes(`'${f}'`), f);
  assert.match(SQL, /'revoke all on function ' \|\| f \|\| ' from public, anon, authenticated'/);
  assert.match(SQL, /'grant execute on function ' \|\| f \|\| ' to service_role'/);
});
