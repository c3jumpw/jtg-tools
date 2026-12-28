import { select, insert, patch, remove, json, clean } from './core.js';
import { clickupConfig } from './clickup.js';
import { notApplied } from './list-home.js';
import { editRecord, recordOf, fieldsOf } from './sales-edit.js';
import { fieldsFromCopy } from './sales-new.js';
import { syncPortals } from './sync.js';

/* An account's status, changed from the client portal's side (MK, Dec 24,
 * 2026: "some portal users in core even read Needs an active account in
 * ClickUp; that needs to change").
 *
 * An account's people can sign in to its portal while its Account Status is
 * Active. The status is a field on the account's CRM record; this changes it
 * there, like Edit on the record does (logged, and sent on to ClickUp while the
 * list still lives there), and brings the portal in step at once. */

const DB = { select, insert, patch, remove };
const isStatus = (f, env) => f.id === clickupConfig(env).fields.accountStatus || /^account status$/i.test(String(f.name || '').trim());

/** The statuses an account can have, in their own order. */
export async function accountStatuses(db = DB, env = process.env) {
  try {
    const [l] = await db.select('core', 'lists', 'select=*&active=eq.true&kind=eq.crm_accounts&limit=1') || [];
    const f = l && (await fieldsFromCopy(l, db)).find((x) => isStatus(x, env));
    return f ? f.options.map((o) => o.name) : [];
  } catch (e) { if (notApplied(e)) return []; throw e; }
}

/** Sets the status of a client's account record. status: one of accountStatuses. */
export async function setAccountStatus(session, company, status, db = DB, env = process.env) {
  if (!company.clickup_account_id) throw json(409, { error: 'This client has no account record. Switch it on or off in its Settings.' });
  const { list, home } = await recordOf(session, company.clickup_account_id, db);
  const f = (await fieldsOf(list, home, db, env)).find((x) => isStatus(x, env));
  if (!f) throw json(409, { error: `${list.name} has no Account Status field.` });
  const want = clean(status, 60);
  const option = f.options.find((o) => o.name.toLowerCase() === want.toLowerCase());
  if (!option) throw json(400, { error: `“${want}” isn’t one of the account statuses.` });
  const r = await editRecord(session, { id: company.clickup_account_id, fields: { [f.id]: option.name } }, db, env);
  await syncPortals(db);
  return { status: option.name, state: r.state };
}
