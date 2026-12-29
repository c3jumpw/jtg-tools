/* Runs test/chat.test.js on the real functions of sql/051, in the throwaway
 * Postgres that load.sh made, instead of the stand-ins in fake-chat.js.
 * Never the live project: it only ever connects to the database "team_chat_routes". */
import { execFileSync } from 'node:child_process';

const DB = 'team_chat_routes';
const psql = (db, sql) => execFileSync('psql', ['-v', 'ON_ERROR_STOP=1', '-qAtX', '-d', db], { input: sql, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PGOPTIONS: '-c client_min_messages=warning' } }).trim();
const q = (v) => (v === null || v === undefined ? 'null' : typeof v === 'number' || typeof v === 'boolean' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

/** The database again from the one load.sh checked, with these people in it. */
export function realChat(seed) {
  psql('postgres', `drop database if exists ${DB}; create database ${DB} template team_chat_check;`);
  psql(DB, `set session_replication_role = replica;
    truncate core.chat_reactions, core.chat_presence, core.chat_mentions, core.chat_messages, core.chat_members, core.chat_rooms, core.tool_access, core.agents, core.people, core.audit_log, frontrow.companies, core.tasks cascade;
    ${seed['core.people'].map((p) => `insert into core.people (id, email, full_name, active) values (${q(p.id)}, ${q(p.email)}, ${q(p.full_name)}, ${q(p.active)});`).join('\n')}
    ${seed['core.agents'].map((a) => `insert into core.agents (code, name, title, status, platform, person_id, acts_for) values (${[a.code, a.name, a.title, a.status, a.platform, a.person_id, a.acts_for || null].map(q).join(', ')});`).join('\n')}
    ${seed['core.tool_access'].map((t) => `insert into core.tool_access (person_id, tool, role) values (${q(t.person_id)}, ${q(t.tool)}, ${q(t.role)});`).join('\n')}
    ${(seed['frontrow.companies'] || []).map((c) => `insert into frontrow.companies (name, demo) values (${q(c.name)}, ${q(Boolean(c.demo))});`).join('\n')}`);
  return new Proxy({}, {
    get: (_, key) => (!/^core\.(chat|wake)_/.test(String(key)) ? undefined : (args, db) => {
      // A Work item the routes made a moment ago exists only in the fake; the real function checks for it.
      if (args.p_item) psql(DB, `insert into core.work_items (id, title) values (${q(args.p_item)}, 'x') on conflict do nothing;`);
      let out;
      try {
        out = psql(DB, `select to_jsonb(${key}(${Object.entries(args).map(([k, v]) => `${k} => ${q(v)}`).join(', ')}));`);
      } catch (e) {
        // "ERROR:  PT403: chat: …" with verbose errors; here the words are enough, and the status comes from asking again.
        const said = /ERROR:\s+(chat: [\s\S]*?)\n/.exec(String(e.stderr) + '\n');
        const code = psqlState(key, args);
        throw Object.assign(new Error(said ? said[1] : String(e.stderr)), { status: /^PT\d{3}$/.test(code) ? Number(code.slice(2)) : 400 });
      }
      // The sign-in check reads the switch from the fake tables, so they follow the real ones.
      if (key === 'core.chat_switch') db['core.tool_access'] = JSON.parse(psql(DB, "select coalesce(jsonb_agg(t), '[]') from core.tool_access t"));
      if (['core.chat_switch', 'core.chat_change', 'core.chat_room_save', 'core.chat_member_set'].includes(key)) db['core.audit_log'].push(...JSON.parse(psql(DB, "with d as (select * from core.audit_log order by id desc limit 1) select coalesce(jsonb_agg(d), '[]') from d")));
      return JSON.parse(out);
    })
  });
}
function psqlState(key, args) {
  const call = `perform ${key}(${Object.entries(args).map(([k, v]) => `${k} => ${q(v)}`).join(', ')});`;
  return psql(DB, `create temp table s (c text); do $x$ begin ${call} exception when others then insert into s values (sqlstate); end $x$; select c from s;`);
}
