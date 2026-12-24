import { select } from './core.js';
import { SYSTEME_ACCOUNTS, systemeKey } from './systeme.js';
import { configuredKeys } from './senders.js';

/* MKC Core — the CRM cut-over checklist (MK, Dec 15, 2026: retire the MKC CRM
 * into Core). What Admin Console → MKC Core shows so the day can be checked
 * step by step: each item says whether MKC Core can see it done, and what's
 * left. Only facts MKC Core can read itself; never a secret, only whether it
 * is set. The last steps happen outside MKC Core and are listed to tick by hand.
 *
 *   cutoverReport(keys, lists, env)  { done, total, steps: [{ id, title, state: done|todo|later, detail }] } */

const DB = { select };
const CRM_KINDS = { crm_leads: 'Leads', crm_contacts: 'Contacts', crm_pipeline: 'Pipeline', crm_accounts: 'Accounts', crm_tasks: 'Master CRM Tasks' };
const when = (iso) => (iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' }) : '');

export async function cutoverReport({ keys = [], lists = [] } = {}, env = process.env, db = DB) {
  const safe = async (fn, fallback) => { try { return await fn(); } catch { return fallback; } };
  const [settings] = await safe(() => db.select('core', 'inbox_settings', 'select=webhook_id,last_event_at&id=eq.quo'), []) || [];
  const profiles = await safe(() => db.select('core', 'person_profiles', 'select=person_id,quo_line,intro_call_link,discovery_call_link,walkthrough_call_link,send_from_email'), []) || [];
  const key = (p) => (keys.find((k) => k.purpose === p) || {}).live || null;
  const crm = lists.filter((l) => CRM_KINDS[l.kind]);
  const moved = crm.filter((l) => l.home === 'core');
  const lines = profiles.filter((p) => p.quo_line).length;
  const links = profiles.filter((p) => p.intro_call_link || p.discovery_call_link || p.walkthrough_call_link).length;
  const intake = key('crm-intake');
  const forms = key('forms');
  const secret = Boolean(String(env.FORM_SECRET || '').trim() || String(env.INTAKE_SECRET || '').trim());
  const systeme = Boolean(systemeKey('JTG', env));
  const subs = Object.entries(SYSTEME_ACCOUNTS).map(([k, a]) => `${a.name} ${systemeKey(k, env) ? 'set' : 'not set'}`).join(', ');
  const resend = configuredKeys(env);
  const senders = profiles.filter((p) => p.send_from_email).length;

  const steps = [
    { id: 'quo', title: 'Inbox connected to Quo', state: settings && settings.webhook_id ? 'done' : 'todo',
      detail: settings && settings.webhook_id ? `Last event from Quo ${when(settings.last_event_at) || 'not yet'}.` : 'Inbox → Lines & Quo → Connect Quo.' },
    { id: 'lines', title: 'Quo lines on profiles', state: lines ? 'done' : 'todo',
      detail: lines ? `${lines} ${lines === 1 ? 'person has' : 'people have'} a Quo line, so texts go from their own number.` : 'Set each person’s Quo line on their profile (Team, or My Profile).' },
    { id: 'links', title: 'Booking links on profiles', state: links ? 'done' : 'todo',
      detail: links ? `${links} ${links === 1 ? 'person has' : 'people have'} booking links for Message’s templates and the booking pages.` : 'Add booking links on My Profile (intro, discovery, walkthrough), so templates that offer a call fill them in.' },
    { id: 'intake', title: 'The CRM’s intake asks MKC Core first', state: intake ? 'done' : 'todo',
      detail: intake ? `The crm-intake key is live${intake.last_used_at ? `, last used ${when(intake.last_used_at)}` : ', not used yet'}.` : 'Make a CRM intake key under Connections and paste it into the CRM’s project (MKC_CORE_INTAKE_KEY).' },
    { id: 'lists', title: 'The five CRM lists live in MKC Core', state: crm.length && moved.length === crm.length ? 'done' : 'todo',
      detail: crm.length ? `${moved.length} of ${crm.length} moved${moved.length < crm.length ? `; still in ClickUp: ${crm.filter((l) => l.home !== 'core').map((l) => CRM_KINDS[l.kind]).join(', ')}. Take It Off ClickUp, at the top of this page, moves them together` : ''}.` : 'The CRM lists aren’t copied here yet.' },
    { id: 'forms', title: 'MKC Core can take the sites’ forms and bookings', state: (secret || forms) && systeme ? 'done' : 'todo',
      detail: [
        secret || forms ? `Callers can sign in with ${[secret ? 'the CRM’s form secret' : '', forms ? `a forms key${forms.last_used_at ? ` (last used ${when(forms.last_used_at)})` : ''}` : ''].filter(Boolean).join(' or ')}.` : 'Paste FORM_SECRET (and INTAKE_SECRET) into MKC Core’s Vercel settings, or make a forms key under Connections.',
        systeme ? `Systeme.io keys: ${subs}.` : `Paste SYSTEME_API_KEY_JTG (the Jump Tech Group sub-account’s key) into MKC Core’s Vercel settings. Systeme.io keys: ${subs}.`
      ].join(' ') },
    { id: 'senders', title: 'Emails go out as each person, as the CRM’s did', state: resend.length && senders ? 'done' : 'todo',
      detail: [
        resend.length ? `Resend accounts set: ${resend.map((k) => k.account).join(', ')}.` : 'No Resend account keys yet: add each account’s key as RESEND_API_KEY_A, _B… in MKC Core’s Vercel settings.',
        senders ? `${senders} ${senders === 1 ? 'person has' : 'people have'} a sending address.` : 'Set each person’s sending address on their profile (Sends email as).',
        'Until then, Message emails go from MKC Core’s address with their name, and replies go to them.'
      ].join(' ') },
    { id: 'switch', title: 'Point the sites and the booking system at MKC Core', state: forms && forms.last_used_at ? 'done' : 'later',
      detail: 'After the lists move: change their addresses to core.mkcworkspace.com/api/lead-activity, /api/booking-created and /api/team-directory. A forms key shows its last use here; the CRM’s secret doesn’t.' },
    { id: 'retire', title: 'Retire the CRM', state: 'later',
      detail: 'By hand, after a quiet day: forward /mkc-crm and /crm to MKC Core, export the Worker’s data and turn it off, close the jtg-tools-mkc-crm project, and move ClickUp to Free after the paid period.' }
  ];
  return { done: steps.filter((s) => s.state === 'done').length, total: steps.length, steps };
}
